/**
 * Fetches a song with its finished score into the folder `song`.   node get_song.mjs [<song>] [<address of the files>]
 * The songs are those of https://arvos.dev: its address names the one that plays (`?song=...`).
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { unpackScore } from "./instruments/score_pack.js";

/** The words as the checker and the renderer read them. */
const textTrack = (cues) => ({ schema_version: "text_track.v1", enabled: true, cues: cues.map(({ id, text, start, end, lane = 0, words }) => ({ id, text, start_sec: start, end_sec: end, lane, words: words.map((w) => ({ text: w.text, start_sec: w.start, end_sec: w.end })) })) });

const [id = "nobody_leads_the_turn", site = "https://arvos.dev/media/"] = process.argv.slice(2), from = new URL(`songs/${id}/`, site), folder = new URL("./song/", import.meta.url);
const get = async (name) => { const answer = await fetch(new URL(name, from)); if (!answer.ok) throw new Error(`${answer.url}: HTTP ${answer.status}`); return answer.arrayBuffer(); };

// Which song lies there. A folder is never overwritten, because its project may hold your own work.
const there = await readFile(new URL("song.json", folder), "utf8").then((text) => JSON.parse(text).id, () => null);
if (there === id) { console.log(`song/ already holds ${id}`); process.exit(); }
if (there) { console.error(`song/ holds ${there}. Rename that folder first, then ask for ${id} again.`); process.exit(1); }
const [packed, sound, words] = await Promise.all(["score.lscore", "mix.m4a", "words.json"].map(get)), { raw, bin } = await unpackScore(packed);
await mkdir(folder, { recursive: true });
const text = JSON.parse(new TextDecoder().decode(words));
for (const [name, data] of [["score.bin", new Uint8Array(bin)], ["audio.m4a", new Uint8Array(sound)], ["text_track.json", JSON.stringify(textTrack(text), null, 1)], ["project.json", JSON.stringify({ moments: [], events: {}, controls: {} }, null, 1)], ["score.json", JSON.stringify(raw)], ["song.json", JSON.stringify({ id })]]) await writeFile(new URL(name, folder), data);
console.log(`song/: ${raw.duration_sec} seconds at ${Math.round(raw.bpm)} bpm`);
