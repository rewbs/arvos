/** The line `check.mjs` prints for the motion blur test. See `headless/motion_blur.js` for the test and its verdict. */
import { placeText } from "./flash_report.mjs";

/** A pause longer than this between two hits explains nothing. */
const SHOWN = 6, SOON_SEC = 0.25;
const cause = ({ hit }) => (hit ? `, on a ${hit.drum}${hit.gap_sec !== null && hit.gap_sec < SOON_SEC ? ` ${Math.round(hit.gap_sec * 1000)} ms after the one before` : ""}` : "");
const describe = (e) => `${e.frame_sec.toFixed(3)} s (jump at ${e.jump_sec.toFixed(4)} s${cause(e)}, ${Math.round(e.area_frac * 100)}% of frame, ${placeText(e.bbox)}`
  + `${e.in_film ? "" : "; no 60 fps frame of this song falls there, but one can after an edit"}`
  + `${e.picture ? `; ${e.picture}` : e.picture_error ? `; picture failed: ${e.picture_error}` : ""})`;

/** The line to print for a verdict. */
export function motionBlurLine(m, { decision }) {
  const label = `${decision === "warn" ? "WARN" : "pass"}  motion blur: `, parts = [];
  if (m.events.length) {
    const more = m.events.length - SHOWN;
    parts.push(`${m.events.length} place(s) where a frame of ${m.samples} instants shows two pictures at once — ${m.events.slice(0, SHOWN).map(describe).join("; ")}`
      + `${more > 0 ? `; and ${more} weaker` : ""}. Fine for an impact that is meant to be instant, a mistake at a cut or for a figure`);
  } else parts.push(`no frame of ${m.samples} instants shows two pictures at once`);
  if (m.held) parts.push(`${m.held} jump(s) kept out of the blend`);
  parts.push(`${m.tested} places tested`);
  if (m.untested_reason) parts.push(`${m.untested} not tested${m.ends_scanned ? "" : ", nor the ends of the song"} (${m.untested_reason})`);
  return label + parts.join("; ");
}
