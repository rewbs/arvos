/** Packs number lists into the binary half of a score, each on a multiple of 4 bytes. `store(array)` gives its offset, `join()` the whole. */
export function songBin() {
  const parts = [];
  let size = 0;
  return {
    store(array) { const offset = size; parts.push([offset, array]); size += Math.ceil(array.byteLength / 4) * 4; return offset; },
    join() {
      const joined = new Uint8Array(size);
      for (const [offset, a] of parts) joined.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), offset);
      return joined.buffer;
    },
  };
}
