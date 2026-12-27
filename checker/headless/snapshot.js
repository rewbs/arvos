/**
 * The instrument as it was when the check began. Every sandbox gets this one copy, so an edit saved while the check runs cannot reach some of
 * them and not others. `fingerprint` also runs in Node, where `package_changes.mjs` compares the files on disk with the copy.
 */

/** How long all files of one instrument may take, as in the host. */
const READ_MS = 30_000;

/**
 * `digest` is the one that publishing uses, so the same files always have the same: like there, the line ends of a checkout on Windows do not
 * count. `files`: one digest for each file, the manifest among them.
 * `makePackage` and `packageDigest` come from `package.js`, whose place differs between the page and Node.
 */
export async function fingerprint({ manifest, files }, { makePackage, packageDigest }) {
  const doc = await makePackage({ manifest, files: Object.fromEntries(Object.entries(files).map(([name, content]) => [name, typeof content === "string" ? content.replaceAll("\r\n", "\n") : content])) });
  // Last, because a package may also name its manifest among its files.
  const parts = [...Object.entries(doc.files), ["instrument.json", doc.manifest]];
  return { digest: await packageDigest(doc), files: Object.fromEntries(await Promise.all(parts.map(async ([name, content]) => [name, await packageDigest(content)]))) };
}

/** `readInstrument(id, base, signal, options)` is the host's own, which checks the manifest and tries a dropped request again. */
export async function takeSnapshot({ id, base, log, role, readInstrument, limit_ms = READ_MS, ...tools }) {
  const late = new AbortController(), timer = setTimeout(() => late.abort(new Error("fetch_timeout")), limit_ms);
  let instrument;
  try { instrument = await readInstrument(id, base, late.signal, { log }); } finally { clearTimeout(timer); }
  const { digest, files } = await fingerprint(instrument, tools);
  await log("instrument_package", { decision: "snapshot", reason: "one_copy_for_every_sandbox", role, instrument: id, digest, files: Object.keys(files).length });
  return { instrument, digest, files };
}

/** How often the most fetched file of the package was asked for, from the page's own list of requests. A dropped request that was tried again counts too. */
export const timesFetched = (requests, folder, names) => Math.max(...names.map((name) => requests.filter((r) => r.name === new URL(name, folder).href).length));

/**
 * Starts sandboxes, and refuses one that brings no copy, because its host would read the files again. `sandboxes()`: how many it was asked for.
 */
export function startWithCopy(start) {
  let count = 0;
  return { sandboxes: () => count, async start(song, options) {
    if (!song.instrument) throw new Error("the check must give every sandbox the copy it read at the start");
    count++;
    return start(song, options);
  } };
}
