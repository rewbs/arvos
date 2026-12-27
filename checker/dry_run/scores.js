/** Scores unlike the ones a film is made for: very short, silent, without structure, and with more words than anybody sings. Also colours that leave nothing to choose from. */
import { scoreText } from "../../instruments/text.js";
import { shortenSong } from "../headless/shorten.js";
import { SHORT_SEC } from "../headless/short_scores.js";

/** A line of two words on every fourth beat, for an instrument that uses words when the song has none, as in `check.mjs`. */
export const madeUpLines = (beats) => scoreText({ cues: beats.flatMap((t, i) => (i % 4 ? [] : [{ id: `line_${i}`, start_sec: t, end_sec: beats[i + 4] ?? t + 1, text: `Line ${i}` }])) });

const VOICES = 5, LONG_LINE = 300;
const voices = (duration) => scoreText({ cues: [0.1, 0.5, 0.8].flatMap((share, round) => Array.from({ length: VOICES }, (_, lane) =>
  ({ id: `voice_${round}_${lane}`, lane, speaker: `Voice ${lane}`, start_sec: duration * share, end_sec: duration * (share + 0.15), text: `Voice ${lane} sings this` }))) });
const longLine = (duration) => scoreText({ cues: [{ id: "long", start_sec: duration * 0.1, end_sec: duration * 0.9, text: Array.from({ length: LONG_LINE }, (_, i) => `word${i}`).join(" ") }] });

/** Colours without a hue, and strong ones: what mixes them must find numbers for both. */
const PALETTES = { "a palette of nothing but black": Array(3).fill([0, 0, 0]), "a vivid palette": [[1, 0, 0.6], [0.1, 0.9, 1], [1, 0.9, 0]] };

/** `[{name, song}, ...]`. `song`: `{raw, bin, project}`, with a resolved project. `words`: whether the instrument is given any. `palette`: whether it takes that of a shot. */
export function oddSongs(song, words, palette = false) {
  const { raw, project } = song, silent = Object.fromEntries(Object.keys({ ...raw.hits, ...project.hits }).map((name) => [name, []]));
  const other = (name, changes, own) => ({ name, song: { ...song, raw: { ...raw, ...changes }, project: { ...project, ...own } } });
  return [
    ...SHORT_SEC.filter((s) => s < raw.duration_sec).map((s) => ({ name: `the first ${s} s`, song: shortenSong(song, s) })),
    other("no hits", { hits: silent, ...(raw.drum_strokes && { drum_strokes: [] }) }, { hits: {} }),
    other("no sections and no bars", { sections: [], downbeats: [] }, { moments: project.moments.map(({ bar_start, ...m }) => m) }),
    ...(words ? [other("five voices at once", {}, { text: voices(raw.duration_sec) }), other(`a line of ${LONG_LINE} words`, {}, { text: longLine(raw.duration_sec) })] : []),
    ...(palette ? Object.entries(PALETTES).map(([name, colours]) => other(name, {}, { palette: { name, colours } })) : []),
  ];
}
