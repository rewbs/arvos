/**
 * The part of the browser's 2D canvas that instruments paint words with, on CanvasKit (Skia as WebAssembly). It runs in the
 * worker that holds the instrument, which has no page and no permissions. Gives `OffscreenCanvas`, `Path2D`, `FontFace`,
 * `self.fonts` and the copy from a canvas to the graphics card, so the instrument and `frame.html` run as they are.
 */
export async function installCanvas({ source, wasm, colours }) {
  const url = URL.createObjectURL(new Blob([`let bytes;const fetch=async()=>new Response(bytes,{headers:{"content-type":"application/wasm"}}),process=undefined,require=undefined,__filename="",__dirname="";export const give=(b)=>{bytes=b;};${source}\nexport default CanvasKitInit;`], { type: "text/javascript" }));
  const kit = await import(url);
  kit.give(wasm);   // CanvasKit can only fetch its other half, and there is no network here
  const CK = await kit.default({ locateFile: (f) => `https://local.invalid/${f}` });
  const provider = CK.TypefaceFontProvider.Make(), known = new Map(), further = new Map(), forms = new Map(), told = new Set();
  /** Families whose one face serves every weight. Asked for a heavier one, CanvasKit would thicken its letters. */
  const anyWeight = new Set();
  const GENERIC = { serif: "tinos", "sans-serif": "arimo", "system-ui": "noto sans", monospace: "noto sans" }, LAST = "noto sans";
  /** A face for every letter of a family, or with `unicodeRange` for further letters, which come after all families asked for. */
  globalThis.FontFace = class FontFace {
    constructor(family, bytes, { unicodeRange, weight = "400" } = {}) { Object.assign(this, { family, bytes, unicodeRange, weight }); }
    async load() { return this; }
  };
  self.fonts = { add({ family, bytes, unicodeRange, weight }) {
    const form = CK.Typeface.MakeTypefaceFromData(bytes);
    if (!form) throw new Error(`the font for ${family} could not be read`);
    const name = unicodeRange ? further.get(bytes) ?? `further letters ${further.size + 1}` : family, seen = unicodeRange && further.has(bytes);
    if (weight.includes(" ")) anyWeight.add(name);
    if (unicodeRange) further.set(bytes, name); else known.set(family.toLowerCase(), name);
    if (seen) return form.delete();
    provider.registerFont(bytes, name);
    forms.set(name, [...(forms.get(name) ?? []), form]);
  } };
  /** The families that are here, in the order asked for. A font that isn't here is told once: a browser may have it installed. */
  const face = (list) => {
    const out = new Set(), key = list.join();
    for (const f of list) { const k = f.toLowerCase(), hit = known.get(k) ?? known.get(GENERIC[k]); if (hit) out.add(hit); }
    if (!known.has(list[0]?.toLowerCase()) && !told.has(key)) { told.add(key); console.log(JSON.stringify({ event: "instrument_fonts", decision: "stand_in", reason: "font_not_shipped", asked: list, used: [...out][0] ?? known.get(LAST) })); }
    for (const f of [...further.values(), known.get(LAST)]) if (f) out.add(f);
    return [...out];
  };
  const checked = new Set();
  /** Without this, a letter that no font has would be painted as an empty box. */
  const checkLetters = (text, families) => {
    const lost = [];
    for (const letter of new Set(text)) {
      if (/[\p{Cc}\p{Cf}\p{Z}\p{Variation_Selector}]/u.test(letter) || checked.has(families + letter)) continue;
      if (families.some((f) => forms.get(f).some((form) => form.getGlyphIDs(letter)[0]))) checked.add(families + letter); else lost.push(letter);
    }
    if (lost.length) throw new Error(`no letters for: ${lost.slice(0, 12).join(" ")}`);
  };
  const BLEND = { "source-over": "SrcOver", "source-in": "SrcIn", "source-out": "SrcOut", "source-atop": "SrcATop", "destination-over": "DstOver", "destination-in": "DstIn",
    "destination-out": "DstOut", "destination-atop": "DstATop", lighter: "Plus", copy: "Src", xor: "Xor", multiply: "Multiply", screen: "Screen", overlay: "Overlay", darken: "Darken", lighten: "Lighten",
    "color-dodge": "ColorDodge", "color-burn": "ColorBurn", "hard-light": "HardLight", "soft-light": "SoftLight", difference: "Difference", exclusion: "Exclusion",
    hue: "Hue", saturation: "Saturation", color: "Color", luminosity: "Luminosity" };
  /** These also change what lies outside the shape that is drawn. */
  const WHOLE = new Set(["copy", "source-in", "source-out", "destination-in", "destination-atop"]);
  const WEIGHT = { normal: 400, bold: 700, lighter: 300, bolder: 700 };
  const WIDTH = { "ultra-condensed": 1, "extra-condensed": 2, condensed: 3, "semi-condensed": 4, normal: 5, "semi-expanded": 6, expanded: 7, "extra-expanded": 8, "ultra-expanded": 9 };
  function parseFont(css) {
    const m = /^(.*?)([\d.]+)px(?:\/\S+)?\s+(.+)$/.exec(css.trim());
    if (!m) throw new Error(`the font ${css} could not be read`);
    const f = { size: +m[2], weight: 400, italic: false, width: null, families: m[3].split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")) };
    for (const w of m[1].trim().split(/\s+/).filter(Boolean)) {
      if (w === "italic" || w === "oblique") f.italic = true; else if (/^\d+$/.test(w)) f.weight = +w; else if (w in WIDTH && w !== "normal") f.width = WIDTH[w]; else if (w in WEIGHT) f.weight = WEIGHT[w];
    }
    return f;
  }
  const px = (s) => parseFloat(s) || 0, inv = (m) => CK.Matrix.invert(m), at = (m, x, y) => [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];
  const rgba = (css) => {
    const m = /^(rgba?|hsla?)\((.*)\)$/i.exec(css.trim());
    if (!m) {
      const name = css.trim().toLowerCase(), hex = name === "transparent" ? "#0000" : colours[name] ?? name;
      if (!/^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.test(hex)) throw new Error(`the colour ${css} is not known here`);
      return CK.parseColorString(hex);
    }
    const p = m[2].split(/[\s,/]+/).filter(Boolean), a = p[3] === undefined ? 1 : p[3].endsWith("%") ? parseFloat(p[3]) / 100 : +p[3];
    if (m[1][0].toLowerCase() === "r") return CK.Color4f(...p.slice(0, 3).map((v) => (v.endsWith("%") ? parseFloat(v) / 100 : v / 255)), a);
    const h = parseFloat(p[0]), s = parseFloat(p[1]) / 100, l = parseFloat(p[2]) / 100, c = (n) => { const k = (n + h / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
    return CK.Color4f(c(0), c(8), c(4), a);
  };
  class Gradient {
    constructor(make) { this.make = make; this.stops = []; }
    addColorStop(at, css) { this.stops.push([at, rgba(css)]); this.stops.sort((a, b) => a[0] - b[0]); }
    shader() { return this.make(this.stops.map((s) => s[1]), this.stops.map((s) => s[0])); }
  }
  const START = () => ({ fillStyle: "#000000", strokeStyle: "#000000", lineWidth: 1, lineJoin: "miter", lineCap: "butt", miterLimit: 10, globalAlpha: 1, globalCompositeOperation: "source-over", font: "10px sans-serif",
    textAlign: "start", textBaseline: "alphabetic", direction: "ltr", letterSpacing: "0px", fontStretch: "normal", fontKerning: "auto", shadowBlur: 0, shadowColor: "rgba(0,0,0,0)", shadowOffsetX: 0, shadowOffsetY: 0,
    imageSmoothingEnabled: true, imageSmoothingQuality: "low", filter: "none" });
  class Path2D {
    /** Written as SVG text, or a copy. */
    constructor(from) { this.kept = from instanceof Path2D ? from.kept.copy() : CK.Path.MakeFromSVGString(String(from ?? "")); if (!this.kept) throw new Error("this path could not be read"); }
  }
  globalThis.Path2D = Path2D;
  class Context {
    /** Setting anything this canvas doesn't know is an error. A browser would paint something else than we do. */
    constructor(canvas) { this.canvas = canvas; this.start(); Object.preventExtensions(this); }
    start() { this.path?.delete(); Object.assign(this, START()); this.stack = []; this.path = new CK.PathBuilder(); this.m = CK.Matrix.identity(); this.sk = this.canvas.surface.getCanvas(); this.sk.clear(CK.TRANSPARENT); }
    save() { this.sk.save(); this.stack.push([Object.fromEntries(Object.keys(START()).map((k) => [k, this[k]])), this.m]); }
    restore() { const s = this.stack.pop(); if (!s) return; this.sk.restore(); Object.assign(this, s[0]); this.m = s[1]; }
    transform(a, b, c, d, e, f) { const t = [a, c, e, b, d, f, 0, 0, 1]; this.sk.concat(t); this.m = CK.Matrix.multiply(this.m, t); }
    setTransform(a, b, c, d, e, f) { if (typeof a === "object") ({ a, b, c, d, e, f } = a); this.resetTransform(); this.transform(a, b, c, d, e, f); }
    resetTransform() { this.sk.concat(inv(this.m)); this.m = CK.Matrix.identity(); }
    translate(x, y) { this.transform(1, 0, 0, 1, x, y); } scale(x, y) { this.transform(x, 0, 0, y, 0, 0); } rotate(r) { this.transform(Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0); }
    /** Points are placed when they are added, so the path is kept in the canvas's own pixels. */
    beginPath() { this.path.delete(); this.path = new CK.PathBuilder(); } closePath() { this.path.close(); }
    moveTo(x, y) { this.path.moveTo(...at(this.m, x, y)); } lineTo(x, y) { this.path.lineTo(...at(this.m, x, y)); }
    quadraticCurveTo(...p) { this.path.quadTo(...at(this.m, p[0], p[1]), ...at(this.m, p[2], p[3])); } bezierCurveTo(...p) { this.path.cubicTo(...at(this.m, p[0], p[1]), ...at(this.m, p[2], p[3]), ...at(this.m, p[4], p[5])); }
    add(build, extend = true) { const b = new CK.PathBuilder(); build(b); b.transform(this.m); const p = b.detach(); this.path.addPath(p, extend); p.delete(); b.delete(); }
    rect(x, y, w, h) { this.add((b) => b.addRect(CK.XYWHRect(x, y, w, h)), false); }
    roundRect(x, y, w, h, r = 0) { const q = Array.isArray(r) ? r[0] : r; this.add((b) => b.addRRect(CK.RRectXY(CK.XYWHRect(x, y, w, h), q, q)), false); }
    /** Where the path stands, in the canvas's own pixels, or null for an empty path. */
    tip() {
      const p = this.path.snapshot(), c = p.toCmds(), points = [2, 2, 4, 5, 6, 0]; p.delete();
      let here = null, begun = null;
      for (let i = 0; i < c.length; i += 1 + points[c[i]]) { const n = points[c[i]]; here = n ? [c[i + n - (c[i] === 3 ? 2 : 1)], c[i + n - (c[i] === 3 ? 1 : 0)]] : begun; if (c[i] === 0) begun = here; }
      return here;
    }
    arcTo(x1, y1, x2, y2, r) {
      if (r < 0) throw new Error("the radius of arcTo is negative");
      const tip = this.tip(); if (!tip) return this.moveTo(x1, y1);
      const [x0, y0] = at(inv(this.m), ...tip), a = [x0 - x1, y0 - y1], b = [x2 - x1, y2 - y1], la = Math.hypot(...a), lb = Math.hypot(...b), cross = a[0] * b[1] - a[1] * b[0];
      if (!r || Math.abs(cross) <= 1e-6 * la * lb) return this.lineTo(x1, y1);   // no corner to round
      const half = Math.atan2(Math.abs(cross), a[0] * b[0] + a[1] * b[1]) / 2, far = r / Math.tan(half), [ux, uy, vx, vy] = [a[0] / la, a[1] / la, b[0] / lb, b[1] / lb];
      const out = r / Math.sin(half) / Math.hypot(ux + vx, uy + vy), cx = x1 + (ux + vx) * out, cy = y1 + (uy + vy) * out;
      this.arc(cx, cy, r, Math.atan2(y1 + uy * far - cy, x1 + ux * far - cx), Math.atan2(y1 + vy * far - cy, x1 + vx * far - cx), cross > 0);
    }
    arc(x, y, r, a, b, ccw) { this.ellipse(x, y, r, r, 0, a, b, ccw); }
    ellipse(x, y, rx, ry, turn, a, b, ccw = false) {
      let sweep = b - a; const full = 2 * Math.PI;
      if (!ccw) sweep = sweep >= full ? full : ((sweep % full) + full) % full; else sweep = -sweep >= full ? -full : -(((-sweep % full) + full) % full);
      const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9)), step = sweep / n, k = (4 / 3) * Math.tan(step / 4), c = Math.cos(turn), s = Math.sin(turn);
      const pt = (u, v) => at(this.m, x + u * rx * c - v * ry * s, y + u * rx * s + v * ry * c);
      const first = pt(Math.cos(a), Math.sin(a)); if (this.path.isEmpty?.() ?? false) this.path.moveTo(...first); else this.path.lineTo(...first);
      for (let i = 0, t = a; i < n; i++, t += step) { const [c0, s0, c1, s1] = [Math.cos(t), Math.sin(t), Math.cos(t + step), Math.sin(t + step)]; this.path.cubicTo(...pt(c0 - k * s0, s0 + k * c0), ...pt(c1 + k * s1, s1 - k * c1), ...pt(c1, s1)); }
    }
    paint(stroke) {
      const p = new CK.Paint(), style = stroke ? this.strokeStyle : this.fillStyle; p.setAntiAlias(true);
      if (style instanceof Gradient) { const s = style.shader(); p.setShader(s); s.delete(); p.setAlphaf(this.globalAlpha); } else { const c = rgba(String(style)); p.setColor([c[0], c[1], c[2], c[3] * this.globalAlpha]); }
      if (!BLEND[this.globalCompositeOperation]) throw new Error(`the way of blending ${this.globalCompositeOperation} is not known here`);
      if (!WHOLE.has(this.globalCompositeOperation)) p.setBlendMode(CK.BlendMode[BLEND[this.globalCompositeOperation]]);
      if (stroke) { p.setStyle(CK.PaintStyle.Stroke); p.setStrokeWidth(this.lineWidth); p.setStrokeMiter(this.miterLimit); p.setStrokeJoin(CK.StrokeJoin[{ miter: "Miter", round: "Round", bevel: "Bevel" }[this.lineJoin]]); p.setStrokeCap(CK.StrokeCap[{ butt: "Butt", round: "Round", square: "Square" }[this.lineCap]]); }
      const blur = /^blur\(([\d.]+)px\)$/.exec(this.filter), k = Math.hypot(this.m[0], this.m[3]) || 1, shade = rgba(this.shadowColor);   // neither grows with the drawing's scale
      if (!blur && this.filter !== "none") throw new Error(`the canvas filter ${this.filter} is not known here`);
      let soft = null;
      if (blur && +blur[1]) { soft = CK.ImageFilter.MakeBlur(+blur[1] / k, +blur[1] / k, CK.TileMode.Decal, null); p.setImageFilter(soft); }
      if (shade[3] > 0 && (this.shadowBlur || this.shadowOffsetX || this.shadowOffsetY)) {
        const f = CK.ImageFilter.MakeDropShadow(this.shadowOffsetX / k, this.shadowOffsetY / k, this.shadowBlur / 2 / k, this.shadowBlur / 2 / k, [shade[0], shade[1], shade[2], shade[3] * this.globalAlpha], soft);
        p.setImageFilter(f); f.delete();
      }
      soft?.delete();
      return p;
    }
    /** Has `how` draw, in the blending of the moment. */
    blend(how) {
      if (!WHOLE.has(this.globalCompositeOperation)) return how();
      const layer = new CK.Paint();
      layer.setBlendMode(CK.BlendMode[BLEND[this.globalCompositeOperation]]);
      this.sk.saveLayer(layer);
      try { how(); } finally { this.sk.restore(); layer.delete(); }
    }
    /** The path so far, or the one given, in the units of the moment. */
    now(rule, own) {
      if (own) { const p = own.kept.copy(); p.setFillType(rule === "evenodd" ? CK.FillType.EvenOdd : CK.FillType.Winding); return p; }
      const kept = this.path.snapshot(), b = new CK.PathBuilder(kept); b.transform(inv(this.m)); b.setFillType(rule === "evenodd" ? CK.FillType.EvenOdd : CK.FillType.Winding); const p = b.detach(); b.delete(); kept.delete(); return p; }
    shape(stroke, a, b) { const own = a instanceof Path2D ? a : null, p = this.now(own ? b : a, own), paint = this.paint(stroke); this.blend(() => this.sk.drawPath(p, paint)); p.delete(); paint.delete(); }
    fill(a, b) { this.shape(false, a, b); } stroke(a) { this.shape(true, a); }
    clip(a, b) { const own = a instanceof Path2D ? a : null, p = this.now(own ? b : a, own); this.sk.clipPath(p, CK.ClipOp.Intersect, true); p.delete(); }
    fillRect(x, y, w, h) { const p = this.paint(false); this.blend(() => this.sk.drawRect(CK.XYWHRect(x, y, w, h), p)); p.delete(); }
    strokeRect(x, y, w, h) { const p = this.paint(true); this.blend(() => this.sk.drawRect(CK.XYWHRect(x, y, w, h), p)); p.delete(); }
    clearRect(x, y, w, h) { const p = new CK.Paint(); p.setBlendMode(CK.BlendMode.Clear); this.sk.drawRect(CK.XYWHRect(x, y, w, h), p); p.delete(); }
    lay(text, paint) {
      const f = parseFont(this.font), rtl = this.direction === "rtl", clear = new CK.Paint(), fg = paint ?? new CK.Paint();
      clear.setColor(CK.TRANSPARENT);
      const families = face(f.families);
      checkLetters(String(text), families);
      if (anyWeight.has(families[0])) f.weight = 400;
      const style = { color: CK.BLACK, fontFamilies: families, fontSize: f.size, letterSpacing: px(this.letterSpacing), fontStyle: { weight: { value: f.weight }, width: { value: f.width ?? WIDTH[this.fontStretch] ?? 5 }, slant: f.italic ? CK.FontSlant.Italic : CK.FontSlant.Upright } };
      const b = CK.ParagraphBuilder.MakeFromFontProvider(new CK.ParagraphStyle({ textStyle: { ...style, fontStyle: undefined }, textAlign: CK.TextAlign.Left, textDirection: rtl ? CK.TextDirection.RTL : CK.TextDirection.LTR }), provider);
      const ts = new CK.TextStyle({ ...style, fontStyle: { weight: { value: f.weight }, width: { value: style.fontStyle.width.value }, slant: style.fontStyle.slant } });
      b.pushPaintStyle(ts, fg, clear); b.addText(String(text).replace(/[\t\n\f\r]/g, " ")); const p = b.build(); b.delete(); p.layout(1e6); clear.delete(); if (!paint) fg.delete();
      return { p, width: p.getMaxIntrinsicWidth(), base: p.getAlphabeticBaseline(), size: f.size };
    }
    place(width) { const rtl = this.direction === "rtl", a = this.textAlign; return a === "center" ? -width / 2 : a === "right" || a === (rtl ? "start" : "end") ? -width : 0; }
    text(stroke, text, x, y, most = Infinity) {
      const paint = this.paint(stroke), { p, width, base, size } = this.lay(text, paint), line = p.getLineMetrics()[0], up = line?.ascent ?? size * .8, down = line?.descent ?? size * .2;
      const drop = { alphabetic: 0, top: up, hanging: up * .8, middle: (up - down) / 2, bottom: -down, ideographic: -down }[this.textBaseline] ?? 0;
      const narrow = Math.min(1, most / width);
      if (narrow < 1) { this.sk.save(); this.sk.translate(x, 0); this.sk.scale(narrow, 1); this.sk.translate(-x, 0); }
      this.blend(() => this.sk.drawParagraph(p, x + this.place(width), y - base + drop)); p.delete(); paint.delete();
      if (narrow < 1) this.sk.restore();
    }
    fillText(t, x, y, most) { this.text(false, t, x, y, most); } strokeText(t, x, y, most) { this.text(true, t, x, y, most); }
    measureText(t) { const { p, width, size } = this.lay(t), l = p.getLineMetrics()[0], x = this.place(width), up = l?.ascent ?? size * .8, down = l?.descent ?? size * .2; p.delete(); return { width, actualBoundingBoxLeft: -x, actualBoundingBoxRight: x + width, actualBoundingBoxAscent: up, actualBoundingBoxDescent: down, fontBoundingBoxAscent: up, fontBoundingBoxDescent: down }; }
    createLinearGradient(x0, y0, x1, y1) { return new Gradient((c, s) => CK.Shader.MakeLinearGradient([x0, y0], [x1, y1], c, s, CK.TileMode.Clamp)); }
    createRadialGradient(x0, y0, r0, x1, y1, r1) { return new Gradient((c, s) => CK.Shader.MakeTwoPointConicalGradient([x0, y0], r0, [x1, y1], r1, c, s, CK.TileMode.Clamp)); }
    drawImage(src, ...r) {
      const [sx, sy, sw, sh, x, y, w, h] = r.length === 8 ? r : [0, 0, src.width, src.height, r[0], r[1], r[2] ?? src.width, r[3] ?? src.height];
      const image = src.surface.makeImageSnapshot(), p = this.paint(false), smooth = this.imageSmoothingEnabled; p.setShader(null); p.setColor([0, 0, 0, this.globalAlpha]);
      this.blend(() => this.sk.drawImageRectOptions(image, CK.XYWHRect(sx, sy, sw, sh), CK.XYWHRect(x, y, w, h), smooth ? CK.FilterMode.Linear : CK.FilterMode.Nearest, smooth && this.imageSmoothingQuality !== "low" ? CK.MipmapMode.Linear : CK.MipmapMode.None, p)); image.delete(); p.delete();
    }
    /** Replaces the pixels, whatever the transform, transparency and blending of the moment are. */
    putImageData(image, x, y, ...part) {
      if (part.length) throw new Error("putImageData of a part of a picture is not known here");
      const { data, width, height } = image;
      if (!this.sk.writePixels(new Uint8Array(data.buffer, data.byteOffset, data.length), width, height, Math.trunc(x), Math.trunc(y), CK.AlphaType.Unpremul, CK.ColorType.RGBA_8888, CK.ColorSpace.SRGB)
        && x < this.canvas.width && y < this.canvas.height && x + width > 0 && y + height > 0) throw new Error("the canvas could not be written");
    }
    getImageData(x, y, width, height) { return { width, height, colorSpace: "srgb", data: new Uint8ClampedArray(this.canvas.pixels(x, y, width, height, false).buffer) }; }
  }
  // What a browser's canvas has and this one doesn't: asking for it is an error too, not `undefined`.
  for (const name of ["wordSpacing", "fontVariantCaps", "textRendering", "lineDashOffset", "lang", "setLineDash", "getLineDash", "getTransform", "createPattern", "createConicGradient", "createImageData", "isPointInPath", "isPointInStroke", "reset"]) {
    const unknown = () => { throw new Error(`${name} of a canvas is not known here`); };
    Object.defineProperty(Context.prototype, name, { get: unknown, set: unknown });
  }
  /** The pixels of a surface lie outside JavaScript's memory, and are only given back by `dispose`. */
  const forgotten = new FinalizationRegistry((held) => held.surface.dispose());
  globalThis.OffscreenCanvas = class OffscreenCanvas {
    #w; #h; #ctx; #held = {};
    constructor(w, h) { forgotten.register(this, this.#held); this.#w = Math.max(0, w | 0); this.#h = Math.max(0, h | 0); this.fresh(); }
    get surface() { return this.#held.surface; }
    fresh() { this.#held.surface?.dispose(); this.#held.surface = CK.MakeSurface(Math.max(1, this.#w), Math.max(1, this.#h)); if (!this.surface) throw new Error(`no room for a canvas of ${this.#w}x${this.#h}`); this.#ctx?.start(); }
    get width() { return this.#w; } set width(v) { this.#w = Math.max(0, v | 0); this.fresh(); } get height() { return this.#h; } set height(v) { this.#h = Math.max(0, v | 0); this.fresh(); }
    getContext(kind) { if (kind !== "2d") throw new Error(`no ${kind} canvas here`); return this.#ctx ??= new Context(this); }
    /** RGBA rows. What lies outside the canvas is empty. */
    pixels(x, y, w, h, premultiplied) {
      const out = new Uint8Array(w * h * 4), x0 = Math.max(0, x), y0 = Math.max(0, y), cw = Math.min(this.#w, x + w) - x0, ch = Math.min(this.#h, y + h) - y0;
      if (cw <= 0 || ch <= 0) return out;
      this.surface.flush(); const image = this.surface.makeImageSnapshot();
      const got = image.readPixels(x0, y0, { width: cw, height: ch, colorType: CK.ColorType.RGBA_8888, alphaType: premultiplied ? CK.AlphaType.Premul : CK.AlphaType.Unpremul, colorSpace: CK.ColorSpace.SRGB }); image.delete();
      if (!got) throw new Error("the canvas could not be read");
      for (let r = 0; r < ch; r++) out.set(got.subarray(r * cw * 4, (r + 1) * cw * 4), ((r + y0 - y) * w + x0 - x) * 4);
      return out;
    }
  };
  GPUQueue.prototype.copyExternalImageToTexture = function ({ source, origin = [0, 0], flipY = false }, { texture, mipLevel = 0, origin: to = [0, 0, 0], premultipliedAlpha = false }, size) {
    const [w, h = 1] = Array.isArray(size) ? size : [size.width, size.height], [x, y] = Array.isArray(origin) ? origin : [origin.x ?? 0, origin.y ?? 0];
    const channels = { r8unorm: 1, rg8unorm: 2, rgba8unorm: 4, "rgba8unorm-srgb": 4, bgra8unorm: 4, "bgra8unorm-srgb": 4 }[texture.format];
    if (!channels) throw new Error(`cannot copy a canvas to ${texture.format}`);
    let data = source.pixels(x, y, w, h, premultipliedAlpha);
    if (flipY) { const f = new Uint8Array(data.length); for (let r = 0; r < h; r++) f.set(data.subarray(r * w * 4, (r + 1) * w * 4), (h - 1 - r) * w * 4); data = f; }
    if (texture.format.startsWith("bgra")) for (let i = 0; i < data.length; i += 4) [data[i], data[i + 2]] = [data[i + 2], data[i]];
    if (channels < 4) { const f = new Uint8Array(w * h * channels); for (let i = 0; i < w * h; i++) for (let c = 0; c < channels; c++) f[i * channels + c] = data[i * 4 + c]; data = f; }
    this.writeTexture({ texture, mipLevel, origin: to }, data, { bytesPerRow: w * channels, rowsPerImage: h }, [w, h]);
  };
}
