/**
 * Stands in for the graphics card and for the canvas that letters are painted on. It draws nothing. It has the calls of the real
 * ones and no others, so that a mistyped name still fails, and it keeps what is written to buffers. It does not know the rules of
 * WebGPU, but for the few that `Card` tests.
 */
const LIMITS = {
  maxTextureDimension1D: 8192, maxTextureDimension2D: 16384, maxTextureDimension3D: 2048, maxTextureArrayLayers: 256, maxBindGroups: 4,
  maxBindGroupsPlusVertexBuffers: 24, maxBindingsPerBindGroup: 1000, maxDynamicUniformBuffersPerPipelineLayout: 8,
  maxDynamicStorageBuffersPerPipelineLayout: 4, maxSampledTexturesPerShaderStage: 16, maxSamplersPerShaderStage: 16,
  maxStorageBuffersPerShaderStage: 8, maxStorageTexturesPerShaderStage: 4, maxUniformBuffersPerShaderStage: 12,
  maxUniformBufferBindingSize: 65536, maxStorageBufferBindingSize: 2 ** 31 - 4, minUniformBufferOffsetAlignment: 256,
  minStorageBufferOffsetAlignment: 256, maxVertexBuffers: 8, maxBufferSize: 2 ** 31, maxVertexAttributes: 16,
  maxVertexBufferArrayStride: 2048, maxInterStageShaderVariables: 16, maxColorAttachments: 8, maxColorAttachmentBytesPerSample: 32,
  maxComputeWorkgroupStorageSize: 16384, maxComputeInvocationsPerWorkgroup: 256, maxComputeWorkgroupSizeX: 256,
  maxComputeWorkgroupSizeY: 256, maxComputeWorkgroupSizeZ: 64, maxComputeWorkgroupsPerDimension: 65535,
};
const FLAGS = {
  GPUBufferUsage: ["MAP_READ", "MAP_WRITE", "COPY_SRC", "COPY_DST", "INDEX", "VERTEX", "UNIFORM", "STORAGE", "INDIRECT", "QUERY_RESOLVE"],
  GPUTextureUsage: ["COPY_SRC", "COPY_DST", "TEXTURE_BINDING", "STORAGE_BINDING", "RENDER_ATTACHMENT"],
  GPUShaderStage: ["VERTEX", "FRAGMENT", "COMPUTE"], GPUMapMode: ["READ", "WRITE"], GPUColorWrite: ["RED", "GREEN", "BLUE", "ALPHA"],
};

/** A call that the graphics card would refuse. The card says so later, and here it stops at once, so that the line is known. */
export class CardError extends Error {
  constructor(reason, message) { super(message); this.reason = reason; }
}

/** A size or a place in bytes, as the browser takes it: a fraction is cut off, and what is no number is refused. */
function whole(value, what) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n) || n < 0) throw new TypeError(`${what} must be a number from 0 up, not ${value}`);
  return n;
}

class Thing { constructor(spec) { this.label = spec?.label ?? ""; } }
/** A class with these methods, which do nothing. */
const silent = (names, Base = Thing) => {
  const made = class extends Base {};
  for (const name of names.split(" ")) made.prototype[name] = () => {};
  return made;
};
const Debug = silent("pushDebugGroup popDebugGroup insertDebugMarker"), Bound = silent("setPipeline setBindGroup", Debug);
const Drawing = silent("setVertexBuffer setIndexBuffer draw drawIndexed drawIndirect drawIndexedIndirect", Bound);
const RenderPass = silent("setViewport setScissorRect setBlendConstant setStencilReference beginOcclusionQuery endOcclusionQuery executeBundles end", Drawing);
const ComputePass = silent("dispatchWorkgroups dispatchWorkgroupsIndirect end", Bound);
class Bundle extends Drawing { finish(spec) { return new Thing(spec); } }
class Encoder extends silent("copyBufferToTexture copyTextureToBuffer copyTextureToTexture", Debug) {
  copyBufferToBuffer(from, ...rest) {
    const [start, to, at, size = Math.min(from.size - start, to.size - at)] = typeof rest[0] === "object" ? [0, rest[0], 0, rest[1]] : rest;
    from.within("are copied from", start, size);
    to.within("are copied to", at, size);
  }
  clearBuffer(buffer, at = 0, size = buffer.size - at) { buffer.within("are cleared from", at, size); }
  resolveQuerySet(set, first, count, to, at) { to.within("are resolved to", at, count * 8); }
  beginRenderPass(spec) { return new RenderPass(spec); }
  beginComputePass(spec) { return new ComputePass(spec); }
  finish(spec) { return new Thing(spec); }
}
class Pipeline extends Thing { getBindGroupLayout() { return new Thing(); } }
class Shader extends Thing { async getCompilationInfo() { return { messages: [] }; } }
class QuerySet extends silent("destroy") { constructor(spec) { super(spec); this.type = spec.type; this.count = spec.count; } }

class GPUTexture extends silent("destroy") {
  constructor(spec) {
    super(spec);
    const { size } = spec, [width, height = 1, depth = 1] = typeof size === "number" ? [size] : size?.[Symbol.iterator] ? size : [size?.width, size?.height, size?.depthOrArrayLayers];
    Object.assign(this, { width: whole(width, "the width of a texture"), height: whole(height, "the height of a texture"), depthOrArrayLayers: whole(depth, "the layers of a texture"),
      format: spec.format, usage: spec.usage, mipLevelCount: spec.mipLevelCount ?? 1, sampleCount: spec.sampleCount ?? 1, dimension: spec.dimension ?? "2d" });
  }
  createView(spec) { return new Thing(spec); }
}

class GPUBuffer extends silent("destroy") {
  constructor(spec, card) {
    super(spec);
    this.size = whole(spec.size, "the size of a buffer");
    this.usage = spec.usage;
    this.mapState = spec.mappedAtCreation ? "mapped" : "unmapped";
    Object.defineProperties(this, { card: { value: card }, ranges: { value: [], writable: true }, name: { value: card.nameOf(this) } });
  }
  /** Refuses `size` bytes from byte `at` on that don't lie in the buffer. `what` is done with them. */
  within(what, at, size) {
    at = whole(at, "a place in a buffer"); size = whole(size, "a number of bytes");
    const text = `${size} bytes ${what} byte ${at} of ${this.name}, which has ${this.size}`;
    if (at + size > this.size) this.card.refuse("buffer_overrun", text);
    if (at % 4 || size % 4) this.card.refuse("buffer_alignment", `${text}: both must be multiples of 4`);
  }
  async mapAsync() { this.mapState = "mapped"; }
  getMappedRange(at = 0, size = this.size - at) {
    this.within("are mapped from", at, size);
    this.ranges.push({ at, bytes: new ArrayBuffer(size) });
    return this.ranges.at(-1).bytes;
  }
  unmap() {
    if (!(this.usage & MAP_READ)) for (const { at, bytes } of this.ranges) this.card.took(this, at, new Uint8Array(bytes));
    this.ranges = [];
    this.mapState = "unmapped";
  }
}

/** The kind of list this is, also when a class of the instrument's own builds on it. Nothing for bytes of any other kind. */
const kindOf = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag).get;
const isWords = (data) => !ArrayBuffer.isView(data) || ![2, 8].includes(data.BYTES_PER_ELEMENT ?? 1);
/** Every number of a write as it was meant, as far as that can be known: `each(value, byte, whole)`. Four bytes may be a float or a whole number. */
export function eachNumber({ data, kind }, each) {
  if (kind) {
    const values = new globalThis[kind](data.buffer), step = values.BYTES_PER_ELEMENT;
    for (let i = 0; i < values.length; i++) each(Number(values[i]), i * step, !kind.startsWith("Float"));
    return;
  }
  const floats = new Float32Array(data.buffer, 0, data.byteLength >> 2);
  for (let i = 0; i < floats.length; i++) each(floats[i], i * 4, false);
}
const minusOne = 0xffffffff, [INDEX, MAP_READ] = ["INDEX", "MAP_READ"].map((name) => 2 ** FLAGS.GPUBufferUsage.indexOf(name));

export class Card {
  /** Where and when the instrument is at the moment: the run that is on sets `time`. */
  time = null;
  /** What was written since `writes` was last emptied. */
  writes = [];
  textureWrites = 0;
  /** Called with every shader module. */
  onShader = () => {};
  /** Buffer -> where a NaN or an infinity may have been written first, and to how many places in all writes together. */
  oddNumbers = new Map();
  #names = new Map();
  #unnamed = 0;

  /** Buffers with the same label are told apart by a number, and ones without a label by where they are made. */
  nameOf({ label }) {
    if (!label) return `buffer ${++this.#unnamed} without a label${this.placeOf?.(new Error().stack) ?? ""}`;
    const count = (this.#names.get(label) ?? 0) + 1;
    this.#names.set(label, count);
    return count > 1 ? `"${label}" (${count})` : `"${label}"`;
  }

  /** Kept as well as thrown, so that code which catches it does not hide it. */
  refuse(reason, message) { this.fault ??= new CardError(reason, message); throw this.fault; }

  look(buffer, at, data, kind) {
    if (buffer.usage & INDEX) return;   // whole numbers, often two to a word
    eachNumber({ data, kind }, (value, byte, isWhole) => {
      if (isWhole || Number.isFinite(value) || (!kind && new Uint32Array(data.buffer, byte, 1)[0] === minusOne)) return;
      const known = this.oddNumbers.get(buffer.name);
      if (known) known.count++;
      else this.oddNumbers.set(buffer.name, { buffer: buffer.name, byte: at + byte, value: String(value), time: this.time, count: 1 });
    });
  }

  took(buffer, at, data, kind) {
    this.look(buffer, at, data, kind);
    this.writes.push({ buffer: buffer.name, at, data, kind });
  }

  write(buffer, at, given, from = 0, size) {
    const step = ArrayBuffer.isView(given) ? given.BYTES_PER_ELEMENT ?? 1 : 1, base = given.byteOffset ?? 0, all = given.byteLength;
    if (!(all >= 0)) throw new TypeError("writeBuffer takes an ArrayBuffer or a view of one");
    const start = whole(from, "the first number to write") * step, length = size === undefined ? all - start : whole(size, "how much to write") * step;
    at = whole(at, "the place to write to");
    const text = `${length} bytes are written from byte ${at} of ${buffer.name}, which has ${buffer.size}`;
    if (length < 0 || start + length > all) this.refuse("outside_data", `writeBuffer takes ${length} bytes from byte ${start} of data that has ${all}, for ${buffer.name}`);
    if (at + length > buffer.size) this.refuse("buffer_overrun", text);
    if (at % 4 || length % 4) this.refuse("buffer_alignment", `${text}: both must be multiples of 4`);
    const data = new Uint8Array(ArrayBuffer.isView(given) ? given.buffer : given, base + start, length).slice(), name = kindOf.call(given);
    // Raw bytes, and floats, may hold numbers of both kinds side by side. The other lists say what they hold.
    const kind = isWords(given) && !/^(Int32|Uint32)Array$/.test(name) ? undefined : name;
    this.took(buffer, at, data, kind);
  }

  device() {
    const card = this, make = (Kind) => (spec) => new Kind(spec), later = (Kind) => async (spec) => new Kind(spec);
    const device = Object.assign(new Thing(), {
      limits: Object.freeze({ ...LIMITS }), features: new Set(["float32-filterable", "timestamp-query"]), lost: new Promise(() => {}), adapterInfo: { vendor: "", architecture: "" },
      createBuffer: (spec) => new GPUBuffer(spec, card), createTexture: make(GPUTexture), createSampler: make(Thing), createBindGroupLayout: make(Thing),
      createPipelineLayout: make(Thing), createBindGroup: make(Thing), createQuerySet: make(QuerySet), createCommandEncoder: make(Encoder), createRenderBundleEncoder: make(Bundle),
      createShaderModule: (spec) => { card.onShader({ label: spec.label ?? "", code: String(spec.code) }); return new Shader(spec); },
      createRenderPipeline: make(Pipeline), createComputePipeline: make(Pipeline), createRenderPipelineAsync: later(Pipeline), createComputePipelineAsync: later(Pipeline),
      pushErrorScope() {}, popErrorScope: async () => null, addEventListener() {}, removeEventListener() {}, destroy() {},
      queue: Object.assign(new Thing(), {
        submit() {}, onSubmittedWorkDone: async () => {}, copyExternalImageToTexture() {}, writeTexture: () => { card.textureWrites++; },
        writeBuffer: (...given) => card.write(...given),
      }),
    });
    return device;
  }
}

/** The browser's 2D canvas, on which every piece of text leaves a solid block where it would stand. Nothing else leaves a mark. */
const BLANK = { font: "10px sans-serif", textAlign: "start", textBaseline: "alphabetic", letterSpacing: "0px", wordSpacing: "0px", fontKerning: "auto", direction: "ltr", filter: "none",
  fillStyle: "#000000", strokeStyle: "#000000", globalAlpha: 1, globalCompositeOperation: "source-over", lineWidth: 1, lineCap: "butt", lineJoin: "miter", miterLimit: 10, lineDashOffset: 0,
  shadowBlur: 0, shadowColor: "rgba(0, 0, 0, 0)", shadowOffsetX: 0, shadowOffsetY: 0, imageSmoothingEnabled: true, imageSmoothingQuality: "low", m: [1, 0, 0, 1, 0, 0] };
const PATH = "moveTo lineTo quadraticCurveTo bezierCurveTo arcTo arc ellipse rect roundRect closePath";
class Path2D extends silent(`${PATH} addPath`) {}
/** As much of a DOMMatrix as `getTransform` is used for. */
class Transform {
  constructor([a, b, c, d, e, f]) { Object.assign(this, { a, b, c, d, e, f, is2D: true }); }
  get list() { return [this.a, this.b, this.c, this.d, this.e, this.f]; }
  multiply(other) { return new Transform(multiply(this.list, new Transform([other.a, other.b, other.c, other.d, other.e, other.f]).list)); }
  translate(x = 0, y = 0) { return new Transform(multiply(this.list, [1, 0, 0, 1, x, y])); }
  scale(x = 1, y = x) { return new Transform(multiply(this.list, [x, 0, 0, y, 0, 0])); }
  inverse() {
    const [a, b, c, d, e, f] = this.list, k = 1 / (a * d - b * c);
    return new Transform([d * k, -b * k, -c * k, a * k, (c * f - d * e) * k, (b * e - a * f) * k]);
  }
  transformPoint({ x = 0, y = 0 } = {}) { return { x: this.a * x + this.c * y + this.e, y: this.b * x + this.d * y + this.f, z: 0, w: 1 }; }
}
const multiply = ([a, b, c, d, e, f], [g, h, i, j, k, l]) => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];

class Context extends silent(`${PATH} beginPath fill stroke clip fillRect strokeRect setLineDash putImageData`) {
  saved = [];
  constructor(canvas) { super(); this.canvas = canvas; this.reset(); }
  reset() { Object.assign(this, BLANK); this.canvas.ink = []; }
  save() { this.saved.push(Object.fromEntries(Object.keys(BLANK).map((k) => [k, this[k]]))); }
  restore() { Object.assign(this, this.saved.pop()); }
  setTransform(...m) { this.m = m.length === 6 ? m.map(Number) : [m[0]?.a ?? 1, m[0]?.b ?? 0, m[0]?.c ?? 0, m[0]?.d ?? 1, m[0]?.e ?? 0, m[0]?.f ?? 0]; }
  getTransform() { return new Transform(this.m); }
  resetTransform() { this.m = BLANK.m; }
  transform(...m) { this.m = multiply(this.m, m); }
  translate(x, y) { this.transform(1, 0, 0, 1, x, y); }
  scale(x, y) { this.transform(x, 0, 0, y, 0, 0); }
  rotate(r) { this.transform(Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0); }
  box(x, y, w, h) {
    const at = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map((p) => multiply(this.m, [1, 0, 0, 1, ...p]).slice(4)), [xs, ys] = [0, 1].map((i) => at.map((p) => p[i]));
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  clearRect(...where) { const [l, t, r, b] = this.box(...where); this.canvas.ink = this.canvas.ink.filter((i) => i[0] < l || i[1] < t || i[2] > r || i[3] > b); }
  measureText(text) {
    const size = Number(/([\d.]+)px/.exec(this.font)?.[1] ?? 10), width = [...String(text)].length * (size * 0.55 + (parseFloat(this.letterSpacing) || 0));
    const left = { center: 0.5, right: 1, end: 1 }[this.textAlign] ?? 0, up = { top: 0, hanging: 0, middle: 0.5, bottom: 1, ideographic: 1 }[this.textBaseline] ?? 0.78;
    return { width, actualBoundingBoxLeft: left * width, actualBoundingBoxRight: (1 - left) * width, actualBoundingBoxAscent: up * size * 0.95, actualBoundingBoxDescent: (1 - up) * size * 0.95,
      fontBoundingBoxAscent: up * size * 1.15, fontBoundingBoxDescent: (1 - up) * size * 1.15, emHeightAscent: up * size, emHeightDescent: (1 - up) * size, alphabeticBaseline: 0, hangingBaseline: 0.8 * size, ideographicBaseline: -0.2 * size };
  }
  fillText(text, x, y, most = Infinity) {
    if (!String(text).trim()) return;
    const m = this.measureText(text), squeeze = Math.min(1, most / m.width);
    this.canvas.ink.push(this.box(x - m.actualBoundingBoxLeft * squeeze, y - m.actualBoundingBoxAscent, m.width * squeeze, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent));
  }
  strokeText(...given) { this.fillText(...given); }
  drawImage(image, ...where) {
    if (!image?.ink?.length) return;
    const [x, y, w = image.width, h = image.height] = where.length === 8 ? where.slice(4) : where;
    this.canvas.ink.push(this.box(x, y, w, h));
  }
  getLineDash() { return []; }
  isPointInPath() { return false; }
  isPointInStroke() { return false; }
  createLinearGradient() { return { addColorStop() {} }; }
  createRadialGradient() { return { addColorStop() {} }; }
  createConicGradient() { return { addColorStop() {} }; }
  createPattern() { return { setTransform() {} }; }
  createImageData(w, h) { return typeof w === "object" ? new ImageData(w.width, w.height) : new ImageData(w, h); }
  getImageData(x, y, w, h) {
    if (w < 0) [x, w] = [x + w, -w];
    if (h < 0) [y, h] = [y + h, -h];
    const image = new ImageData(w, h), { data, width, height } = image;
    for (const [l, t, r, b] of this.canvas.ink) {
      const from = Math.max(0, Math.round(l) - x), to = Math.min(width, Math.round(r) - x);
      if (to > from) for (let row = Math.max(0, Math.round(t) - y); row < Math.min(height, Math.round(b) - y); row++) data.fill(255, (row * width + from) * 4, (row * width + to) * 4);
    }
    return image;
  }
}
class ImageData {
  constructor(...given) {
    const data = typeof given[0] === "object" ? given.shift() : null, width = Math.trunc(given[0]), height = Math.trunc(given[1] ?? data?.length / 4 / width);
    if (!(width > 0 && height > 0)) throw new RangeError(`a picture must have at least one pixel, not ${given.slice(0, 2).join(" x ")}`);
    Object.assign(this, { width, height, colorSpace: "srgb", data: data ?? new Uint8ClampedArray(width * height * 4) });
  }
}
class OffscreenCanvas {
  #size; #context;
  constructor(width, height) { this.#size = [width, height].map((v) => whole(v, "the size of a canvas")); this.ink = []; }
  get width() { return this.#size[0]; }
  set width(v) { this.#size[0] = whole(v, "the width of a canvas"); this.#context?.reset(); }
  get height() { return this.#size[1]; }
  set height(v) { this.#size[1] = whole(v, "the height of a canvas"); this.#context?.reset(); }
  getContext(kind) { return kind === "2d" ? (this.#context ??= new Context(this)) : null; }
  transferToImageBitmap() { const picture = { width: this.width, height: this.height, ink: this.ink, close() {} }; this.#context?.reset(); return picture; }
}

/** What an instrument finds in the sandbox and not in Node. */
export function installSandbox() {
  const flags = Object.entries(FLAGS).map(([name, list]) => [name, Object.freeze(Object.fromEntries(list.map((flag, i) => [flag, 2 ** i])))]);
  Object.assign(globalThis, Object.fromEntries(flags), { self: globalThis, GPUBuffer, GPUTexture, OffscreenCanvas, Path2D, ImageData,
    fonts: { ready: Promise.resolve(), add() {}, check: () => true, load: async () => [] },
    createImageBitmap: async ({ width, height, ink = [] }) => ({ width, height, ink, close() {} }) });
}
/** Names that the sandbox has and this stand-in does not. */
export const NOT_HERE = /^(DOM(Matrix|Point|Rect|Quad)\w*|VideoFrame|ImageDecoder|FontFace|OffscreenCanvasRenderingContext2D|requestAnimationFrame|GPU\w+) is not defined$/;
