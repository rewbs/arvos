/**
 * The flashing scan again, with busy made-up drums. Whether an instrument flashes depends on how fast the drums come and on which view is
 * on screen just then, and one song may never bring the two together. So a short run of kicks and snares takes the place of the song's own
 * at a few places spread over its views, and only those seconds are scanned. This only warns: no song has these drums.
 * `busy_drums_line.mjs` prints the answer.
 */
import { buildUnifiedScanSchedule, detectLocalFlashes } from "./flash.js";
import { attachFlashStrips } from "./flash_strip.js";

/**
 * Kick and snare in turn. The busiest second of six real songs held 8 to 15 of the two together, and up to 8 of one of them, so this is the
 * quiet end of what a song can bring. An instrument that answers only one of the two still gets four hits a second, just over the limit of
 * three flashes. Tried on the library: what flashes at 8 also flashes at 9 and 10, and those add single places that only just do.
 */
export const DRUMS = { hits_per_sec: 8, tracks: ["kick", "snare"], strength: 0.9 };
/** Seconds: how long each run lasts, and the shortest one that still says something about flashes per second. */
export const RUN_SEC = 3, SHORTEST_SEC = 1.5;
export const MOST_PLACES = 8, MOST_PICTURES = 8;

const timeOf = (hit) => (Array.isArray(hit) ? hit[0] : hit);
const seconds = (t) => Number(t.toFixed(4));
/** Outwards, so that a scan from and to the times in the report holds the whole place. */
const down = (t) => Math.floor(t * 100 + 1e-6) / 100, up = (t) => Math.ceil(t * 100 - 1e-6) / 100;

/**
 * Where to put the drums: `{ places: [{ from, to }, ...], drums, reason, starts }`, in playing order and never overlapping. The starts of the song's
 * `sections` and the instrument's `moments` (both in seconds) come first, because views change there, and then the check's `spots`. When there
 * are too many, those furthest from one another are taken. With a scan of a part of the song, only the places inside it, which are the same
 * ones the whole song has, so that a place found there can be scanned alone. If none lies inside, the part's own start is one.
 * `places` are scanned and `drums` hold the runs. A part of the song has the runs of the whole song too, because a picture may depend on every hit
 * before it, and must be the same when a place is scanned again. `starts`: how many sections and moments there were to choose from.
 */
export function planPlaces({ sections, moments, spots, length, from = 0, to = length }) {
  const named = [...sections, ...moments];
  if (length < SHORTEST_SEC) return { places: [], drums: [], reason: "song_too_short", starts: named.length };
  if (to - from < SHORTEST_SEC) return { places: [], drums: [], reason: "window_too_short", starts: named.length };
  const run = Math.min(RUN_SEC, length), starts = [];
  const away = (t) => Math.min(...starts.map((s) => Math.abs(s - t)));
  for (const group of [named, spots]) {
    const left = [...new Set(group.filter((t) => t >= 0 && t < length).map((t) => Math.min(seconds(t), length - run)))].sort((a, b) => a - b);
    while (starts.length < MOST_PLACES) {
      const furthest = left.reduce((best, t) => (best === null || away(t) > away(best) ? t : best), null);
      if (furthest === null || away(furthest) < run) break;
      starts.push(furthest);
    }
  }
  const places = starts.sort((a, b) => a - b).map((s) => ({ from: s, to: s + run })), inside = places.filter((p) => p.from >= from - 1e-6 && p.to <= to + 1e-6);
  if (inside.length) return { places: inside, drums: places, reason: inside.length < places.length ? "places_in_window" : "whole_song", starts: named.length };
  const own = [{ from, to: Math.min(from + RUN_SEC, to) }];
  return { places: own, drums: own, reason: "start_of_window", starts: named.length };
}

/** The song's tracks with the made-up run in each place instead of its own hits. `own`: name -> list. Only the `tracks` given are changed. */
export function withBusyDrums(own, places, tracks, perSec = DRUMS.hits_per_sec) {
  const step = 1 / perSec, apart = (t) => places.every((p) => t <= p.from - step || t >= p.to + step);
  const made = places.flatMap(({ from, to }) => Array.from({ length: Math.ceil((to - from) * perSec - 1e-6) }, (_, i) => ({ track: DRUMS.tracks[i % 2], time: seconds(from + i * step) })));
  return Object.fromEntries(tracks.map((track) => [track,
    [...(own[track] ?? []).filter((hit) => apart(timeOf(hit))), ...made.filter((m) => m.track === track).map((m) => [m.time, DRUMS.strength])]
      .sort((a, b) => timeOf(a) - timeOf(b))]));
}

/** Waits for a log no longer than this. Neither one that fails nor one that never answers may cost the report. */
const LOG_MS = 5_000;
export async function tell(log, event, fields, log_ms = LOG_MS) {
  let wait;
  try {
    const silent = new Promise((_, reject) => { wait = setTimeout(() => reject(new Error(`no answer in ${log_ms} ms`)), log_ms); });
    await Promise.race([log(event, fields), silent]);
  } catch (error) { console.warn(`[check] could not log ${event}, ${fields.decision}, ${fields.reason}: ${error?.message ?? error}`); } finally { clearTimeout(wait); }
}

/**
 * `song`: `{raw, bin, project}` with a resolved project. `start(song)` gives a running instrument in a sandbox of its own, so nothing here can
 * change another test. `shoot(host, time, size)` answers with the bytes of a picture. `own`: the hits the instrument was given, and
 * `own_events` the flashing the ordinary scan found with them. `left_ms`: time for all of it, also when the instrument hangs in the middle of a
 * place. `decision`: "warn" when a place flashes, "incomplete" when not every place was looked at and none flashed, "clear" or "skip".
 */
export async function testBusyDrums({ song, manifest, start, shoot, size, sections, moments, spots, from, to, own, own_events = [], lensHz, flashHz, save, log = () => {}, left_ms, log_ms = LOG_MS }) {
  const tracks = DRUMS.tracks.filter((name) => manifest.needs?.hits?.includes(name));
  const planned = tracks.length ? planPlaces({ sections, moments, spots, length: song.raw.duration_sec, from, to }) : { places: [], drums: [], reason: "no_kick_or_snare_declared", starts: 0 };
  const report = { decision: "skip", reason: planned.reason, certified_photosensitivity_test: false, pattern: { ...DRUMS, tracks }, places_from: planned.reason, starts: planned.starts, planned: planned.places.length, places: [], pictures: { saved: 0, failed: 0, skipped: 0 } };
  const answer = async () => {
    const { places, ...told } = report;
    await tell(log, "busy_drums", { ...told, scanned: places.length, flashing: places.filter((p) => p.events.length).map((p) => p.from_sec) }, log_ms);
    return report;
  };
  if (!planned.places.length) return answer();

  const hits = { ...own, ...withBusyDrums(own, planned.drums, tracks) };
  let host, timer, over = false;
  /** Gives why it stopped before the last place, or null. Once the time is over, whatever still arrives is dropped. */
  const work = async () => {
    const fresh = await start({ ...song, project: { ...song.project, hits: { ...song.project.hits, ...Object.fromEntries(tracks.map((t) => [t, hits[t]])) } } });
    if (over) { fresh.stop(); return null; }
    host = fresh;
    for (const place of planned.places) {
      const schedule = buildUnifiedScanSchedule(place.from, place.to, lensHz, flashHz), frames = [];
      for (const time of schedule.times) {
        frames.push({ time, pixels: await shoot(host, time, size) });
        if (over) return null;
      }
      const found = detectLocalFlashes(frames, { ...size, sampleHz: schedule.effFlashHz });
      const before = report.pictures.saved + report.pictures.failed;
      await attachFlashStrips(found, frames, size, { hits, maxStrips: MOST_PICTURES - before, save: (_, i, time, picture) => save("busy_drums", before + i, time, picture) });
      if (over) return null;
      for (const kind of ["saved", "failed", "skipped"]) report.pictures[kind] += found.strips[kind];
      const events = found.events.map((e) => ({ ...e, own_hits_too: own_events.some((o) => o.start_sec <= e.end_sec && o.end_sec >= e.start_sec) }));
      report.places.push({ from_sec: down(place.from), to_sec: up(place.to), decision: found.decision, reason: found.reason, frames_scanned: found.frames_scanned, max_rate_hz: found.max_rate_hz, events });
      await tell(log, "busy_drums_place", { ...report.places.at(-1), events: events.map(({ start_sec, end_sec, rate_hz, area_frac, own_hits_too, hits: inside, picture_error }) => ({ start_sec, end_sec, rate_hz, area_frac, own_hits_too, hits: inside, picture_error })) }, log_ms);
      if (over) return null;
    }
    if (host.failed) throw new Error(host.failed);
    return null;
  };
  let stopped = "time_ran_out";
  if (left_ms > 0) {
    const deadline = new Promise((resolve) => { timer = setTimeout(() => { over = true; resolve("time_ran_out"); }, left_ms); });
    try { stopped = await Promise.race([work(), deadline]); } catch (error) {
      // The other tests have already shown that the instrument draws this song. Losing them over drums that no song has would be worse than a warning.
      stopped = "instrument_failed";
      report.error = String(error?.message ?? error);
      console.warn(`[busy-drums] stopped after ${report.places.length} of ${report.planned} places: ${report.error}`);
    } finally {
      clearTimeout(timer);
      host?.stop();
    }
  }
  // The clock may run out while the last place is being logged. Then nothing is missing.
  if (stopped === "time_ran_out" && report.places.length === report.planned) stopped = null;

  const flashing = report.places.filter((p) => p.events.length).length;
  report.decision = flashing ? "warn" : stopped ? "incomplete" : "clear";
  report.reason = stopped ?? (flashing ? `flashing_places_${flashing}` : "all_places_steady");
  return answer();
}
