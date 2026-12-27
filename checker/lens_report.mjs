/** What the check prints about things that cross close to the lens, and about those that stay there or are the picture itself changing. */
import { hitsText, loudText, placeText } from "./flash_report.mjs";

const share = (coverage) => `${Math.round(coverage * 100)}% of frame`;
const pictureText = (item, sign = ",") => (item.picture ? `${sign} ${item.picture}` : item.picture_error ? `${sign} picture failed: ${item.picture_error}` : "");

/**
 * The lines to print for the lens test. Each brief close-up says where to look, also when it has no picture. How much of the
 * picture it covers is a separate number, because it can fill only part of that place. They come in the order of the report: the one in the
 * quietest music first, or that of the song when it has no loudness.
 */
export function lensLines(lens) {
  const lines = [];
  if (lens.decision === "insufficient_frames") {
    lines.push(`FAIL  lens crossing: insufficient frames scanned (${lens.frames_scanned}; ${lens.reason})`);
  } else if (lens.flashes.length) {
    const found = lens.flashes.map((f) => `${f.time_sec.toFixed(2)} s (${loudText(f)}${f.duration_sec.toFixed(2)} s, ${share(f.coverage)}, ${placeText(f.bbox)}; ${hitsText(f.hits)}${pictureText(f, ";")})`);
    lines.push(`WARN  lens crossing: ${lens.flashes.length} brief close-up(s) — ${found.join("; ")}`);
  } else {
    lines.push(`pass  lens crossing: none (${lens.frames_scanned} frames scanned at ${lens.sample_hz} Hz)`);
  }
  if (lens.picture_changes.length) {
    lines.push(`note  picture changes: ${lens.picture_changes.length} — first at ${lens.picture_changes[0].time_sec.toFixed(2)} s; not counted as close-ups, because the picture is a different one afterwards`);
  }
  if (lens.steady_foreground.length) {
    const found = lens.steady_foreground.map((s) => `${s.start_sec.toFixed(1)}-${s.end_sec.toFixed(1)} s (${share(s.coverage)}${pictureText(s)})`);
    lines.push(`note  steady foreground: ${lens.steady_foreground.length} persistent foreground object(s) — ${found.join("; ")}`);
  }
  return lines;
}
