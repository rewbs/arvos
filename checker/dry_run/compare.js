/** Which numbers a longer intro moves: what one draw writes to buffers, against what the same moment of the moved song writes. */
import { eachNumber } from "./stand_in.js";

/** From here on a number counts as changed: a share of its size, or of 1 for smaller ones. Single precision alone stays far below it. */
export const CHANGED = 1e-4;
const MOST_PLACES = 5000, LISTED = 8, PER_BUFFER = 3;

/** Whether four bytes read as a float are likely to be one. Small whole numbers look like floats next to zero. */
const likely = (v) => v === 0 || (Number.isFinite(v) && Math.abs(v) > 1e-30 && Math.abs(v) < 1e30);

export class Drift {
  /** `by`: how much longer the intro is. */
  constructor(by) { Object.assign(this, { by, places: new Map(), compared: 0, moments: [], other: { moments: 0, first: null }, largest: null }); }

  add(time, before, after) {
    this.compared++;
    const alike = before.length === after.length && before.every((w, i) => w.buffer === after[i].buffer && w.at === after[i].at && w.data.length === after[i].data.length && w.kind === after[i].kind);
    if (!alike) {
      this.other.moments++;
      this.other.first ??= time;
      this.moments.push(time);
      return;
    }
    let changed = false;
    before.forEach((write, i) => { if (Buffer.compare(write.data, after[i].data)) changed = this.#pair(time, write, after[i]) || changed; });
    if (changed) this.moments.push(time);
  }

  #pair(time, a, b) {
    const values = [], bits = [a, b].map(({ data }) => new Int32Array(data.buffer, 0, data.byteLength >> 2));
    eachNumber(b, (value) => values.push(value));
    let changed = false, i = 0;
    eachNumber(a, (value, byte) => {
      let was = value, is = values[i++];
      if (!a.kind && bits[0][byte >> 2] !== bits[1][byte >> 2] && !(likely(was) && likely(is))) [was, is] = bits.map((list) => list[byte >> 2]);
      if (Object.is(was, is)) return;
      const change = Number.isFinite(was) && Number.isFinite(is) ? Math.abs(was - is) / Math.max(1, Math.abs(was)) : Infinity;
      const place = { buffer: a.buffer, byte: a.at + byte, time, was, is, change };
      if (!(change <= (this.largest?.change ?? 0))) this.largest = place;
      if (change <= CHANGED) return;
      changed = true;
      const key = `${a.buffer}\0${place.byte}`, known = this.places.get(key);
      if (known) this.places.set(key, { ...(change > known.change ? place : known), moments: known.moments + (known.last === time ? 0 : 1), first: known.first, last: time });
      else if (this.places.size < MOST_PLACES) this.places.set(key, { ...place, moments: 1, first: time, last: time });
    });
    return changed;
  }

  report() {
    const taken = new Map(), all = [...this.places.values()].sort((a, b) => b.change - a.change);
    const numbers = all.filter(({ buffer }) => { taken.set(buffer, (taken.get(buffer) ?? 0) + 1); return taken.get(buffer) <= PER_BUFFER; }).slice(0, LISTED);
    return { by: this.by, compared: this.compared, changed: this.moments.length, first: this.moments[0] ?? null, last: this.moments.at(-1) ?? null, other_writes: this.other,
      largest: plain(this.largest), places: this.places.size, places_capped: this.places.size === MOST_PLACES, numbers: numbers.map(plain) };
  }
}
/** JSON has no infinity and no NaN. */
const plain = (place) => place && Object.fromEntries(Object.entries(place).map(([k, v]) => [k, typeof v === "number" && !Number.isFinite(v) ? String(v) : v]));
