/**
 * An instrument's folder as one JSON document, stored and published by its digest like any custom scene.
 * A `.bin` file is not in the document: that names its SHA-256 and size, and the bytes are stored and sent on their own.
 * So the document's digest still fixes every byte.
 */
import { validateManifest } from "./manifest.js";

export const PACKAGE_SCHEMA = "lactoseq.instrument_package/1";
/** What one `.bin` file and all those of one instrument may hold. The gateway takes both from here. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024, MAX_FILES_BYTES = 200 * 1024 * 1024;
const BINARY = /\.bin$/, SHA256 = /^[0-9a-f]{64}$/;
const mib = (bytes) => `${bytes / 1024 / 1024} MiB`;

const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object"
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);

/** One way to write a document down. The database stores its keys in an order of its own. */
export const canonicalJson = (doc) => JSON.stringify(sorted(doc));

/** The SHA-256 of an ArrayBuffer or a view of one, in hex. */
export async function bytesDigest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

export const packageDigest = (doc) => bytesDigest(new TextEncoder().encode(canonicalJson(doc)));

/** The `.bin` files that a package's `files` name, as `{name, sha256, bytes}`. Only for entries that `binaryErrors` finds right. */
export const binaryFiles = (files) => Object.entries(files ?? {}).filter(([name]) => BINARY.test(name)).map(([name, { sha256, bytes }]) => ({ name, sha256, bytes }));

/** Every broken rule about the `.bin` files of a package's `files`, in words. */
export function binaryErrors(files) {
  const errors = [];
  let total = 0;
  for (const [name, own] of Object.entries(files ?? {})) {
    if (!BINARY.test(name)) continue;
    const isEntry = own && typeof own === "object" && Object.keys(own).sort().join() === "bytes,sha256" && typeof own.sha256 === "string" && SHA256.test(own.sha256) && Number.isSafeInteger(own.bytes);
    if (!isEntry || own.bytes < 1) errors.push(`files.${name} must be { "sha256": "<64 lowercase hex digits>", "bytes": <size, at least 1> }`);
    else if (own.bytes > MAX_FILE_BYTES) errors.push(`files.${name} has ${own.bytes} bytes, and a file may have at most ${MAX_FILE_BYTES} (${mib(MAX_FILE_BYTES)})`);
    else total += own.bytes;
  }
  if (total > MAX_FILES_BYTES) errors.push(`the .bin files have ${total} bytes together, and may have at most ${MAX_FILES_BYTES} (${mib(MAX_FILES_BYTES)})`);
  return errors;
}

/** `files`: what `readInstrument` returns, text or an ArrayBuffer by name. The bytes of each `.bin` file have to be stored apart from this. */
export async function makePackage({ manifest, files }) {
  const entries = await Promise.all(manifest.files.map(async (name) =>
    [name, BINARY.test(name) ? { sha256: await bytesDigest(files[name]), bytes: files[name].byteLength } : files[name]]));
  const doc = { schema_version: PACKAGE_SCHEMA, manifest, files: Object.fromEntries(entries) }, errors = binaryErrors(doc.files);
  if (errors.length) throw new Error(`instrument package: ${errors.join("; ")}`);
  return doc;
}

/**
 * What a package says, checked. Given a digest, refuses a document that does not match it. `files` holds the text files. `binary` lists the
 * `.bin` files as `{name, sha256, bytes}`: whoever runs the instrument fetches those, and passes each through `checkBytes` first.
 */
export async function openPackage(doc, digest) {
  if (doc?.schema_version !== PACKAGE_SCHEMA) throw new Error(`instrument package: expected ${PACKAGE_SCHEMA}, got ${doc?.schema_version}`);
  if (digest && await packageDigest(doc) !== digest) throw new Error("instrument package: the content does not match its digest");
  const names = doc.manifest?.files;
  const errors = validateManifest(doc.manifest);
  if (!errors.length) {
    for (const name of names) if (!Object.hasOwn(doc.files ?? {}, name) || (!BINARY.test(name) && typeof doc.files[name] !== "string")) errors.push(`${name} is missing`);
    if (!errors.length) errors.push(...binaryErrors(Object.fromEntries(names.map((name) => [name, doc.files[name]]))));
  }
  if (errors.length) throw new Error(`instrument package: ${errors.join("; ")}`);
  const files = Object.fromEntries(names.map((name) => [name, doc.files[name]])), binary = binaryFiles(files);
  for (const { name } of binary) delete files[name];
  return { manifest: doc.manifest, files, binary };
}

/** Throws unless `buffer` is the file that the package lists. */
export async function checkBytes({ name, sha256, bytes }, buffer) {
  const wrong = buffer.byteLength !== bytes ? `has ${buffer.byteLength} bytes instead of ${bytes}` : await bytesDigest(buffer) !== sha256 ? "does not match its digest" : "";
  if (wrong) throw Object.assign(new Error(`instrument package: ${name} ${wrong}`), { reason: "corrupt_file" });
}
