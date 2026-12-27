/** A picture made of several smaller ones with labels below them. The page of the check and the tests have no other way to draw that both share. */

const PAPER = [24, 24, 28], INK = [235, 235, 235];
/** Characters of 3 by 5 dots, a row per number: what a time and the name of a signal need. */
const GLYPHS = {
  0: [7, 5, 5, 5, 7], 1: [2, 6, 2, 2, 7], 2: [7, 1, 7, 4, 7], 3: [7, 1, 7, 1, 7], 4: [5, 5, 7, 1, 1], 5: [7, 4, 7, 1, 7], 6: [7, 4, 7, 5, 7],
  7: [7, 1, 1, 1, 1], 8: [7, 5, 7, 5, 7], 9: [7, 5, 7, 1, 7], ".": [0, 0, 0, 0, 2], "+": [0, 2, 7, 2, 0], "-": [0, 0, 7, 0, 0], " ": [0, 0, 0, 0, 0], _: [0, 0, 0, 0, 7],
  a: [2, 5, 7, 5, 5], b: [6, 5, 6, 5, 6], c: [3, 4, 4, 4, 3], d: [6, 5, 5, 5, 6], e: [7, 4, 6, 4, 7], f: [7, 4, 6, 4, 4], g: [3, 4, 5, 5, 3],
  h: [5, 5, 7, 5, 5], i: [7, 2, 2, 2, 7], j: [1, 1, 1, 5, 2], k: [5, 5, 6, 5, 5], l: [4, 4, 4, 4, 7], m: [5, 7, 7, 5, 5], n: [6, 5, 5, 5, 5],
  o: [2, 5, 5, 5, 2], p: [6, 5, 6, 4, 4], q: [2, 5, 5, 6, 3], r: [6, 5, 6, 5, 5], s: [3, 4, 2, 1, 6], t: [7, 2, 2, 2, 2], u: [5, 5, 5, 5, 7],
  v: [5, 5, 5, 5, 2], w: [5, 5, 7, 7, 5], x: [5, 5, 2, 5, 5], y: [5, 5, 2, 2, 2], z: [7, 1, 2, 4, 7],
};

/** An empty sheet. `fill` paints a box, `write` a label in dots of `dot` pixels, `place` a picture of `size` enlarged `scale` times. */
export function createSheet(width, height) {
  const pixels = new Uint8Array(width * height * 4);
  const fill = (x0, y0, w, h, [r, g, b]) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) pixels.set([r, g, b, 255], (y * width + x) * 4);
  };
  const write = (text, x, y, dot = 2) => [...text].forEach((c, i) => GLYPHS[c].forEach((row, j) => {
    for (let k = 0; k < 3; k++) if (row & (4 >> k)) fill(x + (i * 4 + k) * dot, y + j * dot, dot, dot, INK);
  }));
  const place = (from, size, left, top, scale = 1) => {
    for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) fill(left + x * scale, top + y * scale, scale, scale, from.subarray((y * size.width + x) * 4));
  };
  fill(0, 0, width, height, PAPER);
  return { width, height, pixels, fill, write, place };
}
