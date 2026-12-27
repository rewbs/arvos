/**
 * Where an instrument flashes more than another version of it, over the same seconds of the same song. Both are measured by the
 * detector of the flashing test, one second at a time, because places of one version may be one long place in the other. It only informs.
 * `flash_against_line.mjs` prints it.
 */
import { addMusic } from "./event_music.js";
import { detectLocalFlashes } from "./flash.js";

/**
 * `area`: how much more of the frame must flash above the limit of 3 a second. `rate`: or, where both are above it, how many more flashes a second.
 * `near_sec`: a flash that only moved this far is not new. `merge_sec`: seconds this close are one place, as in the flashing test.
 */
export const MORE = { area: 0.02, rate: 2, near_sec: 0.5, merge_sec: 0.5 };
/** The least of a scan that was cut short that can be compared: one second to count the flashes, and as much again. */
const LEAST_SEC = 2;
/** How many times the time that this version took to analyse is kept for the other one. */
const ANALYSIS_ROOM = 1.5;
const seconds = (v) => Number(v.toFixed(2)), share = (v) => Number(v.toFixed(4));
const EXACT = 1e-6;

/** Every one-second window of a scan, in order. */
export function flashWindows(frames, { width, height, sampleHz }) {
  const windows = [], found = detectLocalFlashes(frames, { width, height, sampleHz, onWindow: (w) => windows.push(w) });
  return { windows, decision: found.decision, reason: found.reason };
}

/** The most that any of `windows` has. */
const most = (windows) => ({ area_frac: Math.max(0, ...windows.map((w) => w.area_frac)), rate_hz: Math.max(0, ...windows.map((w) => w.rate_hz)) });

/** `near(time)` for times that only grow: the windows that begin within `near_sec` of it. */
function nearby(windows) {
  let first = 0, last = 0;
  return (time) => {
    while (first < windows.length && windows[first].from_sec < time - MORE.near_sec - EXACT) first++;
    while (last < windows.length && windows[last].from_sec <= time + MORE.near_sec + EXACT) last++;
    return windows.slice(first, last);
  };
}

/** How much more a window flashes than `then`, the most of the other version near it. 1 is just enough to name, so that both kinds compare, and less gives 0. */
function increase(window, then) {
  const by_area = (window.area_frac - then.area_frac) / MORE.area, by_rate = then.area_frac > 0 ? (window.rate_hz - then.rate_hz) / MORE.rate : 0, size = Math.max(by_area, by_rate);
  return size >= 1 - EXACT ? size : 0;
}

const stronger = (a, b) => a.size > b.size || (a.size === b.size && a.now.rate_hz > b.now.rate_hz);

/** Places where `after` flashes more than `before`, the largest increase first. Each has the values that make up its largest increase. */
export function placesWithMore(after, before) {
  const places = [], others = nearby(before);
  for (const window of after) {
    const now = window, then = most(others(window.from_sec)), size = window.area_frac && increase(window, then);
    if (!size) continue;
    const place = places.at(-1), values = { size, time_sec: window.from_sec, now, then };
    if (!place || window.flash_from_sec > place.end_sec + MORE.merge_sec) { places.push({ start_sec: window.flash_from_sec, end_sec: window.flash_to_sec, ...values }); continue; }
    place.start_sec = Math.min(place.start_sec, window.flash_from_sec);
    place.end_sec = Math.max(place.end_sec, window.flash_to_sec);
    if (stronger(values, place)) Object.assign(place, values);
    // A later window can hold another part of the picture that began to flash sooner, and so reach back to the place before.
    while (places.length > 1 && places.at(-1).start_sec <= places.at(-2).end_sec + MORE.merge_sec) {
      const last = places.pop(), { size: least, time_sec, now: its, then: old } = last, into = places.at(-1);
      into.start_sec = Math.min(into.start_sec, last.start_sec);
      into.end_sec = Math.max(into.end_sec, last.end_sec);
      if (stronger(last, into)) Object.assign(into, { size: least, time_sec, now: its, then: old });
    }
  }
  const told = ({ area_frac, rate_hz }) => ({ area_frac: share(area_frac), rate_hz: seconds(rate_hz) });
  return places.sort((a, b) => b.size - a.size || a.start_sec - b.start_sec)
    .map(({ start_sec, end_sec, time_sec, now, then }) => ({ start_sec: seconds(start_sec), end_sec: seconds(end_sec), time_sec: seconds(time_sec), now: told(now), before: told(then) }));
}

/**
 * Draws the other version at the times of `frames`, which the scan drew of this one, and compares the two. `start()` gives it in a sandbox of
 * its own, and `shoot(host, time, size)` answers with the bytes of a picture. `loudness` and `hits`: as for the scan.
 *
 * `decision`: "compared", "partial" when only the seconds from `from_sec` to `compared_to_sec` were, or "skipped". The reason of the last two
 * says why, so that a comparison that did not run cannot be read as one without a difference. It never throws, and ends after `left_ms`, also when
 * the other version hangs. `difference`: "flashes_more", "flashes_less", "small" when there is one, but too little to name, or "none". Without an
 * increase, a comparison that did not reach the end is "unfinished".
 */
export async function compareFlashing({ frames, size, sampleHz, start, shoot, hits, loudness = null, left_ms }) {
  const end = performance.now() + left_ms, other = [], ends = frames.at(-1)?.time ?? 0, report = { limits: MORE, from_sec: seconds(frames[0]?.time ?? 0), to_sec: seconds(ends) };
  const skipped = (reason, error) => ({ decision: "skipped", reason, ...report, frames_compared: 0, places: [], less: 0, ...(error && { error }) });
  if (!(left_ms > 0)) return skipped("time_ran_out");
  const began = performance.now(), own = flashWindows(frames, { ...size, sampleHz });
  if (!own.windows.length) return skipped("too_few_frames");
  // The other version takes as long to analyse as this one did, and that has to fit in as well.
  const draw_ms = end - performance.now() - ANALYSIS_ROOM * (performance.now() - began);
  if (draw_ms <= 0) return skipped("time_ran_out");
  let host, timer, over = false, error;
  const work = async () => {
    const fresh = await start();
    if (over) { fresh.stop(); return null; }
    host = fresh;
    for (const { time } of frames) {
      const pixels = await shoot(host, time, size);
      if (over) return null;
      if (host.failed) throw new Error(host.failed);
      other.push({ time, pixels });
    }
    return null;
  };
  let stopped;
  const deadline = new Promise((resolve) => { timer = setTimeout(() => { over = true; resolve("time_ran_out"); }, draw_ms); });
  try { stopped = await Promise.race([work(), deadline]); } catch (caught) {
    stopped = "other_version_failed";
    error = String(caught?.message ?? caught);
    console.warn(`[check] the other version stopped after ${other.length} of ${frames.length} pictures: ${error}`);
  } finally {
    over = true;
    clearTimeout(timer);
    host?.stop();
  }
  const reached = other.at(-1)?.time ?? 0;
  if (stopped && other.length < frames.length && reached - frames[0].time < LEAST_SEC) return skipped(stopped, error);
  const whole = other.length === frames.length, inside = own.windows.filter((w) => w.to_sec <= reached + EXACT);
  const before = flashWindows(other, { ...size, sampleHz }).windows, places = addMusic(placesWithMore(inside, before), { hits, loudness }), less = placesWithMore(before, inside).length;
  const same = inside.every((w, i) => w.area_frac === before[i].area_frac && w.rate_hz === before[i].rate_hz);
  const difference = places.length ? "flashes_more" : !whole ? "unfinished" : less ? "flashes_less" : same ? "none" : "small";
  return { decision: whole ? "compared" : "partial", reason: whole ? "every_second" : stopped, difference, ...report, compared_to_sec: seconds(reached), frames_compared: other.length, places, less, ...(error && !whole && { error }) };
}
