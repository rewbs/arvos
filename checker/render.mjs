/**
 * Export a song's instrument to video, or chosen moments to PNG files.
 *
 *     node checker/render.mjs <song folder> out.mp4 [--size 1920x1080] [--fps 60] [--samples 12] [--from 0] [--to end]
 *     node checker/render.mjs <song folder> stills/ --times 4.2,31.5,64
 *
 * It draws in Deno, without a browser, and fetches that by itself. --with browser draws in Chrome or Edge instead.
 * --instrument <id> draws another of the song's instruments than the one the artist last worked on, and --library <folder>
 * takes instruments from there instead of from the editor.
 * --palette draws in other colours than the film's own: a name such as cyber, three colours such as #ff5a1e,#1abfff,#9e4dff, or original. An instrument that uses words gets those of the song folder's text_track.json.
 * --plain draws the plain version, few big grey shapes for an AI video model to paint over. See plain.md.
 * For --times still exports, the `instrument_export` JSON event includes `timeline_fps` and an ordered `stills` array mapping
 * each written PNG basename to `requested_sec`, `frame_index`, and unrounded `sampled_sec` (`frame_index / timeline_fps`), while
 * `fps` continues to report aggregate export throughput.
 * Nothing is written to
 * the place asked for until every picture is there, so a failed export leaves an earlier one as it was.
 */
import { existsSync, realpathSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { BT709, RENDERERS, colours, drawFilm } from "./film.mjs";
import { readPalette } from "./palette.mjs";

/** Basename written by ffmpeg for `still_%03d.png` with `-start_number 0` (expands past 3 digits at 1000+). */
export function stillFilename(position) {
  return `still_${String(position).padStart(3, "0")}.png`;
}

/**
 * Plan the frame indices sent to `render.html` and, for `--times` still exports, the ordered per-still metadata reusing
 * those exact frame indices so `sampled_sec` matches `index / fps` in the drawing loop. Returns `null` when out of bounds.
 */
export function planFrames({ times, from = "0", to, fps, length }) {
  if (typeof length !== "number" || !Number.isFinite(length) || length < 0 || !(fps > 0 && fps <= 1000)) return null;
  if (times !== undefined) {
    const tokens = times.trim() === "" ? [] : times.split(",");
    const requested = tokens.map((token) => (token.trim() === "" ? Number.NaN : Number(token)));
    const frames = requested.map((sec) => {
      const index = Math.round(sec * fps);
      return index === 0 ? 0 : index;
    });
    if (!frames.length || !requested.every((sec) => Number.isFinite(sec) && sec >= 0 && sec <= length)
      || !frames.every((n) => Number.isInteger(n) && n >= 0 && n <= length * fps)) return null;
    const stills = frames.map((frame_index, i) => ({
      file: stillFilename(i),
      requested_sec: requested[i],
      frame_index,
      sampled_sec: frame_index / fps,
    }));
    return { fromFrame: 0, frames, stills };
  }
  const fromSec = Number(from), toSec = to === undefined ? length : Number(to);
  if (!Number.isFinite(fromSec) || !Number.isFinite(toSec) || fromSec < 0) return null;
  const fromFrame = Math.round(fromSec * fps) || 0;
  const toFrame = Math.round(Math.min(toSec, length) * fps);
  const frames = Array.from({ length: Math.max(0, toFrame - fromFrame) }, (_, i) => fromFrame + i);
  if (!frames.length || !frames.every((n) => n >= 0 && n <= length * fps)) return null;
  return { fromFrame, frames, stills: null };
}

/** Build the structured `instrument_export` report for a completed export, keeping `fps` as throughput. */
export function formatExportEvent({ out, result, fps, stills, plain = false }) {
  return {
    event: "instrument_export",
    decision: "written",
    out,
    ...result,
    fps: Number((result.frames / result.seconds).toFixed(1)),
    ...(plain ? { plain } : {}),
    ...(stills ? { timeline_fps: fps, stills } : {}),
  };
}

/** Move staged outputs into `folder`, preflighting directory collisions and rolling back any replaced files on error. */
async function publishOutputs({ unfinished, folder, written, drawn }) {
  for (const name of written) {
    try {
      const existing = await lstat(join(folder, name));
      if (existing.isDirectory()) throw Object.assign(new Error(`destination is a directory: ${name}`), { drawn });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  const backup = join(unfinished, ".backup");
  const moved = [];
  try {
    for (const name of written) {
      const dest = join(folder, name);
      let hadBackup = false;
      try {
        await lstat(dest);
        await mkdir(backup, { recursive: true });
        await rename(dest, join(backup, name));
        hadBackup = true;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      const entry = { name, hadBackup, placed: false };
      moved.push(entry);
      await rename(join(unfinished, name), dest);
      entry.placed = true;
    }
  } catch (error) {
    for (const item of moved.reverse()) {
      const dest = join(folder, item.name);
      try {
        if (item.placed) await rm(dest, { force: true });
        if (item.hadBackup) await rename(join(backup, item.name), dest);
      } catch (rollbackError) {
        console.error(JSON.stringify({ event: "instrument_export", decision: "rollback_failed", file: item.name, reason: rollbackError.message }));
      }
    }
    throw Object.assign(error, { drawn: error.drawn ?? drawn });
  }
}

async function main() {
  const refuse = (why) => { console.error(why); process.exit(2); };
  let o, songArg, outArg, more;
  try {
    ({ values: o, positionals: [songArg, outArg, ...more] } = parseArgs({ allowPositionals: true, options: {
      size: { type: "string", default: "1920x1080" }, fps: { type: "string", default: "60" }, samples: { type: "string", default: "12" },
      shutter: { type: "string", default: "0.62" }, from: { type: "string", default: "0" }, to: { type: "string" },
      times: { type: "string" }, instrument: { type: "string" }, library: { type: "string" }, palette: { type: "string" }, plain: { type: "boolean", default: false }, crf: { type: "string", default: "16" }, encoder: { type: "string", default: "libx264" }, with: { type: "string" },
    } }));
  } catch (error) {
    refuse(error.message);
  }
  if (!songArg || !outArg || more.length) refuse("usage: node checker/render.mjs <song folder> <out.mp4 | folder> [options]");
  const song = resolve(songArg), out = resolve(outArg), fps = Number(o.fps), samples = Number(o.samples), shutter = Number(o.shutter);
  const [width, height] = o.size.split("x").map(Number);
  if (![width, height, samples].every((n) => Number.isInteger(n) && n > 0) || !(fps > 0 && fps <= 1000) || !(shutter >= 0 && shutter <= 1)) {
    refuse("--size must be like 1920x1080, --samples a whole number above 0, --fps above 0, and --shutter between 0 and 1");
  }
  if (o.with !== undefined && !RENDERERS.includes(o.with)) refuse(`--with must be ${RENDERERS.join(" or ")}`);
  let palette;
  try { palette = await readPalette(o.palette); } catch (error) { refuse(error.message); }
  const { duration_sec: length } = JSON.parse(await readFile(join(song, "score.json"), "utf8"));
  if (typeof length !== "number" || !Number.isFinite(length) || length < 0) {
    refuse("score.json must contain a finite non-negative duration_sec");
  }
  const plan = planFrames({ times: o.times, from: o.from, to: o.to, fps, length });
  if (!plan) refuse(`nothing to draw: the times asked for must lie in the song, which lasts ${length.toFixed(2)} s`);
  const { fromFrame, frames, stills } = plan;
  const audio = !stills && ["audio.wav", "audio.mp3", "audio.m4a"].map((n) => join(song, n)).find(existsSync);

  const folder = stills ? out : dirname(out);
  await mkdir(folder, { recursive: true });
  const unfinished = await mkdtemp(join(folder, ".unfinished-"));
  const target = join(unfinished, stills ? "still_%03d.png" : basename(out));
  const quality = o.encoder === "h264_nvenc" ? ["-preset", "p7", "-rc", "constqp", "-qp", o.crf] : ["-preset", "slow", "-crf", o.crf];
  // The sound is made as long as the pictures, with silence if it ends first. It never decides how long the film is.
  const seconds = frames.length / fps;
  const sound = audio ? ["-ss", String(fromFrame / fps), "-i", audio, "-map", "0:v", "-map", "1:a", "-af", `apad,atrim=end=${seconds}`, "-c:a", "aac", "-b:a", "320k"] : [];
  const output = stills ? ["-start_number", "0", target] : [
    ...sound, ...colours("yuv420p"), "-c:v", o.encoder, ...quality, "-g", String(fps), "-bf", "2", ...BT709, "-movflags", "+faststart", target];

  try {
    const result = await drawFilm({
      song, library: o.library && resolve(o.library), instrument: o.instrument, palette, plain: o.plain, frames, width, height, fps, samples, shutter, output, renderer: o.with,
      progress: (drawn) => { if (drawn % 300 === 0) console.error(`${drawn}/${frames.length}`); },
    });
    if (!stills) {
      try {
        await rename(target, out);
      } catch (error) {
        throw Object.assign(error, { drawn: error.drawn ?? result.frames });
      }
    } else {
      const written = await readdir(unfinished);
      const writtenSet = new Set(written);
      const missing = stills.map((s) => s.file).filter((name) => !writtenSet.has(name));
      if (missing.length) {
        throw Object.assign(new Error(`missing rendered still(s): ${missing.join(", ")}`), { drawn: result.frames });
      }
      if (written.length === 1) {
        const [name] = written;
        try {
          await rename(join(unfinished, name), join(folder, name));
        } catch (error) {
          throw Object.assign(error, { drawn: error.drawn ?? result.frames });
        }
      } else {
        await publishOutputs({ unfinished, folder, written, drawn: result.frames });
      }
    }
    console.log(JSON.stringify(formatExportEvent({ out, result, fps, stills, plain: o.plain })));
  } catch (error) {
    console.error(JSON.stringify({
      event: "instrument_export",
      decision: "abandoned",
      reason: error.message,
      drawn: error.drawn,
      of: frames.length,
      ...(stills ? { timeline_fps: fps } : {}),
    }));
    process.exitCode = 1;
  } finally {
    await rm(unfinished, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

const canonicalPath = (path) => {
  try { return realpathSync(path); } catch (error) {
    if (error.code !== "ENOENT") {
      console.error(JSON.stringify({ event: "instrument_export", decision: "canonical_path_fallback", path, reason: error.message }));
    }
    return resolve(path);
  }
};
const samePath = (a, b) => {
  const ca = canonicalPath(a), cb = canonicalPath(b);
  return process.platform === "win32" ? ca.toLowerCase() === cb.toLowerCase() : ca === cb;
};
if (process.argv[1] && samePath(process.argv[1], fileURLToPath(import.meta.url))) await main();
