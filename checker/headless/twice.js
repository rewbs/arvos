/**
 * The same song played twice in a row, as one song. A film made for one song has its last moment somewhere in the first round, so the second
 * one shows what it does while the music simply goes on. Its moments, events and recorded controls stay where they are.
 */
import { songBin } from "./song_bin.js";

/** `song`: `{raw, bin, project, track}`, with the project as the artist's file has it, and `track` the words as they are written, or null. */
export function songTwice({ raw, bin, project, track, ...rest }) {
  const by = raw.duration_sec, later = (t) => t + by, within = (t) => t < by;
  const both = (list, move) => [...list, ...list.map(move)];
  const times = (list = []) => both(list.filter(within), later);
  // A corrected track may be null, which leaves the detected hits, and a hit may be a bare time.
  const hits = (tracks) => Object.fromEntries(Object.entries(tracks ?? {}).map(([name, list]) =>
    [name, list && both(list, (hit) => (Array.isArray(hit) ? [later(hit[0]), ...hit.slice(1)] : later(hit)))]));
  const found = (name, count) => (raw[name] ? { [name]: both(raw[name], (item) => item.map((v, i) => (i < count ? later(v) : v))) } : {});
  const cue = (c) => ({ ...c, start_sec: later(c.start_sec), end_sec: later(c.end_sec) });

  const { store, join } = songBin();
  // Curves may hold about a second more than the song. The second round starts where the song ends, not where they do.
  const cut = (count, rate) => Math.min(count, Math.round(by * rate));
  const signals = (raw.signals ?? []).map((s) => {
    const one = new Float32Array(bin, s.offset, s.count), first = cut(s.count, s.rate_hz), values = new Float32Array(first + s.count);
    values.set(one.subarray(0, first));
    values.set(one, first);
    return { ...s, count: values.length, offset: store(values) };
  });
  let spectrum;
  if (raw.spectrum) {
    const { bins, frames, rate_hz, offset } = raw.spectrum, first = cut(frames, rate_hz), wide = first + frames;
    const one = new Uint16Array(bin, offset, bins * frames * 4), values = new Uint16Array(bins * wide * 4);
    for (let b = 0; b < bins; b++) {
      const row = one.subarray(b * frames * 4, (b + 1) * frames * 4);
      values.set(row.subarray(0, first * 4), b * wide * 4);
      values.set(row, (b * wide + first) * 4);
    }
    spectrum = { ...raw.spectrum, frames: wide, offset: store(values) };
  }
  return { ...rest, bin: join(), project: { ...project, hits: hits(project.hits) },
    raw: { ...raw, duration_sec: by * 2, beats: times(raw.beats), downbeats: times(raw.downbeats), sections: both(raw.sections ?? [], (s) => ({ ...s, time_sec: later(s.time_sec), ...(s.end_sec === undefined ? {} : { end_sec: later(s.end_sec) }) })),
      hits: hits(raw.hits), ...found("drum_strokes", 1), ...found("kick_snare_gaps", 2), ...found("bass_gaps", 2), signals, ...(spectrum && { spectrum }) },
    track: track && { ...track, cues: both(track.cues ?? [], (c) => ({ ...cue(c), ...(c.id && { id: `${c.id}_again` }), ...(Array.isArray(c.words) && { words: c.words.map((w) => (Number.isFinite(w?.start_sec) && Number.isFinite(w?.end_sec) ? cue(w) : w)) }) })) } };
}
