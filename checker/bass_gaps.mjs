/** What the check says about passages whose bass went into the drums stem. `build_score.py` finds them. It never changes the check's verdict. */

/** Below this mean of `lead` the melody is as good as gone too. */
export const FAINT = 0.15;

/** `raw`: the song's `score.json`. `decision`: "warn" with the `gaps`, "pass", or "not_measured" for a score made before they were looked for. */
export function judgeBassGaps(raw) {
  if (!Array.isArray(raw.bass_gaps)) return { decision: "not_measured", reason: "score_has_no_list", gaps: [] };
  const gaps = raw.bass_gaps;
  return { decision: gaps.length ? "warn" : "pass", reason: gaps.length ? "bass_in_the_drums_stem" : "none_found", gaps };
}

/** The line to print for a verdict. */
export function bassGapsLine({ decision, gaps }) {
  if (decision === "not_measured") return "note  bass gaps: this score.json has no bass_gaps. To look for them, make the song folder again with build_score.py, which keeps project.json";
  if (decision === "pass") return "pass  bass gaps: none";
  const places = gaps.map(([a, b, lead]) => `${a}-${b} s (mean of lead ${lead.toFixed(2)}${lead < FAINT ? ", so the melody is missing too" : ""})`).join(", ");
  return `WARN  bass gaps: the bass plays in the drums stem, and the signal bass is silent at ${places}. `
    + `Read the drums layer of the spectrum there, not tonal: 90-260 Hz for the bass${gaps.some(([, , lead]) => lead < FAINT) ? ", and 260-2600 Hz where the melody is missing" : ""}`;
}
