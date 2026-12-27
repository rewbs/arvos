/**
 * Test fixture for the motion blur test: slowly drifting stripes that change direction at the cut, and a small dark figure that every
 * kick throws to the other side. `film.js` says what each instant shows, and how the tests make the wrong ones.
 */
import { instantsOf, planThrows } from "./film.js";

const MOST_SAMPLES = 16;
const WGSL = /* wgsl */ `
struct Params { size: vec2<f32>, count: f32, pad: f32, instants: array<vec4<f32>, ${MOST_SAMPLES}> };
@group(0) @binding(0) var<uniform> u: Params;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  return vec4(array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = pos.xy / u.size;
  var sum = vec3(0.0);
  for (var k = 0u; k < u32(u.count); k++) {
    let now = u.instants[k];
    let along = select(uv.y * 9.0, uv.x * 16.0, now.x > 0.5);
    let sky = vec3(0.2, 0.3, 0.45) + 0.35 * (0.5 + 0.5 * sin(along * 3.0 + now.z));
    let away = abs(uv - vec2(0.5 + 0.2 * now.y, 0.5)) / vec2(0.03, 0.16);
    sum += select(sky, vec3(0.02), max(away.x, away.y) < 1.0);
  }
  return vec4(pow(sum / u.count, vec3(1.0 / 2.2)), 1.0);
}`;

export async function create({ device, format, score }) {
  const module = device.createShaderModule({ code: WGSL });
  const pipeline = await device.createRenderPipelineAsync({ layout: "auto", vertex: { module }, fragment: { module, targets: [{ format }] } });
  const uniform = device.createBuffer({ size: 16 + 16 * MOST_SAMPLES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniform } }] });
  let film;
  const prepare = (next) => { film = { cut: next.moment("cut"), throws: planThrows(next.hits("kick")) }; };
  prepare(score);
  return {
    update(next) { prepare(next.score); },
    draw(frame, { view, width, height }) {
      const instants = instantsOf(frame, film);
      device.queue.writeBuffer(uniform, 0, new Float32Array([width, height, instants.length, 0,
        ...instants.flatMap(({ now, scene, place }) => [scene, place, 1.3 * (now - film.cut), 0])]));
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
