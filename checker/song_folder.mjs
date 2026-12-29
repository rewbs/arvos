/** A song's folder as numbers in memory, and drawing an instrument to a song that was changed there. */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drawFilm } from "./film.mjs";
import { readTextTrack } from "./serve.mjs";

/** `{raw, project, bin, track}`: the project as the artist's file has it, and the words as they are written, or null. */
export async function readSongFolder(folder) {
  const json = async (name) => JSON.parse(await readFile(join(folder, name), "utf8"));
  const [raw, project, bin, track] = await Promise.all([json("score.json"), json("project.json"), readFile(join(folder, "score.bin")), readTextTrack(folder)]);
  return { raw, project, bin: Uint8Array.from(bin).buffer, track };
}

/** The pictures of the instrument `id` at these `times` of `song`, as RGBA bytes, drawn in this order without a browser. `palette`: the one of the shot. `plain`: as `drawFilm` takes it. Throws with the instrument's own error. */
export async function drawSong(song, { library, id, times, width, height, palette, plain, fps = 60 }) {
  const folder = await mkdtemp(join(tmpdir(), "lactoseq-song-")), file = join(folder, "pictures.rgba"), last = Math.ceil(song.raw.duration_sec * fps) - 1;
  try {
    await Promise.all([["score.json", JSON.stringify(song.raw)], ["project.json", JSON.stringify(song.project)], ["score.bin", new Uint8Array(song.bin)], ...(song.track ? [["text_track.json", JSON.stringify(song.track)]] : [])]
      .map(([name, data]) => writeFile(join(folder, name), data)));
    await drawFilm({ song: folder, library, instrument: id, palette, plain, frames: times.map((t) => Math.min(Math.round(t * fps), last)), width, height, fps, samples: 1, shutter: 0.5, renderer: "deno", output: ["-f", "rawvideo", "-pix_fmt", "rgba", file] });
    const bytes = await readFile(file), size = width * height * 4;
    return times.map((_, i) => bytes.subarray(i * size, (i + 1) * size));
  } finally { await rm(folder, { recursive: true, force: true }); }
}
