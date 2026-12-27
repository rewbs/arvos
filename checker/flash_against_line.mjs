/** What the check prints about flashing that another version does not have. See `headless/flash_against.js`. */
import { hitsText, loudText } from "./flash_report.mjs";

const SHOWN = 8;
const WHY = { time_ran_out: "the time ran out", too_few_frames: "too few pictures were scanned", other_version_failed: "the other version failed" };
const brief = (error) => (error ? `: ${error.split(/\r?\n/)[0].slice(0, 200)}` : "");
const flashes = ({ area_frac, rate_hz }) => (area_frac > 0 ? `${(area_frac * 100).toFixed(1)}% of frame, ${rate_hz.toFixed(1)} flashes/s` : `nothing over 3 flashes/s, at most ${rate_hz.toFixed(1)}`);

/** One line. A comparison that did not reach the end begins with WARN and says why. None changes the verdict. */
export function flashAgainstLine({ decision, reason, error, from_sec, to_sec, compared_to_sec, difference, limits, places, less }) {
  if (decision === "skipped") return `WARN  against: flashing not compared, ${WHY[reason]}${brief(error)}`;
  const partial = decision === "partial", rest = partial ? `; the rest, ${compared_to_sec.toFixed(1)}-${to_sec.toFixed(1)} s, was not compared` : "";
  const part = partial ? `only ${from_sec.toFixed(1)}-${compared_to_sec.toFixed(1)} s compared, because ${WHY[reason]}${brief(error)}; there, ` : "";
  const found = places.slice(0, SHOWN).map((p) => `${p.start_sec.toFixed(1)}-${p.end_sec.toFixed(1)} s (${flashes(p.before)} -> ${flashes(p.now)}; ${loudText(p)}${hitsText(p.hits)})`);
  const more = places.length > SHOWN ? `; and ${places.length - SHOWN} with a smaller increase` : "", fewer = less ? `; less flashing at ${less} place(s)` : "";
  const says = places.length ? `more flashing than in the other version at ${places.length} place(s) — ${found.join("; ")}${more}${fewer}`
    : less || partial ? `no more flashing than in the other version${fewer}`
    : difference === "small" ? `no clear difference in flashing from the other version, nowhere ${Math.round(limits.area * 100)}% of the frame or ${limits.rate} flashes/s more or less` : "no difference in flashing from the other version";
  return `${partial ? "WARN" : "note"}  against: ${part}${says}${rest}`;
}
