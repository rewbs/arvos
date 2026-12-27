/**
 * Local server for the instrument lab: the web editor's files, plus one song folder under /song/.
 *
 *     node checker/serve.mjs <song folder> [--port 5190]
 *
 * The song folder holds score.json, score.bin, audio.wav (or .mp3, .m4a), text_track.json if the song has words, and project.json, the
 * only file it ever writes.
 */
import { createReadStream } from "node:fs";
import { randomUUID } from "node:crypto";
import { readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = fileURLToPath(new URL("./", import.meta.url));
const EDITOR = resolve(HERE, "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".wgsl": "text/plain", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4" };
const MAX_PROJECT_BYTES = 2_000_000;

export async function readBody(request, limit = Infinity) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("too large"), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The song's words, a `text_track.v1`. Most songs have none, and then the answer is null. */
export async function readTextTrack(song) {
  try { return JSON.parse(await readFile(join(song, "text_track.json"), "utf8")); } catch (error) {
    if (error.code === "ENOENT") return null;
    // The parser's own message quotes the file, and what is sung belongs in no log.
    throw new Error(`text_track.json: ${error instanceof SyntaxError ? "is not valid JSON" : error.message}`);
  }
}

function locate(roots, path) {
  const prefix = Object.keys(roots).sort((a, b) => b.length - a.length).find((p) => path.startsWith(p));
  const root = resolve(roots[prefix]);
  const file = normalize(join(root, path.slice(prefix.length)));
  return file.startsWith(root + sep) ? file : null;
}

async function sendFile(file, request, response) {
  const found = await stat(file), { size } = found;
  if (!found.isFile()) return response.writeHead(404).end();
  const headers = { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store",
    "accept-ranges": "bytes" };
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
  const start = range ? Number(range[1]) : 0;
  if (range && start >= size) return response.writeHead(416, { "content-range": `bytes */${size}` }).end();
  const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (range) headers["content-range"] = `bytes ${start}-${end}/${size}`;
  response.writeHead(range ? 206 : 200, { ...headers, "content-length": end - start + 1 });
  if (request.method === "HEAD" || !size) return response.end();
  try { await pipeline(createReadStream(file, { start, end }), response); } catch (error) {
    // Every seek in the song hangs up on the answer before it, which is no fault.
    if (error.code !== "ERR_STREAM_PREMATURE_CLOSE") throw error;
  }
}

/**
 * `routes`: extra handlers by "METHOD /path". `song` may be left out. `otherwise(method, path)` hears of what was not
 * found. Listens on this machine only, and writes only for its own pages.
 */
export async function serve({ song, port = 0, roots = {}, routes = {}, otherwise = () => {} }) {
  const folders = { "/": EDITOR, ...(song ? { "/song/": song } : {}), ...roots };
  let written = Promise.resolve();
  /** One write at a time, each whole or not at all. */
  const write = (file, text) => {
    const work = written.then(async () => {
      const fresh = `${file}.${randomUUID()}.new`;
      try { await writeFile(fresh, text); await rename(fresh, file); } finally { await rm(fresh, { force: true }); }
    });
    written = work.catch(() => {});   // silent-catch-ok: the request that asked for this write reports its failure; the queue only waits for it to end
    return work;
  };
  const handlers = {
    ...(song ? { "PUT /song/project.json": async (request, response) => {
      const text = (await readBody(request, MAX_PROJECT_BYTES)).toString("utf8");
      await write(join(song, "project.json"), JSON.stringify(JSON.parse(text), null, 1));
      response.writeHead(204).end();
    }, "GET /song/text_track.json": async (_, response) => {
      const body = JSON.stringify(await readTextTrack(song));
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(body);
    } } : {}),
    ...routes,
  };
  const server = http.createServer(async (request, response) => {
    let pathname = request.url;
    try {
      if (!URL.canParse(request.url, "http://local")) return response.writeHead(400).end();
      ({ pathname } = new URL(request.url, "http://local"));
      const own = `http://${request.headers.host}`;
      if (!/^(127\.0\.0\.1|localhost):\d+$/.test(request.headers.host ?? "")) return response.writeHead(403).end();
      const handler = handlers[`${request.method} ${pathname}`];
      const reading = request.method === "GET" || request.method === "HEAD";
      if (!reading && request.headers.origin !== own) return response.writeHead(403).end();
      if (handler) return await handler(request, response);
      const file = reading && locate(folders, decodeURIComponent(pathname));
      if (!file) { otherwise(request.method, pathname); return response.writeHead(404).end(); }
      await sendFile(file, request, response);
    } catch (error) {
      const status = error.status ?? (["ENOENT", "ENOTDIR"].includes(error.code) ? 404 : 500);
      if (status === 404) otherwise(request.method, pathname);
      if (status === 500) console.error(JSON.stringify({ event: "request_failed", path: pathname, error: error.message }));
      if (!response.headersSent) response.writeHead(status);
      response.end();
    }
  });
  await new Promise((done, failed) => server.once("error", failed).listen(port, "127.0.0.1", done));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const song = process.argv[2];
  const at = process.argv.indexOf("--port");
  if (!song) { console.error("usage: node checker/serve.mjs <song folder> [--port 5190]"); process.exit(2); }
  await readFile(join(song, "score.json"));
  const { origin } = await serve({ song: resolve(song), port: at > 0 ? Number(process.argv[at + 1]) : 5190 });
  console.log(`${origin}/play.html`);
}
