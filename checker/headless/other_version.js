/**
 * A second version of the instrument, from the library under `/against/` that `openSong` names. It is read once, like the one under test, but a
 * version that cannot be read must not stop the page's own work: only whoever starts it learns that, and says why nothing was compared.
 */

/** `read()` gives a snapshot. Answers with its `digest`, or null, and with `start(song)`, which runs it on that song in a sandbox of its own. */
export async function readOther(read, startSandbox) {
  try {
    const { instrument, digest } = await read();
    return { digest, start: (song) => startSandbox({ ...song, instrument }) };
  } catch (error) {
    console.warn(`[check] the other version could not be read: ${error.message}`);
    return { digest: null, start: async () => { throw error; } };
  }
}
