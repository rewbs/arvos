/** What the numbers of the line-sight test mean, and its lines in the report. See `headless/line_sight.js` for how they are measured. */

import { LIMITS, faintWords } from "./headless/line_sight.js";

/** A line may take this long to come and go, but no more than this share of its time. */
const FADE_SEC = 0.25, FADE_SHARE = 0.15;
/** With a shorter overlap one line simply follows the other. */
const OVERLAP_SEC = 0.03;
const SHOWN = 6;

/**
 * `decision`: "warn", "pass", "incomplete" when it could not judge everything and found nothing, or "skip". It never fails a check: something may
 * pass in front of a word on purpose. `hidden`, `handovers`, `clipped` and `lost_words` name the line by its id and never say what it says.
 * `unclear`: lines whose letters move the whole scene, so that nothing can be said about them.
 */
export function judgeLineSight(r) {
  const none = { hidden: [], handovers: [], clipped: [], lost_words: [], unclear: [] };
  if (!r.ran) return { decision: "skip", reasons: [r.reason], ...none };
  const found = none, best = new Map(r.lines.map((l) => [l, Math.max(0, ...l.samples.map((s) => s.change))]));
  for (const line of r.lines) {
    const most = best.get(line), fade = Math.min(FADE_SEC, FADE_SHARE * (line.end - line.start));
    if (!Number.isFinite(most)) throw new Error(`the line-sight test has no usable numbers for ${line.id}`);
    if (!most) continue;   // The words test says so already.
    if (most > LIMITS.scene) { found.unclear.push(line.id); continue; }
    const about = (s) => ({ line: line.id, time: s.time, why: s.why, ...(s.cause_sec !== undefined && { cause_sec: s.cause_sec }), ...(s.drum && { drum: s.drum }) });
    for (const s of line.samples) {
      if (s.why === "overlap" && s.same_lane) {
        const other = r.lines.find((l) => l.id === s.with && l !== line), there = other?.samples.find((o) => Math.abs(o.time - s.time) < 0.002);
        // Each pair once, from the line that comes first.
        if (there && best.get(other) && best.get(other) <= LIMITS.scene && Math.min(line.end, other.end) - Math.max(line.start, other.start) >= OVERLAP_SEC && (line.start < other.start || (line.start === other.start && r.lines.indexOf(line) < r.lines.indexOf(other))) && s.change < LIMITS.both * most && there.change < LIMITS.both * best.get(other)) {
          found.handovers.push({ lines: [line.id, other.id], time: s.time, shares: [s.change / most, there.change / best.get(other)].map((v) => Number(v.toFixed(2))) });
        }
      }
      if (s.time < line.start + fade || s.time > line.end - fade) continue;
      // The next line of its lane may take its place before it is over.
      const replaced = r.lines.some((l) => l !== line && l.lane === line.lane && l.start > line.start && l.start <= s.time);
      if (!replaced && s.change < LIMITS.hidden * most * s.sung) found.hidden.push({ ...about(s), share: Number((s.change / most).toFixed(3)) });
      const edges = Object.entries(s.edges).filter(([, n]) => n >= LIMITS.edge).map(([edge]) => edge);
      if (edges.length && s.change >= LIMITS.hidden * most) found.clipped.push({ ...about(s), edges });
    }
    for (const w of faintWords(line.words)) found.lost_words.push({ line: line.id, word: w.word, time: w.time, share: Number(w.share.toFixed(3)) });
  }
  found.lost_words.sort((a, b) => a.time - b.time);
  const reasons = [found.hidden.length && "line_hidden", found.handovers.length && "both_lines_faint", found.clipped.length && "line_cut_off", found.lost_words.length && "word_hidden"].filter(Boolean);
  const stopped = [found.unclear.length && "scene_follows_letters", r.reason !== "all_looked_at" && r.reason].filter(Boolean);
  return { decision: reasons.length ? "warn" : stopped.length ? "incomplete" : "pass", reasons: reasons.length || stopped.length ? [...reasons, ...stopped] : ["every_line_in_sight"], ...found };
}

const cause = (s) => (s.why === "hit" ? `, just after the ${s.drum} at ${s.cause_sec.toFixed(2)} s` : s.why === "after_cut" ? `, just after the cut at ${s.cause_sec.toFixed(2)} s`
  : s.why === "before_cut" ? `, just before the cut at ${s.cause_sec.toFixed(2)} s` : s.why === "overlap" ? ", while another line is sung" : "");
const shown = (items, text) => `${items.slice(0, SHOWN).map(text).join("; ")}${items.length > SHOWN ? `; and ${items.length - SHOWN} more` : ""}`;
/** One entry for each line, with its times. */
const byLine = (items, text) => shown([...Map.groupBy(items, (s) => s.line)], ([line, all]) => `line ${line} at ${all.slice(0, 3).map(text).join(", ")}${all.length > 3 ? ` and ${all.length - 3} more times` : ""}`);

/** The lines to print for a verdict. */
export function lineSightLines(r, { decision, hidden, handovers, clipped, lost_words, unclear }) {
  if (decision === "skip") {
    return [`pass  2 lines in sight: skipped, ${{ only_reads_words: "the instrument only reads the words", uses_no_words: "the instrument uses no words" }[r.reason] ?? "the song has no lines"}`];
  }
  const out = [], warn = (text) => out.push(`WARN  2 lines in sight: ${text}`), at = (s) => `${s.time.toFixed(2)} s`;
  if (hidden.length) warn(`hidden, or far smaller or fainter than at their best, for part of their time — ${byLine(hidden, (s) => `${at(s)}${cause(s)}`)}`);
  if (handovers.length) warn(`two lines nearly gone at once as one hands over to the other — ${shown(handovers, (h) => `lines ${h.lines.join(" and ")} at ${h.time.toFixed(3)} s (${h.shares.map((v) => `${Math.round(v * 100)}%`).join(" and ")} of their best)`)}`);
  if (clipped.length) warn(`cut off by the edge of the picture — ${byLine(clipped, (s) => `${at(s)} (${s.edges.join(", ")}${cause(s)})`)}`);
  if (lost_words.length) warn(`words hidden, squashed or far smaller than the rest of their line — ${shown([...Map.groupBy(lost_words, (w) => w.line)], ([line, all]) => `line ${line}, word ${all.map((w) => `${w.word} at ${at(w)}`).join(", ")}`)}`);
  const other = r.words.other_labels ? `; single words of ${r.words.other_labels} line(s) not looked at, because their timed words differ from their text` : "";
  const samples = r.lines.reduce((n, l) => n + l.samples.length, 0), stopped = r.reason === "all_looked_at" ? ""
    : `; stopped early (${r.reason}${r.error ? `: ${r.error}` : ""}), ${r.lines.filter((l) => !l.samples.length).length} lines and ${r.words.untested} words not looked at`;
  out.push(`${decision === "pass" ? "pass" : "note"}  2 lines in sight: ${r.lines.length}${r.stand_in ? " made-up" : ""} line(s) at ${samples} moments and ${r.words.tested} words looked at${other}${unclear.length ? `; not judged, because the whole picture changes with the letters: line ${shown(unclear, (id) => id)}` : ""}${stopped}`);
  if (r.pictures.length) out.push(`note  2 lines in sight, cuts inside a line, see if they can be read: ${r.pictures.map((p) => `${p.time.toFixed(2)} s ${p.picture ?? `(picture failed: ${p.picture_error})`}`).join("; ")}`);
  return out;
}
