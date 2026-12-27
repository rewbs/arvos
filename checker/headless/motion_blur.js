/**
 * The test of frames with motion blur. Every other picture of the check is one instant, but a finished frame blends several. When the
 * picture jumps between two of them, at a cut or because a figure is thrown to another place on a hit, the frame shows both at once.
 *
 * Looking for such a frame directly would miss most: whether a jump falls between two instants depends on where the frames happen to
 * lie in this song. So the jumps are found first, to a tenth of a millisecond, between pictures of one instant. Only a jump that takes
 * outlines away and also brings new ones counts: a light that comes on, or a spark, brings some but takes none away, and is fine.
 * Then the frames around it are drawn with motion blur, and compared with the same drawn just before and just after the jump.
 * `judgeMotionBlur` says what the answers mean.
 */
import { GAP_SEC, bothWays, locate, outlines, patchChanges, placeOf, shareOf, soften } from "./jumps.js";
import { createSheet } from "./sheet.js";

/** The frames of a film exported at 60 a second. The editor blends 4 instants, `render.mjs` 12. */
export const FRAME = { fps: 60, samples: 8, shutter: 0.62 };
/** Found by drawing the first versions of three instruments that had this mistake, their repairs, and the library. See `blend`. */
export const LIMITS = { outlines: 0.12, patch: 20, mixed: [0.1, 0.9], light: { both_ways: 0.1, area: 0.5 } };
/** `cuts`: places looked at because the scan changed there. `strongest` and `closest`: hits of each drum. */
export const MOST = { cuts: 24, strongest: 4, closest: 5, strips: 4, ms: 60_000 };
export const DRUMS = ["kick", "snare", "hat", "tom"];
const APART_SEC = 1, SAME_JUMP_SEC = 0.001, NEAR_HIT_SEC = 0.002;
const DURATION = 1 / FRAME.fps, HALF = FRAME.shutter * DURATION / 2, STEP = 2 * HALF / FRAME.samples;
const to = (digits, v) => Number(v.toFixed(digits));

/** The first `count` by `value`, smallest first and more than a second apart. Of equal ones the furthest from those already picked. */
function pick(hits, value, count) {
  const picked = [], away = (h) => Math.min(...picked.map((p) => Math.abs(p.time - h.time)));
  let left = hits.map((h) => ({ ...h, value: value(h) }));
  while (picked.length < count && left.length) {
    const least = Math.min(...left.map((h) => h.value)), equal = left.filter((h) => h.value === least);
    const next = picked.length ? equal.reduce((a, b) => (away(b) > away(a) ? b : a)) : equal[equal.length >> 1];
    picked.push(next);
    left = left.filter((h) => Math.abs(h.time - next.time) > APART_SEC);
  }
  return picked;
}

/** Every hit of the drums, in order, with the seconds since the one before on the same drum. `hits`: for each, `[seconds, strength]` or only seconds. */
const drumHits = (hits) => DRUMS.flatMap((drum) => (hits[drum] ?? []).map((h) => (Array.isArray(h) ? { drum, time: h[0], strength: h[1] ?? 1 } : { drum, time: h, strength: 1 }))
  .sort((a, b) => a.time - b.time).map((h, i, all) => ({ ...h, gap: i ? h.time - all[i - 1].time : Infinity })));

/**
 * The strongest hits of each drum, and those that come soonest after the one before: a figure that is still on its way back from one
 * hit jumps furthest at the next, however softly that was played.
 */
export function hitsToTest(hits, from, end) {
  const found = [], all = drumHits(hits).filter((h) => h.time >= from && h.time < end);
  for (const drum of DRUMS) {
    const times = all.filter((h) => h.drum === drum);
    const add = (why, list) => list.forEach((h, rank) => found.push({ why, rank, drum, hit: h.time, from: h.time - HALF, to: h.time + HALF }));
    add("closest_hit", pick(times.filter((h) => h.gap < Infinity && h.gap > SAME_JUMP_SEC), (h) => to(2, h.gap), MOST.closest));
    add("strongest_hit", pick(times, (h) => -to(2, h.strength), MOST.strongest));
  }
  return found;
}

/** How much the outlines changed from each of the scan's pictures to the next, and what is `usual` around it. `scan`: `[{time, pixels}]`, in order. */
export function stepChanges(scan, size) {
  const steps = [];
  let last = null;
  for (const { time, pixels } of scan) {
    const next = { time, soft: soften(pixels, size) };
    if (last) { const o = outlines(last.soft, next.soft, size); steps.push({ from: last.time, to: time, change: Math.min(o.gone, o.fresh) }); }
    last = next;
  }
  const usual = (i) => { const near = steps.slice(Math.max(0, i - 5), i + 6).map((s) => s.change).sort((a, b) => a - b); return near[near.length >> 1]; };
  return steps.map((s, i) => ({ ...s, usual: usual(i) }));
}

/** Where the outlines changed much more than around it, most first. */
export function cutsToTest(scan, size) {
  return stepChanges(scan, size).map(({ from, to, change, usual }) => ({ why: "scan", from, to, over: change - usual })).filter((s) => s.over > LIMITS.outlines)
    .sort((a, b) => b.over - a.over).slice(0, MOST.cuts).map((s, rank) => ({ ...s, rank }));
}

class OutOfTime extends Error {}

/** `work`, for which nothing later waits, given up on after `ms`. */
function within(ms, work) {
  let timer;
  return Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(new OutOfTime()), ms); })]).finally(() => clearTimeout(timer));
}

/** The scan with a picture at both ends of what is tested: it stops up to one step short, and a cut there would lie between no two pictures. */
async function withEnds(scan, from, end, shoot) {
  const steps = [...scan], near = 1e-3;
  try {
    if (!steps.length || steps[0].time > from + near) steps.unshift({ time: from, pixels: await shoot(from) });
    const close = Math.max(from, end - near);
    if (steps.at(-1).time < close - near) steps.push({ time: close, pixels: await shoot(close) });
  } catch (error) {
    if (!(error instanceof OutOfTime)) throw error;
    return { steps, reason: "out_of_time" };
  }
  return { steps, reason: null };
}

/** How much of `after` is in a blended frame: 0 when all its instants are before the jump, 1 when all are after it. */
export function blend(frame, before, after) {
  let sum = 0, all = 0;
  for (let i = 0; i < frame.length; i++) {
    const d = after[i] - before[i];
    if (Math.abs(d) < 12) continue;
    sum += (frame[i] - before[i]) * d;
    all += d * d;
  }
  return all ? sum / all : 0;
}
/** Whether a frame at `time` can have instants on both sides of `at`. Some instruments spread them around the frame's time, others from there
 * on. In any other frame the picture may have moved on since the jump, which would look like a blend. */
const reaches = (time, at) => at > time - HALF && at < time + 2 * HALF;
const isMixed = (share) => share > LIMITS.mixed[0] && share < LIMITS.mixed[1];

/** The single instants of a frame and the blend of them, three beside each other, each with its time. The blend is the last. */
export function composeInstants(tiles, { width, height }) {
  const gap = 6, label = 16, cellW = width + gap, cellH = height + gap + label;
  const { fill, write, place, ...out } = createSheet(3 * cellW + gap, Math.ceil(tiles.length / 3) * cellH + gap);
  tiles.forEach(({ time, pixels }, i) => {
    const left = gap + (i % 3) * cellW, top = gap + Math.floor(i / 3) * cellH;
    place(pixels, { width, height }, left, top);
    write(`${i === tiles.length - 1 ? "+" : " "}${time.toFixed(4)}`, left, top + height + 4);
  });
  return out;
}

/** `decision`: "warn" when a frame shows two pictures at once or when places are left untested, otherwise "pass". Never "fail": one step may be meant. */
export function judgeMotionBlur(m) {
  if (m.tested + m.untested !== m.candidates.cuts + m.candidates.hits) throw new Error("the motion blur test must account for every place it chose");
  if (m.events.length + m.held !== m.jumps) throw new Error("the motion blur test must say of every jump whether a frame blends it");
  const reasons = [...(m.events.length ? ["blends_across_jump"] : []), ...(m.untested_reason ? [m.untested_reason] : [])];
  if (reasons.length) return { decision: "warn", reasons };
  return { decision: "pass", reasons: [m.jumps ? "every_jump_held" : m.tested ? "no_jump" : "nothing_to_test"] };
}

/**
 * `draw(frame, size)` gives the RGBA bytes of a frame. `scan`: pictures of the song in order, at `scanSize`. `hits`: as the instrument was
 * given them. `save(kind, index, time, picture)` answers like the one of `attachLensPictures`. `now()`: milliseconds, and `until` the last
 * of them at which this test may start a picture or still wait for `save`. A picture once started is waited for, because the next test
 * needs the same instrument: `host.js` gives up on one after 10 seconds.
 */
export async function testMotionBlur({ draw, size, scan, scanSize, hits, from, to: end, save, log = () => {}, now = () => performance.now(), until = Infinity }) {
  const began = now(), jumps = [], last = Math.min(until, began + MOST.ms);
  let pictures = 0;
  const shoot = async (time, index, samples = 1, shutter = FRAME.shutter, at = size) => {
    if (now() > last) throw new OutOfTime();
    pictures++;
    return draw({ time, duration: DURATION, index, samples, shutter }, at);
  };
  const { steps, reason: ends } = await withEnds(scan, from, end, (time) => shoot(time, Math.round(time * FRAME.fps), 1, FRAME.shutter, scanSize));
  const cuts = cutsToTest(steps, scanSize), drums = hitsToTest(hits, from, end);
  // The likeliest of each kind first, in case the time runs out.
  const candidates = [...cuts, ...drums].sort((a, b) => a.rank - b.rank);
  let tested = 0, lights = 0;
  const testPlace = async (c) => {
    // The same frame number throughout, so that film grain stays the same.
    const index = Math.round((c.from + c.to) / 2 * FRAME.fps), look = async (time) => soften(await shoot(time, index), size);
    const found = await locate(look, Math.max(from, c.from), Math.min(end, c.to), size, { least: LIMITS.patch });
    if (!found) return;
    const { before, after } = found, at = (before.time + after.time) / 2;
    const known = jumps.find((j) => Math.abs(j.at - at) < SAME_JUMP_SEC);
    if (known) { known.why = [...new Set([...known.why, c.why])]; return; }
    // What the picture does anyway from one instant of a frame to the next, on both sides of the jump. A figure that gets there quickly
    // moves as far in that time, so a blend shows the places between. Grain that follows the time instead of the frame number differs too.
    const sides = [outlines(await look(Math.max(0, before.time - STEP)), before.soft, size), outlines(after.soft, await look(Math.min(end, after.time + STEP)), size)];
    const o = outlines(before.soft, after.soft, size), usual = (kind) => Math.max(...sides.map((s) => s[kind]));
    const strength = Math.min(o.gone - usual("gone"), o.fresh - usual("fresh"));
    if (strength < LIMITS.outlines) return;
    const changes = patchChanges(before.soft, after.soft, size), area = shareOf(changes), both_ways = bothWays(before.soft, after.soft);
    // A light also takes outlines away when it covers them. Over most of the picture it cannot be told from a cut to a brighter scene.
    if (both_ways < LIMITS.light.both_ways && area < LIMITS.light.area) { lights++; return; }
    const blurred = async (time, shutter) => soften(await shoot(time, index, FRAME.samples, shutter), size);
    const old = await blurred(Math.max(0, before.time - GAP_SEC), 0.001), fresh = await blurred(after.time + GAP_SEC, 0.001);
    const first = Math.floor(at * FRAME.fps) / FRAME.fps;
    let worst = null;
    // The film's own frames on both sides, and then two that are placed so that the jump falls inside: where the film's own lie is luck.
    for (const frames of [[first, first + DURATION], [at - HALF / 2, at + HALF / 2]]) {
      for (const time of frames) {
        if (time < 0 || time >= end || !reaches(time, at)) continue;
        const share = blend(await blurred(time), old, fresh);
        if (isMixed(share) && (!worst || Math.abs(share - 0.5) < Math.abs(worst.share - 0.5))) worst = { time, share, in_film: frames[0] === first };
      }
      if (worst) break;
    }
    jumps.push({ at, strength, gone: o.gone, fresh: o.fresh, both_ways, area_frac: area, bbox: placeOf(changes, size), why: [c.why], index, frame: worst });
  };
  try {
    for (const c of candidates) { await testPlace(c); tested++; }
  } catch (error) { if (!(error instanceof OutOfTime)) throw error; }
  const mixed = jumps.filter((j) => j.frame).sort((a, b) => b.strength - a.strength);
  const strips = { saved: 0, failed: 0, skipped: Math.max(0, mixed.length - MOST.strips) };
  const events = [], all = drumHits(hits), off = (h, j) => Math.abs(h.time - j.at);
  for (const [i, j] of mixed.entries()) {
    const hit = all.reduce((a, b) => (off(b, j) < NEAR_HIT_SEC && (!a || off(b, j) < off(a, j)) ? b : a), null);
    const event = { frame_sec: to(4, j.frame.time), in_film: j.frame.in_film, jump_sec: to(4, j.at), new_share: to(2, j.frame.share), strength: to(2, j.strength), both_ways: to(2, j.both_ways),
      outlines_gone: to(2, j.gone), outlines_new: to(2, j.fresh), area_frac: to(3, j.area_frac), bbox: j.bbox, why: j.why,
      hit: hit && { drum: hit.drum, time_sec: hit.time, gap_sec: hit.gap < Infinity ? to(3, hit.gap) : null } };
    events.push(event);
    if (i >= MOST.strips) continue;
    try {
      const { time } = j.frame, inside = Math.abs(j.at - time) <= HALF;
      // Some instruments spread the instants around the frame's time, others from there on.
      const instant = (k) => Math.max(0, time + (inside ? (k + 0.5) / FRAME.samples - 0.5 : k / FRAME.samples) * 2 * HALF);
      const tiles = [];
      for (let k = 0; k < FRAME.samples; k++) tiles.push({ time: instant(k), pixels: await shoot(instant(k), j.index) });
      tiles.push({ time, pixels: await shoot(time, j.index, FRAME.samples) });
      const answer = await within(last - now(), save("motion_blur", i, time, composeInstants(tiles, size)));
      if (!answer.ok) throw new Error(answer.error);
      event.picture = answer.name;
      event.instants = tiles.slice(0, -1).map((t) => to(5, t.time));
      strips.saved++;
    } catch (error) {
      if (error instanceof OutOfTime) { strips.skipped++; event.picture_error = "out of time"; continue; }
      event.picture_error = error instanceof Error ? error.message : String(error);
      console.warn(`[motion blur] no strip for the frame at ${event.frame_sec} s: ${event.picture_error}`);
      strips.failed++;
    }
  }
  const untested = candidates.length - tested;
  const report = { ...FRAME, limits: LIMITS, candidates: { cuts: cuts.length, hits: drums.length }, tested, untested, untested_reason: untested || ends ? "out_of_time" : null, ends_scanned: !ends, lights,
    jumps: jumps.length, held: jumps.length - mixed.length, pictures, ms: Math.round(now() - began), strips, events };
  await log("motion_blur", { ...judgeMotionBlur(report), ...report, events: events.map(({ frame_sec, jump_sec, new_share, strength, why, hit, picture_error }) => ({ frame_sec, jump_sec, new_share, strength, why, hit, picture_error })) });
  return report;
}
