/**
 * Finding where an instrument's picture jumps: between two moments a tenth of a millisecond apart, too close for anything to have
 * moved, it shows something else. Works with single-sample pictures of RGBA bytes, and needs no graphics card itself.
 */

/** Pixels along the side of a patch, in pictures of 320 by 180. */
export const PATCH = 8;
/** Seconds between the two sides of a jump. What moves without jumping, however fast, hardly moves in this time. */
export const GAP_SEC = 1e-4;

/** Each pixel becomes the mean of the nine around it, so that film grain does not look like a shape. RGB only. */
export function soften(pixels, { width, height }) {
  const out = new Float32Array(width * height * 3), rows = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) {
    const at = (i) => pixels[(y * width + Math.min(width - 1, Math.max(0, i))) * 4 + c];
    rows[(y * width + x) * 3 + c] = at(x - 1) + at(x) + at(x + 1);
  }
  for (let y = 0; y < height; y++) for (let i = 0; i < width * 3; i++) {
    const at = (j) => rows[Math.min(height - 1, Math.max(0, j)) * width * 3 + i];
    out[y * width * 3 + i] = (at(y - 1) + at(y) + at(y + 1)) / 9;
  }
  return out;
}

/** How steep the picture is at each pixel, over all three colours together. A change of colour alone hardly changes it. */
function steepness(soft, { width, height }) {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height - 1; y++) for (let x = 0; x < width - 1; x++) {
    const p = (y * width + x) * 3;
    let sum = 0;
    for (let c = 0; c < 3; c++) sum += (soft[p + 3 + c] - soft[p + c]) ** 2 + (soft[p + width * 3 + c] - soft[p + c]) ** 2;
    out[y * width + x] = Math.sqrt(sum);
  }
  return out;
}

/** The mean change in each patch, over the colour that changed most. */
export function patchChanges(a, b, { width, height }) {
  const across = Math.ceil(width / PATCH), sums = new Float32Array(across * Math.ceil(height / PATCH)), sizes = new Uint16Array(sums.length);
  for (let i = 0, p = 0; i < a.length; i += 3, p++) {
    const at = Math.floor(Math.floor(p / width) / PATCH) * across + Math.floor((p % width) / PATCH);
    sums[at] += Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    sizes[at]++;
  }
  return sums.map((v, i) => v / sizes[i]);
}

/** Outlines that are gone in `b`, and new ones, as means over the whole picture. */
export function outlines(a, b, size) {
  const before = steepness(a, size), after = steepness(b, size);
  let gone = 0, fresh = 0;
  for (let i = 0; i < before.length; i++) { const d = after[i] - before[i]; if (d > 2) fresh += d; else if (d < -2) gone -= d; }
  return { gone: gone / before.length, fresh: fresh / before.length };
}
/** How much more one half changed than the other, in the patch where that differs most. What moves evenly changes both alike. */
const lead = (one, other) => one.reduce((most, v, i) => Math.max(most, v - other[i]), 0);

/**
 * Halves the time between two pictures, each time keeping the half with the jump, until its sides are `GAP_SEC` apart.
 * `look(time)` gives a softened picture. Null when there is hardly a change, or no jump in it.
 */
export async function locate(look, from, to, size, { least = 4 } = {}) {
  let a = { time: from, soft: await look(from) }, b = { time: to, soft: await look(to) };
  if (Math.max(...patchChanges(a.soft, b.soft, size)) < least) return null;
  while (b.time - a.time > GAP_SEC) {
    const time = (a.time + b.time) / 2, m = { time, soft: await look(time) };
    const first = patchChanges(a.soft, m.soft, size), second = patchChanges(m.soft, b.soft, size);
    if (lead(first, second) > lead(second, first)) b = m; else a = m;
    if (Math.max(...patchChanges(a.soft, b.soft, size)) < least) return null;
  }
  return { before: a, after: b };
}

/** A patch that changed so little is not part of what jumped. */
const PART = 8;
/** Of all that became brighter or darker, the share of the lesser of the two. Something that moves does both, and a light only one. */
export function bothWays(a, b) {
  let up = 0, down = 0;
  for (let i = 0; i < a.length; i++) { const d = b[i] - a[i]; if (d > PART) up += d; else if (d < -PART) down -= d; }
  return up + down ? Math.min(up, down) / (up + down) : 0;
}

/** The share of the picture that jumped. */
export const shareOf = (changes) => changes.reduce((n, v) => n + (v > PART), 0) / changes.length;

/** The box around the patches that jumped: left, top, right and bottom as shares of the picture. */
export function placeOf(changes, { width, height }) {
  const across = Math.ceil(width / PATCH), down = Math.ceil(height / PATCH), box = [1, 1, 0, 0];
  changes.forEach((v, i) => {
    if (v <= PART) return;
    const x = i % across, y = Math.floor(i / across);
    box[0] = Math.min(box[0], x / across); box[1] = Math.min(box[1], y / down);
    box[2] = Math.max(box[2], (x + 1) / across); box[3] = Math.max(box[3], (y + 1) / down);
  });
  return box.map((v) => Number(v.toFixed(3)));
}
