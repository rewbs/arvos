/**
 * Test fixture for the recorded-controls test: stripes that drift, over a fine pattern of song data that is expensive to work out.
 * As it stands it does everything right. `check_automation.mjs` makes the wrong ones from it by putting another word in KIND:
 *   rebuilt     works the song data out again in setFrameControls
 *   remembered  mixes in the control values of the picture before
 *   clock       multiplies the time gone by with a control, so that a small step makes the stripes jump, further the later it is
 *   hits        multiplies the sum of all kicks so far with a control. The stripes repeat, so a coarse step moves them as far early as late
 *   recent      multiplies only what is left of the last few kicks, which is right: they fade, so nothing adds up
 *   no_hook     has no setFrameControls
 */
const KIND = "reused";
const LENGTH = 1 << 17, BUILD_MS = 24;
/** How far a kick pushes the stripes, in radians: for good, by several turns, or for a moment. */
const PUSH = { hits: 40, recent: 4 }, FADE_SEC = 0.4;
const WGSL = /* wgsl */ `
struct Params { phase: f32, glow: f32, inv_w: f32, inv_h: f32 };
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var<storage, read> bed: array<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  return vec4(array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = pos.xy * vec2(u.inv_w, u.inv_h);
  let stripe = 0.5 + 0.5 * sin(uv.x * 9.0 + uv.y * 3.0 + u.phase);
  let fine = bed[u32(uv.y * ${LENGTH - 1}.0)];
  return vec4(vec3(0.25, 0.3, 0.4) + (0.5 * stripe + 0.05 * fine) * u.glow, 1.0);
}`;

export async function create({ device, format, score, controls }) {
  const module = device.createShaderModule({ code: WGSL });
  const pipeline = await device.createRenderPipelineAsync({ layout: "auto", vertex: { module }, fragment: { module, targets: [{ format }] } });
  const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bed = device.createBuffer({ size: LENGTH * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: uniform } }, { binding: 1, resource: { buffer: bed } }] });
  /** Always the same data. It takes at least this long on any computer, so that the test does not depend on a slow one. */
  const build = () => {
    const data = new Float32Array(LENGTH), until = performance.now() + BUILD_MS;
    do { for (let i = 0; i < LENGTH; i++) data[i] = Math.sin(i * 0.02) * Math.cos(i * 0.0007); } while (performance.now() < until);
    device.queue.writeBuffer(bed, 0, data);
  };
  let now = { ...controls }, crest = score.moment("crest"), kicks = score.hits("kick");
  const pushed = (time) => PUSH[KIND] * kicks.reduce((sum, [at]) => sum + (at > time ? 0 : KIND === "hits" ? 1 : Math.exp((at - time) / FADE_SEC)), 0);
  build();
  return {
    ...(KIND === "no_hook" ? {} : { setFrameControls(next) {
      now = KIND === "remembered" ? { ...next, pace: (now.asked ?? now.pace) * 0.5 + next.pace * 0.5, asked: next.pace } : { ...next };
      if (KIND === "rebuilt") build();
    } }),
    update(next) { now = { ...next.controls }; crest = next.score.moment("crest"); kicks = next.score.hits("kick"); build(); },
    draw({ time }, { view, width, height }) {
      const t = 1.3 * (time - crest), phase = KIND === "clock" ? t * now.pace : KIND in PUSH ? t + pushed(time) * now.pace : t + now.pace;
      device.queue.writeBuffer(uniform, 0, new Float32Array([phase, now.glow, 1 / width, 1 / height]));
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
