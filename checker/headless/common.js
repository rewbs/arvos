import { InstrumentHost, fetchAs } from "/instruments/host.js";
import { filmOf } from "/instruments/manifest.js";
import { scoreText } from "/instruments/text.js";

const post = (path, body) => fetch(path, { method: "POST", body });
export const log = (event, fields) => post("/log", JSON.stringify({ event, ...fields }));

/** `instrument` picks one of the song's instruments. Without it, the one the artist last worked on. `library`: it lies under /library/.
 * `against`: another version of it lies under /against/, and `against` of the answer is where.
 * `project` takes the place of the song's own film and words, and `palette` that of the palette chosen in it. */
export async function openSong({ instrument: id, library, against, project: own, palette }) {
  const cancel = new AbortController();
  const read = (path, as) => fetchAs(new URL(path, location), as, cancel.signal, { log });
  let raw, project, bin, track;
  try {
    [raw, project, bin, track] = await Promise.all([
      read("/song/score.json", "json"), read("/song/project.json", "json"),
      read("/song/score.bin", "arrayBuffer"), own ? null : read("/song/text_track.json", "json"),
    ]);
  } catch (error) {
    cancel.abort(error);
    throw error;
  }
  const film = own ?? { ...filmOf(project, id), text: scoreText(track) };
  return { id: id ?? project.instrument, raw, bin, project: palette === undefined ? film : { ...film, palette }, base: library ? new URL("/library/", location) : undefined, ...(against && { against: new URL("/against/", location) }) };
}

export async function startInstrument(song, { onFail, log: say = log } = {}) {
  const host = new InstrumentHost({ container: document.body, log: say, onFail });
  await host.start(song);
  return host;
}

/** Run the page's job and always answer, so the command line never waits on a page that has already failed. */
export async function main(work) {
  let result;
  try { result = await work(await fetchAs(new URL("/job", location), "json", undefined, { log })); } catch (error) { result = { error: String(error?.stack ?? error) }; }
  await post("/done", JSON.stringify(result));
}
