/**
 * The letters instruments paint with. Lactoseq brings its own, so that a word has the same shape and width in the editor, in a
 * finished video and on every computer. `fonts/fonts.json` lists them. Each also answers to the names of the fonts it stands in
 * for, such as Georgia, and `further_letters` adds other alphabets to every one of them.
 */
const LAST_RESORT = "Noto Sans";

/** The code of an instrument that paints letters, or "". They can only be painted on a canvas. */
export function lettering(files) {
  const code = Object.entries(files ?? {}).flatMap(([name, text]) => (name.endsWith(".js") && typeof text === "string" ? [text] : [])).join("\n");
  return code.includes("OffscreenCanvas") ? code : "";
}

/** The faces for the font names in `code`, in capitals or not: `{family, weight, style, range, file}`. */
export function facesFor(list, code) {
  const said = code.toLowerCase();
  return list.faces.flatMap((face) => [face.family, ...(list.stands_in_for[face.family] ?? [])]
    .filter((family) => family === LAST_RESORT || said.includes(family.toLowerCase()))
    // A browser first picks a weight and then looks for the letter, so the other alphabets need the weight of the face they join.
    .flatMap((family) => [{ ...face, family }, ...list.further_letters.map((more) => ({ ...more, family, weight: face.weight, style: face.style }))]));
}

/** What the sandbox gets, or undefined for an instrument without letters. `read(name, as)` gives a file of the fonts folder. */
export async function readFonts(files, read) {
  const code = lettering(files);
  if (!code) return undefined;
  const faces = facesFor(await read("fonts.json", "json"), code), names = [...new Set(faces.map((face) => face.file))];
  const bytes = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await read(name, "arrayBuffer")])));
  return faces.map(({ file, ...face }) => ({ ...face, bytes: bytes[file] }));   // faces from one file share its bytes
}
