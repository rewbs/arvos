/**
 * Finds loud places where the picture stops after a kick or a snare and only then moves on: an instrument that is meant to travel should not stand
 * still just when the music is loudest. Information for the author, never a verdict: an instrument may hold on purpose.
 *
 * How much of a picture is unchanged says little by itself, because the inside of a flat shape cannot show that it moves. So this counts only pixels
 * near an edge, and compares the pictures just after a drum with those just before the next one of the same kind. A shape that keeps moving, however
 * flat or slow, gives the same number at both ends. The measurements behind the limits are in the pull request.
 */

import { loudnessAt } from "./event_music.js";

/**
 * `same`: a channel that moved by no more than this, of 255, is unchanged. `edge`: a step between neighbours that counts as an edge. `more`: how much
 * stiller than before the next drum. `whole`: the whole picture is named instead of a third when it differs by this share of what the third does.
 * `moves`: a picture that travels on changes in most frames before the next drum, and then less than `moved_share` of its edges look the same. A plain
 * shape that creeps along in single pixels changes in one of them, and its steps can fall in with the drums.
 */
export const STILL = {
  same: 6, edge: 24, edge_share: 0.01, step_sec: 0.1, louder_than: 0.5, strength: 0.45,
  after_sec: 0.3, before_sec: 0.15, gap_sec: [0.45, 3], gaps: 4, after_share: 0.45, more: 0.18, place_share: 0.6, whole: 0.75, moved_share: 0.9, moves: 0.6,
};
export const PARTS = ["whole", "upper", "middle", "lower"];
const MAX_PLACES = 5, EXACT_SEC = 1e-6;
const round = (v) => Number(v.toFixed(3));
const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;
const between = (a, i, b, j) => Math.max(Math.abs(a[i] - b[j]), Math.abs(a[i + 1] - b[j + 1]), Math.abs(a[i + 2] - b[j + 2]));

/** For each part, the share of the pixels near an edge of `a` that look the same in `b`. Null for a part with hardly an edge. */
export function edgeStillness(a, b, { width, height }) {
  const counted = [0, 0, 0], same = [0, 0, 0], row = width * 4;
  for (let y = 0; y < height; y++) {
    const third = Math.min(2, Math.floor((y * 3) / height));
    for (let x = 0; x < width; x++) {
      const at = y * row + x * 4;
      const near = (x + 1 < width && between(a, at, a, at + 4) >= STILL.edge) || (x > 0 && between(a, at, a, at - 4) >= STILL.edge)
        || (y + 1 < height && between(a, at, a, at + row) >= STILL.edge) || (y > 0 && between(a, at, a, at - row) >= STILL.edge);
      if (!near) continue;
      counted[third]++;
      if (between(a, at, b, at) <= STILL.same) same[third]++;
    }
  }
  const share = (n, of, area) => (of < Math.max(1, STILL.edge_share * area) ? null : n / of), all = (v) => v[0] + v[1] + v[2], area = width * height;
  return { whole: share(all(same), all(counted), area), upper: share(same[0], counted[0], area / 3), middle: share(same[1], counted[1], area / 3), lower: share(same[2], counted[2], area / 3) };
}

/** `{from, to, share()}` for every picture against the one `STILL.step_sec` earlier. `share` works the numbers out when they are first asked for. */
function stepsOf(frames, size) {
  const steps = [];
  for (let i = 1, before = 0; i < frames.length; i++) {
    const to = frames[i].time;
    while (before + 1 < i && to - frames[before + 1].time >= STILL.step_sec - EXACT_SEC) before++;
    const from = frames[before].time;
    if (to - from < STILL.step_sec - EXACT_SEC) continue;
    const [a, b] = [frames[before].pixels, frames[i].pixels];
    let known = null;
    steps.push({ from, to, share: () => (known ??= edgeStillness(a, b, size)) });
  }
  return steps;
}

/** The times from one hit of a drum to its next, where they lie in loud music and pictures were drawn at both ends. */
function gapsOf(hits, steps, loudness) {
  const times = (hits ?? []).map((h) => (Array.isArray(h) ? h : [h, 1])).filter(([, strength]) => (strength ?? 1) >= STILL.strength).map(([t]) => t).sort((a, b) => a - b), gaps = [];
  for (let i = 0; i + 1 < times.length; i++) {
    const [from, to] = [times[i], times[i + 1]];
    if (to - from < STILL.gap_sec[0] - EXACT_SEC || to - from > STILL.gap_sec[1]) continue;
    const music = loudnessAt(loudness, from, to);
    if (!(music.louder_than > STILL.louder_than)) continue;
    const inside = steps.filter((s) => s.from >= from - EXACT_SEC && s.to <= to + EXACT_SEC);
    const after = inside.filter((s) => s.to <= from + STILL.after_sec + EXACT_SEC), before = inside.filter((s) => s.from >= to - STILL.before_sec - EXACT_SEC);
    if (after.length && before.length) gaps.push({ from, to, music, inside, after, before });
  }
  return gaps;
}

/** How still one part is after the drum and before the next one, over all gaps. Null for a part that has no edges in most of them. */
function compare(gaps, part) {
  const usable = gaps.map((g) => [g.after, g.before].map((steps) => steps.map((s) => s.share()[part]))).filter((ends) => ends.every((v) => v.every((x) => x !== null)));
  return usable.length ? { gaps: usable.length, after: round(mean(usable.map(([after]) => mean(after)))), before: round(mean(usable.map(([, before]) => mean(before)))) } : null;
}

/** Whether a part goes on by itself before the next drum, in most of the frames there. */
function travels(gaps, part, frames, size) {
  const moved = gaps.map(({ to }) => {
    const last = frames.map((_, i) => i).filter((i) => i > 0 && frames[i - 1].time >= to - STILL.before_sec - EXACT_SEC && frames[i].time <= to + EXACT_SEC);
    return mean(last.map((i) => ((edgeStillness(frames[i - 1].pixels, frames[i].pixels, size)[part] ?? 1) < STILL.moved_share ? 1 : 0)));
  });
  return mean(moved) >= STILL.moves - EXACT_SEC;
}

/** The stretch right after the hit in which the part stands still, or null. */
function stretch(gap, part) {
  const first = gap.inside.findIndex((s) => (s.share()[part] ?? 0) >= STILL.place_share);
  if (first < 0 || gap.inside[first].from > gap.from + STILL.after_sec / 2) return null;
  let last = first;
  while (last + 1 < gap.inside.length && (gap.inside[last + 1].share()[part] ?? 0) >= STILL.place_share) last++;
  const { from } = gap.inside[first], { to } = gap.inside[last];
  return { from_sec: round(from), to_sec: round(to), part, share: round(mean(gap.inside.slice(first, last + 1).map((s) => s.share()[part]))), since_drum_sec: round(Math.max(0, from - gap.from)), ...gap.music };
}

const skip = (reason) => ({ decision: "skip", reason, drum: null, places: [], found: 0 });
/**
 * `frames`: `{time, pixels}` in RGBA at `size`, in order. Answers `{decision, reason, drum, places, found, gaps, compared}`: `decision` is `holds`,
 * `none` or `skip`. `places` are the longest stretches after `drum`, longest first, with the loudness from that hit to the next; `found` is how many of its `gaps` have one. `compared` has the
 * numbers for each drum and part.
 */
export function findStillPlaces(frames, size, { hits, loudness }) {
  if (!loudness) return skip("no_loudness");
  if (!hits.kick?.length && !hits.snare?.length) return skip("no_kicks_or_snares");
  const steps = stepsOf(frames, size), compared = {};
  let creeps = false;
  let best = null;
  const better = (now, most) => !most || now.more > most.more * (now.drum === most.drum && most.part === "whole" ? 1 / STILL.whole : 1);
  for (const drum of ["kick", "snare"]) {
    const gaps = gapsOf(hits[drum], steps, loudness);
    if (gaps.length < STILL.gaps) continue;
    compared[drum] = Object.fromEntries(PARTS.map((part) => [part, compare(gaps, part)]));
    for (const part of PARTS) {
      const c = compared[drum][part], more = c && c.after - c.before;
      if (!c || c.gaps < STILL.gaps || c.after < STILL.after_share || more < STILL.more) continue;
      const now = { drum, part, more, gaps };
      if (!better(now, best)) continue;
      if (travels(gaps, part, frames, size)) best = now;
      else creeps = true;
    }
  }
  if (!Object.keys(compared).length) return skip("too_few_drums_in_loud_music");
  if (!Object.values(compared).some((parts) => PARTS.some((part) => parts[part]?.gaps >= STILL.gaps))) return { ...skip("hardly_an_edge"), compared };
  if (!best) return { decision: "none", reason: creeps ? "creeps_in_single_pixels" : "as_still_before_a_drum_as_after", drum: null, places: [], found: 0, compared };
  const long = (p) => p.to_sec - p.from_sec, found = best.gaps.map((g) => stretch(g, best.part)).filter(Boolean).sort((a, b) => long(b) - long(a) || a.from_sec - b.from_sec);
  if (!found.length) return { decision: "none", reason: "no_stretch_still_enough", drum: null, places: [], found: 0, compared };
  return { decision: "holds", reason: "stiller_after_a_drum", drum: best.drum, part: best.part, places: found.slice(0, MAX_PLACES), found: found.length, gaps: best.gaps.length, compared };
}
