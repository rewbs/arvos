/** How loud the music is somewhere, against the rest of the song: a flicker in loud music may be meant, and one in a quiet passage hardly ever is. */

import { loudnessAt } from "./event_music.js";

const BLOCK_SEC = 1;
const mean = (values, from, to) => { let sum = 0; for (let i = from; i < to; i++) sum += values[i]; return sum / (to - from); };

/**
 * Reads the song's own `loud`. Gives `between(from, to)`: `loud`, its mean there, and `louder_than`, the share of the song's one-second
 * means that are lower, or null where the signal holds something else than numbers. Null for a song without that signal.
 */
export function songLoudness({ raw, bin }) {
  const signal = raw.signals?.find((s) => s.name === "loud");
  if (!signal?.count || !(signal.rate_hz > 0)) return null;
  const { rate_hz, count } = signal, values = new Float32Array(bin, signal.offset, count);
  const block = Math.max(1, Math.round(BLOCK_SEC * rate_hz)), blocks = [];
  for (let at = 0; at < count; at += block) blocks.push(mean(values, at, Math.min(count, at + block)));
  const known = blocks.filter(Number.isFinite);
  return {
    between(from, to) {
      const first = Math.min(count - 1, Math.max(0, Math.floor(from * rate_hz))), last = Math.min(count, Math.max(first + 1, Math.ceil(to * rate_hz)));
      const loud = mean(values, first, last);
      return Number.isFinite(loud) && known.length ? { loud, louder_than: known.filter((b) => b < loud).length / known.length } : null;
    },
  };
}

/**
 * Adds both numbers to every event and puts the quietest first, so that they also get the pictures. Those whose loudness is unknown say so in
 * `loudness_reason` and come last. Without `loudness`, nothing changes.
 */
export function rankByLoudness(events, loudness) {
  if (!loudness) return events;
  const heard = new Map(events.map((e) => [e, loudness.between(e.start_sec, e.end_sec)])), order = (e) => heard.get(e)?.loud ?? Number.MAX_VALUE;
  for (const e of events) Object.assign(e, loudnessAt(loudness, e.start_sec, e.end_sec));
  return events.sort((a, b) => order(a) - order(b) || a.start_sec - b.start_sec);
}
