/** The scan for flashing and close-ups. The whole check and `check.mjs --only scan` both call it, so they print the same about the same part of a song. */
import { addMusic } from "./event_music.js";
import { buildUnifiedScanSchedule, detectLocalFlashes } from "./flash.js";
import { attachFlashStrips } from "./flash_strip.js";
import { compareHitsWithRest } from "./hits_against_rest.js";
import { attachLensPictures, detectLensCrossings } from "./lens.js";
import { rankByLoudness } from "./loudness.js";
import { stepChanges } from "./motion_blur.js";
import { findStillPlaces } from "./still_places.js";
import { findSuddenChanges } from "./sudden_changes.js";

const LENS_PICTURE = { width: 640, height: 360, capture: true };
const MAX_FLASH_PICTURES = 8, QUIET_FLASH_PICTURES = 4, MAX_STEADY_PICTURES = 4, MAX_FLASH_STRIPS = 8;
const round = (x) => Number(x.toFixed(2));
/** How `rankByLoudness` left the list, for the log: by loudness only where that of any event is known. */
const orderOf = (events) => (events.some((e) => Number.isFinite(e.loud)) ? "quietest_first" : "song");

/**
 * Draws the song from `from` to `to` once at ~20 Hz to detect both coherent local flashing (> 3 flashes/s) and brief objects
 * crossing close to the lens (subsampled at ~10 Hz). Draws nothing outside that window. Without `from` and `to`, the whole song.
 * `shoot(time, size)` answers with the bytes of a picture. `mode` is only for the log: `scan_only` or `whole_check`.
 * `loudness`: from `songLoudness`, or null. `moments`: `{id, time_sec}`, to name one where a sudden change is.
 * `frames` are the pictures it drew at `size`, for the test of motion blur.
 */
export async function scanSong({ shoot, size, length, from, to, lensHz, flashHz, hits, loudness = null, moments = [], save, log, mode }) {
  const rawFrom = Number.isFinite(from) ? from : 0;
  const rawTo = Number.isFinite(to) ? to : length;
  if (rawFrom < 0 || rawTo <= rawFrom || rawFrom >= length) {
    throw new Error(`invalid lens scan range [${rawFrom}, ${rawTo}] for song of ${length.toFixed(2)} s`);
  }
  const scanFrom = Math.max(0, rawFrom);
  const scanTo = Math.min(length, rawTo);
  const schedule = buildUnifiedScanSchedule(scanFrom, scanTo, lensHz, flashHz);
  const frames = [];
  for (const t of schedule.times) frames.push({ time: t, pixels: await shoot(t, size) });

  const local_flash = detectLocalFlashes(frames, { ...size, sampleHz: schedule.effFlashHz });
  local_flash.from_sec = round(scanFrom);
  local_flash.to_sec = round(scanTo);
  rankByLoudness(local_flash.events, loudness);
  await attachFlashStrips(local_flash, frames, size, { hits, save, maxStrips: MAX_FLASH_STRIPS });
  await log("local_flash_strips", { ...local_flash.strips, order: orderOf(local_flash.events), events: local_flash.events.map(({ start_sec, loud, louder_than, loudness_reason, hits: inside, picture_error }) => ({ start_sec, loud, louder_than, loudness_reason, hits: inside, picture_error })) });

  const lensFrames = schedule.stride > 1
    ? frames.filter((_, i) => i % schedule.stride === schedule.lensOffsetIndex)
    : frames;
  const lens = detectLensCrossings(lensFrames, size);
  // The quietest first, like the flashing places: something that rushes past in loud music is often meant.
  rankByLoudness(addMusic(lens.flashes, { hits, loudness }), loudness);
  // The report rounds its times, which may lead past the end of the window. The picture is drawn at the time that was scanned.
  const scanned = (t) => lensFrames.reduce((best, { time }) => (Math.abs(time - t) < Math.abs(best - t) ? time : best), lensFrames[0].time);
  const saveLensPicture = async (kind, idx, t) => save(kind, idx, t, { ...LENS_PICTURE, pixels: await shoot(scanned(t), LENS_PICTURE) });
  await attachLensPictures(lens, saveLensPicture, { maxFlashes: MAX_FLASH_PICTURES, quietest: QUIET_FLASH_PICTURES, maxSteady: MAX_STEADY_PICTURES });
  lens.sample_hz = schedule.effLensHz;
  lens.from_sec = round(scanFrom);
  lens.to_sec = round(scanTo);
  const classed = (events) => events.map(({ time_sec, before_after_ratio, class_reason }) => ({ time_sec, before_after_ratio, class_reason }));
  await log("lens_crossings", { decision: lens.decision, reason: lens.reason, order: orderOf(lens.flashes), max_before_after_ratio: lens.max_before_after_ratio,
    flashes: classed(lens.flashes).map((e, i) => { const { loud, louder_than, loudness_reason, hits: near, picture_reason } = lens.flashes[i]; return { ...e, loud, louder_than, loudness_reason, hits: near, picture_reason }; }),
    picture_changes: classed(lens.picture_changes) });

  const sudden_changes = findSuddenChanges(stepChanges(frames, size), { hits, moments });
  await log("sudden_changes", sudden_changes);
  const hits_against_rest = compareHitsWithRest(frames, hits);
  await log("hits_against_rest", hits_against_rest);
  const still_places = findStillPlaces(frames, size, { hits, loudness });
  await log("still_places", still_places);

  const scan = { mode, window: scanFrom > 0 || scanTo < length ? "part" : "whole_song", from_sec: round(scanFrom), to_sec: round(scanTo), duration_sec: round(length),
    frames_drawn: frames.length, lens_frames: lensFrames.length };
  await log("instrument_scan", { ...scan, lens_decision: lens.decision, lens_reason: lens.reason, local_flash_decision: local_flash.decision, local_flash_reason: local_flash.reason });
  return { scan, lens, local_flash, sudden_changes, hits_against_rest, still_places, frames, from: scanFrom, to: scanTo };
}
