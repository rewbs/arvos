/** Draws the show's words inside its own picture. The smallest whole example of `"text": "draws"`. */
import { arrange, DEFAULTS, standing } from "./layout.js";
import { CELL, penMeasure, plan, print, vocabulary } from "./letters.js";

const FLOOR = -0.12;
/** Your own margins, letter sizes and times go here, and `layout.js` stays as it is: `{ foot: -0.62, side: 0.86 }`. `DEFAULTS` in it names them all. */
const SETTINGS = {};
/** Numbers for one letter: `struct Letter` in words.wgsl. */
const LETTER_SIZE = 12;

/** The sphere crosses the picture once in each line, from left to right, and waits outside between them. */
export function sphereAt(lines, time, aspect) {
  const line = lines.findLast((l) => l.start <= time);
  const across = line ? Math.min(1, (time - line.start) / Math.max(0.5, line.end - line.start)) : 0;
  return (across * 2 - 1) * (aspect + 0.4);
}

export async function create({ device, format, score, controls, file }) {
  const module = device.createShaderModule({ code: file("words.wgsl") });
  const over = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
  const layout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
    { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
    { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "2d-array" } }, { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: {} }] });
  const pipe = (vertex, fragment, topology) => device.createRenderPipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: vertex }, fragment: { module, entryPoint: fragment, targets: [{ format, blend: { color: over, alpha: over } }] }, primitive: { topology } });
  const [room, letters, sphere] = await Promise.all([pipe("whole", "room"), pipe("stand", "letter", "triangle-strip"), pipe("whole", "sphere")]);
  const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" });
  const scene = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const measure = penMeasure();
  let look, text, told, wording, sheet, texture, buffer, group, arranged;

  const say = (decision, reason, more) => console.info(JSON.stringify({ event: "words_letters", decision, reason, ...more }));

  function update(next) {
    look = next.controls;
    // `score.text` is a new list after every edit, also when only a control was moved. So it is what the list says that counts.
    const says = JSON.stringify(next.score.text);
    if (says === told) return;
    told = says;
    text = next.score.text;
    arranged = undefined;
    // Words that only moved keep the letters they have.
    const words = vocabulary(text), spelled = JSON.stringify(words), reason = wording === undefined ? "first" : spelled === wording ? "same_words" : "words_changed";
    if (reason !== "same_words") {
      texture?.destroy();
      sheet = plan(words, measure);
      texture = print(device, sheet);
      wording = spelled;
    }
    buffer?.destroy();
    const most = Math.max(1, text.reduce((n, line) => n + line.printed.reduce((m, w) => m + sheet.split(w.text).length, 0), 0));
    buffer = device.createBuffer({ size: most * LETTER_SIZE * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    group = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: scene } }, { binding: 1, resource: { buffer } },
      { binding: 2, resource: texture.createView({ dimension: "2d-array" }) }, { binding: 3, resource: sampler }] });
    say(reason === "same_words" ? "kept" : "printed", reason, { words: words.length, letters: sheet.cells.size, pages: sheet.pages, letter: sheet.letter, margin: sheet.margin, broken: sheet.broken, dropped: sheet.dropped });
  }

  /** The places depend on the shape of the picture and not on the time, so they are worked out once for each shape. */
  function placed(aspect) {
    if (arranged?.aspect === aspect) return arranged;
    arranged = { aspect, ...arrange(text, { aspect, split: sheet.split, measure: sheet.width, settings: SETTINGS }) };
    const { blocks, crowded, handed, hurried, squeezed, turned, at_once, settings } = arranged, changed = Object.fromEntries(Object.entries(settings).filter(([name, value]) => value !== DEFAULTS[name]));
    // Lines whose labels say something else than their text, so that the score gave each printed word an equal share of the line.
    const retimed = text.filter((line) => line.words.map((w) => w.text).join(" ") !== line.text).length;
    console.info(JSON.stringify({ event: "words_layout", decision: crowded || squeezed ? "smaller_letters" : hurried ? "sooner_pages" : "fits",
      reason: crowded ? "too_many_voices" : squeezed ? "word_too_wide" : hurried ? "held_words_in_full_lanes" : "enough_room", aspect, lines: text.length, blocks: blocks.length, crowded, hurried, squeezed,
      handover: handed ? "handed_over" : "own_places", handover_reason: handed ? "lines_only_touch" : "no_line_may_take_over", handed,
      word_times: retimed ? "equal_shares" : "as_given", word_times_reason: retimed ? "labels_differ_from_text" : "labels_fit_text", retimed,
      label_pages: at_once ? "at_once" : turned ? "in_turn" : "one_each", label_pages_reason: at_once ? "time_too_short_to_share" : turned ? "label_fills_several_pages" : "every_label_fits_a_page", turned, at_once, settings: Object.keys(changed).length ? "own" : "defaults", changed }));
    return arranged;
  }
  update({ score, controls });

  return { update, setFrameControls(next) { look = next; }, draw({ time }, { view, width, height }) {
    const aspect = width / height, shown = standing(placed(aspect), time, look.size).flatMap((w) => sheet.shape(w.text).map(({ cell, at }) =>
      [w.x + (at - sheet.margin / CELL) * w.height, w.y, (cell.width / CELL) * w.height, w.height, ...cell.uv, w.light, cell.page, 0, 0]));
    device.queue.writeBuffer(scene, 0, new Float32Array([aspect, sphereAt(text, time, aspect), look.mirror, FLOOR]));
    if (shown.length) device.queue.writeBuffer(buffer, 0, new Float32Array(shown.flat()));
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }] });
    pass.setBindGroup(0, group);
    pass.setPipeline(room);
    pass.draw(3);
    pass.setPipeline(letters);
    pass.draw(4, shown.length * 2);
    pass.setPipeline(sphere);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
  } };
}
