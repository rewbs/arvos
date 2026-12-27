/** The line `check.mjs --vary <signal>` prints. See `headless/quiet_loud.js` for the pictures. It is a note, and never a verdict. */
import { LEVELS } from "./headless/quiet_loud.js";

const SKIPPED = {
  signal_not_in_score: (r) => `this song has no signal "${r.signal}"`,
  signal_not_declared: (r) => `the instrument does not list "${r.signal}" in needs.signals`,
  out_of_time: () => "the check ran out of time",
};
const FAILED = {
  create_failed: "the instrument could not be created",
  draw_failed: "a picture could not be drawn",
  picture_failed: "the sheet could not be saved",
  page_lost: "the browser was lost before the sheet was done",
};
const short = (text) => { const line = text.replace(/\s+/g, " "); return line.length > 160 ? `${line.slice(0, 160)}...` : line; };

/** The report of a check whose browser crashed, hung or gave an error after all tests were done, while it drew the pairs. */
export const withoutPairs = (tested, signal, error) => ({ ...tested,
  quiet_loud: { signal, levels: Object.fromEntries(LEVELS), times: [], decision: "failed", reason: "page_lost", error: String(error?.message ?? error) } });

export function quietLoudLine(r) {
  const start = "note  quiet and loud: ";
  if (r.decision === "skipped") return `${start}skipped, ${SKIPPED[r.reason](r)}`;
  const held = `with "${r.signal}" held at ${r.levels.quiet} and at ${r.levels.loud}`;
  if (r.decision === "failed") return `${start}${held}, ${FAILED[r.reason]} (${short(r.error)})`;
  const seen = r.reason === "pairs_look_the_same" ? "no pair looks different, so the level of this signal alone moves nothing at these times"
    : "look whether the subject changes in each pair, or only its colours";
  return `${start}${held}, one above the other at ${r.times.map((t) => t.toFixed(2)).join(", ")} s: ${seen}; ${r.picture}`;
}
