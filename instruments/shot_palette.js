/**
 * For instruments that declare `"palette": true`: turns the three colours an artist chose for a shot into inks to work with.
 * Lactoseq puts this file beside the instrument's own, as it does with `score.js`.
 *
 * All colours are sRGB from 0 to 1. Lightness is OKLab's, from 0 (black) to 1 (white), so that two colours of the same
 * lightness look equally bright. A palette gives the hues. The instrument keeps its own lights and darks, which is why
 * black-and-white, very dark and nearly identical palettes still make a picture with shape in it.
 */
const clamp = (v, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

export const toLinear = (c) => c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
export const toSrgb = (c) => c.map((v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));

/** `[lightness, a, b]`. */
export function toLab(srgb) {
  const [r, g, b] = toLinear(srgb);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function linearOf([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}
const fits = (lab) => linearOf(lab).every((v) => v >= -1e-4 && v <= 1.0001);

/** The strongest chroma that a screen can show at this lightness, in the direction `[x, y]` of length 1. */
function strongest(L, [x, y]) {
  let low = 0, high = 0.4;
  for (let i = 0; i < 14; i++) { const c = (low + high) / 2; if (fits([L, x * c, y * c])) low = c; else high = c; }
  return low;
}

/** Back to sRGB. A colour that no screen can show loses strength, never its hue or lightness. */
export function fromLab([L, a, b]) {
  const light = clamp(L), c = Math.hypot(a, b), way = c > 1e-6 ? [a / c, b / c] : [1, 0], most = c > 1e-6 && !fits([light, a, b]) ? strongest(light, way) : c;
  return toSrgb(linearOf([light, way[0] * most, way[1] * most]).map((v) => clamp(v))).map((v) => clamp(v));
}

export const lightness = (srgb) => toLab(srgb)[0];

/** How far apart three inks must lie, by hue or else by lightness, to be told from each other. */
const APART = 0.18;
/** Nearly identical colours keep their hues and get different lightnesses. The palette's own order from dark to light stays. */
function apart(labs) {
  const order = [0, 1, 2].sort((i, j) => labs[i][0] - labs[j][0]), L = labs.map(([l]) => l);
  const gap = (i, j) => Math.max(0, APART - Math.hypot(labs[i][1] - labs[j][1], labs[i][2] - labs[j][2]));
  const [low, middle, high] = order;
  L[middle] = Math.max(L[middle], L[low] + gap(low, middle));
  L[high] = Math.max(L[high], L[middle] + gap(middle, high), L[low] + gap(low, high));
  const over = Math.max(0, L[high] - 0.96);
  return labs.map(([, a, b], i) => [Math.max(0.05, L[i] - over), a, b]);
}

/** How far the colour `[x, y]` lies outside everything that can be mixed from `points`. */
function outside(points, [x, y]) {
  let least = Infinity;
  for (const [px, py] of points) for (const [qx, qy] of points) {
    const dx = qx - px, dy = qy - py, long = dx * dx + dy * dy, t = long ? clamp(((x - px) * dx + (y - py) * dy) / long) : 0;
    least = Math.min(least, Math.hypot(x - px - t * dx, y - py - t * dy));
  }
  return least;
}

const LOUD = [[1, 0.16, 0], [1, 0.85, 0], [0.77, 1, 0], [0, 1, 0.4], [0, 0.88, 1], [0.06, 0.19, 1], [0.42, 0.06, 1], [1, 0, 0.66]];
function strangersTo(shade) {
  const points = [0, 1, 2].flatMap((ink) => [0.45, 0.6, 0.75, 0.9].map((light) => toLab(shade(ink, light)).slice(1)));
  // Within a hair of each other counts as equal, so that two nearly equal palettes do not get different accents.
  const list = LOUD.map((c) => { const way = toLab(c).slice(1); return { c, way, odd: Math.round((outside(points, way) / Math.hypot(...way)) * 25) }; });
  const first = list.reduce((best, x) => (x.odd > best.odd ? x : best));
  const clash = (x) => (x === first ? -1 : x.odd / 25 + 1.5 * Math.hypot(x.way[0] - first.way[0], x.way[1] - first.way[1]));
  const second = list.filter((x) => x.odd >= first.odd * 0.5).reduce((best, x) => (clash(x) > clash(best) ? x : best), first);
  return [first.c, second.c];
}

const kept = new Map();
/**
 * What an instrument works with, made once for each palette:
 *
 * - `inks`: the three colours as chosen, only pushed apart where they could not be told from each other. For flat areas.
 * - `shade(ink, light)`: ink 0, 1 or 2 at this lightness, as strong in colour there as the ink is at its own.
 * - `blend(a, b, t, light)`: a mixture of two inks at this lightness.
 * - `recolour(srgb, ink)`: the palette's version of one of the instrument's own colours. It keeps how light that one is.
 * - `ramp(t)`: from the palette's near black (0) to its near white (1), through its inks from dark to light.
 * - `shine(ink, light)`: like `shade`, but not held down in a dark palette. For words and highlights.
 * - `strangers`: two loud colours that no mixture of the palette comes near, the most foreign first and then one that clashes with it. For accents.
 * - `lift`: 1 for most palettes and less for a dark one. All lightnesses are multiplied by it, so that a dark palette gives a darker picture.
 */
export function shotPalette(colours) {
  const key = colours.join();
  if (kept.has(key)) return kept.get(key);
  const own = colours.map(toLab), labs = apart(own), order = [0, 1, 2].sort((i, j) => labs[i][0] - labs[j][0]);
  const lift = clamp(0.55 + 0.6 * Math.max(...colours.map(lightness)), 0.6, 1);
  /** Each ink as a hue and how much of what is possible at its lightness it uses. What is all but grey stays grey. */
  const hues = own.map(([L, a, b]) => {
    const c = Math.hypot(a, b), way = c > 1e-6 ? [a / c, b / c] : [1, 0], share = clamp(c / Math.max(1e-6, strongest(clamp(L, 0.05, 0.95), way))) * smooth(0.008, 0.035, c);
    return { way, share };
  });
  const flat = ({ way, share }, L) => { const c = strongest(L, way) * share; return fromLab([L, way[0] * c, way[1] * c]); };
  const shine = (ink, light) => flat(hues[ink], clamp(light));
  const at = (hue, light) => flat(hue, clamp(light) * lift);
  const between = (a, b, t, light) => {
    if (t <= 0) return at(hues[a], light);
    if (t >= 1) return at(hues[b], light);
    const [p, q] = [a, b].map((i) => toLab(at(hues[i], light)));
    return fromLab(p.map((v, i) => mix(v, q[i], t)));
  };
  const palette = {
    inks: labs.map(([L], i) => (Math.abs(L - own[i][0]) < 1e-9 ? [...colours[i]] : flat(hues[i], L))), lift,
    shade: (ink, light) => at(hues[ink], light), shine, strangers: strangersTo(shine),
    blend: between,
    recolour: (srgb, ink) => at(hues[ink], lightness(srgb)),
    ramp: (t) => { const v = clamp(t), half = v < 0.5; return between(order[half ? 0 : 1], order[half ? 1 : 2], half ? v * 2 : v * 2 - 1, mix(0.07, 0.97, v)); },
  };
  if (kept.size > 15) kept.delete(kept.keys().next().value);
  kept.set(key, palette);
  return palette;
}
