/** What the numbers of the recorded-controls test mean. See `headless/automation.js` for how they are measured. */

import { SHOWS } from "./headless/automation.js";

/** Automated pictures are clearly slower when they take this many times as long, and at least this much longer. */
export const SLOWER = { times: 1.5, ms: 2 };
/** A step grows with the song when it shows early at all, and moves the picture this many times further late than early, by this much, and beyond the usual motion. */
export const GROWS = { times: 4, change: 1, motion: 1.5 };
/**
 * How much of the usual motion a fine step must make late in the song: `more` when it showed less or nothing early, `alike` when it
 * showed about as much then. Its own change counts, not whether it adds to the motion: a step may push a pattern back to where it was,
 * and in a fast, detailed picture two frames in a row already differ about as much as two pictures can.
 * Measured: `speed` and `kick_punch` of `broken_acidity`, which multiply sums, make 0.66 and 0.32 of it, and more than early. The
 * `camera_roll` of `afterimage`, which only turns the picture, makes up to 0.5, and as much early.
 */
export const FINE_SHARE = { more: 0.2, alike: 1 };

const beyondMotion = ({ late }) => Boolean(late) && late.step >= GROWS.change && late.moved >= GROWS.motion * late.constant;
const grows = ({ early, late }) => Boolean(early && late) && early.step >= SHOWS && late.step >= GROWS.change && late.step >= GROWS.times * early.step;
const makes = (share, { late }) => Boolean(late) && late.step >= GROWS.change && late.step >= share * late.constant;
const showed = ({ early }) => Boolean(early) && early.step >= SHOWS;
/**
 * What makes a control worth a note. `coarse_growth` and `fine_growth`: that step grows with the song. A pattern that repeats hides the
 * coarse one. `fine_late`: the fine step is plain to see late in the song, whatever it did early, when there may have been nothing to add up.
 */
const RULES = { coarse_growth: (s) => grows(s.coarse) && beyondMotion(s.coarse),
  fine_growth: (s) => grows(s.fine) && makes(FINE_SHARE.more, s.fine),
  fine_late: (s) => makes(showed(s.fine) ? FINE_SHARE.alike : FINE_SHARE.more, s.fine) };
const growing = (steps) => steps.map((s) => ({ id: s.id, rules: Object.keys(RULES).filter((rule) => RULES[rule](s)) })).filter((g) => g.rules.length);

/**
 * `same`: the largest change that still counts as the same picture. `decision`: "fail" when a picture depends on the ones before it,
 * "warn", "pass", or "skip" without controls. `growing_steps` names the controls worth a note and the `RULES` they met. It is only
 * information: some controls rightly change more late in a song, or switch something at their value.
 */
export function judgeAutomation(a, { budget_ms, same }) {
  if (!a.ran) return a.reason === "no_controls" ? { decision: "skip", reasons: [a.reason] } : { decision: "warn", reasons: [a.reason] };
  const { constant, automated } = a.time;
  const numbers = [constant.median, constant.p95, automated.median, automated.p95, a.seek.change, budget_ms, same];
  if (!numbers.every(Number.isFinite)) throw new Error(`the recorded-controls test has no usable numbers: ${JSON.stringify(numbers)}`);
  const slower = automated.median >= SLOWER.times * constant.median && automated.median - constant.median >= SLOWER.ms;
  const within_budget = automated.p95 <= budget_ms, constant_within_budget = constant.p95 <= budget_ms;
  const same_when_seeking = a.seek.change <= same;
  const reasons = [
    ...(same_when_seeking ? [] : ["depends_on_earlier_frames"]),
    ...(within_budget ? [] : [constant_within_budget ? "over_budget_automated" : "over_budget_both"]),
  ];
  return { decision: !same_when_seeking ? "fail" : within_budget ? "pass" : "warn", reasons: reasons.length ? reasons : ["within_budget"],
    within_budget, constant_within_budget, slower, same_when_seeking, growing_steps: growing(a.steps) };
}

/** The lines to print for a verdict. */
export function automationLines(a, v, { budget_ms }) {
  const label = { pass: "pass", fail: "FAIL", warn: "WARN", skip: "pass" }[v.decision], name = "recorded controls";
  if (a.reason === "no_controls") return [`${label}  ${name}: no controls to record`];
  if (a.reason === "song_too_short") return [`${label}  ${name}: not tested, because the song is shorter than a second`];
  if (!a.ran) return [`${label}  ${name}: the instrument has controls (${a.controls.join(", ")}) but no setFrameControls(controls), so the host refuses to draw it with curves`];
  const { constant, automated, width, height } = a.time;
  const why = {
    depends_on_earlier_frames: "a picture depends on the ones drawn before it",
    over_budget_automated: "over budget only while the controls move: setFrameControls may rebuild song data, or some values may cost more",
    over_budget_both: `over budget with constant controls too${v.slower ? ", and slower still while they move" : ""}`,
  };
  const said = v.reasons.filter((r) => why[r]).map((r) => why[r]).join("; ");
  const lines = [`${label}  ${name}: ${said ? `${said}. ` : ""}budget ${budget_ms} ms; ${width}x${height}, ${a.from_sec}-${a.to_sec} s: `
    + `constant median ${constant.median}, 95% under ${constant.p95}; all controls moving median ${automated.median}, 95% under ${automated.p95}`
    + `${v.slower && v.within_budget ? " (clearly slower, but within budget)" : ""}; ${a.seek.samples} pictures redrawn out of order, largest change ${Number(a.seek.change.toFixed(3))}`
    + `${a.seek.change ? ` at ${a.seek.time} s` : ""}`];
  for (const { id, rules } of v.growing_steps) {
    const found = a.steps.find((s) => s.id === id), { by, early, late } = rules.includes("coarse_growth") ? found.coarse : found.fine;
    lines.push(`note  control ${id}: a step of ${by} in one frame changes the picture by ${early ? `${early.step} early in the song and ` : ""}${late.step} late (${late.constant} without the step). `
      + (rules.some((rule) => rule.endsWith("_growth"))
        ? "Time multiplied by a control does this, and so does a sum of past hits, and then the picture jumps. So does a control of something that is larger late"
        : "So small a step should hardly show. It does when a control multiplies what has added up over the song, such as time or past hits, and then the picture jumps. "
          + "It also does when the control takes whole steps, switches something on at this value, or belongs to something that appears only late"));
  }
  return lines;
}
