/**
 * Test fixture for dark frames and drum hits: drifting stripes in the colour of `tint.bin`, of which the left part turns black.
 * `check_black_patch.mjs` puts another word in DARK for the second case:
 *   swap    from each snare to the next kick, on purpose
 *   alone   for a single frame a little after the moment, where no hit is
 */
const DARK = "swap";
const WGSL = /* wgsl */ `
struct Params { tint: vec4<f32>, phase: f32, dark: f32, inv_w: f32, pad: f32 };
@group(0) @binding(0) var<uniform> u: Params;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  return vec4(array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let x = pos.x * u.inv_w;
  if (u.dark > 0.5 && x < 0.3) { return vec4(0.0, 0.0, 0.0, 1.0); }
  return vec4(u.tint.rgb * (0.7 + 0.3 * sin(x * 9.0 + u.phase)), 1.0);
}`;

export async function create({ device, format, score, file }) {
  const tint = new Float32Array(file("tint.bin")), module = device.createShaderModule({ code: WGSL });
  const pipeline = await device.createRenderPipelineAsync({ layout: "auto", vertex: { module }, fragment: { module, targets: [{ format }] } });
  const uniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniform } }] });
  let now = score;
  const last = (track, time) => now.hits(track).findLast(([t]) => t <= time)?.[0] ?? -Infinity;
  const isDark = (time) => (DARK === "swap" ? last("snare", time) > last("kick", time) : Math.abs(time - now.moment("crest") - 0.05) < 0.5 / 60);
  return {
    update(next) { now = next.score; },
    draw({ time }, { view, width }) {
      device.queue.writeBuffer(uniform, 0, new Float32Array([...tint, 1.3 * (time - now.moment("crest")), isDark(time) ? 1 : 0, 1 / width, 0]));
      const encoder = device.createCommandEncoder(), pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
  };
}
