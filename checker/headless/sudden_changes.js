/**
 * Sudden changes of the picture with no drum near them. An unwanted cut in a calm passage is small beside what loud drums do, so the test
 * of motion blur leaves it out. This uses the same steps between the scan's pictures, and draws nothing. It is information only.
 */

/** Tried on two songs and one instrument, and then on the library: see `least`, which leaves out what hardly shows. */
export const SUDDEN = { away_sec: 1, times: 2, least: 0.1, same_sec: 0.25, most: 12 };
/** In a picture that stands still the usual change is nothing, and no ratio could be given. */
const STILL = 0.01;
/** A moment starts at a change when it is this close. */
const AT_MOMENT_SEC = 0.1;
const round = (v) => Number(v.toFixed(3));
const secondsOf = (hits) => (hits ?? []).map((h) => (Array.isArray(h) ? h[0] : h));

/** `steps`: from `stepChanges`. `hits`: as the instrument was given them. `moments`: `{id, time_sec}`. */
export function findSuddenChanges(steps, { hits, moments = [] }) {
  const drums = [...secondsOf(hits.kick), ...secondsOf(hits.snare)];
  // From the nearer end of the step, because the change may lie anywhere inside it.
  const away = ({ from, to }, time) => Math.max(0, from - time, time - to);
  const nearest = (step) => drums.reduce((least, t) => Math.min(least, away(step, t)), Infinity);
  const found = steps.map((s) => ({ ...s, times: s.change / Math.max(STILL, s.usual) }))
    .filter((s) => s.change >= SUDDEN.least && s.times >= SUDDEN.times)
    .map((s) => ({ ...s, drum: nearest(s) })).filter((s) => s.drum > SUDDEN.away_sec).sort((a, b) => b.times - a.times);
  const apart = [];
  for (const s of found) if (apart.every((other) => away(other, s.from) >= SUDDEN.same_sec && away(other, s.to) >= SUDDEN.same_sec)) apart.push(s);
  const places = apart.slice(0, SUDDEN.most).map((s) => {
    const moment = moments.find((m) => away(s, m.time_sec) <= AT_MOMENT_SEC);
    return { time: round((s.from + s.to) / 2), change: round(s.change), usual: round(s.usual), times_usual: round(s.times), nearest_drum_sec: s.drum < Infinity ? round(s.drum) : null, ...(moment && { moment: moment.id }) };
  });
  const reason = !steps.length ? "nothing_scanned" : !places.length ? "no_sudden_change_without_a_drum" : apart.length > places.length ? "strongest_only" : "all_places";
  return { decision: places.length ? "note" : "none", reason, limits: SUDDEN, found: apart.length, places };
}
