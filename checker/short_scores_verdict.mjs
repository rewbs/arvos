/** What the answers of the short-scores test mean. See `headless/short_scores.js` for how they are found. */
import { PICTURES, SHORT_SEC } from "./headless/short_scores.js";

/** `decision`: "fail" when a length could not be created or drawn, with those lengths in `failed`, "pass", or "skip" for a song that is this short itself. */
export function judgeShortScores(s) {
  const told = [...s.runs.map((r) => r.length_sec), ...s.untested, ...s.not_shorter];
  if (told.length !== SHORT_SEC.length || !SHORT_SEC.every((l) => told.includes(l))) throw new Error(`the short-scores test must account for ${SHORT_SEC.join(", ")} s, not ${told.join(", ")}`);
  if (s.ran === false && s.reason === "song_is_no_longer" && s.not_shorter.length === SHORT_SEC.length) return { decision: "skip", reasons: [s.reason], failed: [] };
  if (s.ran !== true || !s.runs.length) throw new Error("the short-scores test tried no length");
  if (s.runs.some((r) => r.decision === "drawn" && r.drawn !== PICTURES)) throw new Error("the short-scores test has a length without all of its pictures");
  const failed = s.runs.filter((r) => r.decision !== "drawn");
  if (!failed.length && s.untested.length) throw new Error(`the short-scores test left out ${s.untested.join(" and ")} s without a reason`);
  return { decision: failed.length ? "fail" : "pass", failed: failed.map((r) => r.length_sec),
    reasons: failed.length ? [...new Set(failed.map((r) => `${r.stage}_failed`))] : ["all_lengths_drawn"] };
}

const MOST = 200;
const brief = (error) => { const [line] = error.split(/\r?\n/); return line.length > MOST ? `${line.slice(0, MOST)}...` : line; };

/** The line to print for a verdict. */
export function shortScoresLine(s, { decision }) {
  const label = `${decision === "fail" ? "FAIL" : "pass"}  4 short scores`;
  if (!s.ran) return `${label}: skipped, the song itself is no longer than ${Math.min(...s.not_shorter)} s`;
  const drawn = s.runs.filter((r) => r.decision === "drawn").map((r) => r.length_sec);
  const parts = s.runs.filter((r) => r.decision !== "drawn").map((r) =>
    `with the song cut to ${r.length_sec} s, ${r.stage === "create" ? "it could not be created" : `the picture at ${r.time.toFixed(2)} s could not be drawn`} (${brief(r.error)})`);
  if (drawn.length) parts.push(`first, middle and last picture drawn with the song cut to ${drawn.join(", ")} s`);
  if (s.untested.length) parts.push(`${s.untested.join(", ")} s not tried after it hung`);
  return `${label}: ${parts.join("; ")}`;
}
