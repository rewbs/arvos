/** Instruments as folders on disk, and the shots of a show that use them. */
import { existsSync } from "node:fs";
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateManifest } from "../instruments/manifest.js";
import { makePackage } from "../instruments/package.js";

export const EDITOR_LIBRARY = fileURLToPath(new URL("../instruments/", import.meta.url));

/** One instrument's folder: its manifest, and its files by name, text or an ArrayBuffer. */
export async function readFolder(library, id) {
  if (!/^[a-z][a-z0-9_]{0,47}$/.test(id)) throw new Error(`${JSON.stringify(id)} is not the name of an instrument's folder`);
  const folder = join(await realpath(library), id);
  /** Only what truly lies in the folder. A package is published, and a link could bring in any file of this computer. */
  const read = async (name) => {
    const file = await realpath(join(folder, name));
    if (dirname(file) !== folder) throw new Error(`${id}/${name} leads out of the instrument's folder`);
    return readFile(file);
  };
  const manifest = JSON.parse(await read("instrument.json"));
  const errors = validateManifest(manifest);
  if (manifest.id !== id) errors.push(`id must be the name of its folder, ${id}`);
  if (errors.length) throw new Error(`${id}/instrument.json: ${errors.join("; ")}`);
  const files = Object.fromEntries(await Promise.all(manifest.files.map(async (name) => {
    const bytes = await read(name);
    // Text the same on every computer: a checkout on Windows may have other line ends.
    return [name, name.endsWith(".bin") ? Uint8Array.from(bytes).buffer : bytes.toString("utf8").replaceAll("\r\n", "\n")];
  })));
  return { manifest, files };
}

/** The document that is published. The bytes of `.bin` files are not in it, only their digests and sizes. */
export const readPackage = async (library, id) => makePackage(await readFolder(library, id));

/** What Cloudflare Pages takes for one file. It serves the instruments of the editor. */
export const PAGES_FILE_BYTES = 25 * 1024 * 1024;

/** One line for every file of the library that could not be served with the editor. */
export async function tooLargeForPages(library = EDITOR_LIBRARY) {
  const found = [];
  for (const entry of await readdir(library, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name), { size } = await stat(file);
    if (size > PAGES_FILE_BYTES) found.push(`${relative(library, file).replaceAll("\\", "/")} has ${size} bytes, and Cloudflare Pages serves files of at most ${PAGES_FILE_BYTES} (25 MiB). Make it smaller`);
  }
  return found;
}

/** The ids of the instruments a show uses, each once. */
export const instrumentsOf = (show) => [...new Set(show.segments.flatMap((s) => (s.instrument ? [s.instrument.id] : [])))];

/**
 * What keeps the native renderer from loading a show that lies in `folder`: shots whose scene is not a file that is there.
 * An instrument shot may leave its scene out. Any other shot that only names a scene of the catalog is not looked up here,
 * because its colours, mist and variant are written into its file: with the catalog's own file it would look different.
 */
export const shotsWithoutFiles = (show, folder) => show.segments.flatMap((segment, index) => {
  const files = [segment.script, segment.rig].filter(Boolean), missing = files.filter((file) => !existsSync(resolve(folder, file)));
  if (missing.length) return [`segment ${index}: ${missing.join(" and ")} is not there`];
  return files.length || segment.instrument ? [] : [`segment ${index}: ${segment.scene?.scene_id ?? "its scene"} has no script or rig`];
});

/** Just before a cut, a `cross_cut_ramp` shows glimpses of the shot to come. How long before, and rather too long than too short. */
function glimpses(show, start, { beats = [], bpm }) {
  const cues = (show.rare_events ?? []).filter((e) => e.effect === "cross_cut_ramp" && e.enabled !== false && Math.abs(e.time - start) < 0.3);
  const near = beats.flatMap((b, i) => (i && Math.abs(b - start) < 4 ? [b - beats[i - 1]] : [])), beat = Math.min(2, Math.max(0.15, 60 / (bpm || 120), ...near));
  return Math.max(0, ...cues.map((e) => (e.pre_beats ?? 2) * beat + 0.25));
}

/**
 * The shots that show an instrument, with the numbers of the pictures they need. A shot is still seen while the next one
 * blends in. `song`: the score's `duration_sec`, `beats` and `bpm`. The last picture is the renderer's last one too.
 */
export function instrumentShots(show, fps, song) {
  const end = Math.ceil(Math.fround(Math.fround(song.duration_sec) * fps));
  return show.segments.flatMap((segment, index) => {
    if (!segment.instrument) return [];
    if (segment.video_clip) throw new Error(`segment ${index} has an instrument and a video clip, and can only show one of them`);
    const next = show.segments[index + 1], lead = index ? glimpses(show, segment.start_sec, song) : 0;
    const first = Math.round(Math.max(show.segments[index - 1]?.start_sec ?? 0, segment.start_sec - lead) * fps);
    const last = next ? Math.min(end, Math.ceil((next.start_sec + (next.transition_sec ?? 0)) * fps) + 1) : end;
    return last > first ? [{ index, id: segment.instrument.id, first, count: last - first }] : [];
  });
}
