/**
 * Optional: turns the printed letters into distances to their edge, for letters that grow, melt, are carved or get depth. Copy this file and
 * distances.wgsl beside `letters.js`, list both in `instrument.json`, and leave them out if you only print. In `create`:
 *
 *     const sizes = { letter: 72, margin: 28 }, measure = penMeasure(sizes);
 *     const measureEdges = await edgeMeasurer(device, file("distances.wgsl"));
 *
 * and where the letters are printed, in place of `texture = print(device, sheet)`:
 *
 *     sheet = plan(words, measure, sizes);
 *     const printed = print(device, sheet);
 *     texture = measureEdges(printed, sheet);
 *     printed.destroy();
 *
 * The sheets have the same size, pages and cells, so `uv`, `page` and `shape` stay as they are. Read them like the printed ones,
 * never inside an `if` that depends on the pixel, and make ink of them again, here `grow` pixels larger all around:
 *
 *     let d = textureSample(letters, smoothly, p.uv, p.page).r;
 *     let ink = clamp((d + grow) / max(fwidth(d), 0.001) + 0.5, 0.0, 1.0);
 *
 * - `d` counts pixels of the sheet: positive inside a letter, 0 at its edge, negative outside. `d / CELL` is the same in rows, and times the
 *   `height` of the word it is a length in the picture.
 * - It stops at the reach, which is the margin unless you give another: farther away it is always `-reach`, and deeper inside always `reach`. More
 *   than the margin is of little use, because a letter that grows by more than its margin is cut off at the edge of its cell.
 * - Beside upright and level edges it is exact. At round and slanted ones, and at corners, it can be off by about half a pixel.
 * - Each letter, or whole word, is measured in its own cell alone, so its neighbours on the sheet change nothing. In the smaller copies the
 *   outermost pixels of a cell can hold a little of the cell beside it, as in printed sheets, but there both are empty margin.
 * - In the picture the margins of neighbouring letters overlap. If you paint into them, draw the letters into a page of their own first, with
 *   `operation: "max"` for the blending, or each letter covers part of the one before.
 * - Smaller copies hold the mean of the distances, still in pixels of the full sheet, so the same threshold fits all of them.
 *
 * A page takes 11 MB of the graphics card, twice as much as a printed one, and 32 MB more while it is made. Belongs in `create` and `update`.
 */
import { CELL, PAGE } from "./letters.js";

export async function edgeMeasurer(device, code) {
  const module = device.createShaderModule({ code });
  const pipe = (vertex, fragment, format, topology) => device.createRenderPipelineAsync({ layout: "auto",
    vertex: { module, entryPoint: vertex }, fragment: { module, entryPoint: fragment, targets: [{ format }] }, primitive: { topology } });
  const [along, across, shrink] = await Promise.all([pipe("cell", "along", "rgba16float", "triangle-strip"), pipe("cell", "across", "r16float", "triangle-strip"), pipe("whole", "shrink", "r16float", "triangle-list")]);

  /** `printed`: what `print` gave for this `sheet`. It is only read, so destroy it yourself if you don't draw it as well. */
  return function measureEdges(printed, { cells, pages, letter, margin }, { reach = margin } = {}) {
    const far = Math.ceil(reach), usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT, levels = printed.mipLevelCount;
    const rows = device.createTexture({ size: [PAGE, PAGE], format: "rgba16float", usage });
    const texture = device.createTexture({ size: [PAGE, PAGE, pages], mipLevelCount: levels, format: "r16float", usage });
    const byPage = Array.from({ length: pages }, () => []);
    for (const c of cells.values()) byPage[c.page].push(c);
    // First the reach, then the corners of every cell, page after page.
    const places = new Float32Array(4 + Math.max(1, cells.size) * 4);
    places[0] = far;
    byPage.flat().forEach(({ x, y, width }, i) => places.set([x, y, x + width, y + CELL], 4 + i * 4));
    const buffer = device.createBuffer({ size: places.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, places);
    const view = (of, page, level) => of.createView({ dimension: "2d", baseArrayLayer: page, arrayLayerCount: 1, baseMipLevel: level, mipLevelCount: 1 });
    let first = 0;
    for (let page = 0; page < pages; page++) {
      const encoder = device.createCommandEncoder(), count = byPage[page].length;
      const pass = (pipeline, source, target, listed) => {
        const p = encoder.beginRenderPass({ label: "distances", colorAttachments: [{ view: target, clearValue: [-far, 0, 0, 0], loadOp: "clear", storeOp: "store" }] });
        p.setPipeline(pipeline);
        p.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: source }, ...(listed ? [{ binding: 1, resource: { buffer } }] : [])] }));
        if (listed) p.draw(4, count, 0, first); else p.draw(3);
        p.end();
      };
      pass(along, view(printed, page, 0), rows.createView(), true);
      pass(across, rows.createView(), view(texture, page, 0), true);
      for (let level = 1; level < levels; level++) pass(shrink, view(texture, page, level - 1), view(texture, page, level), false);
      device.queue.submit([encoder.finish()]);
      first += count;
    }
    rows.destroy();
    buffer.destroy();
    console.info(JSON.stringify({ event: "words_letters", decision: "measured", reason: far > margin ? "reach_beyond_margin" : "within_margin", letters: cells.size, pages, letter, margin, reach: far }));
    return texture;
  };
}
