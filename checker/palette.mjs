/** What `--palette` takes: a name from the editor's list, three colours such as `#ff5a1e,#1abfff,#9e4dff`, or `original`. */

export const PALETTE_USAGE = "--palette takes original, three colours such as #ff5a1e,#1abfff,#9e4dff, or one of";

/** `{name, colours}` as a shot stores it, null for the original colours, and undefined when nothing was asked for. Rejects anything else. */
export async function readPalette(text) {
  if (text === undefined) return undefined;
  if (text === "original") return null;
  const { DIRECTOR_PALETTES } = await import("../director_palettes.js");
  if (Object.hasOwn(DIRECTOR_PALETTES, text)) return { name: text, colours: DIRECTOR_PALETTES[text] };
  const parts = text.split(",").map((part) => /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(part.trim()));
  if (parts.length !== 3 || !parts.every(Boolean)) throw new Error(`${PALETTE_USAGE} ${Object.keys(DIRECTOR_PALETTES).join(", ")}`);
  return { name: "custom", colours: parts.map(([, ...rgb]) => rgb.map((v) => parseInt(v, 16) / 255)) };
}
