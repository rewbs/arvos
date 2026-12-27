/**
 * The test of recorded controls: what a picture costs while every control moves, whether it depends on the picture before it, and
 * whether a small step of a control moves the picture further late in the song than early. `automation_verdict.mjs` says what the
 * numbers mean.
 */
import { change, spread } from "./pictures.js";
import { measured, summarize } from "./timing.js";

const FPS = 30, RAMP_SEC = 4;
/** Pictures in a row before the other sandbox gets its turn. Short, so that a card that turns busy slows both alike. */
const RUN = 10;
/** Pictures drawn before the timing starts, because the first ones at a new size also pay for its textures. */
const WARM_UP = 4;
const SEEKS = 6;
/** With fewer frames than this, a second of them, there is no ramp to speak of. */
const LEAST_FRAMES = 30;
/**
 * The steps of a control, as parts of its range. A pattern that repeats looks alike after any long shift, so the coarse step may change it
 * as much early in the song as late. The fine one should hardly show at any time.
 */
const STEPS = { coarse: 1 / 60, fine: 1 / 500 };
const EARLY = [0.04, 0.08, 0.12], LATE = [0.7, 0.8, 0.9], AFTER_FIRST_MOMENT_SEC = [0.3, 0.6, 0.9];
/** A picture with less contrast than this is one flat colour, and shows no movement. */
const FLAT = 4;

/** A step that changes the picture by less does not show there: the control may move something that has yet to appear. */
export const SHOWS = 0.05;

const round = (v) => Math.round(v * 100) / 100;
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const still = (frame) => ({ time: frame / FPS, duration: 1 / FPS, index: frame, samples: 1, shutter: 0.5 });

/** Where the `seconds` with the most hits begin. A song without hits is taken in the middle. */
export function busiestStart({ raw, project }, seconds) {
  const latest = Math.max(0, raw.duration_sec - seconds);
  // As `createScore` reads them: a corrected track counts even when it is empty, and one that is null leaves the detected hits.
  const names = [...new Set([...Object.keys(raw.hits ?? {}), ...Object.keys(project.hits ?? {})])];
  const times = names.flatMap((name) => (project.hits?.[name] ?? raw.hits?.[name] ?? []).map((h) => (Array.isArray(h) ? h[0] : h)))
    .filter((t) => t >= 0 && t < raw.duration_sec).sort((a, b) => a - b);
  let best = { count: 0, start: latest / 2 };
  for (let i = 0, end = 0; i < times.length; i++) {
    while (end < times.length && times[end] < times[i] + seconds) end++;
    if (end - i > best.count) best = { count: end - i, start: Math.min(times[i], latest) };
  }
  return best.start;
}

/** Every control from one limit to the other. Every second one goes down, so that they are not all at their lowest together. */
export const rampAll = (controls, from, to) => Object.fromEntries(controls.map(({ id, min, max }, i) => {
  const [first, last] = i % 2 ? [max, min] : [min, max];
  return [id, [{ time_sec: from, value: first }, { time_sec: to, value: last }]];
}));

/** The same frames with constant controls and with the ramp, in short runs that take turns. */
async function compareTimes({ constant, ramped, frames, size }) {
  const samples = new Map([[constant, []], [ramped, []]]);
  const draw = async (host, frame) => measured((await host.draw(still(frame), { ...size, capture: false })).ms, frame / FPS);
  for (const host of samples.keys()) for (const frame of frames.slice(0, WARM_UP)) await draw(host, frame);
  for (let at = 0, turn = 0; at < frames.length; at += RUN, turn++) {
    // Each goes first every second time, so that neither always pays for the change.
    for (const host of turn % 2 ? [ramped, constant] : [constant, ramped])
      for (const frame of frames.slice(at, at + RUN)) samples.get(host).push({ time: round(frame / FPS), ms: await draw(host, frame) });
  }
  return { ...size, constant: summarize(samples.get(constant)), automated: summarize(samples.get(ramped)) };
}

/**
 * Pictures from the whole ramp played frame by frame, because a fault may build up over many frames, then the same ones back to
 * front in a sandbox that never drew what lies between.
 */
async function compareSeeks({ ramped, fresh, frames, size, shoot }) {
  const spots = Array.from({ length: SEEKS }, (_, i) => frames[Math.floor(((i + 1) * (frames.length - 1)) / SEEKS)]);
  const played = [];
  for (const frame of frames) {
    if (spots.includes(frame)) played.push(await shoot(ramped, frame));
    else await ramped.draw(still(frame), { ...size, capture: false });
  }
  let worst = { change: 0, time: null };
  for (let i = spots.length - 1; i >= 0; i--) {
    const d = change(played[i], await shoot(fresh, spots[i]));
    if (d > worst.change) worst = { change: d, time: round(spots[i] / FPS) };
  }
  return { samples: spots.length, ...worst };
}

/**
 * Two small steps of each control, early and late: the coarse one between a frame and the next, the fine one in the frame after that.
 * `constant` and `moved`: how much the picture changes from the frame before without and with the step. `step`: how far the pictures
 * of the same frame with and without it lie apart, which is the step's own doing.
 */
async function compareSteps({ host, manifest, project, length, shoot }) {
  const last = Math.floor(length * FPS) - 3;
  // One curve holds all the steps of a control, because an update can take seconds. So the places need room between them.
  const frames = [];
  const at = (times) => [...new Set(times.map((t) => {
    const wanted = Math.min(last, Math.max(0, Math.round(t * FPS))), near = frames.find((f) => Math.abs(f - wanted) < 3);
    if (near === undefined) frames.push(wanted);
    return near ?? wanted;
  }))];
  const first = project.moments[0]?.time_sec;
  // An instrument may count from the start of the song or from its first moment, and the step shows least where its count begins.
  const places = { start: at(EARLY.map((n) => n * length)), late: at(LATE.map((n) => n * length)),
    ...(first < length / 2 ? { moment: at(AFTER_FIRST_MOMENT_SEC.map((s) => first + s)) } : {}) };
  frames.sort((a, b) => a - b);
  const { id, default: value } = manifest.controls[0];
  await host.update({ automation: { [id]: [{ time_sec: 0, value: project.controls[id] ?? value }] } });
  const base = new Map();
  for (const f of frames) {
    const before = await shoot(host, f), after = await shoot(host, f + 1), next = await shoot(host, f + 2);
    // Each step is compared with the picture before it, so that is the one that must not be flat.
    base.set(f, { before, after, next, shows: { coarse: spread(before) >= FLAT, fine: spread(after) >= FLAT } });
  }
  const steps = [];
  for (const spec of manifest.controls) {
    const from = project.controls[spec.id], seen = new Map();
    const to = Object.fromEntries(Object.entries(STEPS).map(([size, part]) => {
      const by = (spec.max - spec.min) * part;
      return [size, from + by <= spec.max ? from + by : from - by];
    }));
    await host.update({ automation: { [spec.id]: frames.flatMap((f) => [from, to.coarse, to.fine].map((value, i) => ({ time_sec: (f + i) / FPS, value }))) } });
    for (const [f, { before, after, next }] of base) {
      await shoot(host, f);
      const coarse = await shoot(host, f + 1), fine = await shoot(host, f + 2);
      seen.set(f, { coarse: { constant: change(before, after), moved: change(before, coarse), step: change(after, coarse) },
        fine: { constant: change(after, next), moved: change(after, fine), step: change(next, fine) } });
    }
    const compared = (size) => {
      const middle = (place) => {
        const found = (places[place] ?? []).filter((f) => base.get(f).shows[size]).map((f) => seen.get(f)[size]);
        return found.length ? Object.fromEntries(["constant", "moved", "step"].map((k) => [k, round(median(found.map((s) => s[k])))])) : null;
      };
      const candidates = ["start", "moment"].map((from) => ({ from, ...middle(from) })).filter((e) => e.step !== undefined).sort((a, b) => a.step - b.step);
      return { by: Number((to[size] - from).toPrecision(4)), early: candidates.find((e) => e.step >= SHOWS) ?? candidates[0] ?? null, late: middle("late") };
    };
    steps.push({ id: spec.id, coarse: compared("coarse"), fine: compared("fine") });
  }
  return steps;
}

/**
 * `start(project)` opens a sandbox with the song and this project. `size`: the size to time at. `picture`: the size to compare at.
 * `ran`: false with a `reason` when there was nothing to test.
 */
export async function testAutomation({ start, manifest, raw, project: own, size, picture }) {
  const controls = manifest.controls ?? [], length = raw.duration_sec;
  if (!controls.length) return { ran: false, reason: "no_controls" };
  // The film may hold curves of its own.
  const project = { ...own, automation: undefined };
  const open = [], begin = async (p) => { const host = await start(p); open.push(host); return host; };
  const shoot = async (host, frame) => {
    const pixels = new Uint8Array((await host.draw(still(frame), { ...picture, capture: true })).pixels);
    if (pixels.length !== picture.width * picture.height * 4) throw new Error(`the picture at ${frame / FPS} s has ${pixels.length} bytes`);
    return pixels;
  };
  const seconds = Math.min(RAMP_SEC, length), count = Math.floor(seconds * FPS);
  try {
    const constant = await begin(project);
    if (!constant.frameControls) return { ran: false, reason: "no_frame_controls_hook", controls: controls.map((c) => c.id) };
    if (count < LEAST_FRAMES) return { ran: false, reason: "song_too_short", controls: controls.map((c) => c.id) };
    const from = Math.min(Math.round(busiestStart({ raw, project }, seconds) * FPS), Math.max(0, Math.floor(length * FPS) - count));
    const frames = Array.from({ length: count }, (_, i) => from + i);
    const automated = { ...project, automation: rampAll(controls, from / FPS, (from + count - 1) / FPS) };
    const ramped = await begin(automated);
    const time = await compareTimes({ constant, ramped, frames, size });
    const seek = await compareSeeks({ ramped, fresh: await begin(automated), frames, size: picture, shoot });
    const steps = await compareSteps({ host: constant, manifest, project, length, shoot });
    return { ran: true, reason: "controls_ramped", controls: controls.map((c) => c.id), from_sec: round(from / FPS), to_sec: round((from + count - 1) / FPS), time, seek, steps };
  } finally {
    for (const host of open) host.stop();
  }
}
