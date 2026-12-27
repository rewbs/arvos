/** An instrument's modules, joined by the sandbox's own rule: the code that swaps the imports is taken out of `frame.html` and run. */
import { spawnSync } from "node:child_process";
import vm from "node:vm";

const RULE = `
const swap = moduleUrl;
moduleUrl = (name, trail) => { const url = swap(name, trail); named(url, name); return url; };
({ moduleUrl, drawNow: (film, frame, target) => { instrument = film; drawNow(frame, target); }, useFiles: (all) => { files = all; }, startAnew: () => moduleUrls.clear() });`;

/** Where a module cannot be read, as `{line, column}`. Node keeps that from the error, and only prints it when it is asked to check a file. */
function placeOf(source) {
  const { stderr } = spawnSync(process.execPath, ["--check", "--input-type=module", "-"], { input: source, encoding: "utf8", timeout: 10_000, env: { ...process.env, NODE_OPTIONS: "" } });
  const [, line, caret] = /^\[stdin\]:(\d+)\r?\n.*\r?\n( *)\^/m.exec(stderr ?? "") ?? [];
  return line && { line: Number(line), column: caret.length + 1 };
}

/** `frame`: the text of `frame.html`. `id` stands in front of a file's name wherever an error names one. */
export function openModules({ frame, files, id }) {
  const code = frame.match(/id="worker">([\s\S]*?)<\/script>/)?.[1];
  if (!code) throw new Error("frame.html no longer holds the worker's code where the dry run looks for it");
  const texts = new Map(), names = new Map(), modules = new Map();
  const page = vm.runInNewContext(code + RULE, {
    named: (url, name) => names.set(url, name),
    Blob: class { constructor(parts) { this.text = parts.join(""); } },
    URL: { createObjectURL: ({ text }) => { const url = `blob:null/${texts.size}`; texts.set(url, text); return url; } },
    performance, addEventListener() {}, postMessage() {},
  });
  page.useFiles(files);
  const refuse = (from, wanted) => { throw new Error(`${from} imports "${wanted}", which the sandbox cannot load: import a file listed in instrument.json, written as from "./name.js"`); };
  const open = (url) => {
    if (!modules.has(url)) {
      const name = names.get(url), source = texts.get(url);
      try {
        modules.set(url, new vm.SourceTextModule(source, { identifier: `${id}/${name}`,
          initializeImportMeta: (meta) => { meta.url = url; },
          importModuleDynamically: (wanted) => refuse(name, wanted) }));
      } catch (error) { throw Object.assign(error, { place: { file: name, ...placeOf(files[name]) } }); }
    }
    return modules.get(url);
  };
  return {
    drawNow: page.drawNow,
    /** From here on every module is a new one, as in a new sandbox. */
    startAnew: page.startAnew,
    /** A message of Node with the files' names in place of the addresses that were swapped in. */
    readable: (message) => message.replaceAll(/blob:null\/\d+/g, (url) => (names.has(url) ? `./${names.get(url)}` : url)),
    /** Two modules that import the same third one share it, as in the sandbox. */
    async load(name) {
      const url = page.moduleUrl(name), main = open(url);
      await main.link((wanted, from) => (texts.has(wanted) ? open(wanted) : refuse(from.identifier.slice(id.length + 1), wanted)));
      await main.evaluate();
      return main.namespace;
    },
  };
}
