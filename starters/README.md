# Starters

| Folder | Written in | Good for |
|---|---|---|
| `ring_wgsl` | JavaScript and one shader | Shader people. Nothing to install |
| `ring_three` | Three.js 0.185 with an adapter | Scenes, meshes, lights and shadows |
| `ring_wasm` | Rust, and a few lines of WGSL | Simulations and heavy mathematics |

Each works out everything from the song's time, so any moment can be drawn first. Your own instrument has to do the same.
Each also has a plain version, a few big grey shapes for an AI video model to paint over: look for `plain` in its `main.js`.

**Three.js:** `three_stage.js` stands in for the canvas, the clock and the frame loop that Three.js expects. Put it and the two `three.*.min.js` files into your own folder.
Keep `THREE_LICENSE.txt` with them. It works with the WebGPU renderer. WebGL and most add-ons don't work as they come.

**Rust:** `ring.bin` is WebAssembly under another ending. The first lines of `source/lib.rs` show how it was built. C++ and Zig work the same way.
