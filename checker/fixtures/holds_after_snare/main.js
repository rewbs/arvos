/**
 * Test fixture for the note about standing still in loud music: a row of houses that passes at a steady speed, but holds for HOLD seconds after
 * every snare. `check_still_places.mjs` makes others from it: without the hold, and with FLAT, large plain shapes that keep moving.
 */
import { wayOf } from "./way.js";

const HOLD = 0.4, FLAT = 0;
const WGSL = /* wgsl */ `
struct Params { way: f32, flat_shapes: f32, inv_w: f32, inv_h: f32 };
@group(0) @binding(0) var<uniform> u: Params;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  return vec4(array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = pos.xy * vec2(u.inv_w, u.inv_h);
  if (u.flat_shapes > 0.5) {
    let half = step(0.5, fract(uv.x * 2.0 + uv.y * 0.3 + u.way * 0.12));
    return vec4(vec3(0.15, 0.2, 0.3) + half * vec3(0.55, 0.4, 0.2), 1.0);
  }
  let x = uv.x * 7.0 + u.way * 2.6;
  let house = floor(x);
  let roof = 0.35 + 0.3 * fract(house * 0.37);
  let in_window = fract(x) > 0.3 && fract(x) < 0.7 && fract(uv.y * 8.0) > 0.4;
  let wall = vec3(0.2 + 0.4 * fract(house * 0.61));
  let sky = vec3(0.06, 0.08, 0.12);
  return vec4(select(sky, select(wall, vec3(0.95, 0.85, 0.5), in_window), uv.y > roof), 1.0);
}`;

export async function create({ device, format, score }) {
  const module = device.createShaderModule({ code: WGSL });
  const pipeline = await device.createRenderPipelineAsync({ layout: "auto", vertex: { module }, fragment: { module, targets: [{ format }] } });
  const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniform } }] });
  let way = wayOf(score, HOLD);
  return {
    update(next) { way = wayOf(next.score, HOLD); },
    draw({ time }, { view, width, height }) {
      device.queue.writeBuffer(uniform, 0, new Float32Array([way(time), FLAT, 1 / width, 1 / height]));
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
