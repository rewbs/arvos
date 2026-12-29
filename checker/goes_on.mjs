/**
 * Whether a film goes on while the music does. It is drawn to the same song played twice in a row: all its moments lie in the first round, so
 * the second shows what comes after the last one. Neither `check.mjs` nor a look at its own song can see that.
 */
import { change, spread } from "./headless/pictures.js";
import { songTwice } from "./headless/twice.js";
import { drawSong } from "./song_folder.mjs";

const WIDTH = 320, HEIGHT = 180, SPOTS = 16;
/** Pictures are compared by the mean colour of blocks this large, so that grain and small movements don't count as another scene. */
const BLOCK = 20;
/** A picture this dark on average, or with this little between its darkest and lightest pixel, shows nothing. */
const DARK = 4, FLAT = 24;
/** Two pictures a second apart that differ by less than this stand still. */
const STILL = 0.5;
/**
 * The most that may be dark, of those that were not in the first round, or still. And the least variety, as a share of the first round's, in the
 * second half of each round, as the last scene may last a while. Measured on 27 December 2026 with one song of 194 s: 0 to 0.32 for five films
 * that go black or stay in their last scene, and 0.75 and more for the 41 others.
 */
export const LIMITS = { dark: SPOTS / 4, still: SPOTS / 4, variety: 0.55 };

const mean = (p) => { let sum = 0; for (let i = 0; i < p.length; i += 4) sum += p[i] + p[i + 1] + p[i + 2]; return sum / (p.length * 0.75); };

/** From the least to the most of each colour, as the mean of the three: `spread` sees none of a picture in red and blue, and red beside blue adds up to the same everywhere. */
const range = (p) => { let sum = 0; for (let c = 0; c < 3; c++) { let lo = 255, hi = 0; for (let i = c; i < p.length; i += 4) { lo = Math.min(lo, p[i]); hi = Math.max(hi, p[i]); } sum += hi - lo; } return sum / 3; };
/** Whether a picture is dark or blank. */
export const showsNothing = (p) => mean(p) < DARK || Math.max(spread(p), range(p)) < FLAT;

function blocks(p, { width, height }) {
  const across = Math.ceil(width / BLOCK), sums = new Float64Array(across * Math.ceil(height / BLOCK) * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) sums[(Math.floor(y / BLOCK) * across + Math.floor(x / BLOCK)) * 3 + c] += p[(y * width + x) * 4 + c];
  return sums.map((sum) => sum / BLOCK ** 2);
}

/** How much the pictures differ from each other: the mean over all pairs. */
function variety(pictures, size) {
  const all = pictures.map((p) => blocks(p, size));
  let sum = 0, pairs = 0;
  for (let i = 1; i < all.length; i++) for (let j = 0; j < i; j++, pairs++) sum += all[i].reduce((s, v, k) => s + Math.abs(v - all[j][k]), 0) / all[i].length;
  return sum / pairs;
}

/** `first` and `second`: pictures at the same places of each round. `later`: a second after each of the second. `times`: where the second ones lie. `from`: where the second round starts. */
export function judgeGoesOn({ first, second, later, times, from, size }) {
  const dark = showsNothing, round = (v) => Number(v.toFixed(2));
  const darkened = times.filter((_, i) => dark(second[i]) && !dark(first[i])), stopped = times.filter((_, i) => !dark(second[i]) && change(second[i], later[i]) < STILL);
  const [before, after] = [first, second].map((round) => variety(round.slice(round.length / 2), size)), share = before > 0 ? after / before : 1;
  const reasons = [darkened.length > LIMITS.dark && "dark", stopped.length > LIMITS.still && "still", share < LIMITS.variety && "one_scene"].filter(Boolean);
  const at = (list) => list.map((t) => `${t.toFixed(0)} s`).join(", ");
  const say = { dark: `${darkened.length} of ${times.length} pictures are dark or empty, at ${at(darkened)}`, still: `${stopped.length} of ${times.length} pictures stand still, at ${at(stopped)}`,
    one_scene: `its pictures differ only ${Math.round(share * 100)} % as much from each other as at the same places of the first round, so it stays in much the same scene` };
  return { decision: reasons.length ? "fail" : "pass", reasons, dark: darkened.length, still: stopped.length, variety: [round(before), round(after)], spots: times.length,
    detail: reasons.length ? `the film does not go on with the music: with the song played twice in a row, in the second round, from ${from.toFixed(0)} s on, after its last moment, ${reasons.map((r) => say[r]).join("; ")}` : "" };
}

/** Draws the instrument `id` of the folder `library` to `song`, as `readSongFolder` gives it, played twice. Throws with the instrument's own error when it can't be drawn. */
export async function goesOn({ song, library, id }) {
  const started = performance.now(), length = song.raw.duration_sec, size = { width: WIDTH, height: HEIGHT };
  const spots = Array.from({ length: SPOTS }, (_, i) => ((i + 0.5) / SPOTS) * length), times = spots.map((t) => t + length);
  const all = await drawSong(songTwice(song), { library, id, times: [...spots, ...times, ...times.map((t) => t + 1)], ...size }), some = (round) => all.slice(round * SPOTS, (round + 1) * SPOTS);
  const verdict = judgeGoesOn({ first: some(0), second: some(1), later: some(2), times, from: length, size });
  console.error(JSON.stringify({ event: "instrument_goes_on", instrument: id, ...verdict, ms: Math.round(performance.now() - started) }));
  return verdict;
}
