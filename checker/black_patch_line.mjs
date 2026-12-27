/** What `check.mjs` prints for the black patch test. See `headless/black_patch.js` for the test and `headless/black_patch_runs.js` for what is excused. */
import { hitsText } from "./flash_report.mjs";

const SHOWN = 8;
const percent = (share, digits = 1) => `${(share * 100).toFixed(digits)}%`;
const describe = (a) => `${a.time_sec.toFixed(3)} s (${a.kind === "invalid_pixels" ? `invalid pixels ${percent(a.invalid_pixel_frac, 2)}`
  : `${percent(a.near_black_share)} near-black vs ${percent(a.baseline_median)} median, +${percent(a.delta)}, ${percent(a.sudden_black_share)} dropped from lit`}; ${hitsText(a.hits)})`;
/** `total` counts every frame, `found` holds those that the report kept. */
const list = (found, total) => `${found.slice(0, SHOWN).map(describe).join("; ")}${total > Math.min(found.length, SHOWN) ? ` (+${total - Math.min(found.length, SHOWN)} more)` : ""}`;

/** The lines to print. Frames that fail and frames that only warn have one each. */
export function blackPatchLines(b) {
  if (b.decision === "insufficient_frames") return [`FAIL  black patch: insufficient consecutive frames scanned (${b.frames_scanned}; ${b.reason})`];
  if (b.decision === "clear") {
    const moments = b.moments_total > 0 ? `, ${b.moments_covered}/${b.moments_total} moments` : "";
    return [`pass  black patch: none (${b.frames_scanned} frames in ${b.bursts_scanned} consecutive ${b.sample_fps} fps bursts${moments}, max drop ${percent(b.max_sudden_black_share)})`];
  }
  const lines = [], { unexcused_frames: bad, excused_frames: meant } = b;
  if (bad) lines.push(`FAIL  black patch: ${bad} frame(s) with sudden black patch — ${list(b.anomalies.filter((a) => !a.excused), bad)}`);
  if (meant) lines.push(`WARN  black patch: ${meant} dark frame(s) between two drum hits — ${list(b.anomalies.filter((a) => a.excused), meant)}`
    + ". Fine if the hits turn the picture dark and back on purpose, but a shader that breaks on a hit looks the same: look at the frame");
  return lines;
}

/** Only these two let the check pass. */
export const blackPatchPassed = ({ decision }) => decision === "clear" || decision === "warn";
