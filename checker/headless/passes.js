/** The measuring of `check.mjs --only passes`: what each pass of a picture costs. `pass_verdict.mjs` puts it into words. */
import { measured, summarize } from "./timing.js";

const MAX_LABEL = 60;
/** The instrument wrote it, and it ends up in a line of the report. */
const clean = (label) => String(label ?? "").replace(/[\p{C}\s]+/gu, " ").trim().slice(0, MAX_LABEL);
/** Moments closer than this most likely show the same view. */
const SLOWEST = { moments: 3, apart_sec: 3 };
/**
 * The moments at which a pass takes longest, some seconds apart, because making one view cheaper only brings up the next. A picture can be
 * slow by chance, so each moment counts with the fastest of its measurements.
 */
function slowestMoments(samples) {
  const best = new Map(), picked = [];
  for (const { time, ms } of samples) best.set(time, Math.min(ms, best.get(time) ?? Infinity));
  for (const [time, ms] of [...best].sort((a, b) => b[1] - a[1] || a[0] - b[0])) {
    if (picked.length < SLOWEST.moments && picked.every((p) => Math.abs(p.time - time) >= SLOWEST.apart_sec)) picked.push({ time, ms });
  }
  return picked;
}
const sums = (samples) => { const { median, p95 } = summarize(samples); return { median, p95 }; };

/**
 * Sums up `pictures`, each `{time, ms, passes}` as the sandbox answered. Passes that share a label, such as the steps of a bloom, count
 * as one, and their times in a picture are added. A pass without a label goes by its place in the picture. Slowest first.
 * `skipped`: passes without a time, and why. `pass_counts`: the fewest and the most passes in one picture.
 */
export function summarizePasses(pictures) {
  if (!pictures.length) throw new Error("no pictures were timed");
  const groups = new Map(), skipped = new Map(), javascript = [], whole = [], counts = [];
  const names = new Map(), taken = new Set();
  /** What to call a pass in the report. Labels that differ only where they are cut or cleaned get a number, and stay apart. */
  const nameOf = (key, name, kind) => {
    if (!names.has(key)) {
      let free = name;
      for (let n = 2; taken.has(`${kind} ${free}`); n++) free = `${name} #${n}`;
      taken.add(`${kind} ${free}`);
      names.set(key, free);
    }
    return names.get(key);
  };
  let supported = true, rounded = false;
  for (const { time, ms, passes: answer } of pictures) {
    if (!Array.isArray(answer?.passes)) throw new Error(`the picture at ${time} s came back without its passes`);
    supported &&= answer.supported === true;
    rounded ||= answer.rounded === true;
    whole.push({ time, ms: measured(ms, time) });
    javascript.push({ time, ms: measured(answer.js_ms, time) });
    counts.push(answer.passes.length);
    const here = new Map();
    answer.passes.forEach((pass, i) => {
      const label = clean(pass.label), kind = pass.kind === "compute" ? "compute" : "render", order = label ? null : i + 1;
      const key = JSON.stringify([label && String(pass.label), order, kind]), name = nameOf(key, label || `pass ${order}`, kind);
      if (pass.ms === null) {
        const reason = clean(pass.reason) || "unknown", found = skipped.get(key + reason) ?? { name, kind, reason, count: 0 };
        found.count++;
        skipped.set(key + reason, found);
        return;
      }
      if (!Number.isFinite(pass.ms) || pass.ms < 0) throw new Error(`${name} at ${time} s came back with no usable time: ${pass.ms}`);
      const sum = here.get(key) ?? { name, order, kind, ms: 0, times: 0 };
      sum.ms += pass.ms;
      sum.times++;
      here.set(key, sum);
    });
    for (const [key, { ms: cost, times, ...about }] of here) {
      const group = groups.get(key) ?? { ...about, most: 0, samples: [] };
      group.samples.push({ time, ms: measured(cost, time) });
      group.most = Math.max(group.most, times);
      groups.set(key, group);
    }
  }
  const passes = [...groups.values()].map(({ samples, most, ...about }) => {
    const slowest_moments = slowestMoments(samples);
    return { ...about, passes_per_picture: most, pictures: samples.length, ...sums(samples), slowest: slowest_moments[0], slowest_moments };
  })
    .sort((a, b) => b.median - a.median || b.p95 - a.p95);
  return { timestamp_query_supported: supported, times_rounded: rounded, pictures: pictures.length, passes, skipped: [...skipped.values()],
    pass_counts: { min: Math.min(...counts), max: Math.max(...counts) }, javascript: sums(javascript), whole: sums(whole) };
}

/** Draws every time in `spots` three times at one size, and leaves the first round out: it also pays for textures and warms the card up. */
export async function measurePasses({ draw, size, spots, log }) {
  for (const t of spots) await draw(t, size);
  const pictures = [];
  for (const time of [...spots, ...spots]) {
    const { ms, passes } = await draw(time, size);
    pictures.push({ time, ms, passes });
  }
  const { width, height } = size, report = { width, height, ...summarizePasses(pictures) };
  await log("instrument_pass_timing", { timestamp_decision: report.timestamp_query_supported ? "wrapped" : "left_out", timestamp_query_supported: report.timestamp_query_supported,
    times_rounded: report.times_rounded, pictures: report.pictures, passes: report.passes.length, skipped: report.skipped,
    slowest: report.passes.map(({ name, kind, slowest_moments }) => ({ name, kind, slowest_moments })) });
  return report;
}
