/**
 * Where one line of the song hands over to the next, for an instrument that draws the words. The words test looks at 20%, 50% and
 * 80% of each line, so it misses what happens at the ends. This only reads the times: it draws nothing, judges nothing, and never
 * repeats what a line says.
 */

const OVERLAP_MS = 150, LAST_WORD_MS = 200, GAP_MS = 300;
/** How far outside an overlap to look. More than a frame, so that no still lands inside after rounding. */
const BESIDE_MS = 50;
/** What `render.mjs` draws unless told otherwise. It refuses the whole list if a time, or the frame nearest to it, lies past the end of the song. */
const FPS = 60;
const SHOWN = 8;
const ms = (sec) => Math.round(sec * 1000), sec = (t) => t / 1000;
/** Word times that were only worked out are no whole milliseconds. Near a limit, rounding them first would lose one. */
const exactMs = (s) => Math.round(s * 1e6) / 1000;

/** Stretches without any line, between the first one and the last, over all lanes. */
function silences(lines) {
  const gaps = [];
  let until = null;
  for (const { start, end } of lines) {
    if (until !== null && start > until) gaps.push({ start_sec: sec(until), end_sec: sec(start), ms: start - until });
    until = Math.max(until ?? end, end);
  }
  return gaps;
}

/**
 * Takes what `headless/line_times.js` gives.
 *
 * `decision`: "note" when there is something to look at, "pass", or "skip". It never fails a check. `overlaps`: two lines on one lane
 * for 150 ms or less. `late_words`: a line's last word starts after the next line on its lane does, or less than 0.2 s before.
 * `shortest_gap`: between lines on any lane, however long. `times`: all worth a still, as is each `*_sec` that says where to look.
 */
export function judgeLyricTransitions({ use, lines, duration_sec }) {
  const empty = { lines: 0, overlaps: [], longer_overlaps: 0, late_words: [], brief_gaps: 0, shortest_gap: null, times: [] };
  if (use !== "draws") return { decision: "skip", reasons: [use === "reads" ? "only_reads_words" : "uses_no_words"], ...empty };
  const length = Math.floor(exactMs(duration_sec));
  const heard = lines.map((l) => ({ lane: l.lane, start: ms(l.start), end: Math.min(length, ms(l.end)), last: exactMs(l.last.start), lastEnd: exactMs(l.last.end) }))
    .filter((l) => l.start < length).sort((a, b) => a.start - b.start);
  if (!heard.length) return { decision: "skip", reasons: ["no_lines_in_the_song"], ...empty };
  const inSong = (t) => (sec(t) <= duration_sec && Math.round(sec(t) * FPS) <= duration_sec * FPS ? sec(t) : null);

  const overlaps = [], late_words = [];
  let longer_overlaps = 0;
  for (const [i, a] of heard.entries()) {
    const later = heard.slice(i + 1).filter((b) => b.lane === a.lane);
    for (const b of later) {
      const start = b.start, end = Math.min(a.end, b.end);
      if (end <= start) continue;
      if (end - start > OVERLAP_MS) { longer_overlaps++; continue; }
      overlaps.push({ lane: a.lane, start_sec: sec(start), end_sec: sec(end), ms: end - start,
        before_sec: start > 0 ? inSong(Math.max(0, start - BESIDE_MS)) : null, inside_sec: inSong((start + end) / 2), after_sec: inSong(end + BESIDE_MS) });
    }
    const last = a.last, next = later[0]?.start;
    if (next !== undefined && last < length && next - last < LAST_WORD_MS) {
      late_words.push({ lane: a.lane, word_sec: sec(Math.round(last)), next_line_sec: sec(next), ms_before_next: exactMs(sec(next - last)),
        inside_sec: inSong(Math.round((last + Math.max(last, Math.min(a.lastEnd, a.end))) / 2)) });
    }
  }
  const gaps = silences(heard), brief = gaps.filter((g) => g.ms <= GAP_MS);
  const least = gaps.reduce((a, b) => (a && a.ms <= b.ms ? a : b), null);
  const shortest_gap = least && { ...least, inside_sec: inSong((ms(least.start_sec) + ms(least.end_sec)) / 2) };

  const looks = [...overlaps.flatMap((o) => [o.before_sec, o.inside_sec, o.after_sec]), ...late_words.map((w) => w.inside_sec), ...(brief.length ? [shortest_gap.inside_sec] : [])];
  const times = [...new Set(looks.filter((t) => t !== null))].sort((a, b) => a - b);
  const reasons = [overlaps.length && "brief_overlaps", late_words.length && "late_last_words", brief.length && "brief_gaps"].filter(Boolean);
  return { decision: reasons.length ? "note" : "pass", reasons: reasons.length ? reasons : ["no_brief_transitions"],
    lines: heard.length, overlaps, longer_overlaps, late_words, brief_gaps: brief.length, shortest_gap, times };
}

const shown = (items, text) => `${items.slice(0, SHOWN).map(text).join(", ")}${items.length > SHOWN ? ` and ${items.length - SHOWN} more` : ""}`;

/** The lines to print for a verdict. The last one can be pasted behind `render.mjs <song folder> stills/`. */
export function lyricTransitionLines({ decision, reasons, lines, overlaps, late_words, brief_gaps, shortest_gap, times }) {
  if (decision === "skip") {
    return [`pass  lyric transitions: skipped, ${{ only_reads_words: "the instrument only reads the words", uses_no_words: "the instrument uses no words" }[reasons[0]] ?? "the song has no lines"}`];
  }
  if (decision === "pass") return [`pass  lyric transitions: nothing brief between ${lines} line(s)`];
  const found = [];
  if (overlaps.length) found.push(`${overlaps.length} overlap(s) of ${OVERLAP_MS} ms or less on one lane (${shown(overlaps, (o) => `lane ${o.lane} at ${o.start_sec.toFixed(3)}-${o.end_sec.toFixed(3)} s`)})`);
  if (late_words.length) {
    found.push(`${late_words.length} last word(s) that start after the next line on their lane or less than ${LAST_WORD_MS} ms before it (${shown(late_words, (w) => `lane ${w.lane} at ${w.word_sec.toFixed(3)} s`)})`);
  }
  if (brief_gaps) found.push(`${brief_gaps} gap(s) of ${GAP_MS} ms or less without any line, the shortest ${shortest_gap.ms} ms at ${shortest_gap.start_sec.toFixed(3)} s`);
  return [`note  lyric transitions: ${found.join("; ")}`, ...(times.length ? [`note  lyric transitions, worth a look: --times ${times.join(",")}`] : [])];
}
