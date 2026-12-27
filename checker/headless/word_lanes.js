/**
 * The test of the other voices: an instrument that draws the words must draw lines on every lane, and few songs have any above lane 0.
 * Made-up lines stand at a few of the sampled times: one alone on lane 4, compared with no words there, and then one on each of three
 * lanes at once, each taken away in turn.
 * Those three have the same times, so that something else that only follows the times of the words cannot pass for a line that is missing.
 * This tests that something is drawn, not that it can be read. `word_lanes_verdict.mjs` says what the numbers mean.
 */
import { change } from "./pictures.js";

export const ALONE = 4, TOGETHER = [0, 2, 4];
const TIMES = 4, LINE_SEC = 2, GAP_SEC = 1;
/** Different words for each lane, so that a line that covers another is still another picture. */
const SAYS = { 0: "Morning light", 2: "Come along", 4: "Over again" };

const round = (v) => Math.round(v * 1000) / 1000;

/** The time a made-up line shows around a sampled one, wholly inside the song. */
export function lineAround(time, length) {
  const end = Math.min(length, Math.max(0, time - LINE_SEC / 2) + LINE_SEC);
  return { start: Math.max(0, end - LINE_SEC), end };
}

/** A few of the `spots`, spread over the song, so far apart that their lines never show together. */
export function pickTimes(spots, length) {
  const list = [...spots].sort((a, b) => a - b), picked = [];
  for (let i = 0; i < TIMES; i++) {
    const time = list[Math.floor((i + 0.5) * list.length / TIMES)];
    if (!picked.length || lineAround(time, length).start - lineAround(picked.at(-1), length).end >= GAP_SEC) picked.push(time);
  }
  return picked;
}

/**
 * `host`: the running instrument, which is left with made-up words. `shoot(host, time)` gives a picture. `toText`: `scoreText`.
 * `spots`: sampled times, best only those that show something. `alone` and `together` say for each tested time how much a line on `lane`
 * changes the picture, at the best of three moments while it shows. `ran`: false with a `reason` when nothing was tested.
 */
export async function testWordLanes({ host, shoot, toText, manifest, project, length, spots }) {
  if (manifest.text !== "draws") return { ran: false, reason: manifest.text ? "only_reads_words" : "uses_no_words" };
  const times = pickTimes(spots, length), around = times.map((t) => lineAround(t, length));
  /** The words with a line on each of these lanes at every tested time, but for the one on lane `without` at the time `at`. */
  const write = (lanes, without, at) => host.update({ ...project, text: toText({ cues: around.flatMap(({ start, end }, i) =>
    lanes.filter((lane) => lane !== without || i !== at).map((lane) => ({ id: `lane_${lane}_${i}`, lane, start_sec: start, end_sec: end, text: SAYS[lane] }))) }) });
  const shootAt = async ({ start, end }) => { const out = []; for (const n of [0.2, 0.5, 0.8]) out.push(await shoot(host, start + n * (end - start))); return out; };
  /** One line is taken away at a time. The others of its lane stay, or an instrument that never lets go of one would hide that the next is missing. */
  const takeAway = async (lanes) => {
    await write(lanes);
    const whole = [], out = [];
    for (const line of around) whole.push(await shootAt(line));
    for (const lane of lanes) for (const [i, line] of around.entries()) {
      await write(lanes, lane, i);
      const less = await shootAt(line);
      out.push({ lane, time: round(times[i]), change: Math.max(...less.map((p, k) => change(whole[i][k], p))) });
    }
    return out;
  };
  const alone = await takeAway([ALONE]), together = await takeAway(TOGETHER);
  return { ran: true, reason: "made_up_lines", lanes: TOGETHER, times: times.map(round), alone, together };
}
