// 48 blades in a ring. Everything that moves is worked out from the song's time, so any moment can be drawn at once.
const GATHER = 0.15;   // seconds in which the ring draws together before a kick

export async function create({ device, format, score, controls, file }) {
  const module = device.createShaderModule({ code: file("ring.wgsl") });
  const pipeline = device.createRenderPipeline({ layout: "auto",
    vertex: { module, entryPoint: "corner" }, fragment: { module, entryPoint: "show", targets: [{ format }] } });
  const uniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniform } }] });

  // Below 0 while a kick is on its way, 1 as it lands, then back to rest.
  const kickAt = (now) => score.hits("kick").reduce((sum, [at, strength]) => {
    const age = now - at;
    if (age < -GATHER || age > 1.5) return sum;
    return sum + strength * (age < 0 ? -0.4 * (1 + age / GATHER) : Math.exp(-age / 0.4));
  }, 0);
  // Many kicks at once push hardly further than one.
  const soft = (x) => (x > 0 ? 1.4 * (1 - Math.exp(-x / 1.4)) : x);
  // Every snare turns the ring by one blade. Further or faster, and the gaps between the blades would flicker.
  const turnAt = (now) => score.hits("snare").reduce((sum, [at]) => sum + (now > at ? 1 - Math.exp((at - now) / 0.3) : 0), 0);

  // Slow drift counts from where the music begins, so a longer intro moves the film and doesn't change it.
  const begins = () => score.sections[0]?.time_sec ?? score.bars[0] ?? 0;

  return {
    update(next) { score = next.score; controls = next.controls; },
    setFrameControls(next) { controls = next; },
    // `plain` asks for the version that an AI video model paints over: a few big grey shapes with the same movement.
    draw({ time, plain }, { view, width, height }) {
      device.queue.writeBuffer(uniform, 0, new Float32Array([width, height, time - begins(), soft(kickAt(time)) * controls.push,
        turnAt(time) / 48, score.signal("lead").at(time), score.signal("bass").at(time), plain ? 1 : 0]));
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
  };
}
