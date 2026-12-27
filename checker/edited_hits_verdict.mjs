/** What the numbers of the edited-hits test mean. See `headless/edited_hits.js` for how they are measured. */

/**
 * `same`: the largest change that still counts as the same picture. `decision`: "fail" when the running instrument and a fresh load of
 * the same project differ, "pass", "skip" for an instrument that lists no hits, or "warn" when the song has no two hits to swap.
 * `strength_shows` is only information: an instrument may ignore how strong a hit is, and then the test says little.
 */
export function judgeEditedHits(h, { same }) {
  if (!h.ran) return { decision: h.reason === "no_hits_declared" ? "skip" : "warn", reasons: [h.reason] };
  const numbers = [h.changed.change, h.matters.change, h.difference.change, same];
  if (!h.times.length || !numbers.every(Number.isFinite)) throw new Error(`the edited-hits test has no usable numbers: ${JSON.stringify(numbers)}`);
  const strength_shows = h.matters.change > same;
  return h.difference.change > same ? { decision: "fail", reasons: ["differs_from_fresh_load"], strength_shows }
    : { decision: "pass", reasons: ["same_as_fresh_load"], strength_shows };
}

/** The line to print for a verdict. */
export function editedHitsLine(h, { decision, strength_shows }) {
  const label = `${{ pass: "pass", fail: "FAIL", warn: "WARN", skip: "pass" }[decision]}  1 edited hits`;
  if (h.reason === "no_hits_declared") return `${label}: skipped, the instrument lists no hits`;
  if (!h.ran) return `${label}: not tested, because this song has no two neighbouring hits in ${h.declared.join(", ")}`;
  const size = ({ change, time }) => `${Number(change.toFixed(3))}${change ? ` at ${time} s` : ""}`;
  return `${label}: ${decision === "fail" ? "after an edit the picture is not the one a fresh load of the same project gives. " : ""}`
    + `strengths of the ${h.track} hits at ${h.hits_sec.join(" and ")} s swapped, ${h.times.length} pictures compared with a fresh load, `
    + `largest difference ${size(h.difference)}; the swap changed the picture by ${size(h.changed)}`
    + (strength_shows ? "" : " (strength does not show here, so this says little)");
}
