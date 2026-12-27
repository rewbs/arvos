/**
 * What the music does at a place the scan found: how loud it is there against the rest of the song, and which hits fall near it. The flashing
 * places, the close-ups and the comparison with another version all use this, and `musicText` in `flash_report.mjs` prints it.
 */

/** Tracks counted. */
export const HIT_TRACKS = ["kick", "snare", "hat", "tom", "lead"];
/** How long before an event a hit can still be what caused it: three pictures of the scan. */
export const HIT_LEAD_SEC = 0.15;
/** For sums of fractions. */
const EXACT_SEC = 1e-6;
const round = (v) => Number(v.toFixed(3));

/** How many hits of each track lie from `from` to `to`, both counted. Null for a track the song does not have. A hit is `[seconds, strength]` or only its seconds. */
export function hitsBetween(hits, from, to) {
  const inside = (hit) => { const t = Array.isArray(hit) ? hit[0] : hit; return t >= from - EXACT_SEC && t <= to + EXACT_SEC; };
  return Object.fromEntries(HIT_TRACKS.map((name) => [name, hits[name]?.filter(inside).length ?? null]));
}

/** `loud` and `louder_than` for the time from `from` to `to`, or `loudness_reason` where the signal holds no numbers. Nothing for a song without `loudness`. */
export function loudnessAt(loudness, from, to) {
  if (!loudness) return {};
  const found = loudness.between(from, to);
  return found ? { loud: round(found.loud), louder_than: round(found.louder_than) } : { loudness_reason: "signal_has_no_numbers" };
}

/** Adds both to every event with a `start_sec` and an `end_sec`. The hits get a margin on either side, because an event may be shorter than the time between two pictures. */
export function addMusic(events, { hits, loudness, margin_sec = HIT_LEAD_SEC }) {
  for (const e of events) Object.assign(e, loudnessAt(loudness, e.start_sec, e.end_sec), { hits: hitsBetween(hits, e.start_sec - margin_sec, e.end_sec + margin_sec) });
  return events;
}
