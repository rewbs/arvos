/**
 * Lines of words written with other letters, for the test of hidden and cut-off words. `respell` in `shift.js` writes only X and O, which
 * makes most words wider, so that a line may reach the edge only because of the test. Here a word keeps its own letters in another order
 * where that is possible, and with them its width in any font.
 */

const LETTER = /[\p{L}\p{N}]/u;
/** For words such as "I" or "ooo": a letter about as wide. */
const ALIKE = Object.fromEntries(["il", "tf", "rj", "ao", "eu", "nh", "bd", "pq", "sc", "vy", "xz", "kg", "mw", "IJ", "OQ", "AV", "MW", "EF", "SB", "CG", "TL", "NH", "UD", "PR", "KX", "YZ"]
  .flatMap(([a, b]) => [[a, b], [b, a]]));
const split = (text) => [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map((s) => s.segment);

/** How many letters and digits a word has. Signs are too small to compare. */
export const lettersIn = (text) => split(text).filter((c) => LETTER.test(c)).length;

/** Every letter becomes the next one of its word, or one that looks as wide when that would leave too much as it was. Signs stay. */
export function otherLetters(text) {
  const all = split(text), places = all.flatMap((c, i) => (LETTER.test(c) ? [i] : [])), out = [...all];
  places.forEach((at, i) => { out[at] = all[places[(i + 1) % places.length]]; });
  if (places.filter((i) => out[i] !== all[i]).length * 2 > places.length) return out.join("");
  for (const i of places) out[i] = ALIKE[all[i]] ?? (all[i] === "O" ? "X" : "O");
  return out.join("");
}

/** Whether the timed words of a line say what its text says. After an import they may be older, and many instruments then draw the text instead. */
export const labelsFit = (line) => line.words.map((w) => w.text).join(" ") === line.text;

/**
 * The line with other letters in the words `which(index)` picks. Its text follows its words where they fit. Otherwise no word of the text can
 * be picked by its label, so all of both change, and they still differ: an instrument would lay out a line whose labels suddenly fit anew.
 */
export function rewrite(line, which = () => true) {
  if (!labelsFit(line)) {
    const respelt = (words) => words.map((w) => ({ ...w, text: otherLetters(w.text) })), other = { ...line, text: line.text.split(" ").map(otherLetters).join(" "), words: respelt(line.words) };
    // Different words may become the same ones: "take 1" and "take 2" are both "aket O".
    return labelsFit(other) ? { ...other, words: respelt(other.words) } : other;
  }
  const words = line.words.map((w, i) => (which(i) ? { ...w, text: otherLetters(w.text) } : w));
  return { ...line, text: words.map((w) => w.text).join(" "), words };
}
