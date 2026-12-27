/** What the numbers of the word-lanes test mean. See `headless/word_lanes.js` for how they are measured. */

/**
 * `visible`: the smallest change that counts as showing, the same as for the song's own lines. `decision`: "fail" when a line does not
 * show, with every such lane and time in `missing`, "pass", or "skip" for an instrument that does not draw the words.
 */
export function judgeWordLanes(w, { visible }) {
  if (!w.ran) return { decision: "skip", reasons: [w.reason], missing: [] };
  const { times, lanes, alone, together } = w;
  if (!times.length || alone.length !== times.length || together.length !== times.length * lanes.length
    || ![visible, ...alone.map((l) => l.change), ...together.map((l) => l.change)].every(Number.isFinite)) {
    throw new Error(`the word-lanes test has no usable numbers: ${JSON.stringify({ visible, times, alone, together })}`);
  }
  const hidden = (list, test) => list.filter((l) => l.change < visible).map((l) => ({ test, lane: l.lane, time: l.time, change: l.change }));
  const missing = [...hidden(alone, "alone"), ...hidden(together, "together")];
  const reasons = [...new Set(missing.map((m) => (m.test === "alone" ? "line_alone_missing" : "line_beside_others_missing")))];
  return { decision: missing.length ? "fail" : "pass", reasons: missing.length ? reasons : ["all_lanes_show"], missing };
}

/** The line to print for a verdict. */
export function wordLanesLine(w, { decision, missing }) {
  const label = `${decision === "fail" ? "FAIL" : "pass"}  2 word lanes`;
  if (!w.ran) return `${label}: skipped, the instrument ${w.reason === "only_reads_words" ? "only reads the words" : "uses no words"}`;
  const least = (list) => Number(Math.min(...list.map((l) => l.change)).toFixed(3)), at = (list) => list.map((t) => t.toFixed(1)).join(", ");
  const others = (lane) => w.lanes.filter((l) => l !== lane).join(" and ");
  const faults = [...Map.groupBy(missing, (m) => `lane ${m.lane} ${m.test === "alone" ? "alone" : `beside lanes ${others(m.lane)}`}`)]
    .map(([what, list]) => `${what} does not show at ${at(list.map((m) => m.time))} s`);
  return `${label}: ${faults.length ? `${faults.join("; ")}. ` : ""}made-up lines at ${at(w.times)} s; smallest change ${least(w.alone)} for lane ${w.alone[0].lane} alone, `
    + `${w.lanes.map((lane) => `${least(w.together.filter((l) => l.lane === lane))} for lane ${lane}`).join(", ")} when taken from lanes ${w.lanes.join(", ")} together`;
}
