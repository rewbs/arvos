# Reference for authors (Arvos draft 0.1)

What today's player accepts and gives. The [brief](BRIEF.md) explains how to write an instrument, and this page holds the details. [SPEC.md](SPEC.md) is the proposal behind both.

## `instrument.json`

| Field | Rule |
|---|---|
| `schema` | Exactly `"lactoseq.instrument/1"`. The name will change with the first numbered version |
| `id` | Lower case letters, digits and `_`, beginning with a letter, up to 48 characters. The folder has the same name |
| `title`, `about` | Text. `title` is required |
| `files` | Every file except `instrument.json`, at most 64, `main.js` among them. Names have lower case letters, digits, `_` and dots, and end in `.js`, `.wgsl`, `.json` or `.bin`. No folders, capitals or hyphens. `score.js`, `shot_palette.js` and `recolour.js` are reserved |
| `needs` | `{ "hits": [...], "signals": [...], "spectrum": true }`. A song that lacks one is refused before any code runs. `"spectrum": "optional"` if you can do without |
| `text` | `"reads"` if the words change your pictures, `"draws"` if you put them into the picture yourself |
| `palette` | `true` if you work in the artist's colours yourself. Leave it out and the player may recolour your finished picture |
| `plain` | `[{ "id", "label", "about" }]`, one to eight: the big parts or kinds of matter in the plain version. Required for a new instrument. See "The plain version" |
| `moments` | `[{ "id", "label", "about", "default_beat", "listen"? }]` in playing order |
| `events` | `[{ "id", "label", "about", "span"?, "fields"?, "listen"?, "between"?, "default": [] }]` |
| `controls` | `[{ "id", "label", "about", "min", "max", "default", "unit"?, "mode"? }]` |
| `budget_ms` | `{ "preview": 16 }`: milliseconds for one picture |

`label` and `about` are required for moments, events, controls and plain parts. Ids follow the rule for `id`.

**Moments** are points the film is built around, such as the drop. The artist can move them, and they always exist. `default_beat` counts from the first beat, must be larger than that of the moment before, and is a first guess for a new song. If the last one falls behind the end of the song, all are drawn together to fit. `"listen": { "kick": "up", "bass": "up" }` says what goes up or down there, so that an editor can guess the place in a new song.

**Events** are things that recur, such as every synth slide. The artist can move, add and delete them, so there may be none:

```json
{ "id": "slides", "label": "Synth slides", "about": "Each slide throws a jet.", "span": true,
  "fields": [{ "id": "height", "label": "Jet height", "min": 0.5, "max": 6, "default": 3 }],
  "default": [{ "beat": 128, "end_beat": 129, "height": 2.3 }] }
```

`"span": true` gives each event an end. `default` is required and may be `[]`. A field can't be called `start`, `end`, `beat`, `end_beat`, `time_sec` or `end_sec`. On an event, `listen` takes exactly one signal, such as `{ "lead": "up" }`, and never `kick`, `snare` or `tom`. `"between": ["turn", "drop"]` names two of your moments in playing order, if only that stretch of the film uses the events.

**Controls** are numbers, and an artist sees each as a slider. There is no colour, list or switch. For a colour, offer its hue, and say in the label what the numbers mean:

```json
{ "id": "hue", "label": "Colour (0 red, 120 green, 240 blue)", "min": 0, "max": 360, "default": 205, "about": "The colour of the ice." }
```

```js
const hue = (degrees) => [0, 8, 4].map((n) => { const k = (n + degrees / 30) % 12; return 0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1)); });   // sRGB
```

Moving a slider calls `update` with a new `score` and all controls. `setFrameControls` is called before a picture whose values were recorded as curves. An instrument with controls but without `setFrameControls` is stopped when an artist plays such curves.

`"mode": "rate"` says that a control sets how fast something changes, such as travel or turning. `"position"`, or nothing, says that it sets where something is, such as a size or a colour. Declare it for each control. Players don't act on it yet, so a rate control still needs the care described under "A control jumps late in the song". The draft says what a player will do with it.

## Files and imports

- `main.js` exports `create`. Files import each other with `import { x } from "./other.js"`: beside each other, by exact name, never in a circle. `import()` inside the code doesn't work.
- `file("name")` returns a string, or an `ArrayBuffer` for `.bin`. There is no `fetch`. WGSL has no imports, so join shared code yourself: `file("shared.wgsl") + file("scene.wgsl")`.
- `create` may take a minute and `update` ten seconds. `draw` returns nothing, never a promise.
- There is no `document` or `window`. `OffscreenCanvas`, `FontFace` and `self.fonts` work.
- WebAssembly works, listed as a `.bin` file: `await WebAssembly.instantiate(file("sim.bin"), imports)`. It has no threads. `eval` and `new Function` don't work.

## The graphics card

- `device` is a WebGPU device with the highest texture and buffer sizes the card offers. All other limits are WebGPU's defaults. `float32-filterable` may be there: test `device.features.has("float32-filterable")`.
- `format` is `rgba8unorm` today. Read it and don't assume it. `view` can only be a render attachment, so a compute pass needs a texture of your own and a last render pass. It has one sample per pixel. For multisampling or depth, make your own textures, and make them again when `width` or `height` changes.
- The texture holds sRGB values. If you compute in linear light, convert at the end.
- Any WebGPU validation error stops the instrument, and so does a shader that doesn't compile.
- WGSL aligns a `vec3f` to 16 bytes, so a uniform buffer packed without gaps doesn't fit. Use `vec4f` when in doubt.

## The score

| Call | Gives |
|---|---|
| `duration`, `bpm`, `beatsPerBar` | Numbers |
| `beats`, `bars` | Times in seconds. `bars` may be empty |
| `sections` | `[{ time_sec }, ...]`: where the structure changes, without names. May be empty |
| `beatAt(time)`, `timeAt(beat)` | Seconds to beats and back, also between and beyond the beats |
| `hits(name)` | `[[seconds, strength], ...]` in order, for `kick`, `snare`, `hat`, `tom` or `lead`. Strength is 0 to 1 |
| `signal(name)` | `{ at(time), rate, values }`, for `loud`, `bass`, `lead`, `lead_pitch`, `brightness` or `hat`. Today's scores also have `gate` and `spark`, which depend on Lactoseq's own filters and may go |
| `moment(id)` | Seconds of a moment from `instrument.json` |
| `events(id)` | `[{ start, end, ...fields }, ...]` in order, for a track from `instrument.json` |
| `text` | The words, if `instrument.json` has `text`. Otherwise `[]` |
| `spectrum` | Strength by pitch and time, or `undefined`. The page at arvos.dev/make gives it only to an instrument with `"spectrum": true` in `needs` |
| `drumStrokes`, `kickSnareGaps` | Clear strokes that are no kick or snare, `[[seconds, strength, share below 200 Hz], ...]`, and passages where the drums play on but no kick or snare was found, `[[start, end], ...]`. Either may be `undefined` |

- `hits`, `signal`, `moment` and `events` throw an error if the song or `instrument.json` has no such name. List what you read in `needs`.
- Levels are 1 close to the song's loudest and may reach 1.3. `lead_pitch` and `brightness` run from 0 to 1. Clamp where more than 1 would break the picture.
- Lists are frozen copies. `values` and the spectrum are the song's own memory, so never write to them.
- **Kicks and snares can be missing** from dense passages, often the loudest. Let something else, such as `loud` or `bass`, keep the picture moving there.
- `lead` hits are a rough guess.

### Spectrum

`{ bins, frames, rate_hz, low_hz, high_hz, layers, halfFloats }`. Frame `f` is at `f / rate_hz` seconds. Bin `b` is at `low_hz * (high_hz / low_hz) ** (b / (bins - 1))` Hz. `layers` names four layers, of which `drums` and `tonal`, everything but the drums, are for measuring.

The cell of layer number `layer` is `halfFloats[(b * frames + f) * 4 + layer]`, the 16 bits of a half float. Decode it before you calculate:

```js
const decode = (bits) => { const power = bits >> 10, part = bits & 1023; return power ? (1024 + part) * 2 ** (power - 25) : part * 2 ** -24; };
```

It is also laid out as an `rgba16float` texture, `frames` wide and `bins` high, with the four layers as channels. A song may have more frames than a texture may be wide, so upload the part you need, or fewer frames. A value `v` stands for `v * 34 - 34` decibels: 0 is silence and 1 a high level for that pitch.

### Words

```js
score.text   // [{ id, start, end, text, lane, words: [{ text, start, end }], printed: [{ text, start, end }] }, ...]
```

`printed` holds the words of `text` in order, each with a time: use it to show or light words one by one. An entry of `words` may cover several printed words. `lane` is 0 for the lead voice. Lines can overlap. With `"draws"` nobody else shows the words, so draw every line and keep it readable for as long as it is sung.

A line may appear shortly before `start` and stay after `end` while nothing else needs its place. Let letters melt, break or fly only after their line has been sung. A song without words gives `[]` and isn't refused.

Print letters on an `OffscreenCanvas` and copy it into a texture, in `create` and `update`:

```js
function print(device, text) {
  const canvas = new OffscreenCanvas(2048, 256), ink = canvas.getContext("2d");
  ink.font = '400 160px "Archivo Black"';
  ink.textBaseline = "middle";
  ink.fillStyle = "#fff";
  const width = Math.min(2048, Math.ceil(ink.measureText(text).width));   // how much of the texture is used
  ink.fillText(text, 0, 128, 2048);
  const texture = device.createTexture({ size: [2048, 256], format: "rgba8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });   // all three are needed
  device.queue.copyExternalImageToTexture({ source: canvas }, { texture, premultipliedAlpha: true }, [2048, 256]);
  return { texture, width };
}
```

These fonts are always there: `Gelasio`, `Tinos`, `Arimo` and `Noto Sans` (400 and 700), `Archivo Black` (400), `Roboto Condensed`, `Fira Sans` and `Caladea` (700), `Roboto Slab` (900). They have Latin, Greek and Cyrillic letters. Write the name in one piece, because the player looks for it in your code to know which fonts to load. Keep to plain `fillText`: the program that draws finished videos knows only part of the canvas and stops at anything else, such as `filter`.

`score.text` is a new array on each `update`, also when only a slider moved, so compare what it says before you print everything again.

### Palette

An artist can choose three colours for a shot of any instrument. Leave `palette` out of `instrument.json` and there is nothing to do: the player may recolour your finished picture, accents too, and keeps every point as light as it was. Declare it to give each colour a role, or to let an accent break out of the three. The player then leaves your picture alone.

With `"palette": true`, `draw` gets `palette`, three sRGB colours `[[r, g, b], ...]` from 0 to 1, or `undefined` for your own colours. **The page at arvos.dev/make has no palette to choose, so `palette` is always `undefined` there.** If a person wants to choose colours there, add controls too. When both are set, let the control change which colour goes where. The palette belongs to the frame, so don't keep it from one call to the next. Replace your hues and keep your lights and darks, because a palette may be very dark or black and white. The player brings a helper:

```js
import { shotPalette } from "./shot_palette.js";   // not in "files"
const p = shotPalette(palette ?? [[0.04, 0.05, 0.1], [0.9, 0.35, 0.1], [0.9, 0.95, 1]]);   // your own three if there are none
p.ramp(0.3);        // sRGB, from near black at 0, through the three colours, to near white at 1
p.shade(1, 0.7);    // the second colour, at lightness 0.7. A dark palette makes this and the ramp darker
```

### The plain version

When `draw` gets `plain: true`, draw a second version of the same moment, for an AI video model to paint over. Such a model builds new things out of big plain shapes and keeps their movement to the frame. Fine detail it copies as it is.

- One to eight kinds of part or matter, in big shapes with hard edges, in flat greys on an empty background. A kind can come in any number. No colour, glow, grain, texture, particles or words, and nothing thin or small.
- Fluid, ink, smoke, cloth and fields have no fixed shapes. Draw the thick matter as a few large light areas on a nearly black ground, and make their edges round. Copy `checker/clay/clay.js` into your folder and list it in `files`: it does the rounding, and its first lines show how. The areas may split, merge and jump.
- Hits and signals move, turn or resize the parts. A change of brightness alone is lost.
- The camera, the times and the controls are those of the normal version. `palette` is `undefined`.
- Normal and plain pictures can be asked for in turn. Set everything that differs in both, so that nothing stays behind.

`"plain"` in `instrument.json` names the parts, with number and shape, so that the model can be told what each one becomes:

```json
"plain": [{ "id": "pillars", "label": "the twelve broad pillars in a circle", "about": "A kick lifts them, one after the other." }]
```

All three starters have one. In the repository, `node checker/plain.mjs song --library starters --instrument ring_wgsl --out plain.png` tests it and saves both versions, one above the other. Every line that starts with `FAIL` says what is wrong.

## What often fails the checks

**A longer intro changes the picture.** The checker puts time in front of the song and expects the same pictures, later.

- Drift and noise that use `time` directly move. Count from `const from = score.sections[0]?.time_sec ?? score.bars[0] ?? 0` instead. It is the place where the first section begins, often 0, and it moves with the music. Words and hits may lie before it, so expect negative differences.
- **Beat numbers change too**, because the longer intro has beats of its own. `Math.floor(score.beatAt(time)) % 4` gives another answer. Count from the same place: `score.beatAt(time) - score.beatAt(from)`. The number of a bar in `score.bars` stays.
- A running sum over the song starts at `from` too, and is kept in a `Float64Array`.
- A random choice for a hit comes from its time and not from its place in the list. This counts in steps of a thirtieth of a second, and the small addition keeps a time on the edge of two steps from falling either way:

  ```js
  const stir = (n) => { const a = (Math.imul(n, 747796405) + 2891336453) >>> 0, b = Math.imul((a >>> ((a >>> 28) + 4)) ^ a, 277803737) >>> 0; return ((b >>> 22) ^ b) >>> 0; };
  const random = (n) => stir(n) / 2 ** 32;                                    // 0 to 1, for any whole number
  const chance = (t) => random(Math.round((t - from) * 30 + 0.0005));   // always the same for the same hit
  ```

**The picture depends on the ones before it.** Nothing may be kept from one `draw` to the next except what follows from the song. A particle's place is a function of its birth and `time`. A simulation needs a formula for any moment, or its steps worked out in `create` for the whole song.

**Something spins backwards.** `kicks * loud` or `time * speed`, with a signal as the speed, runs back when the signal falls. Give each hit its share once, as loud as it was then:

```js
const kicks = score.hits("kick"), loud = score.signal("loud"), sums = [0];
for (const [t] of kicks) sums.push(sums.at(-1) + loud.at(t));
const turnAt = (time) => 0.35 * sums[kicks.filter(([t]) => t <= time).length];
```

**A control jumps late in the song.** Let it scale what happens now, such as the size of the last push, and never a sum over the whole song. Any instrument with controls has `setFrameControls`.

**It breaks with a short or empty song.** Expect no hits, no bars, one section and half a second. Guard each division and each `[0]` or `.at(-1)`.

**Large flashes.** Not more than three a second over a large area. Brightness that follows the hi-hat or a fast roll goes over. Let hits move things, and let light fall slowly.

**Black or white patches.** `NaN` is drawn black, and one pixel spreads through a blur. `pow` of a negative number, `normalize` of a zero vector and `sqrt` of a negative number make it. Write `pow(max(x, 0.), 3.)`, and `x * x` for a square.

**Straight cuts in noise.** `fract(sin(x) * 43758.5)` rounds differently between cards and cells. Make random numbers from whole numbers:

```wgsl
fn stir(n: u32) -> u32 {
  let a = n * 747796405u + 2891336453u; let b = ((a >> ((a >> 28u) + 4u)) ^ a) * 277803737u;
  return (b >> 22u) ^ b;
}
fn random(n: u32) -> f32 { return f32(stir(n)) / 4294967296.; }
fn lattice(c: vec2i) -> f32 { let n = bitcast<vec2u>(c); return random(n.x + stir(n.y)); }
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let u = f * f * (3. - 2. * f); let c = vec2i(i);
  return mix(mix(lattice(c), lattice(c + vec2i(1, 0)), u.x), mix(lattice(c + vec2i(0, 1)), lattice(c + vec2i(1, 1)), u.x), u.y);
}
```

**A shader that Chrome refuses.** `textureSample`, `dpdx`, `dpdy` and `fwidth` may not stand behind a condition that differs between pixels, or after a `return` that only some take. Use `textureSampleLevel`, or work the value out before the condition. Each `var<uniform>` that the code binds must also be used by the shader when the layout is `"auto"`. WGSL reserves many ordinary words that can't be names, among them `from`, `target`, `pass`, `self`, `set`, `shared`, `smooth`, `filter`, `ref`, `move`, `final`, `active`, `common`, `type`, `with`, `of`, `new`, `patch`, `resource`, `mod` and `meta`.

## Where to look

In the [repository](https://github.com/rewbs/arvos), `node times.mjs` lists where the sections begin, the quietest and loudest seconds, and moments around the strongest kick and snare. Give those numbers to `render.mjs --times`. It writes `still_000.png`, `still_001.png` and so on, in the order of the times.

## What the checker says

`check.mjs` exits with 0 when the whole check has passed, 1 when something is wrong, 2 for wrong arguments and 3 when nothing is wrong but the check isn't complete, for example because the graphics card was busy. Only `FAIL` lines are wrong. The pictures it mentions are in `song/.check-lens`.

| Line | What it tests |
|---|---|
| `1 same picture`, `1 edited hits` | Pictures don't depend on the ones before them, also after an edit |
| `2 timing`, `2 events`, `2 words`, `2 longer intro` | The film follows moments, events and words that move, and a longer intro only delays it |
| `2 suggestions` | How well `listen` finds your moments in this song. Fails only if it names something that the song doesn't have |
| `2 word lanes`, `2 lines in sight`, `lyric transitions` | Words that you draw are there, whole and readable |
| `3 controls` | Each control changes the picture. The numbers say how much |
| `4 picture` | There is a picture. `emptiest at` names moments worth a look |
| `4 short scores` | It starts and draws without an error with 0.5, 1.5 and 4 seconds of song. What the pictures show isn't tested |
| `5 time` | At 640x360, 95 of 100 pictures keep to `budget_ms`. Larger sizes are for your information |
| `recorded controls` | Pictures with moving sliders don't depend on the ones before them. Warns without `setFrameControls`, or if they take too long |
| `control` | Warns that a small step of a slider changes far more late in the song. See "A control jumps" above |
| `noise` | Random numbers in a shader that may cut straight lines. See "Straight cuts in noise" above |
| `kick and snare gaps`, `bass gaps` | About the song: the analysis missed drums or bass there. See below |
| `lens crossing`, `steady foreground` | Something large rushes past or stays near the camera. A large surface that moves in its place can cause it too. Look at the saved pictures and ignore it if they are fine |
| `picture changes`, `sudden change without a drum`, `hits against the rest`, `standing still in loud music` | How the film moves, for you to judge. A kick that changes the picture no more than other frames do is hard to see |
| `local flashing`, `busy drums` | Places that flash more than three times a second, in the song and with made-up fast drums. It only warns, but take it seriously: flashing can harm people |
| `motion blur` | A frame of several instants that shows two scenes at once |
| `black patch` | A sudden black area, mostly from `NaN` |
| `version` | Which version of your files was tested |

**Gaps:** the instrument should still move there. To correct the song, put a whole track into `song/project.json`, as `"hits": { "snare": [[4.14, 0.9], [5.02, 0.7]] }`. It replaces the detected one.

## If you can't run it

Read the finished files once more with this list:

1. `files` names every file except `instrument.json`, spelled the same, and each `import` and `file()` asks for one of them.
2. `needs` lists each hit track and signal that the code reads, and the spectrum if it does, and `text` is there if you read `score.text`.
3. The numbers you write to each uniform or storage buffer have the order, size and gaps of the WGSL struct. A uniform buffer's size is a multiple of 16.
4. Each binding in the bind group exists in the shader and is used there. Each texture has the `usage` that each pass needs.
5. No name in a shader is a reserved word or defined twice. All number types match: `1.` or `1` for `f32`, `1u` for `u32`, and `f32(i)` to convert.
6. The code works with no hits, no bars, no words and half a second of song.

Then ask the person to open it at https://arvos.dev/make, to choose a song with a voice if you draw words, to press Play, and to tell you what they see and any message under the picture.

## Motion blur

`time` is the middle of the frame. A player that plays live asks for `samples: 1`. A finished video asks for more, and the frame is then their mean:

```js
for (let k = 0; k < samples; k++) {
  const now = time + ((k + 0.5) / samples - 0.5) * shutter * duration;
  // add the picture at `now`, with the weight 1 / samples
}
```

Choose the scene and the place of words once, from `time`, so that a cut stays sharp. An instrument that ignores `samples` still works, without blur.
