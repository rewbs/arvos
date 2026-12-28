/**
 * A song's score as one file (`.lscore`), small enough to publish with a show.
 *
 * `LSC1`, the length of a JSON head, the head, then a gzip stream: the signals as they are, and the spectrum with one
 * byte per value instead of two. The bytes hold square roots, which puts the steps where a dark picture needs them.
 * No value moves by more than 0.005 of about 1.
 */
import { SCORE_SCHEMA } from "./score.js";

export const SCORE_PACK_SCHEMA = "lactoseq.score_pack/1";
const MAGIC = 0x3143534c, HEAD = 8;   // "LSC1", little-endian like everything else here
const LAYERS = 4, PIECE = 64 * 1024;
/** Of a score in memory. Ten minutes with every signal and the spectrum take about 150 MB. */
export const MOST_BYTES = 512 * 1024 * 1024;
export const SQRT_BYTES = "sqrt_u8_layers/1";

function fromHalf(h) {
  const sign = h & 0x8000 ? -1 : 1, exponent = (h >> 10) & 31, fraction = h & 1023;
  if (exponent === 31) return fraction ? NaN : sign * Infinity;
  return sign * (exponent ? 2 ** (exponent - 15) * (1 + fraction / 1024) : 2 ** -14 * (fraction / 1024));
}

/** For zero and up, and below 65504, which is all a spectrum holds. */
export function toHalf(v) {
  if (v < 2 ** -14) return Math.round(v * 2 ** 24);
  const exponent = Math.floor(Math.log2(v));
  return ((exponent + 15) << 10) + Math.round((v / 2 ** exponent - 1) * 1024);
}

async function through(stream, chunks) {
  return new Uint8Array(await new Response(new Blob(chunks).stream().pipeThrough(stream)).arrayBuffer());
}

/**
 * Unpacks exactly `size` bytes, hands them to `take(chunk, at)`, and stops at the first one too many. The packed bytes go in
 * a piece at a time and nothing is kept here, because the gateway checks a score this way in little memory.
 */
export async function inflate(bytes, size, take) {
  let from = 0, at = 0;
  const pieces = new ReadableStream({ pull(to) { if (from >= bytes.length) to.close(); else to.enqueue(bytes.subarray(from, from += PIECE)); } });
  const reader = pieces.pipeThrough(new DecompressionStream("gzip")).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > size) { await reader.cancel(); throw new Error("score file: it holds more than it says"); }
    take(value, at);
    at += value.length;
  }
  if (at !== size) throw new Error("score file: it is not complete");
}

const isCount = (n) => Number.isSafeInteger(n) && n >= 0 && n <= MOST_BYTES;

/** How many bytes the signals and the spectrum take. The signals come first, one after the other, as `packScore` writes them. */
function bodySize({ signals, spectrum }) {
  let at = 0;
  for (const s of signals) {
    if (!isCount(s?.count) || s.offset !== at) throw new Error(`score file: the signal ${s?.name} is not where it should be`);
    at += s.count * 4;
  }
  const cells = spectrum ? spectrum.bins * spectrum.frames : 0;
  if (spectrum && !(isCount(spectrum.bins) && isCount(spectrum.frames) && isCount(cells) && spectrum.offset === at)) throw new Error("score file: the spectrum is not where it should be");
  if (!isCount(at + cells * LAYERS * 2)) throw new Error("score file: it is too large");
  return at + cells * LAYERS;
}

/** The most the gateway takes for one song. */
export const MOST_STORED_BYTES = 48 * 1024 * 1024;

const isNumber = Number.isFinite, positive = (n) => isNumber(n) && n > 0;
const rising = (list) => list.every((t, i) => isNumber(t) && (!i || t > list[i - 1]));

/** What `build_score.py` finds in the stems: its name, how many numbers an entry has, how many of those are times, the most the others may be, and what to say when one is wrong. */
const FOUND = [["drum_strokes", 3, 1, 1, "a time, then a strength and a low share from 0 to 1"], ["kick_snare_gaps", 2, 2, 0, "a start and an end"], ["bass_gaps", 3, 2, Infinity, "a start, an end and the mean of the lead"]];

/** What `createScore` and the instruments rely on without asking, or "" when it is all there. */
function lacking(raw) {
  const { duration_sec, bpm, beats, downbeats = [], sections = [], hits, signals, spectrum } = raw;
  if (raw.schema !== SCORE_SCHEMA) return `score.schema must be ${SCORE_SCHEMA}`;
  if (!positive(duration_sec) || !positive(bpm)) return "duration_sec and bpm must be above zero";
  if (!Array.isArray(beats) || beats.length < 2 || !rising(beats)) return "beats must be at least two rising times";
  if (!Array.isArray(downbeats) || !downbeats.every(isNumber)) return "downbeats must be times";
  if (!Array.isArray(sections) || !sections.every((s) => isNumber(s?.time_sec))) return "sections must have a time_sec";
  if (!hits || typeof hits !== "object" || Array.isArray(hits)) return "hits must be tracks by name";
  const broken = Object.entries(hits).find(([, list]) => !Array.isArray(list) || !list.every((hit) => Array.isArray(hit) && isNumber(hit[0]) && isNumber(hit[1])));
  if (broken) return `the hits ${broken[0]} must be pairs of a time and a strength`;
  const odd = FOUND.find(([name, size, times, most]) => raw[name] !== undefined && !(Array.isArray(raw[name]) && raw[name].every((entry) =>
    Array.isArray(entry) && entry.length === size && entry.every(isNumber) && (times < 2 || entry[0] < entry[1]) && entry.slice(times).every((v) => v >= 0 && v <= most))));
  if (odd) return `${odd[0]} must be a list, each entry ${odd[4]}`;
  if (!Array.isArray(signals)) return "signals must be a list";
  if (new Set(signals.map((s) => s?.name)).size < signals.length) return "two signals have the same name";
  if (!signals.every((s) => typeof s?.name === "string" && s.name && positive(s.rate_hz) && s.count > 0)) return "a signal needs a name, a rate_hz and values";
  if (!spectrum) return "";
  if (!positive(spectrum.rate_hz) || !positive(spectrum.bins) || !positive(spectrum.frames)) return "the spectrum needs a rate_hz, bins and frames";
  if (!positive(spectrum.low_hz) || !(isNumber(spectrum.high_hz) && spectrum.high_hz > spectrum.low_hz)) return "the spectrum needs low_hz below high_hz";
  return spectrum.layers?.length === LAYERS ? "" : `the spectrum must have ${LAYERS} layers`;
}

/**
 * What a pack says about itself: `{raw, peaks, body, size}`, where `body` is the gzip stream and `size` what it has to
 * unpack to. Throws for anything a player could not use. The gateway stores nothing that does not pass here.
 */
export function readHead(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), length = bytes.length >= HEAD ? view.getUint32(4, true) : 0;
  if (!length || view.getUint32(0, true) !== MAGIC || HEAD + length > bytes.length) throw new Error("this is not a score file");
  const head = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(HEAD, HEAD + length)));
  if (head?.schema !== SCORE_PACK_SCHEMA) throw new Error(`score file: expected ${SCORE_PACK_SCHEMA}, got ${head?.schema}`);
  const { score: raw, spectrum_encoding: encoding } = head;
  const lacks = raw && typeof raw === "object" ? lacking(raw) : "it has no score";
  if (lacks) throw new Error(`score file: ${lacks}`);
  const size = bodySize(raw), peaks = encoding?.peaks;
  if (raw.spectrum && encoding?.name !== SQRT_BYTES) throw new Error(`score file: the spectrum is stored as ${encoding?.name}, which this version cannot read`);
  if (raw.spectrum && !(peaks?.length === LAYERS && peaks.every((p) => isNumber(p) && p >= 0 && p < 65504))) throw new Error("score file: the spectrum has no sound level");
  return { raw, peaks, body: bytes.subarray(HEAD + length), size };
}

/** `spectrum: false` leaves it out, for shows whose instruments do not need it. It is most of the file. */
export async function packScore(raw, bin, { spectrum = true } = {}) {
  const { spectrum: picture, ...score } = raw, parts = [];
  let at = 0;
  score.signals = (raw.signals ?? []).map((s) => {
    if (!new Float32Array(bin, s.offset, s.count).every(Number.isFinite)) throw new Error(`the signal ${s.name} holds something that is not a number`);
    parts.push(new Uint8Array(bin, s.offset, s.count * 4));
    at += s.count * 4;
    return { ...s, offset: at - s.count * 4 };
  });
  let encoding = null;
  if (spectrum && picture) {
    const cells = picture.bins * picture.frames, halves = new Uint16Array(bin, picture.offset, cells * LAYERS);
    const value = Float32Array.from({ length: 65536 }, (_, h) => Math.max(0, fromHalf(h))), peaks = [];
    if (!halves.every((h) => Number.isFinite(value[h]))) throw new Error("the spectrum holds something that is not a number");
    for (let layer = 0; layer < LAYERS; layer++) {
      let peak = 0;
      for (let i = layer; i < halves.length; i += LAYERS) peak = Math.max(peak, value[halves[i]]);
      const byte = Uint8Array.from(value, (v) => Math.round(Math.sqrt(Math.min(1, v / (peak || 1))) * 255));
      parts.push(Uint8Array.from({ length: cells }, (_, i) => byte[halves[i * LAYERS + layer]]));
      peaks.push(peak);
    }
    score.spectrum = { ...picture, offset: at };
    encoding = { name: SQRT_BYTES, peaks };
  }
  const head = new TextEncoder().encode(JSON.stringify({ schema: SCORE_PACK_SCHEMA, score, spectrum_encoding: encoding }));
  const body = await through(new CompressionStream("gzip"), parts);
  const out = new Uint8Array(HEAD + head.length + body.length), view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, head.length, true);
  out.set(head, HEAD);
  out.set(body, HEAD + head.length);
  return out;
}

/** The bytes to store with the song. A very long one keeps everything but the picture of its sound. */
export async function packToStore(raw, bin) {
  const whole = await packScore(raw, bin);
  return whole.byteLength <= MOST_STORED_BYTES ? whole : packScore(raw, bin, { spectrum: false });
}

/** `{ raw, bin }` as `score.json` and `score.bin` hold them, from the bytes of a pack. */
export async function unpackScore(buffer) {
  const { raw, peaks, body: zipped, size } = readHead(new Uint8Array(buffer)), body = new Uint8Array(size);
  await inflate(zipped, size, (chunk, at) => body.set(chunk, at));
  if (!raw.spectrum) return { raw, bin: body.buffer };
  const { offset, bins, frames } = raw.spectrum, cells = bins * frames;
  const bin = new ArrayBuffer(offset + cells * LAYERS * 2), halves = new Uint16Array(bin, offset);
  new Uint8Array(bin).set(body.subarray(0, offset));
  for (let layer = 0; layer < LAYERS; layer++) {
    const half = Uint16Array.from({ length: 256 }, (_, b) => toHalf((b / 255) ** 2 * peaks[layer]));
    const from = offset + layer * cells;
    for (let i = 0; i < cells; i++) halves[i * LAYERS + layer] = half[body[from + i]];
  }
  return { raw, bin };
}
