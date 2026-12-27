/**
 * The test of very short songs: a clip, a sting or a loop. An instrument that plans its scenes ahead from the score, and leaves out
 * those too near the end, may be left with none. So it is started with the first moments of the song only, and asked for a first, a
 * middle and a last picture. Only an error counts here: what the pictures show is not looked at.
 * `short_scores_verdict.mjs` says what the answers mean.
 */
import { shortenSong } from "./shorten.js";

/** Seconds: shorter than one beat of most songs, about as long as rules against tiny last scenes, and a short clip. */
export const SHORT_SEC = [0.5, 1.5, 4];
const FRAME_SEC = 1 / 60;
/** Pictures of each length. */
export const PICTURES = 3;
/** A mistake the graphics card reports comes after the picture, and the sandbox holds it back for 0.3 s to see whether the card was lost. */
const LATE_MS = 600;
const waitForLate = () => new Promise((resolve) => { setTimeout(resolve, LATE_MS); });

/** A sandbox that hangs is only given up on after its time limit, and three of those would use up the time of the whole check.
 * The host names the limit that ran out, and a file that never arrives has its path in front: `/instruments/score.js: fetch_timeout`. */
const hung = (error) => /(^|: )(fetch|ready|load|update|draw)_timeout$/.test(error);

/**
 * `song`: `{raw, bin, project}`, with a resolved project. `start(song)` gives a running instrument, `shoot(host, time)` a picture.
 * `late`: waits until an error that comes after the picture has arrived in `host.failed`.
 * `runs`: for each length, whether all was drawn, or the `stage` ("create" or "draw"), the `time` of the picture and the `error`.
 * `untested`: lengths left out because the instrument hung at a shorter one. `not_shorter`: those the song itself does not exceed.
 */
export async function testShortScores({ song, start, shoot, log = () => {}, late = waitForLate }) {
  const lengths = SHORT_SEC.filter((s) => s < song.raw.duration_sec), runs = [], not_shorter = SHORT_SEC.filter((s) => !lengths.includes(s));
  if (!lengths.length) return { ran: false, reason: "song_is_no_longer", runs, untested: [], not_shorter };
  for (const length_sec of lengths) {
    const short = shortenSong(song, length_sec), run = { length_sec, beats: short.raw.beats.length, sections: short.raw.sections.length, drawn: 0 };
    let host, stage = "create", time = null;
    try {
      host = await start(short);
      stage = "draw";
      for (time of [0, length_sec / 2, length_sec - FRAME_SEC]) { await shoot(host, time); run.drawn++; }
      await late();
      if (host.failed) throw new Error(host.failed);
      runs.push({ ...run, decision: "drawn" });
    } catch (error) {
      runs.push({ ...run, decision: "failed", stage, time, error: String(error?.message ?? error) });
    } finally { host?.stop(); }
    await log("short_score", runs.at(-1));
    if (hung(runs.at(-1).error ?? "")) break;
  }
  const untested = lengths.slice(runs.length);
  return { ran: true, reason: untested.length ? "stopped_after_hang" : "song_shortened", runs, untested, not_shorter };
}
