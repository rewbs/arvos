/**
 * What the time test's numbers mean: a slow instrument, or a graphics card that was busy with something else. See
 * `headless/timing.js` for how they are measured.
 *
 * Measured on a laptop card (RTX Spark), median, 95% and quietest: 4.4, 7.5 and 2.9 ms with nothing else to draw, and 38.6, 41.7
 * and 31.1 ms while another page kept the card busy. A fast instrument then took 119 ms at the smallest size and 138 ms with four
 * times the pixels. On the quiet card that is 9 and 26 ms.
 */

/** The reference varies widely when 95% of its pictures are this many times slower than the quietest one, and by this much. */
export const VARIES = { times: 2, ms: 10 };
/**
 * A steady reference this slow has hardly any work of its own, so it waits: for other programs, or on a computer that is slow to
 * answer. That alone does not say which, so it only counts together with times that are flat across the sizes. One case stays
 * open: an idle computer this slow to answer, with an instrument that is slow at every size. No limit can tell that from a steady
 * load without knowing the computer, so the warning says what it means when it keeps coming back. It never counts as a pass.
 */
export const SLOW_REFERENCE_MS = 12;
/** The size makes no difference when four times the pixels cost no more than this many times as much. */
export const FLAT = 1.5;

/** What `--only` takes. */
export const ONLY = ["time", "automation", "passes", "scan"];

/** The exit code. Only a whole check that found nothing wrong is 0. 1: something is wrong. 3: nothing is, but not everything is known. */
export const EXIT = { accepted: 0, rejected: 1, inconclusive: 3, partial: 3 };

/**
 * `timing`: from `measureTiming`, smallest size first. Only that one must hold the budget; the larger ones show how much room there is,
 * and when one of them holds it, a miss at the smallest is in doubt.
 * `decision`: "pass", "fail", or "busy" when the card was, and then the times say little. A busy card only ever adds time, so
 * `within_budget` can be trusted when it is true.
 */
export function judgeTiming({ timing, timing_reference, budget_ms }) {
  const [smallest, ...larger] = timing, { reference } = smallest;
  const numbers = [reference.median, reference.p95, timing_reference.min, budget_ms, ...timing.flatMap((t) => [t.median, t.p95, t.without_wait.median]), smallest.without_wait.p95];
  if (!numbers.every(Number.isFinite)) throw new Error(`the time test has no usable times: ${JSON.stringify(numbers)}`);
  const same = (costs) => costs.length > 1 && Math.max(...costs) <= FLAT * Math.min(...costs);
  const flat = same(timing.map((t) => t.median));
  // The sizes are measured one after the other, and the load may change in between. The reference beside each knows how long the wait
  // was, so growth that goes away with it is the load's. That excuses a miss only if the smallest size would do without its own wait.
  const flat_without_wait = same(timing.map((t) => Math.max(1, t.without_wait.median)));
  const wait_explains_miss = flat_without_wait && smallest.without_wait.p95 <= budget_ms;
  const within_budget = smallest.p95 <= budget_ms;
  const larger_size_within_budget = larger.some((t) => t.p95 <= budget_ms);
  const reference_slow = reference.median >= SLOW_REFERENCE_MS;
  const verdict = (decision, reason) => ({ decision, reason, within_budget, flat_across_sizes: flat, flat_without_wait, larger_size_within_budget, reference_slow });
  const { min } = timing_reference;
  if (reference.p95 >= VARIES.times * min && reference.p95 - min >= VARIES.ms) return verdict("busy", "reference_varies");
  // More pixels at the same moments kept the budget, so most likely something else took the time. Before the flat reasons, whose warning
  // says that the instrument may be slow at every size, which this disproves. An instrument that does more work at the smallest size, or
  // on its first visit to a moment, lands here too. Only measuring again can tell, so this never counts as a pass.
  if (!within_budget && larger_size_within_budget) return verdict("busy", "larger_size_within_budget");
  // Flat times alone prove nothing either: work that does not depend on the size is flat on a quiet card too.
  // Times that are flat as they are need no such sum: a busy card interrupts long work many times, and the reference only once.
  if (!within_budget && reference_slow && flat) return verdict("busy", "flat_across_sizes");
  if (!within_budget && reference_slow && wait_explains_miss) return verdict("busy", "flat_without_wait");
  return within_budget ? verdict("pass", "within_budget") : verdict("fail", "over_budget");
}

/** The line to print for a verdict. */
export function timingLine({ timing, timing_reference: whole, budget_ms }, { decision, reason, within_budget, reference_slow }) {
  const { reference } = timing[0];
  const label = { pass: "pass  5 time: ", fail: "FAIL  5 time: ", busy: "WARN  5 time: the card was busy, measure again" }[decision];
  const doubt = reason.startsWith("flat_") ? "; if nothing else uses the card, the instrument is slow at every size"
    : reason === "larger_size_within_budget" ? "; if this keeps coming back, find out why the instrument is slower at the smallest size, which is measured first" : "";
  const why = decision === "busy" ? ` (${reason}${within_budget ? "; under budget all the same" : ""}${doubt}); ` : "";
  return `${label}${why}budget ${budget_ms} ms; ${timing.map((t) =>
    `${t.width}x${t.height}: median ${t.median}, 95% under ${t.p95}, slowest ${t.slowest.ms} at ${t.slowest.time} s`).join("; ")}`
    + `; reference beside the smallest: median ${reference.median}, 95% under ${reference.p95}, quietest of the run ${whole.min}`
    + (decision === "fail" && reference_slow ? " (slow all the time: this computer is slow to answer, or the card was steadily busy)" : "")
    + (decision === "fail" ? "; a card that runs at a low clock looks the same, so measure again, or beside an earlier version with --against" : "");
}

/** The line for `--against`. It is information only: a version may be slower for a good reason. */
export function againstLine({ decision, reason, error, median, low, high, sizes }) {
  if (decision !== "compared") return `WARN  against: not compared, ${{ time_ran_out: "the time ran out" }[reason] ?? "a version failed"}${error ? `: ${error}` : ""}`;
  const times = (v) => v.toFixed(2);
  return `note  against: ${times(median)}x (middle half ${times(low)}-${times(high)}) the time of the other version; ${sizes.map((s) => `${s.width}x${s.height}: ${times(s.median)}x`).join(", ")}`;
}

/** The whole check's decision. `passed`: every test but the time test. `time`: its verdict, if it ran. `only`: the one test that ran, if not all did.
 * `complete`: false when a test that applies to the instrument could not run on this song. */
export function decide({ passed, time, only, complete = true }) {
  if (!passed || time?.decision === "fail") return "rejected";
  if (!complete || (time?.decision === "busy" && !time.within_budget)) return "inconclusive";
  return only ? "partial" : "accepted";
}
