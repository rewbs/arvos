/**
 * The time test's measuring. Between the instrument's own pictures it draws a reference picture whose cost never changes, so
 * that `timing_verdict.mjs` can tell a slow instrument from a card that was busy with other programs.
 */

/**
 * Hardly any work, on a texture of its own, whatever size is asked for. What it takes is then the wait for the card, and says
 * little about how fast the card is: a slow card that has nothing else to do still answers soon.
 */
const REFERENCE_JS = /* js */ `
const SIDE = 16;
const WGSL = \`
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  return vec4(array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  return vec4(pos.xy / \${SIDE}.0, 0.5, 1.0);
}\`;
export async function create({ device, format }) {
  const module = device.createShaderModule({ code: WGSL });
  const pipeline = await device.createRenderPipelineAsync({ layout: "auto", vertex: { module }, fragment: { module, targets: [{ format }] } });
  const own = device.createTexture({ size: [SIDE, SIDE], format, usage: GPUTextureUsage.RENDER_ATTACHMENT }).createView();
  const pass = (encoder, view) => encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }] });
  return {
    update() {},
    draw(_, { view }) {
      const encoder = device.createCommandEncoder(), work = pass(encoder, own);
      work.setPipeline(pipeline);
      work.draw(3);
      work.end();
      pass(encoder, view).end();
      device.queue.submit([encoder.finish()]);
    },
  };
}
`;
export const REFERENCE = {
  manifest: { id: "timing_reference", title: "Timing reference", files: ["main.js"], budget_ms: { preview: 32 }, moments: [] },
  files: { "main.js": REFERENCE_JS },
};
const REFERENCE_SIZE = { width: 64, height: 64 };

const round = (v) => Math.round(v * 100) / 100;
/** The browser may round a very short time down to nothing, and a ratio needs something to divide by. */
const LEAST_MS = 0.01;

/** One measurement, to a hundredth. The sandbox can answer anything, and a time that is no number must not slip through the sums. */
export function measured(ms, time) {
  if (!Number.isFinite(ms) || ms < 0) throw new Error(`the picture at ${time} s came back with no usable time: ${ms}`);
  return round(ms);
}

/** Median, the time 95% stay under, the quietest and the slowest, of `[{time, ms}]`. */
export function summarize(samples) {
  if (!samples.length) throw new Error("no pictures were timed");
  const all = [...samples].sort((a, b) => a.ms - b.ms);
  const pick = (q) => all[Math.min(all.length - 1, Math.floor(q * all.length))];
  return { samples: all.length, median: pick(0.5).ms, p95: pick(0.95).ms, min: all[0].ms, slowest: pick(1) };
}

/** Median and middle half of `ratios`. */
function middleHalf(ratios) {
  const all = [...ratios].sort((a, b) => a - b), at = (q) => { const x = q * (all.length - 1), i = Math.floor(x); return round(all[i] + (all[Math.min(all.length - 1, i + 1)] - all[i]) * (x - i)); };
  return { median: at(0.5), low: at(0.25), high: at(0.75), moments: all.length };
}

/**
 * Draws every time in `spots` twice at each size, each followed by the reference. `draw(time, size)` and `drawReference(time,
 * size)` answer with milliseconds. The reference is summed up for each size, because the card may be busy during only one.
 * `without_wait`: the same pictures, each with the time taken off that the reference after it took.
 */
export async function measureTiming({ draw, drawReference, sizes, spots }) {
  const timing = [], every = [];
  for (const size of sizes) {
    // The first pictures at a new size also pay for its textures.
    for (const t of spots.slice(0, 4)) { await draw(t, size); await drawReference(t, REFERENCE_SIZE); }
    const own = [], reference = [];
    for (const t of [...spots, ...spots]) {
      own.push({ time: t, ms: measured(await draw(t, size), t) });
      reference.push({ time: t, ms: measured(await drawReference(t, REFERENCE_SIZE), t) });
    }
    const { samples, min, ...rest } = summarize(own);
    // Picture by picture: the slowest pictures and the longest waits need not be the same ones.
    const alone = summarize(own.map(({ time, ms }, i) => ({ time, ms: Math.max(0, ms - reference[i].ms) })));
    timing.push({ ...size, ...rest, min, reference: summarize(reference), without_wait: { median: round(alone.median), p95: round(alone.p95) } });
    every.push(...reference);
  }
  return { timing, timing_reference: summarize(every) };
}

/**
 * How much longer the instrument takes than another version of it. Both draw a moment right after each other, so a load or a clock that changes
 * over seconds slows both, and only their ratio counts. Whichever goes first is the other one the second time, and the two ratios of a moment
 * are averaged, so that going first favours neither. Above 1 the instrument itself takes longer.
 *
 * `start()` gives the other version in a sandbox of its own, and `draw(host, time, size)` answers with milliseconds. It only informs, so it
 * never throws and ends after `left_ms`, also when the other version hangs. Run it after `measureTiming`, whose times it would disturb.
 */
export async function compareVersions({ host, start, draw, sizes, spots, left_ms }) {
  let other, timer, over = false;
  const work = async () => {
    const fresh = await start();
    if (over) { fresh.stop(); return null; }
    other = fresh;
    const timed = async (from, t, size) => measured(await draw(from, t, size), t), compared = [];
    for (const size of sizes) {
      // The first look at a moment at a new size may cost more, and `measureTiming` has already had this version draw them all.
      for (const t of spots) for (const from of [host, other]) { await timed(from, t, size); if (over) return null; }
      const ratios = spots.map(() => 1);
      for (let i = 0; i < 2 * spots.length; i++) {
        const moment = i % spots.length, second = (moment + Math.floor(i / spots.length)) % 2 === 1, ms = new Map();
        for (const from of second ? [other, host] : [host, other]) { ms.set(from, Math.max(LEAST_MS, await timed(from, spots[moment], size))); if (over) return null; }
        ratios[moment] *= Math.sqrt(ms.get(host) / ms.get(other));
      }
      compared.push({ width: size.width, height: size.height, ratios });
    }
    return { decision: "compared", reason: "paired_pictures", ...middleHalf(compared.flatMap((c) => c.ratios)), sizes: compared.map(({ ratios, ...size }) => ({ ...size, ...middleHalf(ratios) })) };
  };
  const late = { decision: "skipped", reason: "time_ran_out" };
  if (!(left_ms > 0)) return late;
  const deadline = new Promise((resolve) => { timer = setTimeout(() => { over = true; resolve(late); }, left_ms); });
  try { return await Promise.race([work(), deadline]); } catch (error) {
    const message = String(error?.message ?? error);
    console.warn(`[check] the comparison with another version stopped: ${message}`);
    return { decision: "skipped", reason: "comparison_failed", error: message };
  } finally {
    over = true;
    clearTimeout(timer);
    other?.stop();
  }
}
