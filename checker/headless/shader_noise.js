/**
 * Finds noise that can cut straight lines through a picture, by reading the shaders' text: a function that makes random numbers from
 * fractions, called for the next corner of a cell. Two neighbouring cells work out the corner they share by themselves, `floor(p) + 1.` in one
 * and `floor(p)` in the other. Rounded differently, a fraction turns that into two unrelated numbers.
 *
 * Grain for single pixels is no noise of this kind, and neither are corners counted in whole numbers. The rule is narrow on purpose: corners
 * that are written in another way, such as `i + vec2f(f32(x), 0.)` in a loop or put into a `let` first, are not found.
 */

/** The same text without comments, each character still in its place. In JavaScript, `://` is part of an address. */
const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/g, (comment) => comment.replace(/[^\n]/g, " "));
const lineOf = (text, at) => text.slice(0, at).split("\n").length;

/** Where the bracket that opens at `at` closes. */
function closing(text, at) {
  for (let i = at, depth = 0; i < text.length; i++) {
    if ("([{".includes(text[i])) depth++;
    else if (")]}".includes(text[i]) && --depth === 0) return i;
  }
  return -1;
}
/** What stands between the commas of the bracket that opens at `at`, leaving out the commas of brackets inside it. */
function inBracket(text, at) {
  const end = closing(text, at), parts = [];
  let from = at + 1;
  for (let i = from, depth = 0; i <= end; i++) {
    if ("([{".includes(text[i])) depth++;
    else if (i < end && ")]}".includes(text[i])) depth--;
    else if (i === end || (text[i] === "," && !depth)) { parts.push(text.slice(from, i)); from = i + 1; }
  }
  return parts;
}

/** Each function of one text, with the places where it starts and ends. */
function functionsIn({ name: file, text }) {
  const found = [];
  for (const match of text.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    const from = match.index, bracket = from + match[0].length - 1, parameters = closing(text, bracket), open = parameters < 0 ? -1 : text.indexOf("{", parameters), to = open < 0 ? -1 : closing(text, open);
    if (to >= 0) found.push({ file, name: match[1], to, line: lineOf(text, from), parameters: inBracket(text, bracket), body: text.slice(open, to) });
  }
  return found;
}

const NUMBER = /(?<![\w.])(\d+\.?\d*|\.\d+)(?:e([+-]?\d+))?[fh]?(?![\w.])/g;
/** Every usual recipe multiplies by, or adds, a number of at least this. */
const LARGE = 30;
const WHOLE = /:\s*(?:vec[234])?\s*(?:<\s*)?[iu](?:32)?\b/;
const isRandom = ({ parameters, body }) => /\bfract\s*\(/.test(body) && !parameters.every((parameter) => WHOLE.test(parameter))
  && [...body.matchAll(NUMBER)].some(([, number, power]) => Number(number) * 10 ** Number(power ?? 0) >= LARGE);
/**
 * Whether `mix` blends between two numbers that both come from `calls`, straight or by way of a `let`, as noise does between the corners of a
 * cell. Without that, `id + 1.` may just ask for a second random number.
 */
function blends({ body }, calls) {
  const named = new Map([...body.matchAll(/\b(?:let|var)\s+(\w+)[^=;]*=([^;]*);/g)].map(([, name, value]) => [name, value]));
  const comesFrom = (text, seen = new Set()) => text.search(calls) >= 0 || [...text.matchAll(/(?<![\w.])[A-Za-z_]\w*/g)].some(([name]) => named.has(name) && !seen.has(name) && comesFrom(named.get(name), seen.add(name)));
  return /\bfloor\s*\(/.test(body) && [...body.matchAll(/\bmix\s*\(/g)].some(({ index, 0: { length } }) => inBracket(body, index + length - 1).slice(0, 2).every((part) => comesFrom(part)));
}

/** One step to the next corner, as a fraction: `i + 1.`, `i + vec2f(1., 0.)`, `floor(p) + vec3<f32>(0, 1, 0)`. `vec2i(1, 0)` counts in whole numbers. */
const ONE = String.raw`1(?:\.0*[fh]?|[fh])`, UNIT = String.raw`\s*[01](?:\.0*)?[fh]?\s*`;
const VECTOR = String.raw`vec[234](?:[fh]|<\s*f(?:32|16)\s*>)\s*\((?=[^)]*\b1)(?:${UNIT},)*${UNIT}\)`;
const STEP = String.raw`(?:${ONE}|${VECTOR})(?![\w.])`, CORNER = String.raw`(?:(?<![\w.*/]\s*)[A-Za-z_][\w.]*|\bfloor\s*\([^()]*\))`;
const NEXT_CORNER = new RegExp(String.raw`${CORNER}\s*\+\s*${STEP}(?!\s*[*/])|(?<![\w.*/]\s*)${STEP}\s*\+\s*${CORNER}(?!\s*[\w.*/(])`);

/** `files`: an instrument's files by name. Shaders in `.js` files are read too. Gives each such function once, with the first place that calls it so. */
export function findNoiseCuts(files) {
  const texts = Object.entries(files).filter(([name, text]) => typeof text === "string" && /\.(wgsl|js)$/.test(name)).map(([name, text]) => ({ name, text: withoutComments(text) }));
  const all = texts.flatMap(functionsIn), random = all.filter(isRandom), functions = [];
  for (const hash of random) {
    const calls = new RegExp(String.raw`(?<![\w.])${hash.name}\s*\(`, "g");
    // A file that has a function of this name calls its own.
    const callers = all.filter(({ file }) => file === hash.file || !all.some((other) => other.name === hash.name && other.file === file));
    for (const caller of callers.sort((a, b) => (b.file === hash.file) - (a.file === hash.file))) {
      const { body } = caller, call = [...body.matchAll(calls)].find(({ index, 0: { length } }) => inBracket(body, index + length - 1).some((part, i) => NEXT_CORNER.test(part) && !WHOLE.test(hash.parameters[i])));
      if (!call || !blends(caller, calls)) continue;
      const { text } = texts.find(({ name }) => name === caller.file);
      functions.push({ function: hash.name, file: hash.file, line: hash.line, called_in: caller.file, called_at: lineOf(text, caller.to - body.length + call.index) });
      break;
    }
  }
  if (functions.length) return { decision: "note", reason: "fractions_at_shared_corners", functions };
  return { decision: "none", reason: random.length ? "no_shared_corner_found" : all.length ? "no_random_fractions" : "no_shader_functions", functions };
}
