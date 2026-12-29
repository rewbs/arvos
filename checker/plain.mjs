/**
 * Whether an instrument's plain version is a good input for an AI video model. See plain.md.
 *
 *     node checker/plain.mjs <song folder> [--instrument <id>] [--library <folder>] [--out plain.png]
 *
 * It draws the song without a browser: as it is, without its music, without its words, and each version both by itself and mixed with the other. --out keeps a picture of some moments, the
 * normal version above the plain one. It ends with 1 when the plain version fails, and with 2 when it could not be tested.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { scoreText } from "../instruments/text.js";
import { showsNothing } from "./goes_on.mjs";
import { SAME, change } from "./headless/pictures.js";
import { EDITOR_LIBRARY, readPackage } from "./library.mjs";
import { encodePngRgba } from "./png.mjs";
import { drawSong, readSongFolder } from "./song_folder.mjs";

const SIZE = { width: 320, height: 180 };
/** Moments spread over the song, moments shortly after a strong hit, and how long after. */
const SPOTS = 10, HITS = 10, AFTER_SEC = 0.06;
/** Lines of the words that are looked at. */
const LINES = 4;
/** Two neighbouring pixels that differ by this much in brightness, of 255, have an outline between them. */
const OUTLINE = 16;
/** An outline has moved when none is this near, in pixels. */
const NEAR = 2;
/** A pixel whose colours differ by more than this is not grey. */
const GREY = 12;
/**
 * `coloured`: the most of a picture that may be coloured. `outlines`: the most of it that may be outlines, in the middle one of all pictures. `moved`: how much of the outlines the
 * music has to move, in the quarter of the pictures where it moves most. `empty`: the most pictures that may be empty where the normal ones are not.
 *
 * Measured on 29 and 30 December 2026. Outlines: 2.3 to 6.1 % in six inputs with shapes and 2.5 to 14.9 % in four with fluid matter that an AI video model followed while it built new
 * things out of them, and 9.8 to 45.6 % in six of seven detailed ones, whose look it kept as it was. The two overlap, so only what is surely too much fails.
 */
export const LIMITS = { coloured: 0.005, outlines: 0.15, moved: 0.1, empty: 0.25 };

const brightness = (p) => Float32Array.from({ length: p.length / 4 }, (_, i) => (p[i * 4] + p[i * 4 + 1] + p[i * 4 + 2]) / 3);

/** 1 for every pixel with an outline to its right or below it. */
export function outlines(p, { width, height }) {
  const light = brightness(p), map = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if ((x + 1 < width && Math.abs(light[i + 1] - light[i]) >= OUTLINE) || (y + 1 < height && Math.abs(light[i + width] - light[i]) >= OUTLINE)) map[i] = 1;
  }
  return map;
}
const count = (map) => map.reduce((n, v) => n + v, 0);

/** The share of the outlines of two pictures that have none near them in the other. */
export function movedShare(a, b, { width, height }) {
  const lonely = (from, to) => {
    let alone = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!from[y * width + x]) continue;
      let near = false;
      for (let v = Math.max(0, y - NEAR); v <= Math.min(height - 1, y + NEAR) && !near; v++) for (let u = Math.max(0, x - NEAR); u <= Math.min(width - 1, x + NEAR); u++) if (to[v * width + u]) { near = true; break; }
      if (!near) alone++;
    }
    return alone;
  };
  const all = count(a) + count(b);
  return all ? (lonely(a, b) + lonely(b, a)) / all : 0;
}

/** The share of a picture that is not grey. */
export function colouredShare(p) {
  let coloured = 0;
  for (let i = 0; i < p.length; i += 4) if (Math.max(p[i], p[i + 1], p[i + 2]) - Math.min(p[i], p[i + 1], p[i + 2]) > GREY) coloured++;
  return coloured / (p.length / 4);
}

const sorted = (list) => [...list].sort((a, b) => a - b), at = (list, share) => sorted(list)[Math.min(list.length - 1, Math.floor(list.length * share))];

/**
 * All lists are pictures at the same `times`. `normal` and `plain`: of the song, where nothing but that version was ever drawn. `normalAgain` and `again`: the same with the other version in
 * between. `stillNormal` and `stillPlain`: of the song without its music. `words`: `{times, sung, silent}`, plain pictures within lines of the words, with and without them, or null for an
 * instrument that uses none. Gives `{decision, reasons, problems, ...what was measured}`. Throws when a picture is missing, as nothing can be said then.
 */
export function judgePlain({ times, normal, plain, normalAgain, stillNormal, stillPlain, again, words, size }) {
  const bytes = size.width * size.height * 4, whole = (list, moments) => moments.length > 0 && moments.every(Number.isFinite) && list.length === moments.length && list.every((p) => p.length === bytes);
  for (const [name, list, moments] of [...Object.entries({ normal, plain, normalAgain, stillNormal, stillPlain, again }).map(([name, list]) => [name, list, times]), ...(words ? [["sung", words.sung, words.times], ["silent", words.silent, words.times]] : [])]) {
    if (!(bytes > 0) || !whole(list, moments)) throw new Error(`the plain version can't be judged: not all pictures were drawn (${name})`);
  }
  const round = (v) => Number(v.toFixed(3)), when = (list, from = times) => from.filter((_, i) => list[i]).map((t) => `${t.toFixed(1)} s`).join(", ");
  const maps = plain.map((p) => outlines(p, size)), normalMaps = normal.map((p) => outlines(p, size));
  const coloured = plain.map(colouredShare), detail = maps.map((map) => count(map) / map.length), empty = plain.map((p, i) => showsNothing(p) && !showsNothing(normal[i]));
  const moves = (list, still) => list.map((map, i) => movedShare(map, outlines(still[i], size), size)), moved = moves(maps, stillPlain), answers = normal.map((p, i) => change(p, stillNormal[i]));
  const worded = words ? words.sung.map((p, i) => change(p, words.silent[i]) > SAME) : [], unsure = plain.map((p, i) => change(p, again[i]) > SAME), spoilt = normal.map((p, i) => change(p, normalAgain[i]) > SAME);
  // How far the outlines move is asked where the music changes the normal picture, as a song may have few hits.
  const answered = moved.filter((_, i) => answers[i] > SAME), left = unsure.some(Boolean) || spoilt.some(Boolean);
  const measured = { coloured: round(Math.max(...coloured)), outlines: round(at(detail, 0.5)), outlines_normal: round(at(normalMaps.map((map) => count(map) / map.length), 0.5)), moved: round(at(answered.length ? answered : moved, 0.75)), normal_change: round(Math.max(...answers)), empty: empty.filter(Boolean).length, pictures: times.length };
  const percent = (v) => `${(v * 100).toFixed(1)} %`;
  // A normal version that nothing in the music changes promises nothing that the plain one could break.
  const silent = !answered.length;
  const found = {
    order: left && `${[["plain", unsure], ["normal", spoilt]].filter(([, list]) => list.some(Boolean)).map(([name, list]) => `the same ${name} picture looks different when others are drawn before it, at ${when(list)}`).join(", and ")}. Neither version may need the other or leave anything behind for it`,
    coloured: coloured.some((v) => v > LIMITS.coloured) && `it is not grey: up to ${percent(measured.coloured)} of a picture is coloured, at ${when(coloured.map((v) => v > LIMITS.coloured))}`,
    empty: measured.empty > times.length * LIMITS.empty && `${measured.empty} of ${times.length} plain pictures are dark or empty where the normal ones are not, at ${when(empty)}`,
    detailed: measured.outlines > LIMITS.outlines && `it is too detailed: ${percent(measured.outlines)} of a picture is outlines, and ${percent(LIMITS.outlines)} is the most. Draw fewer and bigger shapes or areas in flat greys, without texture, grain, pattern or thin lines`,
    // Pictures that depend on what was drawn before them differ without any words too.
    words: !left && worded.some(Boolean) && `the song's words change the plain picture, at ${when(worded, words?.times)}. Leave them out of it, with everything that depends on them`,
    stiff: !silent && measured.moved < LIMITS.moved && `the music hardly moves an outline: only ${percent(measured.moved)} of them lie elsewhere without it, and at least ${percent(LIMITS.moved)} should. A change of brightness or of soft shading is lost. Let the hits and signals move, turn or resize the big shapes`,
  };
  const reasons = Object.keys(found).filter((key) => found[key]);
  return { decision: reasons.length ? "fail" : "pass", reasons, ...measured, music: silent ? "changes_nothing" : "changes_the_picture", problems: reasons.map((key) => `the plain version: ${found[key]}`) };
}

/** The hits that an instrument gets, each as `[seconds, strength]`: the artist's own where there are any, which may be plain times. A track of theirs that is null stands for the song's. */
function hitsOf({ raw, project }) {
  const own = Object.entries(project?.hits ?? {}).filter(([, list]) => list);
  return Object.fromEntries(Object.entries({ ...raw.hits, ...Object.fromEntries(own) }).map(([name, list]) => [name, list.map((hit) => (Array.isArray(hit) ? hit : [hit, 1]))]));
}

/** The most moments of a spectrum from which its middle values are taken. */
const SAMPLED = 101;

/** The song with no hits and with every signal and every pitch of the spectrum at its own middle value, so that only time and structure are left. */
export function withoutMusic(song) {
  const hits = Object.fromEntries(Object.keys(hitsOf(song)).map((name) => [name, []])), bin = song.bin.slice(0), { spectrum } = song.raw;
  for (const { offset, count: length } of song.raw.signals ?? []) {
    const values = new Float32Array(bin, offset, length);
    values.fill(length ? sorted(values)[length >> 1] : 0);
  }
  if (spectrum) {
    // All moments of one pitch, then those of the next, with four half floats each. Of numbers from zero up, their bits have the same order as they do.
    const { bins, frames, offset } = spectrum, all = new Uint16Array(bin, offset, bins * frames * 4), step = Math.ceil(frames / SAMPLED);
    for (let b = 0; b < bins; b++) for (let layer = 0; layer < 4; layer++) {
      const first = b * frames * 4 + layer, middle = at(Array.from({ length: Math.ceil(frames / step) }, (_, k) => all[first + k * step * 4]), 0.5);
      for (let f = 0; f < frames; f++) all[first + f * 4] = middle;
    }
  }
  return { ...song, bin, raw: { ...song.raw, hits, ...(song.raw.drum_strokes && { drum_strokes: [] }) }, project: { ...song.project, hits: {} } };
}

/** Moments spread over the song, and some shortly after its strongest hits of the kinds that the instrument asks for. */
export function plainTimes(song, needs) {
  const length = song.raw.duration_sec, hits = hitsOf(song), spots = Array.from({ length: SPOTS }, (_, i) => ((i + 0.5) / SPOTS) * length), wanted = needs?.hits?.length ? needs.hits : Object.keys(hits);
  const parts = Array.from({ length: HITS }, (_, i) => wanted.flatMap((name) => hits[name] ?? []).filter(([t]) => t >= (i / HITS) * length && t < ((i + 1) / HITS) * length && t + AFTER_SEC < length));
  return sorted([...spots, ...parts.filter((part) => part.length).map((part) => part.reduce((best, hit) => (hit[1] > best[1] ? hit : best))[0] + AFTER_SEC)]);
}

/** Words for a song that has none: one line after the other, so that there is always one. */
const madeUp = (length, count = Math.max(1, Math.floor(length / 4))) => ({ cues: Array.from({ length: count }, (_, i) => ({ id: `line_${i}`, start_sec: (i / count) * length, end_sec: ((i + 1) / count) * length, text: "Nobody sings this line" })) });

/** Draws the plain version of the instrument `id` of the folder `library` to `song`, as `readSongFolder` gives it, and judges it. Throws with the instrument's own error when it can't be drawn. */
export async function plainWorks({ song: given, library, id, manifest, keep = () => {} }) {
  const length = given.raw.duration_sec, middleOf = (track) => scoreText(track ?? undefined).map((line) => line.start + 0.6 * (line.end - line.start)).filter((t) => t >= 0 && t < length);
  const own = middleOf(given.track).length > 0, song = manifest.text && !own ? { ...given, track: madeUp(length) } : given;
  const started = performance.now(), times = plainTimes(song, manifest.needs), back = [...times].reverse(), pick = (list, count) => Array.from({ length: Math.min(count, list.length) }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / Math.min(count, list.length))]);
  const within = manifest.text ? sorted(pick(middleOf(song.track), LINES)) : [];
  /** One run for `[plain, times]` after `[plain, times]`, each of them drawn by an instrument that remembers only what came before it in this run. */
  const draw = async (what, ...parts) => {
    const all = await drawSong(what, { library, id, times: parts.flatMap(([, list]) => list), plain: parts.flatMap(([asked, list]) => list.map(() => asked)), ...SIZE });
    return parts.map(([, list]) => all.splice(0, list.length));
  };
  const [normal] = await draw(song, [false, times]);
  // Plain pictures alone, as an export has them, and then both versions in turn, from the last moment to the first.
  const [plain, sung, ...mixed] = await draw(song, [true, times], [true, within], ...back.flatMap((t) => [[false, [t]], [true, [t]]]));
  const normalAgain = mixed.filter((_, i) => i % 2 === 0).flat().reverse(), again = mixed.filter((_, i) => i % 2).flat().reverse();
  const [stillNormal, stillPlain] = await draw(withoutMusic(song), [false, times], [true, times]);
  const words = within.length ? { times: within, sung, silent: (await draw({ ...song, track: null }, [true, within]))[0] } : null;
  const verdict = judgePlain({ times, normal, plain, normalAgain, stillNormal, stillPlain, again, words, size: SIZE });
  await keep({ times, normal, plain });
  const { problems, ...told } = verdict;
  console.error(JSON.stringify({ event: "instrument_plain_check", instrument: id, ...told, limits: LIMITS, words: !manifest.text ? "not_used" : own ? "song" : "made_up", ms: Math.round(performance.now() - started) }));
  return verdict;
}

/** Some moments side by side, the normal version above the plain one, as RGBA bytes. */
export function plainSheet({ normal, plain }, { width, height } = SIZE, columns = 5) {
  const step = Math.max(1, Math.floor(plain.length / columns)), chosen = plain.map((_, i) => i).filter((i) => i % step === 0).slice(0, columns), wide = chosen.length * width, pixels = new Uint8Array(wide * height * 2 * 4);
  for (const [row, list] of [normal, plain].entries()) for (const [column, i] of chosen.entries()) for (let y = 0; y < height; y++) {
    pixels.set(list[i].subarray(y * width * 4, (y + 1) * width * 4), ((row * height + y) * wide + column * width) * 4);
  }
  return { pixels, width: wide, height: height * 2 };
}

async function main() {
  const refuse = (why) => { console.error(why); process.exit(2); };
  let o, folder, more;
  try { ({ values: o, positionals: [folder, ...more] } = parseArgs({ allowPositionals: true, options: { instrument: { type: "string" }, library: { type: "string" }, out: { type: "string" } } })); } catch (error) { refuse(error.message); }
  if (!folder || more.length) refuse("usage: node checker/plain.mjs <song folder> [--instrument <id>] [--library <folder>] [--out plain.png]");
  try {
    const library = resolve(o.library ?? EDITOR_LIBRARY), id = o.instrument ?? JSON.parse(await readFile(join(folder, "project.json"), "utf8")).instrument;
    const [song, { manifest }] = await Promise.all([readSongFolder(folder), readPackage(library, id)]);
    if (!manifest.plain) refuse(`${id} has no plain version: its instrument.json names no "plain" parts`);
    const keep = async (pictures) => {
      if (!o.out) return;
      const { pixels, width, height } = plainSheet(pictures);
      await writeFile(resolve(o.out), encodePngRgba(pixels, width, height));
    };
    const { decision, problems, ...measured } = await plainWorks({ song, library, id, manifest, keep });
    for (const problem of problems) console.log(`FAIL  ${problem}`);
    console.log(JSON.stringify({ event: "instrument_plain_verdict", instrument: id, decision, ...measured }));
    process.exitCode = decision === "pass" ? 0 : 1;
  } catch (error) { refuse(error.message); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
