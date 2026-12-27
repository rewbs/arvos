# Write a visual instrument (Arvos draft 0.1)

You are writing a small package of code that plays a song as moving pictures. A player gives it the analysed song and a graphics card,
and asks for the picture at any moment. Write every file in full.

## The package

A folder with `instrument.json`, `main.js` and any other `.js`, `.wgsl`, `.json` or `.bin` files. Shaders are WGSL. There is no network, page, clock or
storage, and no `document` or `window`.

```json
{
  "schema": "lactoseq.instrument/1",
  "id": "my_instrument",
  "title": "My Instrument",
  "about": "One sentence: what is seen, and what the music does to it.",
  "files": ["main.js", "picture.wgsl"],
  "budget_ms": { "preview": 16 },
  "needs": { "hits": ["kick", "snare"], "signals": ["loud", "bass", "lead"] },
  "moments": [{ "id": "drop", "label": "The drop", "default_beat": 64, "about": "What happens there." }],
  "controls": [{ "id": "force", "label": "Force", "min": 0, "max": 2, "default": 1, "about": "What it changes in the picture." }]
}
```

`budget_ms` is how long one picture may take on an ordinary graphics card. `needs` lists what the instrument can't do without. A song that lacks it is refused. Files may import each other: `import { x } from "./other.js"`.

## The code

```js
export async function create({ device, format, score, controls, file }) {
  // device: a WebGPU GPUDevice. format: the texture format to draw into, sRGB values, opaque.
  // file("picture.wgsl") gives a text file, file("mesh.bin") an ArrayBuffer.
  return {
    async update({ score, controls }) {},   // the artist changed something. Replace what you kept
    setFrameControls(controls) {},          // every control's value for the next picture
    draw({ time, duration, index, samples, shutter, palette }, { view, width, height }) {},
  };
}
```

`draw` submits all its work before it returns, into `view`, at `width` by `height`. `palette` is three sRGB colours `[[r, g, b], ...]` from 0 to 1, or `undefined`. Use it
only if `instrument.json` has `"palette": true`. When `samples` is above 1, a good instrument averages that many instants
over `shutter * duration` seconds around `time` for motion blur.

## The score

| Call | Gives |
|---|---|
| `score.duration`, `score.bpm`, `score.beatsPerBar` | Numbers |
| `score.beats`, `score.bars` | Times in seconds |
| `score.sections` | `[{ time_sec }, ...]` |
| `score.beatAt(time)`, `score.timeAt(beat)` | From seconds to beats and back |
| `score.hits("kick")` | `[[seconds, strength 0..1], ...]`. Also `snare`, `hat`, `tom`, `lead` |
| `score.signal("loud").at(time)` | A level, 1 close to the song's loudest. Also `bass`, `lead`, `lead_pitch`, `brightness` |
| `score.moment("drop")` | Seconds of a moment you declared |
| `score.text` | With `"text": "draws"` in `instrument.json`: `[{ start, end, text, words: [{ text, start, end }] }]` |

All of it is known for the whole song from the start, the future too.

## Rules a machine checks

1. **The picture depends on `time` alone.** Any moment, in any order, gives the same picture. No counting of frames, no state kept between calls
   of `draw`, no `Math.random` and no feedback from the last picture. What must add up is added up over the score, once, in `create` and `update`.
2. **No time from the song is written into the code.** Take it from hits, bars, sections or a named moment. If the intro gets longer, the same pictures come later.
3. Hits can be moved, added or removed, down to none. Bars and sections may be missing. A song can last half a second. There is always a picture.
4. Every control visibly changes something.
5. Nothing large flashes more than three times a second. Fast drum rolls decide this, not the average bar.
6. One picture takes at most about 10 ms on an ordinary graphics card.
7. Never multiply a running count, or the time, by the present value of a signal: it runs backwards when the signal falls.

## Craft

- Something gathers before a hit, answers on it and settles after it. You know the hit is coming, so begin early.
- Give each voice an act of its own. A viewer should be able to point at what the kick does and at what the melody does.
- Let energy change shape, scale and camera, and not only brightness.
- Go somewhere. The last chorus doesn't look like the first verse.
- Rest when the music does.
- If you draw words, keep each readable for as long as it is sung.
- Choose one strong idea with a material, a light and a place. Avoid the usual rings of bars, particles and tunnels.

## Before you hand it over

Look at pictures from at least ten moments, among them the quietest and the loudest one, and at a few frames in a row around a hit. If you can't see pictures, say so.

## What I want to see

(Write it here.)
