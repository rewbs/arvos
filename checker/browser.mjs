/** Runs one page in a headless browser and resolves with the JSON it posts to /done. */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readBody, serve } from "./serve.mjs";

/** The pages this folder runs, as a place on disk: the checkout may have spaces in its name. */
export const HEADLESS = fileURLToPath(new URL("./headless/", import.meta.url));
const PLACES = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/usr/bin/chromium",
];

export const MAX_RESULT_BYTES = 20_000_000;
const MAX_LOG_BYTES = 200_000, WINDOWS = process.platform === "win32";

/** The browser is a family of processes, and the ones that hold the graphics card can outlive a parent that is killed or has crashed. */
async function closeBrowser(child) {
  if (child.pid === undefined) return;
  const running = child.exitCode === null && child.signalCode === null;
  if (WINDOWS && !running) return;   // the family can only be found through its parent
  const gone = running && new Promise((resolve) => { child.once("exit", resolve); });
  if (WINDOWS) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else try { process.kill(-child.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
  await Promise.race([gone, new Promise((resolve) => { setTimeout(resolve, 5000).unref(); })]);
}

/**
 * How the browser is started. A headless Chrome on a rented Linux machine is offered no graphics card, or one played by the
 * processor. `LACTOSEQ_BROWSER_WINDOW=1` opens a window there instead, on the screen `DISPLAY` names, which may be a virtual one.
 */
export function startFlags({ platform = process.platform, env = process.env } = {}) {
  if (platform !== "linux") return ["--headless=new"];
  const linux = ["--enable-unsafe-webgpu", "--enable-features=Vulkan"];
  if (env.LACTOSEQ_BROWSER_WINDOW !== "1") return ["--headless=new", ...linux];
  if (!env.DISPLAY) throw new Error("LACTOSEQ_BROWSER_WINDOW needs a screen: start Xvfb and set DISPLAY");
  return ["--ozone-platform=x11", "--ignore-gpu-blocklist", "--window-size=1280,720", ...linux];
}

/** Opens an address in a browser nobody sees, with a profile of its own. `close()` ends it and removes the profile. */
export async function openBrowser(url, more = []) {
  const browser = [process.env.LACTOSEQ_BROWSER, ...PLACES].find((p) => p && existsSync(p));
  if (!browser) throw new Error("no Chrome or Edge found; set LACTOSEQ_BROWSER");
  const flags = startFlags();
  if (process.platform === "linux") console.error(JSON.stringify({ event: "instrument_browser", mode: flags.includes("--headless=new") ? "headless" : "window" }));
  const profile = await mkdtemp(join(tmpdir(), "lactoseq-instrument-"));
  const child = spawn(browser, [...flags, "--no-first-run", "--no-default-browser-check", `--user-data-dir=${profile}`,
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", ...more, url], { stdio: "ignore", detached: !WINDOWS });
  return { child, async close() {
    child.removeAllListeners("exit");
    await closeBrowser(child);
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch((error) =>
      console.error(JSON.stringify({ event: "browser_profile_left", path: profile, reason: error.code })));
  } };
}

/** Calls `end(error)` when the time is over. `start(ms)` begins again with a new limit, whatever was left of the old one. */
export function deadline(end) {
  let timer;
  const clear = () => clearTimeout(timer);
  return { clear, start(ms) { clear(); timer = setTimeout(() => end(new Error(`no result after ${ms / 1000} s`)), ms); } };
}

/** `flags`: more switches for the browser. `signal` ends it early. `routes` may be a function: it is given `allow(ms)`, which starts a new time limit from now. */
export async function runPage({ page, job, song, routes = {}, roots = {}, flags = [], timeoutMs, signal }) {
  let finish;
  const finished = new Promise((resolve, reject) => { finish = { resolve, reject }; });
  const limit = deadline((error) => finish.reject(error));
  const { server, origin } = await serve({
    song, roots: { "/headless/": HEADLESS, ...roots },
    routes: {
      "GET /job": (_, response) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(job)),
      "POST /done": async (request, response) => {
        finish.resolve(JSON.parse((await readBody(request, MAX_RESULT_BYTES)).toString("utf8")));
        response.writeHead(204).end();
      },
      "POST /log": async (request, response) => {
        console.error((await readBody(request, MAX_LOG_BYTES)).toString("utf8"));
        response.writeHead(204).end();
      },
      ...(typeof routes === "function" ? routes({ allow: limit.start }) : routes),
    },
  });
  const browser = await openBrowser(`${origin}/headless/${page}`, flags).catch((error) => { server.close(); throw error; }), { child } = browser;
  child.once("error", (error) => finish.reject(error));
  child.once("exit", (code) => finish.reject(new Error(`browser closed early (${code})`)));
  const cancel = () => finish.reject(signal.reason);
  if (signal?.aborted) cancel(); else signal?.addEventListener("abort", cancel, { once: true });
  limit.start(timeoutMs);
  try {
    const result = await finished;
    if (result.error) throw new Error(result.error);
    return result;
  } finally {
    limit.clear();
    signal?.removeEventListener("abort", cancel);
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
}
