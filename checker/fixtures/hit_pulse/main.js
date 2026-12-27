/**
 * Test fixture for the edited-hits test: drifting stripes that light up with each kick, as strongly as it was hit. The kicks are
 * prepared once and again only when they have changed. As it stands it does that right. `check_edited_hits.mjs` makes the wrong one
 * from it by putting another word in KIND:
 *   summary   looks only at the number of hits and the sum of their strengths, so swapped strengths leave the old picture
 */
const KIND = "compared";
const WGSL = /* wgsl */ `
struct Params { phase: f32, pulse: f32, inv_w: f32, inv_h: f32 };
@group(0) @binding(0) var<uniform> u: Params;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  return vec4(array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = pos.xy * vec2(u.inv_w, u.inv_h);
  let stripe = 0.5 + 0.5 * sin(uv.x * 9.0 + uv.y * 3.0 + u.phase);
  return vec4(vec3(0.2, 0.25, 0.3) + stripe * (0.3 + 0.4 * u.pulse), 1.0);
}`;

const keyOf = (hits) => (KIND === "summary" ? `${hits.length}:${hits.reduce((sum, [, strength]) => sum + strength, 0).toFixed(6)}` : JSON.stringify(hits));

export async function create({ device, format, score }) {
  const module = device.createShaderModule({ code: WGSL });
  const pipeline = await device.createRenderPipelineAsync({ layout: "auto", vertex: { module }, fragment: { module, targets: [{ format }] } });
  const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniform } }] });
  let crest, kicks, key;
  const prepare = (next) => {
    crest = next.moment("crest");
    const hits = next.hits("kick"), found = keyOf(hits);
    if (found !== key) { key = found; kicks = hits.map(([time, strength]) => ({ time, strength })); }
  };
  prepare(score);
  return {
    update(next) { prepare(next.score); },
    draw({ time }, { view, width, height }) {
      const last = kicks.findLast((k) => k.time <= time), pulse = last ? last.strength * Math.exp(-4 * (time - last.time)) : 0;
      device.queue.writeBuffer(uniform, 0, new Float32Array([1.3 * (time - crest), pulse, 1 / width, 1 / height]));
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
