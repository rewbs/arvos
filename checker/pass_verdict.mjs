/** What `check.mjs --only passes` found, in words. See `headless/passes.js` for how it is measured. */

/**
 * Chrome rounds the times of passes to about 0.1 ms, to keep websites from telling computers apart. This switch turns that off. The
 * browser it is for opens only the check's own page.
 */
export const PASS_FLAGS = ["--enable-webgpu-developer-features"];

/** `decision`: "measured" or "incomplete". There is no pass or fail: the numbers say where the time goes, and the time test judges it. */
export function judgePasses({ timestamp_query_supported, passes, skipped }) {
  if (!timestamp_query_supported) return { decision: "incomplete", passes_reason: "timestamp_query_missing" };
  if (passes.length) return { decision: "measured", passes_reason: skipped.length ? "some_passes_skipped" : "all_passes_timed" };
  return { decision: "incomplete", passes_reason: skipped.length ? "every_pass_skipped" : "no_passes" };
}

const WHY = {
  own_timestamps: "the instrument already gives it timestampWrites, which stay as they are",
  too_many_passes: "the picture has more passes than this test has room for",
  not_run: "it was begun, but never handed to the graphics card",
  unusable_time: "the graphics card gave times that make no sense, as when its clock starts again",
};
const INCOMPLETE = {
  timestamp_query_missing: "the graphics card or its driver does not offer timestamp-query, so the passes cannot be timed",
  every_pass_skipped: "no pass has a time",
  no_passes: "the instrument began no pass while it drew",
};
/** The lines to print for a verdict: all passes in one, and then one for each. */
export function passLines(r, { decision, passes_reason }) {
  const at = `passes at ${r.width}x${r.height}`, own = `JavaScript ${r.javascript.median} ms`, whole = `whole picture ${r.whole.median} ms`;
  // A render and a compute pass may share a name, such as the first of pictures that begin differently.
  const nameOf = ({ name, kind, passes_per_picture: n }) => {
    const more = [...(r.passes.some((p) => p.name === name && p.kind !== kind) ? [kind] : []), ...(n > 1 ? [`${n} passes`] : [])];
    return more.length ? `${name} (${more.join(", ")})` : name;
  };
  const lines = decision === "incomplete" ? [`WARN  ${at}: ${INCOMPLETE[passes_reason]}. ${own}; ${whole}`]
    : [`${at}: ${r.passes.map((p) => `${nameOf(p)} ${p.median} ms`).join(", ")}; ${own}; ${whole}`,
      ...r.passes.map((p) => `      ${nameOf(p)}: ${p.kind}, median ${p.median} ms, 95% under ${p.p95} ms, slowest ${p.slowest_moments.map((s) => `${s.ms} at ${s.time} s`).join(", ")}, in ${p.pictures} of ${r.pictures} pictures`),
      `note  medians of the pictures that have the pass. Passes may overlap on the card, so they need not add up to the whole picture`];
  for (const { name, kind, reason, count } of r.skipped) lines.push(`note  ${name} (${kind}) has no time, ${count} times in ${r.pictures} pictures: ${WHY[reason] ?? reason}`);
  if (r.pass_counts.min !== r.pass_counts.max && [...r.passes, ...r.skipped].some((p) => /^pass \d+$/.test(p.name)))
    lines.push(`note  a picture has ${r.pass_counts.min} to ${r.pass_counts.max} passes, so a number may stand for different passes. Give them a label to tell them apart`);
  if (r.times_rounded) lines.push("note  this browser rounds the times to about 0.1 ms, so a short pass may show as 0");
  return lines;
}
