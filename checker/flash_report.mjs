/** What the check prints about local flashing, and where the pictures of a report were saved. */

const DRUMS = ["kick", "snare", "hat", "tom"];
const percent = (from, to) => `${Math.round(from * 100)}-${Math.round(to * 100)}%`;

/** `bbox` holds left, top, right and bottom as shares of the picture, from its top left corner. */
export const placeText = ([left, top, right, bottom]) => `x ${percent(left, right)}, y ${percent(top, bottom)}`;

/** Only what was hit. That no drum was is worth saying, because it rules out every answer to a drum at once. */
export function hitsText(hits) {
  const found = Object.entries(hits).filter(([, count]) => count > 0), drums = found.some(([name]) => DRUMS.includes(name));
  if (!found.length) return "hits: none";
  return `hits: ${found.map(([name, count]) => `${name} ${count}`).join(", ")}${drums ? "" : ", no drums"}`;
}

/** How loud the music is at an event, for the start of its brackets. A song without a usable `loud` signal has neither number, and gets nothing. */
export const loudText = (e) => (!Number.isFinite(e.loud) || !Number.isFinite(e.louder_than) ? "" : `loud ${e.loud.toFixed(2)}, louder than ${Math.round(e.louder_than * 100)}% of the song; `);

/** The line to print for the flashing test. */
export function localFlashLine(flash) {
  if (flash.decision === "insufficient_frames") return `FAIL  local flashing: insufficient frames scanned (${flash.frames_scanned}; ${flash.reason})`;
  if (!flash.events.length) return `pass  local flashing: none (${flash.frames_scanned} frames scanned at ${flash.sample_hz} Hz)`;
  const places = flash.events.map((e) => `${e.start_sec.toFixed(1)}-${e.end_sec.toFixed(1)} s (${loudText(e)}${(e.area_frac * 100).toFixed(1)}% of frame, `
    + `${Math.round(e.window_area_frac * 100)}% of 400px window, ${e.rate_hz.toFixed(1)} flashes/s; ${placeText(e.bbox)}; ${hitsText(e.hits)}`
    + `${e.picture ? `; ${e.picture}` : e.picture_error ? `; picture failed: ${e.picture_error}` : ""})`);
  const { skipped } = flash.strips;
  return `WARN  local flashing: ${flash.events.length} place(s) over 3 flashes/s — ${places.join("; ")} (not a certified photosensitivity test`
    + `${skipped ? `; no pictures of the last ${skipped}` : ""})`;
}

/** Puts the saved path in place of each picture's name, and the folder in a report that has any. `saved`: name -> path. */
export function resolvePictures(report, items, saved, dir) {
  let any = false;
  for (const item of items) {
    if (!saved.has(item.picture)) continue;
    item.picture = saved.get(item.picture);
    any = true;
  }
  if (any) report.pictures_dir = dir;
}
