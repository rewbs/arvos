/** The editor's side of an instrument: loads it into the sandbox, asks it for pictures, and gives up on it safely. */
import { readFonts } from "./fonts.js";
import { beatClock } from "./score.js";
import { RESERVED_FILES, missingInputs, paletteColours, performanceAt, resolveProject, validateManifest } from "./manifest.js";

const HERE = new URL("./", import.meta.url);
const LIMITS_MS = { fetch: 30_000, ready: 10_000, load: 60_000, update: 10_000, draw: 10_000 };
/** Waits before starting again after the graphics card drops out. A minute without trouble makes all of them available again. */
const RETRY_MS = [500, 2000, 8000];
/** Waits before trying a local file read again when the browser drops the request. */
export const FETCH_RETRY_MS = [50, 200, 500];
const CALM_MS = 60_000;
const ANSWERS = { update: "updated", draw: "drawn" };

function waitMs(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const done = () => { signal?.removeEventListener("abort", stop); resolve(); };
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

const isFetchDrop = (error) => error instanceof TypeError || error?.name === "TypeError";

function safeErrorReason(error, status) {
  if (status !== undefined) return `HTTP ${status}`;
  if (error instanceof SyntaxError || error?.name === "SyntaxError") return "invalid JSON";
  const raw = String(error?.message ?? error ?? "fetch failed");
  const stripped = raw
    .replace(/\bhttps?:\/\/[^\s"'<>]+/gi, (match) => {
      try { const u = new URL(match); return `${u.protocol}//${u.host}${u.pathname}`; } catch { return "<url>"; }   // silent-catch-ok: malformed URL fragment is redacted cleanly
    })
    .replace(/([?&](?:sig|signature|token|auth|key|secret|password)=)[^&\s"'<>]+/gi, "$1<redacted>");
  return stripped.slice(0, 200);
}

/** Reads a response piece by piece and calls `alive` for each, so that one that has stopped can be told from one that is long. */
async function readAlive(response, as, alive) {
  const parts = [], reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    alive();
  }
  const all = new Blob(parts);
  return as === "arrayBuffer" ? all.arrayBuffer() : as === "json" ? JSON.parse(await all.text()) : all.text();
}

/** `stall`: give up when nothing arrives for so many milliseconds. Without it only `signal` ends a request. */
export async function fetchAs(url, as, signal, { log = () => {}, retries = FETCH_RETRY_MS, stall } = {}) {
  const target = url instanceof URL ? url : new URL(url, globalThis.location?.href ?? HERE);
  const path = target.pathname;
  const maxAttempts = retries.length + 1;
  for (let attempt = 0; ; attempt++) {
    let status, wait, timer;
    const quiet = new AbortController();
    const alive = () => {
      clearTimeout(timer);
      if (stall) timer = setTimeout(() => quiet.abort(new Error(`nothing arrived for ${stall / 1000} s`)), stall);
    };
    try {
      alive();
      const response = await fetch(target, { signal: stall ? AbortSignal.any([quiet.signal, ...(signal ? [signal] : [])]) : signal });
      if (!response.ok) {
        status = response.status;
        throw new Error(`HTTP ${status}`);
      }
      const body = await (stall ? readAlive(response, as, alive) : response[as]());
      if (attempt > 0) log("instrument_fetch", { decision: "recovered", path, attempt: attempt + 1, max_attempts: maxAttempts });
      return body;
    } catch (error) {
      if (signal?.aborted) {
        const why = safeErrorReason(signal.reason ?? error);
        throw new Error(`${path}: ${why}`);
      }
      const reason = safeErrorReason(error, status);
      wait = status === undefined && isFetchDrop(error) ? retries[attempt] : undefined;
      if (wait === undefined) {
        log("instrument_fetch", {
          decision: "failed", reason, path, ...(status === undefined ? {} : { status }),
          attempt: attempt + 1, max_attempts: maxAttempts,
        });
        throw Object.assign(new Error(`${path}: ${reason}`), quiet.signal.aborted && { reason: "stalled" });
      }
      log("instrument_fetch", { decision: "retry", reason, path, attempt: attempt + 1, max_attempts: maxAttempts, wait_ms: wait });
    } finally { clearTimeout(timer); }
    try {
      await waitMs(wait, signal);
    } catch (error) {
      const why = safeErrorReason(signal?.reason ?? error);
      throw new Error(`${path}: ${why}`);
    }
  }
}

export async function readInstrument(id, base = HERE, signal, options) {
  const folder = new URL(`${id}/`, base);
  const manifest = await fetchAs(new URL("instrument.json", folder), "json", signal, options);
  const errors = validateManifest(manifest);
  if (errors.length) {
    options?.log?.("instrument_load", { decision: "refused", reason: "invalid_manifest", instrument: id, errors });
    throw new Error(`${id}/instrument.json: ${errors.join("; ")}`);
  }
  const cancel = new AbortController();
  const forward = () => cancel.abort(signal.reason);
  if (signal?.aborted) cancel.abort(signal.reason);
  else signal?.addEventListener("abort", forward, { once: true });
  try {
    const files = Object.fromEntries(await Promise.all(manifest.files.map(async (name) =>
      [name, await fetchAs(new URL(name, folder), name.endsWith(".bin") ? "arrayBuffer" : "text", cancel.signal, options)])));
    return { manifest, files };
  } catch (error) {
    cancel.abort(error);
    throw error;
  } finally {
    signal?.removeEventListener("abort", forward);
  }
}

export class InstrumentHost {
  /** `log(event, fields)` receives every decision; `onFail(reason)` fires once, after the sandbox is gone.
   * `onRecover()`: a new sandbox has taken over with an empty picture. Open requests are answered, but ask for the picture again. */
  constructor({ container, log = () => {}, onFail = () => {}, onRecover = () => {}, limits = {}, retries = RETRY_MS, fetchRetries = FETCH_RETRY_MS, here = HERE }) {
    Object.assign(this, { container, log, onFail, onRecover, limits: { ...LIMITS_MS, ...limits }, retries, fetchRetries, here, waiting: new Map(), nextId: 1, failed: null,
      losses: 0, lastLoss: -Infinity, open: false, stopping: new AbortController() });
    this.receive = this.receive.bind(this);
  }

  /** `instrument`: one that is already here, as `openPackage` gives it. Otherwise `id` is read from the folder `base`.
   * `profiler`: the text of a module that times the passes. Only the instrument check has one, and its pictures then carry `passes`. */
  async start({ id, base = this.here, instrument, raw, bin, project, profiler }) {
    const { signal } = this.stopping;
    const fetchOptions = { log: this.log, retries: this.fetchRetries };
    // Stopping, or taking too long, ends the start at whatever step it has reached.
    const read = async (work) => {
      this.booting = setTimeout(() => this.fail("fetch_timeout"), this.limits.fetch);
      let caught;
      try { return await work; } catch (error) { caught = error; throw error; } finally {
        clearTimeout(this.booting);
        if (this.failed && !caught?.message?.includes(this.failed)) throw new Error(this.failed);
      }
    };
    const { manifest, files } = instrument ?? await read(readInstrument(id, base, signal, fetchOptions));
    const reserved = RESERVED_FILES.filter(
      (name) => (files != null && typeof files === "object" && Object.hasOwn(files, name))
        || (Array.isArray(manifest?.files) && manifest.files.includes(name)),
    );
    if (reserved.length) {
      this.log("instrument_load", { decision: "refused", reason: "reserved_file", instrument: manifest?.id, files: reserved });
      throw new Error(`${manifest?.title || manifest?.id || "instrument"} includes ${reserved.join(", ")}, which ${reserved.length === 1 ? "is" : "are"} reserved by Lactoseq`);
    }
    const reader = await read(fetchAs(new URL("score.js", this.here), "text", signal, fetchOptions));
    // For the palette of a shot. An instrument without palette logic of its own never sees it: its finished picture is recoloured.
    const palette = await read(Promise.all(["shot_palette.js", ...(manifest.palette ? [] : ["recolour.js"])].map(async (name) =>
      [name, await fetchAs(new URL(name, this.here), "text", signal, fetchOptions)])));
    this.manifest = manifest;
    this.duration = raw.duration_sec;
    this.clock = beatClock(raw.beats);
    this.project = resolveProject(manifest, this.clock, project, this.duration, this.log);
    const missing = missingInputs(manifest, raw, project);
    if (missing.length) {
      this.log("instrument_load", { decision: "refused", reason: "missing_inputs", instrument: manifest.id, missing });
      throw new Error(`${manifest.title} needs ${missing.join(", ")}, which this song does not have`);
    }
    this.page = await read(fetchAs(new URL("frame.html", this.here), "text", signal, fetchOptions));
    const fonts = await read(readFonts(files, (name, as) => fetchAs(new URL(`fonts/${name}`, this.here), as, signal, fetchOptions)));
    this.song = { files: { ...files, "score.js": reader, ...Object.fromEntries(palette) }, raw, bin, ...(fonts && { fonts }), ...(profiler && { profiler }) };
    addEventListener("message", this.receive);
    return new Promise((resolve, reject) => {
      this.waiting.set("load", { type: "load", resolve, reject });
      this.boot();
    });
  }

  /** A fresh sandbox. Its first message, `ready`, is answered with the song. */
  boot() {
    this.greeted = false;
    this.frame = Object.assign(document.createElement("iframe"), { title: this.manifest.title });
    this.frame.sandbox = "allow-scripts";
    // Inline, not by address: the browser puts frames from one address in one process, so after a hang the next
    // instrument would be stuck too, for about ten seconds.
    this.frame.srcdoc = this.page;
    this.container.append(this.frame);
    this.booting = setTimeout(() => this.fail("ready_timeout"), this.limits.ready);
  }

  loaded(info) {
    this.loggedControls = false;
    this.frameControls = info.frameControls === true;
    this.log("instrument_load", { frame_controls: this.frameControls, decision: this.losses ? "recovered" : "running", instrument: this.manifest.id, ms: Math.round(Number(info.ms)), gpu: String(info.gpu?.vendor ?? "").slice(0, 40), software: Boolean(info.gpu?.software) });
    this.open = true;
    this.waiting.get("load")?.resolve(info);
    this.waiting.delete("load");
    for (const id of this.waiting.keys()) this.post(id);
    if (this.losses) this.onRecover();
  }

  /**
   * The graphics card dropped out, which another program or a driver update can cause. Pictures depend only on what is
   * asked, so a new sandbox can answer every request the old one left open.
   */
  recover(reason) {
    const now = performance.now();
    if (now - this.lastLoss > CALM_MS) this.losses = 0;
    this.lastLoss = now;
    const wait = this.retries[this.losses++];
    if (wait === undefined) return this.fail(reason);
    this.log("instrument_stopped", { decision: "restarting", reason, instrument: this.manifest.id, attempt: this.losses, wait_ms: wait });
    this.close();
    this.booting = setTimeout(() => this.boot(), wait);
  }

  /** The project with these changes, put in order and in range. */
  resolve(changes) {
    return resolveProject(this.manifest, this.clock, { ...this.project, ...changes }, this.duration, this.log);
  }

  /** New moments, controls or hits. The same request always leads to the same pictures, whatever came before. */
  async update(changes) {
    this.project = this.resolve(changes);
    return this.call("update", { project: this.project });
  }

  /** The colours of a palette that can be drawn. An instrument that declares `palette` works with them itself, and its accents are
   * its own business. Any other never hears of them, and its finished picture is recoloured. */
  colours(chosen) {
    const colours = chosen ? paletteColours(chosen) : null;
    const decision = colours ? "chosen" : chosen ? "ignored" : "original";
    if (decision !== this.toldPalette) {
      const reason = decision === "chosen" ? "artist_choice" : decision === "original" ? "nothing_chosen" : "invalid_palette";
      if (this.toldPalette || decision !== "original") this.log("instrument_palette", { decision, reason, instrument: this.manifest?.id, ...(colours && { by: this.manifest?.palette ? "instrument" : "recolour" }) });
      this.toldPalette = decision;
    }
    return colours;
  }

  /** Whether there is a plain version to draw: few big grey shapes that an AI video model can paint over. Told once for each answer. */
  hasPlain() {
    const parts = this.manifest?.plain, decision = parts?.length ? "plain" : "refused";
    if (decision !== this.toldPlain) this.log("instrument_plain", { decision, reason: parts?.length ? "asked" : "not_declared", instrument: this.manifest?.id, ...(parts?.length && { parts: parts.map((part) => part.id) }) });
    this.toldPlain = decision;
    return decision === "plain";
  }

  /** `frame`: `{time, duration, index, samples, shutter}`, and `palette`, the choice of the shot at that time. A film that is
   * not in a show has one choice of its own, in its project. `plain`: the plain version, which no palette reaches. With `capture` the answer carries RGBA `pixels`. */
  draw({ palette = this.project?.palette, plain, ...frame }, { width, height, capture = false }) {
    if (plain && !this.hasPlain()) return Promise.reject(new Error(`${this.manifest?.title} has no plain version: its instrument.json names no "plain" parts`));
    if (plain) return this.call("draw", { frame: { ...frame, plain: true }, width, height, capture, controls: performanceAt(this.project, frame.time) });
    const colours = this.colours(palette);
    const own = colours && this.manifest.palette;
    if (own) frame.palette = colours;
    return this.call("draw", { frame, width, height, capture, controls: performanceAt(this.project, frame.time), ...(colours && !own && { recolour: colours }) });
  }

  call(type, fields) {
    if (this.failed) return Promise.reject(new Error(this.failed));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { type, fields, resolve, reject });
      if (this.open) this.post(id);
    });
  }

  post(id) {
    const { type, fields } = this.waiting.get(id);
    if (type === "draw" && fields.controls && !this.loggedControls) {
      this.loggedControls = true;
      this.log("instrument_frame_controls", {
        instrument: this.manifest.id,
        decision: this.frameControls ? "setFrameControls" : "refused",
        reason: this.frameControls ? "automation_active" : "no_frame_controls_hook",
      });
    }
    if (type === "draw" && fields.controls && !this.frameControls) {
      // Fail before posting so an in-flight worker error cannot stop a later constant take.
      this.automationRejected = true;
      return this.fail("Automation requires setFrameControls(controls)");
    }
    this.time(id, type);
    this.frame.contentWindow.postMessage({ type, id, ...fields }, "*");
  }

  time(id, type) {
    this.waiting.get(id).timer = setTimeout(() => this.fail(`${type}_timeout`), this.limits[type]);
  }

  /** The instrument's own code can send anything the sandbox can. Each step counts once, and an answer must fit its question. */
  receive(event) {
    if (event.source !== this.frame?.contentWindow) return;
    const m = event.data;
    if (m?.type === "error") {
      // Just after a loss the browser may not offer the card at all for a while.
      const lost = m.stage === "device_lost" || (m.stage === "no_device" && this.losses);
      return this[lost ? "recover" : "fail"](`${m.stage}: ${m.message}`.slice(0, 2100));
    }
    if (m?.type === "ready" && !this.greeted) {
      this.greeted = true;
      clearTimeout(this.booting);
      this.booting = setTimeout(() => this.fail("load_timeout"), this.limits.load);
      return this.frame.contentWindow.postMessage({ type: "load", ...this.song, project: this.project }, "*");
    }
    if (m?.type === "loaded" && this.greeted && !this.open) { clearTimeout(this.booting); return this.loaded(m); }
    const pending = this.waiting.get(m?.id);
    if (!pending || m.type !== ANSWERS[pending.type]) return;
    if (pending.fields.capture && !(m.pixels instanceof ArrayBuffer && m.pixels.byteLength === pending.fields.width * pending.fields.height * 4)) {
      return this.fail("draw: the picture does not have the size that was asked for");
    }
    clearTimeout(pending.timer);
    this.waiting.delete(m.id);
    pending.resolve(m);
  }

  fail(reason) {
    if (this.failed) return;
    this.log("instrument_stopped", { decision: "removed", reason, instrument: this.manifest?.id });
    this.stop(reason);
    this.onFail(reason);
  }

  /** Remove the sandbox and stop every clock. Open requests stay open. */
  close() {
    clearTimeout(this.booting);
    this.open = false;
    this.frame?.remove();
    this.frame = undefined;
    for (const { timer } of this.waiting.values()) clearTimeout(timer);
  }

  stop(reason = "stopped") {
    this.failed ??= reason;
    this.stopping.abort(this.failed);
    removeEventListener("message", this.receive);
    this.close();
    for (const { reject } of this.waiting.values()) reject(new Error(reason));
    this.waiting.clear();
    this.song = null;   // a stopped film may stay around for a while, and its files can be large
  }
}
