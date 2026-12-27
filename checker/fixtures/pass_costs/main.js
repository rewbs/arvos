/**
 * Test fixture for `--only passes`: a light compute pass, a light render pass, one that is far heavier than all others, and two that
 * share a label. The heavy one is neither first nor last, so that only its time can put it first.
 */
const SIDE = 512, STEPS = 1500;
const WGSL = /* wgsl */ `
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  return vec4(array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[i], 0.0, 1.0);
}
@fragment fn heavy(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  var v = pos.xy / ${SIDE}.0;
  for (var i = 0; i < ${STEPS}; i++) { v = fract(sin(v.yx * 1.7 + vec2(0.3, 0.1)) * 1.3 + v); }
  return vec4(v, 0.5, 1.0);
}
@fragment fn light(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> { return vec4(pos.xy / 2000.0, 0.5, 1.0); }
@group(0) @binding(0) var<storage, read_write> places: array<f32, 64>;
@compute @workgroup_size(64) fn place(@builtin(global_invocation_id) id: vec3<u32>) { places[id.x] = f32(id.x); }`;

export async function create({ device, format }) {
  const module = device.createShaderModule({ code: WGSL });
  const pipeline = (entryPoint) => device.createRenderPipelineAsync({ layout: "auto", vertex: { module }, fragment: { module, entryPoint, targets: [{ format }] } });
  const [heavy, light] = await Promise.all([pipeline("heavy"), pipeline("light")]);
  const place = await device.createComputePipelineAsync({ layout: "auto", compute: { module } });
  const places = device.createBuffer({ size: 256, usage: GPUBufferUsage.STORAGE });
  const group = device.createBindGroup({ layout: place.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: places } }] });
  const own = device.createTexture({ size: [SIDE, SIDE], format, usage: GPUTextureUsage.RENDER_ATTACHMENT }).createView();
  return {
    update() {},
    draw({ time }, { view }) {
      const encoder = device.createCommandEncoder();
      const render = (label, to, pipe, loadOp = "clear") => {
        const pass = encoder.beginRenderPass({ label, colorAttachments: [{ view: to, loadOp, storeOp: "store", clearValue: [time % 1, 0.4, 0.6, 1] }] });
        if (pipe) { pass.setPipeline(pipe); pass.draw(3); }
        pass.end();
      };
      const compute = encoder.beginComputePass({ label: "place" });
      compute.setPipeline(place);
      compute.setBindGroup(0, group);
      compute.dispatchWorkgroups(1);
      compute.end();
      render("light", own, light);
      render("heavy", own, heavy);
      render("finish", view);
      render("finish", view, light, "load");
      device.queue.submit([encoder.finish()]);
    },
  };
}
