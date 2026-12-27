/**
 * Runs inside the sandbox, beside the instrument, and only for `check.mjs --only passes`: the host hands this file over as text and
 * `frame.html` loads it. It gives every pass of a picture a pair of timestamps, so the instrument itself needs no change.
 */

/** Two a pass. One query set holds at most 4096. */
const QUERIES = 1024, BYTES = 8;
/** Without its developer features Chrome clears the lowest 16 bits, which leaves steps of about 0.07 ms. */
const ROUNDED_NS = 65536n;

/** From one pair of timestamps in nanoseconds. A pass that never ran leaves both at zero, and a card may reset its clock between them. */
function timeOf(begin, end) {
  if (begin === 0n && end === 0n) return { ms: null, reason: "not_run" };
  if (begin === 0n || end < begin) return { ms: null, reason: "unusable_time" };
  return { ms: Number(end - begin) / 1e6 };
}

/**
 * `start()` before a picture is drawn, `stop()` right after `draw` has returned, and `read()` once the picture has been timed, as that gives
 * the card work of its own. It answers with
 * `{supported, js_ms, rounded, passes: [{label, kind, ms, reason}]}` in the order the passes began. `ms` is null when a pass has no
 * time, and `reason` then says why. Without `timestamp-query` nothing is wrapped, and only `js_ms` is known.
 */
export function profilePasses(device) {
  const supported = device.features.has("timestamp-query");
  const createEncoder = device.createCommandEncoder;
  // Made ahead, so that a picture does not pay for it.
  const createSet = () => (supported ? device.createQuerySet({ type: "timestamp", count: QUERIES }) : null);
  let picture = null, spare = createSet();

  /** The descriptor to begin the pass with: the instrument's own, or one that adds a pair of timestamps to it. */
  function timed(kind, descriptor) {
    if (!picture) return descriptor;
    const pass = { label: String(descriptor?.label ?? ""), kind, at: null };
    picture.passes.push(pass);
    if (descriptor?.timestampWrites !== undefined) { pass.reason = "own_timestamps"; return descriptor; }
    if (picture.used + 2 > QUERIES) { pass.reason = "too_many_passes"; return descriptor; }
    pass.at = picture.used;
    picture.used += 2;
    const timestampWrites = { querySet: picture.querySet, beginningOfPassWriteIndex: pass.at, endOfPassWriteIndex: pass.at + 1 };
    // Reads every other field from the instrument's own object, so that a getter of a class still finds its private fields.
    return new Proxy({}, { get: (_, name) => (name === "timestampWrites" ? timestampWrites : descriptor?.[name]) });
  }

  if (supported) device.createCommandEncoder = (...args) => {
    const encoder = createEncoder.apply(device, args);
    for (const [name, kind] of [["beginRenderPass", "render"], ["beginComputePass", "compute"]]) {
      const begin = encoder[name];
      encoder[name] = (descriptor) => begin.call(encoder, timed(kind, descriptor));
    }
    return encoder;
  };

  return { supported, start() {
    // A new set for every picture: in a used one, a pass that never ran would show the time of an earlier picture. None is destroyed,
    // because an instrument may still hold an encoder that names it.
    const mine = { passes: [], used: 0, querySet: spare ?? createSet() };
    spare = null;
    if (supported) picture = mine;
    const started = performance.now();
    let js_ms;
    return {
      stop() {
        js_ms = performance.now() - started;
        picture = null;
      },
      async read() {
        let times = [];
        if (mine.used) {
          const size = mine.used * BYTES;
          const resolved = device.createBuffer({ size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
          const answer = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
          const encoder = createEncoder.call(device);
          encoder.resolveQuerySet(mine.querySet, 0, mine.used, resolved, 0);
          encoder.copyBufferToBuffer(resolved, 0, answer, 0, size);
          device.queue.submit([encoder.finish()]);
          resolved.destroy();   // the card still finishes what was submitted
          await answer.mapAsync(GPUMapMode.READ);
          times = [...new BigUint64Array(answer.getMappedRange())];
          answer.destroy();
        }
        spare ??= createSet();
        const written = times.filter((t) => t !== 0n);
        return {
          supported, js_ms, rounded: written.length > 0 && written.every((t) => t % ROUNDED_NS === 0n),
          passes: mine.passes.map(({ label, kind, at, reason }) => ({ label, kind, ...(at === null ? { ms: null, reason } : timeOf(times[at], times[at + 1])) })),
        };
      },
    };
  } };
}
