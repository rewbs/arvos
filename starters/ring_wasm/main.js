// Rust decides where 10,560 grains lie, and a few lines of WGSL draw them. The Rust is in source/lib.rs.
export async function create({ device, format, score, controls, file }) {
  const { instance: { exports: rust } } = await WebAssembly.instantiate(file("ring.bin"));
  const grains = rust.points();
  const module = device.createShaderModule({ code: file("grains.wgsl") });
  const glow = { srcFactor: "one", dstFactor: "one" };
  const pipeline = device.createRenderPipeline({ layout: "auto",
    vertex: { module, entryPoint: "place", buffers: [{ arrayStride: 16, stepMode: "instance", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }] }] },
    fragment: { module, entryPoint: "show", targets: [{ format, blend: { color: glow, alpha: glow } }] } });
  // The plain version, for an AI video model to paint over: twelve big discs that ride on grains of the ring, each with a grey of its own.
  const DISCS = 12, ride = (disc) => disc * (48 / DISCS) + 48 * 110;
  const flat = device.createRenderPipeline({ layout: "auto",
    vertex: { module, entryPoint: "place_disc", buffers: [{ arrayStride: 16, stepMode: "instance", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }] }] },
    fragment: { module, entryPoint: "show_disc", targets: [{ format }] } });
  const discs = device.createBuffer({ size: DISCS * 16, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const places = device.createBuffer({ size: grains * 16, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bind = (to) => device.createBindGroup({ layout: to.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniform } }] });
  const group = bind(pipeline), flatGroup = bind(flat);

  // Rust counts from where the music begins, so a longer intro moves the film and doesn't change it.
  let kicks = 0, begins = 0;
  const read = (next) => {
    ({ score, controls } = next);
    begins = score.sections[0]?.time_sec ?? score.bars[0] ?? 0;
    const list = score.hits("kick").slice(0, 2048).map(([at, strength]) => [at - begins, strength]);
    new Float32Array(rust.memory.buffer, rust.kicks(), 4096).set(list.flat());
    kicks = list.length;
  };
  read({ score, controls });
  // The light follows the melody a little smoothed. Note by note, a fast one would flash more than three times a second.
  const leadAt = (now) => [-0.2, -0.1, 0, 0.1, 0.2].reduce((sum, off) => sum + score.signal("lead").at(now + off) / 5, 0);

  return {
    update: read,
    setFrameControls(next) { controls = next; },
    draw({ time, plain }, { view, width, height }) {
      rust.place(time - begins, kicks, controls.push, score.signal("bass").at(time));
      if (plain) {
        const all = new Float32Array(rust.memory.buffer, rust.places(), grains * 4);
        device.queue.writeBuffer(discs, 0, new Float32Array(Array.from({ length: DISCS }, (_, disc) => [...all.subarray(ride(disc) * 4, ride(disc) * 4 + 3), disc / DISCS]).flat()));
      } else device.queue.writeBuffer(places, 0, rust.memory.buffer, rust.places(), grains * 16);
      device.queue.writeBuffer(uniform, 0, new Float32Array([width, height, leadAt(time), 0]));
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: plain ? [0.16, 0.16, 0.16, 1] : [0, 0, 0, 1] }] });
      pass.setPipeline(plain ? flat : pipeline);
      pass.setBindGroup(0, plain ? flatGroup : group);
      pass.setVertexBuffer(0, plain ? discs : places);
      pass.draw(6, plain ? DISCS : grains);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
  };
}
