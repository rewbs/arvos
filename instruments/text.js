/**
 * The show's words as an instrument gets them: what is said and when, without fonts and colours, which are the
 * instrument's own business. Works from a `text_track.v1`, the same one the engine draws its captions from.
 *
 * The editor cleans its own track with `cueBasics` and `wordTimes` too, so an instrument hears the same times in the
 * editor, in the lab and in the native renderer.
 */
import { cueDisplayEnd, holdToCutoff } from "./cue_display.js";

const MIN_CUE_SEC = 0.1, MIN_WORD_SEC = 0.03, CUE_SEC = 2, WORD_SEC = 0.25, MAX_LANE = 4;

const words = (text) => String(text ?? "").split(/\s+/).filter(Boolean);
const round3 = (v) => Math.round(v * 1000) / 1000;

/** What a line is called, which voice it belongs to, and when it shows. `index`: its place in the track as it was written. */
export function cueBasics(cue, index) {
  const start = round3(Math.max(0, Number(cue.start_sec) || 0)), end = Math.max(start + MIN_CUE_SEC, Number(cue.end_sec) || start + CUE_SEC);
  // Neither the shortest time nor rounding may carry a line past where it has to be gone.
  const strict = cueDisplayEnd(cue, Number(cue.end_sec)).display_end_sec !== undefined;
  return { id: String(cue.id || `cue_${String(index + 1).padStart(4, "0")}`), lane: Math.max(0, Math.min(MAX_LANE, Math.round(Number(cue.lane) || 0))),
    ...(strict ? holdToCutoff(cue, start, round3(end)) : { start_sec: start, end_sec: round3(end) }) };
}

/** When a word of this line is sung. It never lies outside its line, except for the shortest time a word may last. */
export function wordTimes(word, { start_sec, end_sec }) {
  const start = round3(Math.max(start_sec, Math.min(end_sec, Number(word.start_sec) || start_sec)));   // first, so that doing this twice changes nothing
  return { start_sec: start, end_sec: round3(Math.max(start + MIN_WORD_SEC, Math.min(end_sec, Number(word.end_sec) || start + WORD_SEC))) };
}

/** Lines without word times are spread over the line by the length of their words, as the engine's captions are. */
function spread(text, start, end) {
  const list = words(text), sizes = list.map((w) => [...w].length), all = sizes.reduce((a, b) => a + b, 0);
  let at = start;
  return list.map((word, i) => {
    const from = at;
    at = Math.min(end, at + ((end - start) * sizes[i]) / all);
    return { text: word, start: from, end: Math.max(at, from + MIN_WORD_SEC) };
  });
}

/** The track with every line and word as instruments hear them, and all else as it was. The native renderer refuses a line without proper times. */
export function tidyTrack(track) {
  if (!Array.isArray(track?.cues)) return track;
  return { ...track, cues: track.cues.filter((c) => c && typeof c === "object").map((cue, i) => {
    const basics = cueBasics(cue, i), timed = (Array.isArray(cue.words) ? cue.words : []).filter((w) => words(w?.text).length);
    return { ...cue, ...basics, text: String(cue.text ?? ""), words: timed.map((w) => ({ ...w, text: String(w.text), ...wordTimes(w, basics) })) };
  }) };
}

/** `[{id, start, end, text, lane, speaker?, words: [{text, start, end}, ...]}, ...]` in playing order, in the song's seconds. */
export function scoreText(track) {
  if (!track || track.enabled === false || !Array.isArray(track.cues)) return [];
  return tidyTrack(track).cues.flatMap(({ id, lane, start_sec: start, end_sec: end, ...cue }) => {
    const text = words(cue.text).join(" ");
    if (!text) return [];
    const timed = cue.words.map((w) => ({ text: words(w.text).join(" "), start: w.start_sec, end: w.end_sec }));
    // A reviewed phrase (`phrase_timing`) is one label for the whole line: nobody timed its words, so none get a time.
    const untimed = cue.phrase_timing ? [{ text, start, end }] : spread(text, start, end);
    return [{ id, start, end, text, lane, ...(cue.speaker ? { speaker: String(cue.speaker) } : {}), words: timed.length ? timed : untimed }];
  }).sort((a, b) => a.start - b.start || a.lane - b.lane);
}
