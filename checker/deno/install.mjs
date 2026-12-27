/**
 * Fetches what draws instruments without a browser: Deno, which runs JavaScript and reaches the graphics card, and CanvasKit,
 * which paints letters. Both are kept in the user's cache, once for all checkouts. Each download must match its digest here.
 *
 *     node checker/deno/install.mjs      # a drawing does this by itself when they are missing
 */
import { createHash, randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

export const DENO_VERSION = "2.9.10", CANVASKIT_VERSION = "0.42.0";
const SHA512 = {
  "win32-x64": "MNLQPWNm4DgeMOUIswIfBT5oyIhQJsMvlvYR6ARQ7t6Bv9EQXLc8X9iFTJ14fP13zbeTrMntCAHm0CebMZRF9w==",
  "win32-arm64": "iJxWFoaezZWK6GuLse2vPPYHXX1TovyChdb33LQRMX8QXqdNcihUhF4jE5wOo5johndV8nshNezzl80H/CpOgw==",
  "darwin-arm64": "5yrWbeU6xIyhSiQuq2X5+BobKlv2cey35fZ2qxf/rCCXZRz0nnriQ23OE+2odN96egMhxZmtxW9VhNq0AIEybg==",
  "darwin-x64": "bhMwyXqArSKtWkpSD7eCa2gUFF5n+4Ih1+v03PzVDNxFd+thoppZ6QwGoxHJkbYlAt1jpCI2S5VEiP1pd4/TmQ==",
  "linux-x64": "Tb1+MxuGrPT3T7E+tiG0C9W/hbgakzvbkJHI9xPEWlmafODo8S+3FSHxpAQcrXG67/MCpTpB2TR6Lye1xT9S/w==",
  "linux-arm64": "FVksZNspfenOxc2eOI8vq/ncg3mdcrh7/0MHU/rS5dCDmesVCgQJdiRoV6dVfvLAka1Qv0RYxG8ss3bLCEX1bQ==",
  canvaskit: "N3ikotmzYwDVAcpQKDMptBT2P5pIEWS9ywdmrQA2awwaMF9cxKEFuxZZHv9ay1Em9kDjxDsPtwUzDm1uNj136g==",
};

/** The two packages for this kind of computer: where they come from, and which of their files are kept under which name. */
export function packagesFor(platform = process.platform, arch = process.arch) {
  const kind = `${platform}-${arch}`, name = platform === "linux" ? `${kind}-glibc` : kind, program = platform === "win32" ? "deno.exe" : "deno";
  if (!SHA512[kind]) throw new Error(`there is no Deno for ${kind}`);
  return [
    { url: `https://registry.npmjs.org/@deno/${name}/-/${name}-${DENO_VERSION}.tgz`, sha512: SHA512[kind], keep: { [`package/${program}`]: program } },
    { url: `https://registry.npmjs.org/canvaskit-wasm/-/canvaskit-wasm-${CANVASKIT_VERSION}.tgz`, sha512: SHA512.canvaskit,
      keep: { "package/bin/canvaskit.js": "canvaskit.js", "package/bin/canvaskit.wasm": "canvaskit.wasm", "package/LICENSE": "canvaskit.LICENSE" } },
  ];
}

/** The files with these names out of a packed npm package. Throws unless it has the digest and all of them. */
export function unpack(packed, { sha512, keep, url }) {
  if (createHash("sha512").update(packed).digest("base64") !== sha512) throw new Error(`${url} does not have the digest it should`);
  const tar = gunzipSync(packed), found = {};
  const field = (at, length) => tar.toString("latin1", at, at + length).replace(/\0.*$/s, "");
  for (let at = 0; at + 512 <= tar.length && tar[at];) {
    const size = parseInt(field(at + 124, 12), 8) || 0, folder = field(at + 345, 155), name = folder ? `${folder}/${field(at, 100)}` : field(at, 100);
    if (Object.hasOwn(keep, name)) found[keep[name]] = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  const missing = Object.values(keep).filter((name) => !found[name]);
  if (missing.length) throw new Error(`${url} has no ${missing.join(", ")}`);
  return found;
}

const folderFor = (cache, kind) => join(cache, "instruments", `${kind}-deno-${DENO_VERSION}-canvaskit-${CANVASKIT_VERSION}`);

/** Where the tools are. Fetches them first if they are not there. */
export async function ensureTools({ cache = process.env.LACTOSEQ_CACHE?.trim() || join(homedir(), ".cache", "lactoseq"), platform = process.platform, arch = process.arch,
  log = (event, fields) => console.error(JSON.stringify({ event, ...fields })), get = fetch } = {}) {
  const packages = packagesFor(platform, arch), folder = folderFor(cache, `${platform}-${arch}`);
  const tools = { deno: join(folder, platform === "win32" ? "deno.exe" : "deno"), canvaskit: join(folder, "canvaskit.js"), wasm: join(folder, "canvaskit.wasm") };
  const whole = () => Object.values(tools).every((file) => statSync(file, { throwIfNoEntry: false })?.size > 0);
  if (whole()) return tools;
  const started = performance.now(), fresh = `${folder}.${randomUUID()}.new`;
  try {
    await mkdir(dirname(folder), { recursive: true });
    await mkdir(fresh);
    await Promise.all(packages.map(async (one) => {
      const answer = await get(one.url, { signal: AbortSignal.timeout(300_000) });
      if (!answer.ok) throw new Error(`${one.url}: HTTP ${answer.status}`);
      for (const [name, bytes] of Object.entries(unpack(Buffer.from(await answer.arrayBuffer()), one))) await writeFile(join(fresh, name), bytes);
    }));
    if (platform !== "win32") await chmod(join(fresh, "deno"), 0o755);
    // Another drawing may have been quicker. Its files are the same. What is there but not whole is of no use to anybody.
    if (!whole()) await rm(folder, { recursive: true, force: true });
    await rename(fresh, folder).catch((error) => { if (!whole()) throw error; });
    log("instrument_tools", { decision: "fetched", deno: DENO_VERSION, canvaskit: CANVASKIT_VERSION, seconds: Math.round((performance.now() - started) / 1000) });
    return tools;
  } finally { await rm(fresh, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log((await ensureTools()).deno);
