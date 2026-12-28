/** Comparing two pictures of RGBA bytes, and saving one. */

/** Mean change per colour channel, in steps of 255. */
export function change(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return sum / (a.length * 0.75);
}

/** Two pictures of the same moment that differ by more than this are not the same picture. */
export const SAME = 0.05;

/** From the darkest to the lightest pixel, in green. */
export const spread = (p) => { let lo = 255, hi = 0; for (let i = 0; i < p.length; i += 4) { lo = Math.min(lo, p[i + 1]); hi = Math.max(hi, p[i + 1]); } return hi - lo; };

/** A block without a pixel that differs from its right or lower neighbour by this much, over all three colours together, is empty. */
export const EMPTY = { block: [20, 15], edge: 40, shown: 5 };

/** The share of a picture's blocks without any edge in them. One thin line empties none but its own, while `spread` takes the picture for full. */
export function emptyShare(p, { width, height }) {
  const [wide, high] = EMPTY.block, across = Math.ceil(width / wide), full = new Uint8Array(across * Math.ceil(height / high));
  const differs = (a, b) => Math.abs(p[a] - p[b]) + Math.abs(p[a + 1] - p[b + 1]) + Math.abs(p[a + 2] - p[b + 2]) >= EMPTY.edge;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const block = Math.floor(y / high) * across + Math.floor(x / wide), at = (y * width + x) * 4;
    if (!full[block] && ((x + 1 < width && differs(at, at + 4)) || (y + 1 < height && differs(at, at + width * 4)))) full[block] = 1;
  }
  return full.reduce((n, v) => n + (v ? 0 : 1), 0) / full.length;
}

/** The emptiest of `pictures`, a map from a time to its bytes, and the median to compare them with. */
export function emptiest(pictures, size) {
  const round = (v) => Number(v.toFixed(3));
  const all = [...pictures].map(([time, pixels]) => ({ time, empty_share: round(emptyShare(pixels, size)) })).sort((a, b) => b.empty_share - a.empty_share || a.time - b.time);
  const middle = all.length >> 1, median = all.length % 2 ? all[middle].empty_share : (all[middle - 1].empty_share + all[middle].empty_share) / 2;
  return { limits: EMPTY, pictures: all.length, median: round(median), emptiest: all.slice(0, EMPTY.shown) };
}

/** Hands a picture to the check, which writes it to its folder of pictures. Answers `{ ok: true, name }` or `{ ok: false, error }`. */
export async function savePicture(kind, idx, t, { pixels, width, height }) {
  const name = `${kind}_${String(idx + 1).padStart(2, "0")}_${Math.round(t * 100)}cs.png`;
  const res = await fetch(`/lens-picture?name=${encodeURIComponent(name)}&w=${width}&h=${height}`, { method: "POST", body: pixels });
  if (res.ok) return { ok: true, name };
  let error = `HTTP ${res.status}`;
  try {
    const body = await res.json();
    if (typeof body?.error === "string" && body.error) error = body.error;
  } catch (parseErr) {
    console.warn(`[check] lens-picture error response for ${name} was not JSON:`, parseErr);
  }
  return { ok: false, error };
}
