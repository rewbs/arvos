/**
 * Test fixture for `check.mjs --vary loud`: a white disc on a ground that turns from blue to red with the loudness. See `pose.js` for
 * the two versions. `check_quiet_loud.mjs` makes the second from the first.
 */
import { poser } from "./pose.js";

const WGSL = /* wgsl */ `
struct Params { x: f32, radius: f32, ground: f32, height: f32 };
@group(0) @binding(0) var<uniform> u: Params;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  return vec4(array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let away = distance(pos.xy / u.height, vec2(u.x, 0.5));
  let ground = mix(vec3(0.1, 0.2, 0.6), vec3(0.6, 0.2, 0.1), u.ground);
  return vec4(mix(vec3(1.0), ground, smoothstep(-0.004, 0.004, away - u.radius)), 1.0);
}`;

export async function create({ device, format, score }) {
  const module = device.createShaderModule({ code: WGSL });
  const pipeline = await device.createRenderPipelineAsync({ layout: "auto", vertex: { module }, fragment: { module, targets: [{ format }] } });
  const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniform } }] });
  let pose = poser(score);
  return {
    update(next) { pose = poser(next.score); },
    draw({ time }, { view, height }) {
      const { x, radius, ground } = pose(time);
      device.queue.writeBuffer(uniform, 0, new Float32Array([x, radius, ground, height]));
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
