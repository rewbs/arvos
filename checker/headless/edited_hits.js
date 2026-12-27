/**
 * The test of corrected hits: a running instrument whose hits are edited must draw what a fresh load of the edited project draws.
 * Two neighbouring hits swap their strengths, which keeps the number, the times and the sum, so an instrument that decides from such
 * a summary whether to prepare the song again is found out. `edited_hits_verdict.mjs` says what the numbers mean.
 */
import { change } from "./pictures.js";

const WEAK = 0.25, STRONG = 0.75;
/** Where to look after each of the two hits. The first is about two frames, for a flash that is soon gone. */
const AFTER_SEC = [0.04, 0.12, 0.3];

const round = (v) => Math.round(v * 1000) / 1000;
const timeOf = (hit) => (Array.isArray(hit) ? hit[0] : hit);
const strengthOf = (hit) => (Array.isArray(hit) ? hit[1] : undefined);
const withStrength = (hit, strength) => (Array.isArray(hit) ? [hit[0], strength, ...hit.slice(2)] : [hit, strength]);

/**
 * The two neighbours nearest to one of the `spots`, from the first of the `names` that has any. `first` and `second` are places in the
 * track's list, which need not be in order. Null when no track has two hits at different times with a picture after them.
 */
export function pickNeighbours({ names, raw, project, spots }) {
  for (const track of names) {
    // As `createScore` reads them: a corrected track counts even when it is empty, and one that is null leaves the detected hits.
    const list = project.hits?.[track] ?? raw.hits?.[track] ?? [];
    const inSong = list.map((hit, at) => ({ at, time: timeOf(hit) })).filter((h) => h.time >= 0 && h.time + AFTER_SEC[0] < raw.duration_sec)
      .sort((a, b) => a.time - b.time);
    let best = null;
    for (let i = 1; i < inSong.length; i++) {
      const [first, second] = [inSong[i - 1], inSong[i]];
      if (second.time <= first.time) continue;
      const away = Math.min(...spots.map((t) => Math.abs(t - second.time)));
      if (!best || away < best.away) best = { track, list, first: first.at, second: second.at, away };
    }
    if (best) return best;
  }
  return null;
}

/**
 * `host`: the running instrument, which is left with the swapped hits. `start(project)` opens a new sandbox. `shoot(host, time)` gives a
 * picture. `spots`: sampled times, best only those that show something. `changed`: how much the swap changed the running instrument's
 * picture, and `matters`: how much it should have. Both are information, because an instrument may ignore strength.
 * `difference`: the largest one between the running instrument and the fresh one. `ran`: false with a `reason` when nothing was tested.
 */
export async function testEditedHits({ host, start, shoot, manifest, raw, project, spots }) {
  const names = manifest.needs?.hits ?? [];
  if (!names.length) return { ran: false, reason: "no_hits_declared" };
  const pair = pickNeighbours({ names, raw, project, spots });
  if (!pair) return { ran: false, reason: "no_neighbouring_hits", declared: names };
  const { track, list, first, second } = pair, hits = [list[first], list[second]];
  // The swap ends the other way round than the song has it, so that a picture still left from the song's own hits cannot pass for it.
  const before = strengthOf(hits[0]) > strengthOf(hits[1]) ? [STRONG, WEAK] : [WEAK, STRONG], after = [before[1], before[0]];
  const edited = ([a, b]) => ({ ...project, hits: { ...project.hits,
    [track]: list.map((hit, i) => (i === first ? withStrength(hit, a) : i === second ? withStrength(hit, b) : hit)) } });
  const times = [...new Set(hits.flatMap((hit) => AFTER_SEC.map((s) => timeOf(hit) + s)))].filter((t) => t < raw.duration_sec).sort((a, b) => a - b);
  const shootAll = async (from) => { const out = []; for (const t of times) out.push(await shoot(from, t)); return out; };
  const worst = (a, b) => times.map((t, i) => ({ change: change(a[i], b[i]), time: round(t) })).reduce((x, y) => (y.change > x.change ? y : x));

  await host.update(edited(before));
  const original = await shootAll(host);
  await host.update(edited(after));
  const running = await shootAll(host);
  const fresh = await start(edited(after));
  let loaded;
  try { loaded = await shootAll(fresh); } finally { fresh.stop(); }
  return { ran: true, reason: "strengths_swapped", track, hits_sec: hits.map((h) => round(timeOf(h))), before, after, times: times.map(round),
    changed: worst(original, running), matters: worst(original, loaded), difference: worst(running, loaded) };
}
