/** Lists places of a song that are worth a picture, as numbers for `render.mjs --times`.   node times.mjs [<song folder>] */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createScore } from "./instruments/score.js";

const [folder = "song"] = process.argv.slice(2), read = (name) => readFile(join(folder, name));
const score = createScore(JSON.parse(await read("score.json")), new Uint8Array(await read("score.bin")).buffer), loud = score.signal("loud");
/** The song in pieces of a second, the last one shorter if need be, each with its middle and its mean loudness. */
const pieces = Array.from({ length: Math.ceil(score.duration) }, (_, i) => {
  const long = Math.min(1, score.duration - i);
  return { middle: i + long / 2, level: Array.from({ length: 20 }, (_, k) => loud.at(i + (long * (k + 0.5)) / 20)).reduce((a, b) => a + b) / 20 };
});
const seconds = pieces.sort((a, b) => a.level - b.level).map((p) => p.middle), say = (name, times) => console.log(`${name.padEnd(18)}${times.map((t) => Number(t.toFixed(3))).join(",")}`);

say("sections begin", score.sections.map((s) => s.time_sec));
say("quietest", seconds.slice(0, 3));
say("loudest", seconds.slice(-3));
for (const name of ["kick", "snare"]) {
  // The strongest one that has room for the pictures before and after it.
  const [hit] = score.hits(name).filter(([t]) => t > 0.2 && t < score.duration - 0.5).sort((a, b) => b[1] - a[1]);
  if (hit) say(`around a ${name}`, [-0.1, 0, 0.05, 0.1, 0.2, 0.4].map((d) => hit[0] + d));
}
