/** What the check says about passages in which the drums play on without a kick or snare. `build_score.py` finds them. */

const GAP_SEC = 4;   // as in build_score.py
const lasts = (a, b) => Math.round((b - a) * 1e4) >= GAP_SEC * 1e4;   // 4.1 - 0.1 is a little less than 4

/**
 * `raw`: the song's `score.json`. `hits`: the artist's corrected tracks. They can fill a gap, or leave a shorter one.
 * `decision`: "warn" with the open `gaps`, "pass", or "refused" for a score without this report.
 */
export function judgeKickSnareGaps(raw, hits) {
  if (!Array.isArray(raw.kick_snare_gaps)) return { decision: "refused", reason: "score_has_no_report", gaps: [] };
  const corrected = ["kick", "snare"].filter((name) => hits?.[name]);
  const struck = corrected.flatMap((name) => hits[name].map((hit) => (Array.isArray(hit) ? hit[0] : hit))).sort((a, b) => a - b);
  const gaps = raw.kick_snare_gaps.flatMap(([start, end]) => {
    const marks = [start, ...struck.filter((t) => t > start && t < end), end];
    return marks.slice(1).map((t, i) => [marks[i], t]).filter(([a, b]) => lasts(a, b));
  });
  const reason = gaps.length ? "drums_play_on" : raw.kick_snare_gaps.length ? "filled_by_the_artist" : "none_found";
  return { decision: gaps.length ? "warn" : "pass", reason, gaps };
}

/** The line to print for a verdict. */
export function kickSnareGapsLine({ decision, reason, gaps }) {
  if (decision === "refused") return "score.json has no kick_snare_gaps. Make the song folder again with build_score.py, which keeps project.json";
  if (decision === "pass") return `pass  kick and snare gaps: none${reason === "filled_by_the_artist" ? " left after the corrected hits" : ""}`;
  return `WARN  kick and snare gaps: the drums play on, but the score has no kick or snare at ${gaps.map(([a, b]) => `${a.toFixed(1)}-${b.toFixed(1)} s`).join(", ")}. `
    + "Correct the tracks with hits in project.json, or play from the drums layer of the spectrum there";
}
