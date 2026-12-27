/** What the numbers of the longer-intro test mean, and its line in the report. See `headless/shift.js` for the shifted song. */

/** A change of up to this many times its limit is only just over it. Known from one case: 0.12 against 0.1, a camera's travel added up in single precision. */
const JUST_OVER = 2;

/**
 * `shifted`: what `shiftedReport` gives. `moved`, `renumbered`: the largest change allowed with the old and with the new frame numbers.
 * `hint` is "rounding" when the changes are only just over. A rounded sum shows with either frame numbers, so a picture that changes only
 * with the new ones has another cause.
 */
export function judgeLongerIntro(shifted, { moved, renumbered }) {
  if (!shifted.spots) return { decision: "fail", reasons: ["nothing_to_compare"], hint: null };
  const largest = (items) => (items.length ? Math.max(...items.map((w) => w.change)) : NaN);
  const old = largest(shifted.worst), later = largest(shifted.renumbered), reasons = [];
  if (!(shifted.by > 0)) reasons.push("not_shifted");
  if (!(old <= moved)) reasons.push("picture_changed");
  if (!(later <= renumbered)) reasons.push("picture_changed_with_later_frame_numbers");
  if (!reasons.length) return { decision: "pass", reasons: ["same_pictures"], hint: null };
  const rounding = shifted.by > 0 && old > 0 && old <= moved * JUST_OVER && later <= renumbered * JUST_OVER;
  return { decision: "fail", reasons, hint: rounding ? "rounding" : null };
}

/** What the report says after the name of the test. Only here is the shift rounded. */
export function longerIntroDetail(shifted, { decision, hint }) {
  if (!shifted.spots) return "nothing to compare: the first moment is at the end of the song";
  const worst = (items) => items.map((w) => `${w.change} at ${w.time.toFixed(1)} s`).join(", ");
  return `song started ${Number(shifted.by.toFixed(2))} s later, ${shifted.spots} pictures should not change. ${decision === "fail" && shifted.first ? `First of the compared pictures at ${shifted.first.time.toFixed(1)} s, ${shifted.changed} of ${shifted.spots} changed. ` : ""}Largest: ${worst(shifted.worst)}. `
    + `Largest patch with the later frame numbers: ${worst(shifted.renumbered)}`
    + `${decision === "fail" && shifted.text_source === "generated" ? ". The song has no words, so this was tested with made-up lines" : ""}`
    + `${hint === "rounding" ? "; small change: look for rounding in a running sum" : ""}`;
}
