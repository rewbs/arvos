/**
 * Lets Three.js draw an instrument's pictures. `main.js` imports Three and `openStage`, and hands Three over:
 *
 *     const stage = await openStage(THREE, { device, format });
 *     const show = (now) => { ...place everything for the second `now`...; stage.render(scene, camera); };
 *     await stage.warmUp(show);                                        // last in create
 *     draw: (frame, out) => stage.draw(frame, out, show)
 *
 * Three is made for pages, with a canvas, a clock and a frame loop. An instrument has none of them. See tools/instruments/three.md.
 */
const COPY = (grade) => `
@group(0) @binding(0) var picture: texture_2d<f32>;
@vertex fn corner(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i & 1u) * 4. - 1., f32(i >> 1u) * 4. - 1., 0., 1.); }
@fragment fn add(@builtin(position) at: vec4f) -> @location(0) vec4f { return textureLoad(picture, vec2i(at.xy), 0); }
fn grade(c: vec3f) -> vec3f { ${grade} }
@fragment fn finish(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let c = clamp(grade(max(textureLoad(picture, vec2i(at.xy), 0).rgb, vec3f(0.))), vec3f(0.), vec3f(1.));
  return vec4f(select(1.055 * pow(c, vec3f(1. / 2.4)) - 0.055, 12.92 * c, c <= vec3f(0.0031308)), 1.);
}`;

/**
 * `antialias`: 4 for smooth edges, 0 for none. `grade`: the body of a WGSL function that turns the light `c` of a pixel into the light to
 * show, such as `return c / (1. + c);`. It comes after the motion blur. Three's own `toneMapping` does nothing here.
 */
export async function openStage(THREE, { device, format }, { antialias = 4, grade = "return c;" } = {}) {
  // Deno has none of these, and Three only looks whether they are there.
  self.requestAnimationFrame ??= () => 0;
  self.cancelAnimationFrame ??= () => {};
  self.VideoFrame ??= class {};

  // Three only writes to the console when a shader is wrong, and draws on without it. The host has to hear of it.
  const tellHost = device.onuncapturederror;
  let wrong;
  THREE.setConsoleFunction((kind, ...words) => {
    if (kind !== "error") return console[kind](...words);
    console.error(...words);
    const text = words.map((word) => word?.message ?? word).join(" ");
    if (wrong) { wrong.message += `\n${text}`; return; }
    wrong = new Error(text);   // the line of a shader is added a moment later, and the host reads it later still
    tellHost?.call(device, { error: wrong });
  });
  const check = () => { if (wrong) throw wrong; };

  const canvas = { width: 1, height: 1, style: {}, addEventListener() {}, removeEventListener() {},
    getContext: () => ({ configure() {}, unconfigure() {}, getCurrentTexture() { throw new Error("draw with stage.render: Three has no canvas here"); } }) };
  const renderer = new THREE.WebGPURenderer({ canvas, device, antialias: false });
  await renderer.init();
  device.onuncapturederror = tellHost;   // Three puts its own there
  renderer._animation.stop();
  // TSL's `time` is the film's second, and not how long the page is open. Every instant counts as a frame, or shadows stay behind.
  const clock = renderer._nodes.nodeFrame;
  clock.update = () => { clock.frameId++; };

  const module = device.createShaderModule({ label: "three_stage", code: COPY(grade) });
  const layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "unfilterable-float" } }] });
  const pipeline = (entryPoint, target) => device.createRenderPipeline({ label: `three_stage ${entryPoint}`, layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: "corner" }, fragment: { module, entryPoint, targets: [target] } });
  const part = { srcFactor: "constant", dstFactor: "one" };
  const add = pipeline("add", { format: "rgba16float", blend: { color: part, alpha: part } }), finish = pipeline("finish", { format });

  const target = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, samples: antialias });
  let sum;
  const fit = (width, height) => {
    if (sum?.width === width && sum.height === height) return;
    sum?.destroy();
    sum = device.createTexture({ label: "three_stage sum", size: [width, height], format: "rgba16float", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    renderer.setSize(width, height, false);
    target.setSize(width, height);
  };
  const copy = (how, from, view, loadOp, share = 1) => {
    const encoder = device.createCommandEncoder({ label: "three_stage" });
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp, storeOp: "store" }] });
    pass.setPipeline(how);
    pass.setBlendConstant([share, share, share, share]);
    pass.setBindGroup(0, device.createBindGroup({ layout, entries: [{ binding: 0, resource: from.createView() }] }));
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
  };
  const shoot = (now, show) => {
    clock.time = now;
    clock.deltaTime = 0;
    clock.update();
    renderer.info.reset();
    renderer.setRenderTarget(target);
    renderer.clear();   // `show` may draw nothing, and then the picture is black and not the last one
    show(now);
    check();
    return renderer.backend.get(target.texture).texture;
  };

  return {
    renderer,
    /** Draws the scene in the shape of the picture. */
    render(scene, camera) {
      const aspect = sum.width / sum.height;
      if (camera.isPerspectiveCamera && camera.aspect !== aspect) { camera.aspect = aspect; camera.updateProjectionMatrix(); }
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
    },
    /** Draws one small picture that nobody sees, so that all shaders are ready and a wrong one stops the instrument from loading. */
    async warmUp(show, now = 0) {
      fit(64, 36);
      shoot(now, show);
      await device.queue.onSubmittedWorkDone();
      check();
    },
    /** The picture of `frame` in `out`, both as `draw` got them. `show(now)` is called for every instant that the motion blur blends. */
    draw({ time, duration, samples, shutter }, { view, width, height }, show) {
      check();
      fit(width, height);
      for (let k = 0; k < samples; k++) {
        const light = shoot(time + ((k + 0.5) / samples - 0.5) * shutter * duration, show);
        if (samples === 1) return copy(finish, light, view, "clear");
        copy(add, light, sum.createView(), k ? "load" : "clear", 1 / samples);
      }
      copy(finish, sum, view, "clear");
    },
  };
}
