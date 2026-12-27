/** Whether the instrument's files on disk are still the ones that were checked, and the lines about it. It informs, and never changes a verdict. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { makePackage, packageDigest } from "../instruments/package.js";
import { fingerprint } from "./headless/snapshot.js";
import { EDITOR_LIBRARY } from "./library.mjs";

const text = (bytes) => new TextDecoder().decode(bytes);

/** `checked`: the `package` of the report. `library`: the folder it came from, or nothing for the instruments of the editor. */
export async function packageChanges({ instrument, files }, library = EDITOR_LIBRARY) {
  const changed = [];
  /** Null for a file that is gone, or that no longer makes sense. */
  const digestOf = async (name) => {
    const bytes = await readFile(join(library, instrument, name));
    if (name === "instrument.json") return packageDigest(JSON.parse(text(bytes)));
    const content = name.endsWith(".bin") ? new Uint8Array(bytes).buffer : text(bytes);
    return (await fingerprint({ manifest: { files: [name] }, files: { [name]: content } }, { makePackage, packageDigest })).files[name];
  };
  for (const [name, digest] of Object.entries(files)) {
    try { if (await digestOf(name) !== digest) changed.push(name); } catch (error) {
      if (!["ENOENT", "ENOTDIR"].includes(error.code) && !(error instanceof SyntaxError)) {
        return { decision: "unknown", reason: "files_not_readable", files: [name], error: error.code ?? error.name };   // such as a project whose `instrument` is no name
      }
      changed.push(name);
    }
  }
  return changed.length ? { decision: "changed", reason: "files_differ_from_the_copy", files: changed } : { decision: "unchanged", reason: "same_files", files: [] };
}

/** `against`: the other version that was timed or scanned, if any. */
export function packageLines({ digest, sandboxes, reads }, { decision, files }, against) {
  const lines = [`note  version: package ${digest.slice(0, 12)}, read ${reads === 1 ? "once" : `${reads} times`} and one copy given to ${sandboxes === 1 ? "the only sandbox" : `all ${sandboxes} sandboxes`}`
    + `${["compared", "partial"].includes(against?.decision) ? `; compared with package ${against.digest.slice(0, 12)}${against.digest === digest ? ", which is the same" : ""}` : ""}`];
  if (decision === "changed") lines.push(`note  ${files.join(", ")} changed on disk since the check read ${files.length === 1 ? "it" : "them"}. Everything here is about the version it read. Run it again for the new one`);
  if (decision === "unknown") lines.push(`note  ${files.join(", ")} could not be read again, so whether the files changed while the check ran is not known`);
  return lines;
}
