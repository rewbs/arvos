/**
 * What is sung is private, and what the tools say is logged, kept and sent on. An instrument may put the words that it was given into its error, its log or its title.
 * So all of that passes through here. Three words in a row are a quote here, or a whole line of two: stricter than `quotes.js`, which also judges code that people wrote. Single words are anybody's.
 */
const IN_A_ROW = 3, HIDDEN = "[words of the song]";
const UNSPACED = ["Han", "Hiragana", "Katakana", "Bopomofo", "Yi", "Thai", "Lao", "Khmer", "Myanmar", "Javanese", "Balinese", "Tai_Le", "New_Tai_Lue", "Tai_Tham", "Tai_Viet"].map((script) => `\\p{Script=${script}}`).join("");
/** A word, or one sign of a writing that puts no spaces between words. An apostrophe belongs to its word. */
const WORD = new RegExp(`[${UNSPACED}]\\p{M}*|(?:(?![${UNSPACED}])[\\p{L}\\p{N}])(?:(?![${UNSPACED}])[\\p{L}\\p{M}\\p{N}'’])*`, "gu");
/** Of these alone, "x is not a function" is made, and they tell nothing of a song. Six in a row do. */
const COMMON = new Set("a an and are at be by can cannot for from in is it no not of on or the to was with".split(" ")), MOST_COMMON = 5;

/** Text as it is read: signs written as "\u6d77" or "\n" are what they stand for, and those that nobody sees are gone. */
const read = (text) => String(text).replace(/\\(?:u\{([0-9a-f]{1,6})\}|u([0-9a-f]{4})|x([0-9a-f]{2})|([nrt]))/gi, (all, point, unit, byte) => {
  const code = parseInt(point ?? unit ?? byte ?? "20", 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : all;
}).normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}+/gu, "");
const wordsIn = (text) => [...text.matchAll(WORD)].map((m) => ({ word: m[0].toLowerCase().replace(/['’]/g, ""), from: m.index, to: m.index + m[0].length }));

/** All that is sung, as lines of `scoreText`: their texts, and their labels, which may say something else. */
export const sungIn = (lines) => [...new Set(lines.flatMap((line) => [line.text, (line.words ?? []).map((w) => w.text).join(" "), ...(line.words ?? []).map((w) => w.text)]))];

/** `text` with every quote of what was `said` taken out. Text without one comes back as it was. */
export function hide(text, said) {
  const plain = read(text), words = wordsIn(plain), heard = said.map((line) => ` ${wordsIn(read(line)).map((w) => w.word).join(" ")} `), has = (from, to) => ` ${words.slice(from, to).map((w) => w.word).join(" ")} `;
  const quotes = [];
  /** A message may have been cut off inside its last word. */
  const sung = (from, to) => { const run = has(from, to), cut = to === words.length ? run.trimEnd() : run; return heard.some((line) => line.includes(cut)); };
  for (let i = 0; i < words.length;) {
    let end = 0;
    for (let to = i + 2; to <= words.length && sung(i, to); to++) if (to - i >= IN_A_ROW || heard.includes(has(i, to))) end = to;
    if (end && (end - i > MOST_COMMON || words.slice(i, end).some((w) => !COMMON.has(w.word)))) { quotes.push([words[i].from, words[end - 1].to]); i = end; } else i++;
  }
  return quotes.length ? quotes.reduceRight((out, [from, to]) => out.slice(0, from) + HIDDEN + out.slice(to), plain) : String(text);
}

/** An error or a problem for the author, who also hears how to avoid that. */
export const tellSafely = (problem, said) => { const safe = hide(problem, said); return !safe.includes(HIDDEN) ? safe : `${safe}. (Words of the song are taken out here: never put any into an error or a title)`; };
