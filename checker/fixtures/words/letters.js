/**
 * The letters on their sheets: every different one once, always at the same size, on as many pages as that takes. `MARGIN` is the empty
 * room at each side of a cell. A glow, or a distance from `distances.js`, reaches only that far. For more room give `penMeasure` and `plan`
 * the same `{ letter, margin }`, such as `{ letter: 72, margin: 28 }`, and keep `letter + 2 * margin` within `CELL`: what the margin gains,
 * the letters lose. They then fill less of their rows, so make the rows higher. `font`, in the same place, gives another font:
 * `{ font: (px) => `400 ${px}px Gelasio, serif` }`. A film that must look the same everywhere names one of Lactoseq's own: see the README.
 */
export const CELL = 128, LETTER = 88, PAGE = 2048, MARGIN = 12;
const ROWS = PAGE / CELL, LEVELS = 4;
/**
 * Pages hold 5.6 MB each, and one is enough for most songs. Whole words may fill the first ones, about 6,000 long words, and the
 * rest is kept for single letters. No card has room for fewer than 256.
 */
const WHOLE_PAGES = 96, MOST_PAGES = 112;
/** The font of the computer it runs on. */
const FONT = (letter) => `700 ${letter}px system-ui, sans-serif`;
/** Where letters stand in their cell, so that small ones have as much room above as below too. */
const baseline = (letter) => CELL / 2 + (CELL * 0.74 - CELL / 2) * (letter / LETTER);
/** Scripts whose letters change beside each other, or run from right to left, are printed as whole words. A font that joins Latin letters needs that too. */
const WHOLE = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Hebrew}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}\p{Script=Mongolian}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}]/u;
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const lettersOf = (word) => Array.from(segmenter.segment(word), (s) => s.segment);

/** Every different printed word of the song, in an order that does not depend on when it is sung. The sheets need printing again only when this has changed. */
export const vocabulary = (lines) => [...new Set(lines.flatMap((l) => l.printed.map((w) => w.text)))].sort();

/** `measure(text)`: how far the pen moves for it, in pixels. */
export function penMeasure({ letter = LETTER, font = FONT } = {}) {
  const pen = new OffscreenCanvas(1, 1).getContext("2d");
  pen.font = font(letter);
  return (text) => pen.measureText(text).width;
}

/**
 * Gives each letter its cell, without drawing anything. `width(text)` is how wide a word is, in rows. `split(text)`
 * gives the parts it may be cut into. `shape(text)` gives its letters and how far each is from its start: only for words short enough to be drawn.
 * `print` and `distances.js` find the letter size, the margin and the font in the answer, so nothing else has to be told them.
 */
export function plan(words, measure, { letter = LETTER, margin = MARGIN, font = FONT } = {}) {
  const cells = new Map(), shapes = new Map(), widths = new Map();
  let x = 0, row = 0, broken = 0, dropped = 0;
  const add = (text, pages) => {
    if (cells.has(text)) return true;
    const width = Math.min(PAGE, Math.ceil(measure(text)) + 2 * margin), wraps = x + width > PAGE;
    if (row + wraps >= pages * ROWS) return false;
    if (wraps) { x = 0; row++; }
    const page = Math.floor(row / ROWS), y = (row % ROWS) * CELL;
    cells.set(text, { x, y, page, width, uv: [x / PAGE, y / PAGE, (x + width) / PAGE, (y + CELL) / PAGE] });
    x += width;
    return true;
  };
  for (const word of words) {
    if (WHOLE.test(word)) { if (add(word, WHOLE_PAGES)) continue; broken++; }
    for (const letter of lettersOf(word)) if (!add(letter, MOST_PAGES)) dropped++;
  }
  const split = (text) => (cells.has(text) ? [text] : lettersOf(text));
  const width = (text) => {
    if (!widths.has(text)) widths.set(text, Math.max(0.05, Math.min(measure(text), cells.has(text) ? PAGE - 2 * margin : Infinity) / CELL));
    return widths.get(text);
  };
  const shape = (text) => {
    if (shapes.has(text)) return shapes.get(text);
    let before = "";
    const letters = split(text).flatMap((part) => {
      const at = before ? measure(before) / CELL : 0, cell = cells.get(part);
      before += part;
      return cell ? [{ cell, at }] : [];
    });
    shapes.set(text, letters);
    return letters;
  };
  return { letter, margin, font, cells, pages: Math.floor(row / ROWS) + 1, broken, dropped, split, width, shape };
}

/** Draws the pages and hands them to the graphics card, with smaller copies for letters that stand small. Belongs in `create` and `update`, never in `draw`. */
export function print(device, { cells, pages, letter = LETTER, margin = MARGIN, font = FONT }) {
  const texture = device.createTexture({ size: [PAGE, PAGE, pages], mipLevelCount: LEVELS, format: "r8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  const inks = Array.from({ length: LEVELS }, (_, level) => new OffscreenCanvas(PAGE >> level, PAGE >> level).getContext("2d"));
  Object.assign(inks[0], { font: font(letter), fillStyle: "#fff", textBaseline: "alphabetic" });
  for (let page = 0; page < pages; page++) inks.forEach((ink, level) => {
    const side = PAGE >> level;
    ink.clearRect(0, 0, side, side);
    if (level) ink.drawImage(inks[level - 1].canvas, 0, 0, side, side);
    else for (const [text, c] of cells) if (c.page === page) ink.fillText(text, c.x + margin, c.y + baseline(letter), PAGE - 2 * margin);
    device.queue.copyExternalImageToTexture({ source: ink.canvas }, { texture, mipLevel: level, origin: [0, 0, page], premultipliedAlpha: true }, [side, side]);
  });
  return texture;
}
