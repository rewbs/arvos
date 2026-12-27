/**
 * How far kicks and snares stand out from the frames around them. An instrument can answer every hit and look as if it ignores them all,
 * because the picture changes just as much in between. This compares neighbouring pictures of the scan and draws nothing. Information only.
 *
 * Only stretches where the drums play count, or a still opening would hide a restless rest. A step falls into one of three groups: with a
 * kick in it, with a snare but no kick, or with no drum in it nor shortly before it. Any other step counts as neither.
 */

export const DRUMMING = { strength: 0.45, hits: 5, rest_sec: 1.3, after_sec: 0.05, window_sec: 3 };
/** Fewer steps than this in a group say nothing. */
const LEAST = { song: 5, window: 3 };
/** Of 255. Below this nothing moves, and it also keeps a ratio finite when the picture stands still between hits. */
const STILL = 0.05;
const round = (v) => Number(v.toFixed(2));
const listOf = (hits) => (hits ?? []).map((h) => (Array.isArray(h) ? { time: h[0], strength: h[1] ?? 1 } : { time: h, strength: 1 })).sort((a, b) => a.time - b.time);
const median = (values) => { const s = [...values].sort((a, b) => a - b), m = s.length >> 1; return !s.length ? null : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const timesRest = (hit, rest) => round(hit / Math.max(STILL, rest));

/** Mean difference of two pictures in grey, 0 to 255. */
export function greyChange(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) sum += Math.abs(0.2126 * (a[i] - b[i]) + 0.7152 * (a[i + 1] - b[i + 1]) + 0.0722 * (a[i + 2] - b[i + 2]));
  return sum / (a.length / 4);
}

/** Where at least five strong kicks or snares follow each other without a long rest. `hits`: strong ones of both, in order. */
export function drumStretches(hits) {
  const runs = [];
  for (const h of hits) {
    if (!runs.length || h.time - runs.at(-1).at(-1).time > DRUMMING.rest_sec) runs.push([]);
    runs.at(-1).push(h);
  }
  return runs.filter((r) => r.length >= DRUMMING.hits).map((r) => ({ from: r[0].time, to: r.at(-1).time }));
}

const groupsOf = (steps) => Object.fromEntries(["kick", "snare", "rest"].map((name) => [name, steps.filter((s) => s.group === name).map((s) => s.change)]));

/** The few seconds in which the hits stand out least. */
function weakest(steps, stretches, strong) {
  let least = null;
  for (const { from, to } of stretches) {
    // A scan of part of a song may begin in the middle of a stretch.
    for (const time of new Set([from, ...strong.map((h) => h.time)])) {
      if (time < from || time > to || (time > from && time + DRUMMING.window_sec > to)) continue;
      const end = Math.min(to, time + DRUMMING.window_sec), { kick, snare, rest } = groupsOf(steps.filter((s) => s.to >= time && s.from <= end)), hit = [...kick, ...snare];
      if (hit.length < LEAST.window || rest.length < LEAST.window) continue;
      const times = timesRest(median(hit), median(rest));
      if (!least || times < least.times_rest) least = { from_sec: round(time), to_sec: round(end), times_rest: times, hit_steps: hit.length, rest_steps: rest.length };
    }
  }
  return least;
}

/** `frames`: the scan's `[{time, pixels}]`, in order. `hits`: as the instrument was given them. */
export function compareHitsWithRest(frames, hits) {
  const kick = listOf(hits.kick), snare = listOf(hits.snare), skip = (reason) => ({ decision: "skip", reason, limits: DRUMMING });
  if (!kick.length && !snare.length) return skip("no_kicks_or_snares");
  const isStrong = (h) => h.strength >= DRUMMING.strength, strong = [...kick, ...snare].filter(isStrong).sort((a, b) => a.time - b.time);
  const first = frames[0]?.time ?? 0, last = frames.at(-1)?.time ?? 0;
  const stretches = drumStretches(strong).map((s) => ({ from: Math.max(s.from, first), to: Math.min(s.to, last) })).filter((s) => s.from < s.to);
  const strongKicks = kick.filter(isStrong), strongSnares = snare.filter(isStrong), any = [...kick, ...snare, ...listOf(hits.hat), ...listOf(hits.tom)];
  const steps = [];
  for (let i = 1; i < frames.length; i++) {
    const from = frames[i - 1].time, to = frames[i].time;
    if (!stretches.some((s) => to >= s.from && from <= s.to)) continue;
    // A picture shows a hit at its own time, so that hit belongs to the step which ends there.
    const inside = (h) => h.time > from && h.time <= to, near = (h) => h.time > from - DRUMMING.after_sec && h.time <= to;
    const group = strongKicks.some(inside) ? "kick" : strongSnares.some(inside) ? "snare" : any.some(near) ? null : "rest";
    if (group) steps.push({ from, to, group, change: greyChange(frames[i - 1].pixels, frames[i].pixels) });
  }
  const groups = groupsOf(steps), told = Object.fromEntries(Object.entries(groups).map(([name, all]) => [name, { median: all.length ? round(median(all)) : null, steps: all.length }]));
  const report = { limits: DRUMMING, stretches: stretches.map((s) => ({ from_sec: round(s.from), to_sec: round(s.to) })), ...told };
  if (!stretches.length) return { decision: "skip", reason: "no_stretch_of_drums", ...report };
  const enough = (list) => list.length >= LEAST.song;
  if (!enough(groups.rest) || !(enough(groups.kick) || enough(groups.snare))) return { decision: "skip", reason: "too_few_steps", ...report };
  const ratio = (list) => (enough(list) ? timesRest(median(list), median(groups.rest)) : null);
  return { decision: "measured", reason: "drum_stretches", ...report, kick_times_rest: ratio(groups.kick), snare_times_rest: ratio(groups.snare), weakest: weakest(steps, stretches, strong) };
}
