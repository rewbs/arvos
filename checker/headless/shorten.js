/** The first moments of the same song, as if it ended there. What starts at the new end or later is gone, and what lasts past it is cut off. */
import { songBin } from "./song_bin.js";


const timeOf = (hit) => (Array.isArray(hit) ? hit[0] : hit);

/** Sections, moments and events that start before `end`. */
const marks = (list, end) => (list ?? []).filter((m) => m.time_sec < end)
  .map((m) => (Number.isFinite(m.end_sec) ? { ...m, end_sec: Math.min(m.end_sec, end) } : m));

/** A corrected track may be null, which leaves the detected hits, and a hit may be a bare time. */
const hits = (tracks, end) => Object.fromEntries(Object.entries(tracks ?? {}).map(([name, list]) => [name, list && list.filter((hit) => timeOf(hit) < end)]));

/** What the builder found in the drums and bass, when it looked: strokes that start before `end`, and gaps up to it. */
const found = ({ drum_strokes, kick_snare_gaps, bass_gaps }, end) => ({
  ...(drum_strokes && { drum_strokes: drum_strokes.filter(([t]) => t < end) }),
  ...Object.fromEntries(Object.entries({ kick_snare_gaps, bass_gaps }).filter(([, list]) => list)
    .map(([name, list]) => [name, list.filter(([start]) => start < end).map(([start, stop, ...rest]) => [start, Math.min(stop, end), ...rest])])),
});

/** No line and no word of a real song is shorter than this. See `text.js`. */
const MIN_LINE_SEC = 0.1, MIN_WORD_SEC = 0.03;

/** Lines of words. What would be left too short is gone. One that loses some of its words says only the ones it keeps, and one that loses all of them is gone. */
function text(lines, end) {
  const cut = (list, least) => list.filter((w) => w.start < end && end - w.start >= least - 1e-6).map((w) => ({ ...w, end: Math.min(w.end, end) }));
  return cut(lines ?? [], MIN_LINE_SEC).flatMap((line) => {
    const words = cut(line.words, MIN_WORD_SEC);
    if (!words.length) return [];
    return [{ ...line, words, text: words.length < line.words.length ? words.map((w) => w.text).join(" ") : line.text }];
  });
}

/** Recorded controls. A curve that goes on past the end gets a key there, so that it runs as before up to it. */
function curve(keys, end) {
  if (!Array.isArray(keys)) return keys;
  const next = keys.findIndex((k) => k.time_sec > end);
  if (next < 0) return keys;
  const a = keys[next - 1], b = keys[next];
  const value = a ? a.value + ((b.value - a.value) * (end - a.time_sec)) / (b.time_sec - a.time_sec) : b.value;
  return [...keys.slice(0, next), { ...b, time_sec: end, value }];
}

/**
 * `song`: `{raw, bin, project}`, with a resolved project. Gives the song cut to `seconds`, which must be less than it has.
 *
 * At least two beats always stay, past the new end if need be. A score with fewer is refused before any instrument sees it, and at
 * 100 beats a minute half a second holds only one. Moments that are gone get their usual place in a song this short when it is loaded.
 */
export function shortenSong({ raw, bin, project, ...rest }, seconds) {
  if (!(seconds > 0 && seconds < raw.duration_sec)) throw new Error(`cannot shorten a song of ${raw.duration_sec} s to ${seconds} s`);
  const within = (t) => t < seconds, { store, join } = songBin();
  /** Of a curve's samples, those up to the new end stay, `[0, kept]`, and then those it has from after the end of the song, `[whole, count]`,
   * about a second in real curves. What sounded just past the cut must not be heard. */
  const split = (count, rate) => {
    const whole = Math.min(count, Math.floor(raw.duration_sec * rate)), kept = Math.min(whole, Math.max(1, Math.floor(seconds * rate)));
    return { whole, kept, left: kept + count - whole };
  };
  const signals = (raw.signals ?? []).map((s) => {
    const { whole, kept, left } = split(s.count, s.rate_hz), old = new Float32Array(bin, s.offset, s.count), values = new Float32Array(left);
    values.set(old.subarray(0, kept));
    values.set(old.subarray(whole), kept);
    return { ...s, count: left, offset: store(values) };
  });
  let spectrum;
  if (raw.spectrum) {
    const { bins, frames, rate_hz, offset } = raw.spectrum, { whole, kept, left } = split(frames, rate_hz);
    const old = new Uint16Array(bin, offset, bins * frames * 4), values = new Uint16Array(bins * left * 4);
    for (let b = 0; b < bins; b++) {
      const row = old.subarray(b * frames * 4, (b + 1) * frames * 4);
      values.set(row.subarray(0, kept * 4), b * left * 4);
      values.set(row.subarray(whole * 4), (b * left + kept) * 4);
    }
    spectrum = { ...raw.spectrum, frames: left, offset: store(values) };
  }
  const { automation } = project;
  return { ...rest, bin: join(),
    raw: { ...raw, duration_sec: seconds, beats: raw.beats.filter((t, i) => i < 2 || within(t)), downbeats: (raw.downbeats ?? []).filter(within),
      sections: marks(raw.sections, seconds), hits: hits(raw.hits, seconds), ...found(raw, seconds), signals, ...(spectrum ? { spectrum } : {}) },
    project: { ...project, text: text(project.text, seconds), hits: hits(project.hits, seconds), moments: marks(project.moments, seconds),
      events: Object.fromEntries(Object.entries(project.events ?? {}).map(([id, list]) => [id, marks(list, seconds)])),
      ...(automation ? { automation: Object.fromEntries(Object.entries(automation).map(([id, keys]) => [id, curve(keys, seconds)])) } : {}) } };
}
