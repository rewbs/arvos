/**
 * The palette of a shot for an instrument that has no palette logic of its own, one without `"palette": true`: its finished picture is
 * recoloured. How light every point is stays, so shapes, contrast and words do too.
 *
 * The instrument's strongest hue wears the first colour, and the hues a third of the circle further on wear the second and third, with
 * smooth passages between them. Greys take a tint by how light they are. Black and white stay.
 */
import { fromLab, lightness, shotPalette, toLab } from "./shot_palette.js";

const TAU = 2 * Math.PI, clamp = (v) => Math.min(1, Math.max(0, v));
/** Points of the table along each of red, green and blue, and lightnesses at which the inks are worked out. */
export const TABLE = 33;
const LIGHTS = 64;
/** From this much colour on a point goes by its hue, and at none it is a grey. */
const COLOURED = 0.1;
/** How much of the ink at `turn` 0 a hue that far from it wears. */
const wears = (turn) => Math.exp(3 * Math.cos(turn));

/** The hue that the most of these RGBA pixels lie around, in radians: strong colours count for more. 0 for a picture without any. */
export function mainHue(pixels) {
  const bins = new Float64Array(72);
  for (let i = 0; i < pixels.length; i += 4) {
    const [, a, b] = toLab([pixels[i] / 255, pixels[i + 1] / 255, pixels[i + 2] / 255]), c = Math.hypot(a, b);
    if (c > 0.03) bins[Math.floor(((Math.atan2(b, a) / TAU + 1) % 1) * bins.length)] += c;
  }
  let best = 0, most = 0;
  for (let at = 0; at < bins.length; at++) {
    const sum = bins.reduce((all, c, i) => all + c * wears(((i - at) / bins.length) * TAU), 0);
    if (sum > most * (1 + 1e-9)) { most = sum; best = at; }
  }
  return most ? ((best + 0.5) / bins.length) * TAU : 0;
}

/** What each colour becomes, as RGBA bytes for a `TABLE`³ texture: red runs fastest, then green, then blue. `main`: from `mainHue`. */
export function recolourTable(colours, main) {
  const { shine } = shotPalette(colours), order = [0, 1, 2].sort((i, j) => lightness(colours[i]) - lightness(colours[j]));
  const inks = [0, 1, 2].map((ink) => Array.from({ length: LIGHTS + 1 }, (_, i) => toLab(shine(ink, i / LIGHTS))));
  const table = new Uint8Array(TABLE ** 3 * 4), last = TABLE - 1;
  for (let i = 0; i < TABLE ** 3; i++) {
    const [L, a, b] = toLab([i % TABLE, Math.floor(i / TABLE) % TABLE, Math.floor(i / TABLE ** 2)].map((v) => v / last));
    const c = Math.hypot(a, b), hue = Math.atan2(b, a), coloured = clamp(c / COLOURED), light = clamp(L);
    const share = [0, 1, 2].map((ink) => wears(hue - main - (ink * TAU) / 3)), all = share[0] + share[1] + share[2];
    // A grey: the darkest ink in the darks, the lightest in the lights.
    const grey = [];
    [Math.max(0, 1 - 2 * light), 1 - Math.abs(2 * light - 1), Math.max(0, 2 * light - 1)].forEach((v, k) => { grey[order[k]] = v; });
    const strength = 0.35 * (1 - coloured) + coloured * Math.min(1, 0.5 + c / 0.2), at = light * LIGHTS, low = Math.min(LIGHTS - 1, Math.floor(at));
    const ab = [1, 2].map((axis) => strength * [0, 1, 2].reduce((sum, ink) => {
      const w = (share[ink] / all) * coloured + grey[ink] * (1 - coloured), from = inks[ink][low][axis];
      return sum + w * (from + (inks[ink][low + 1][axis] - from) * (at - low));
    }, 0));
    table.set([...fromLab([light, ...ab]).map((v) => Math.round(v * 255)), 255], i * 4);
  }
  return table;
}

const SHADER = `
@group(0) @binding(0) var picture: texture_2d<f32>;
@group(0) @binding(1) var table: texture_3d<f32>;
@group(0) @binding(2) var smoothly: sampler;
@vertex fn corner(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
@fragment fn dyed(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let own = clamp(textureLoad(picture, vec2u(at.xy), 0).rgb, vec3f(0.0), vec3f(1.0));
  return vec4f(textureSampleLevel(table, smoothly, (own * ${TABLE - 1}.0 + 0.5) / ${TABLE}.0, 0.0).rgb, 1.0);
}`;

/** The moments of a song whose pictures tell the main hue. Always the same, so that it is the same wherever a frame is drawn. */
const LOOKS = [0.2, 0.45, 0.7];
const LOOK_SIZE = { width: 160, height: 90 };

/** `draw(frame, target)` draws the instrument's own picture. */
export function createRecolour({ device, format, draw, duration }) {
  const module = device.createShaderModule({ code: SHADER });
  const pipeline = device.createRenderPipeline({ layout: "auto", vertex: { module }, fragment: { module, targets: [{ format }] } });
  const smoothly = device.createSampler({ magFilter: "linear", minFilter: "linear" }), tables = new Map();
  let own, main;

  /** Finds the main hue. It does not change from frame to frame, or the colours would jump. */
  async function look() {
    const { width, height } = LOOK_SIZE, stride = Math.ceil((width * 4) / 256) * 256, size = stride * height;
    const texture = device.createTexture({ size: [width, height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const buffer = device.createBuffer({ size: size * LOOKS.length, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    LOOKS.forEach((share, i) => {
      const time = share * duration;
      draw({ time, duration: 1 / 60, index: Math.round(time * 60), samples: 1, shutter: 0.5 }, { view: texture.createView(), width, height });
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer({ texture }, { buffer, offset: i * size, bytesPerRow: stride }, [width, height]);
      device.queue.submit([encoder.finish()]);
    });
    await buffer.mapAsync(GPUMapMode.READ);
    main = mainHue(new Uint8Array(buffer.getMappedRange()));
    buffer.destroy();
    texture.destroy();
  }

  function tableOf(colours) {
    const key = `${colours.join()}/${main}`;
    if (!tables.has(key)) {
      if (tables.size > 7) tables.delete(tables.keys().next().value);
      const texture = device.createTexture({ size: [TABLE, TABLE, TABLE], dimension: "3d", format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      device.queue.writeTexture({ texture }, recolourTable(colours, main), { bytesPerRow: TABLE * 4, rowsPerImage: TABLE }, [TABLE, TABLE, TABLE]);
      tables.set(key, texture.createView());
    }
    return tables.get(key);
  }

  return {
    look, looked: () => main !== undefined,
    /** The instrument has other controls or moments now, and perhaps other colours. */
    forget() { main = undefined; },
    /** Only after `look`. */
    draw(frame, { view, width, height }, colours) {
      if (own?.width !== width || own?.height !== height) {
        own?.texture.destroy();
        own = { width, height, texture: device.createTexture({ size: [width, height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }) };
      }
      const picture = own.texture.createView();
      draw(frame, { view: picture, width, height });
      const encoder = device.createCommandEncoder(), pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: picture }, { binding: 1, resource: tableOf(colours) }, { binding: 2, resource: smoothly }] }));
      pass.draw(3);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
  };
}
