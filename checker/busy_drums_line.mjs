/** What the check prints about the flashing scan with made-up drums. See `headless/busy_drums.js` for how it is done. */
import { hitsText, placeText } from "./flash_report.mjs";

const SKIPPED = {
  no_kick_or_snare_declared: "the instrument asks for neither kicks nor snares",
  song_too_short: "the song is too short",
  window_too_short: "the part to scan is too short",
};
const brief = (error) => error.split(/\r?\n/)[0].slice(0, 200);

/** One line. It never begins with FAIL, because no song has these drums. */
export function busyDrumsLine({ decision, reason, pattern, planned, places, pictures, error }) {
  if (decision === "skip") return `pass  busy drums: skipped, ${SKIPPED[reason]}`;
  const flashing = places.filter((p) => p.events.length), all = places.length === planned;
  const drums = `${pattern.hits_per_sec} made-up kicks and snares a second${pattern.tracks.length < 2 ? `, of which the instrument hears the ${pattern.tracks[0]}s` : ""}`;
  const stopped = reason === "time_ran_out" ? places.length ? "there was no time for the rest" : "there was no time left" : reason === "instrument_failed" ? `then the instrument failed with them: ${brief(error)}` : "";
  const looked = all ? `${planned}` : `the first ${places.length} of ${planned}`;
  if (!flashing.length) return `${stopped ? "WARN" : "pass"}  busy drums: ${places.length || !stopped ? `none of ${looked} places flashes with ${drums}` : `none of ${planned} places scanned`}${stopped ? `; ${stopped}` : ""}`;
  const found = flashing.map((p) => `at --from ${p.from_sec} --to ${p.to_sec}: ${p.events.map((e) => `${e.start_sec.toFixed(1)}-${e.end_sec.toFixed(1)} s (${(e.area_frac * 100).toFixed(1)}% of frame, ${e.rate_hz.toFixed(1)} flashes/s; `
    + `${placeText(e.bbox)}; ${hitsText(e.hits)}${e.own_hits_too ? "; flashes with the song's own hits too" : ""}${e.picture ? `; ${e.picture}` : e.picture_error ? `; picture failed: ${e.picture_error}` : ""})`).join(", ")}`);
  return `WARN  busy drums: ${flashing.length} of ${looked} places flash with ${drums} — ${found.join("; ")}`
    + `${pictures.skipped ? ` (no pictures of the last ${pictures.skipped})` : ""}${stopped ? `; ${stopped}` : ""}`;
}
