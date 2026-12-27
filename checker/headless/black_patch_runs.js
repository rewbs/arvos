/**
 * Which dark frames the music explains. The black patch test looks for shader faults, but a picture may also turn dark on one drum hit
 * and be redrawn by the next one a frame later. Such a run of dark frames is a warning, and every other one a failure.
 *
 * A run is excused only if a drum hit falls in the last two frames up to its first dark frame, and a later one after that frame and in the
 * last two frames up to the first lit frame. So the second hit cannot be the first one again, nor one struck together with it.
 */
import { DRUMS } from "./motion_blur.js";

/** How many frames a picture may take to answer a hit. */
export const NEAR_FRAMES = 2;
/** Only for sums of fractions. A hit is not moved to the nearest frame, because the instrument compares it with the time of the frame just as it is. */
const EXACT_SEC = 1e-9;

const timeOf = (hit) => (Array.isArray(hit) ? hit[0] : hit);
const round = (x) => Number(x.toFixed(4));

/**
 * How long the pixels that frame `i` lost stay dark: first and last as places in the burst, with the number of pixels, the most first. That
 * can be longer than what was flagged: of four dark frames only the middle two stand out from both sides. Every pixel is followed by itself,
 * so that patches in different places, even overlapping ones, do not lend each other their hits. `masks`: the dark pixels of each frame.
 */
export function darkRuns(pixels, i, masks) {
  const runs = new Map();
  for (const p of pixels) {
    let first = i, last = i;
    while (first > 0 && masks[first - 1][p]) first--;
    while (last < masks.length - 1 && masks[last + 1][p]) last++;
    const key = first * masks.length + last;
    if (runs.has(key)) runs.get(key).pixels++; else runs.set(key, { first, last, pixels: 1 });
  }
  return [...runs.values()].sort((x, y) => y.pixels - x.pixels || x.first - y.first || x.last - y.last);
}

/** The drum hit closest before `to`, later than `from`. */
function drumHit(hits, from, to) {
  const found = DRUMS.flatMap((track) => (hits[track] ?? []).map((hit) => ({ track, time_sec: timeOf(hit) })))
    .filter(({ time_sec: t }) => t > from + EXACT_SEC && t <= to + EXACT_SEC);
  return found.sort((a, b) => b.time_sec - a.time_sec)[0] ?? null;
}

/**
 * What the report says about a run. `frames`: the burst, each with its `time`. `hits`: lists by track, each hit `[seconds, strength]` or only its
 * seconds. The count of `hits` covers two frames to either side, with null for a track the song does not have. A run that touches the edge of
 * its burst has an end that nobody saw, and is not excused.
 */
export function judgeRun({ first, last }, frames, hits, fps) {
  const near = NEAR_FRAMES / fps, starts = frames[first].time, ends = frames[last].time;
  const inside = (hit) => { const t = timeOf(hit); return t >= starts - near - EXACT_SEC && t <= ends + near + EXACT_SEC; };
  const run = { start_sec: round(starts), end_sec: round(ends), frames: last - first + 1, start_hit: null, end_hit: null };
  const say = (excused, reason) => ({ excused, reason, run, hits: Object.fromEntries(Object.entries(hits).map(([name, list]) => [name, list?.filter(inside).length ?? null])) });
  if (first === 0) return say(false, "start_not_seen");
  if (last === frames.length - 1) return say(false, "end_not_seen");
  const lit = frames[last + 1].time;
  run.start_hit = drumHit(hits, starts - near - 2 * EXACT_SEC, starts);
  run.end_hit = drumHit(hits, Math.max(starts, lit - near - 2 * EXACT_SEC), lit);
  if (!run.start_hit) return say(false, "no_drum_hit_at_start");
  if (!run.end_hit) return say(false, "no_later_drum_hit_at_end");
  return say(true, "between_two_drum_hits");
}
