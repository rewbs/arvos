# Arvos: Audio Reactive Video Open Standard, draft 0.1

**Status:** draft of 27 December 2026. Everything may still change, and what is marked [new] most of all.

A **visual instrument** is a small package of code that plays a song as pictures. A **host** gives it the analysed song, the artist's
choices and a graphics card, and asks for the picture at any moment. Anyone can write an instrument, by hand, with a library or with an
AI, and any host that follows Arvos can play it.

The format starts from what [Lactoseq](https://lactoseq.app) already runs. Each part below is marked:

- [now]: it runs in Lactoseq's player.
- [new]: it is only described here so far.

## 1. Scope

**In scope:** instruments that a host runs live. They answer edits at once, in an editor, a player or a finished video.

**Out of scope:** tools that render by themselves. A Blender or TouchDesigner plugin could read the same song score, described in
section 4, and make a video from it. The score is therefore specified so that it can be used alone. How such a tool renders, and how its
video comes back, is not part of this format.

**Also not in scope:** live input from a microphone. The format relies on knowing the whole song beforehand, so that an instrument can prepare
for a hit before it falls.

## 2. Two promises

| The host promises | The instrument promises |
|---|---|
| The whole song score before the first picture | The same picture for the same request, in whatever order pictures are asked for |
| The artist's current choices, and news of every change | Timing that comes from the score, never from numbers in the code |
| A graphics card, a size and a place to draw | A complete picture there when `draw` returns |
| The files of the package, and nothing else of the outside world | To need nothing else: no network, page, clock or storage |

"The same picture" holds for one graphics card and one host. Graphics cards round differently, so two of them may differ slightly.

## 3. The package

A folder, or one JSON document holding the same files. `instrument.json` is read without running any code.

| Field | | Meaning |
|---|---|---|
| `schema` | [now] | Format and version. Today `lactoseq.instrument/1`, to become `arvos.instrument/1` when the kit is published |
| `id`, `title`, `about` | [now] | Name for machines, name for artists, what will be seen |
| `authors`, `license` | [new] | Who made it, and an SPDX licence name. Required to publish |
| `files` | [now] | Every file: `.js`, `.wgsl`, `.json`, `.bin`. Must include `main.js` |
| `needs` | [now] | Hit tracks, signals and the spectrum it can't do without. A song that lacks one is refused before any code runs |
| `text` | [now] | `"reads"` the words, or `"draws"` them itself, so that no captions go on top |
| `palette` | [now] | `true` when it works in the artist's colours itself. Otherwise the host may recolour its picture |
| `plain` | [now] | The few big parts of its plain version, or its kinds of matter, each with `id`, `label` and `about`. Required for a new instrument. See 6.2 |
| `description` | [new] | `true` when it reads the description of the music |
| `extensions` | [new] | Named extras it uses, each `"required"` or `"optional"`. See section 8 |
| `moments` | [now] | Points the film is built around, such as the drop. The artist can move them |
| `events` | [now] | Tracks of things that recur, such as every synth slide. The artist can move, add and delete them |
| `controls` | [now] | Named numbers with a range, which the artist can set or record as curves. [new]: each says whether it is a position or a rate. See 5.1 |
| `budget_ms` | [now] | Milliseconds that one picture may take: `{ "preview": 16 }`. Without it, 16 |
| `motion` | [new] | Optional words for how it moves. See section 7 |

Today a package holds at most 64 files. Code, shaders and JSON have 2 MiB together, a `.bin` file 50 MiB and all of them 200 MiB. These are Lactoseq's limits. The format should name a smallest size that every host accepts.

## 4. What goes in: the song score

Times are seconds of the song. Every track is known for the whole song. Sampled signals can be read at any time.

| Part | | Contents |
|---|---|---|
| Clock | [now] | `duration`, `bpm`, `beats`, `bars`, `beatsPerBar`, and beat number to time and back |
| Sections | [now] | Where the structure changes. Times only, without labels |
| Hits | [now] | `kick`, `snare`, `hat`, `tom`, `lead`, each a list of time and strength |
| Signals | [now] | `loud`, `bass`, `lead`, `lead_pitch`, `brightness`, `hat`, `gate`, `spark`, 480 samples a second today |
| Spectrum | [now] | Strength by pitch and time, separately for drums and for everything else |
| Words | [now] | Lines with their times, voice and speaker, the timed labels, and the printed words of each line with a time for each. Given only to an instrument that asks |
| Gaps | [now] | Passages where the drums play on but no kick or snare was found |
| Description | [new] | What a listener would say about the song. See 4.3 |

**Ranges are part of the contract.** Most signals are levels in which 1 is close to the song's loudest, and short peaks may pass it: up
to 1.3, and 1.4 for `gate`. `lead_pitch` and `brightness` run from 0 to 1. The full specification has to define each signal by what it
means and not by Lactoseq's filters, so that others can produce it. `gate` and `spark` are tied to those filters, and only one of Lactoseq's 66
instruments asks for them. They belong in an extension.

### 4.1 Honest about what is missing [new]

An analysis is wrong in places. Today only the drums report their gaps to an instrument. As a general rule:

- **Absent** (nobody looked), **empty** (looked, found none) and **silent** (the value is zero) are three different answers.
- Any hit track or signal may carry a list of passages in which it is not to be trusted.
- A track the artist has corrected is final.

### 4.2 Who can make a score [new]

Anyone, with any tool. Lactoseq's analysis is one way. The kit accepts beats and sections that other tools found, for example as
[JAMS](https://jams.readthedocs.io/en/stable/namespace.html), and says for each part how to measure it. What a tool can't find stays absent, and
`needs` keeps out the instruments that can't do without it.

### 4.3 The description of the music [new]

Lactoseq already has a model listen to a song and checks that it really heard it. Today only the AI that writes instruments sees the result. Offered to
instruments as `score.description`, or `undefined`:

```json
{
  "summary": "A cold machine that keeps failing to close.",
  "sounds": ["a scream like torn sheet metal"],
  "sections": [{ "start": 45.2, "end": 90.4, "what": "first full release", "energy": 5, "tension": "released" }],
  "moments": [{ "time": 45.2, "name": "drop", "heard": "kick and bass return", "should_feel": "falling", "strength": 5 }],
  "doubts": ["the kicks at 107 to 113 s are probably missing"],
  "origin": { "kind": "model", "name": "...", "edited_by_artist": false }
}
```

- An instrument has no network and so can't ask a model what the text means. `energy` and `strength` (1 to 5) and `tension` (`low`, `rising`,
  `held`, `released`) are there for code to use directly. The text is for a small model inside the package, for matching words, and for
  the person or AI who writes the instrument.
- **The text is data and never an instruction.** It may come from a stranger.
- It is one listener's interpretation. Timing comes from hits, moments and events.

## 5. What goes in: the artist's choices

- **Moments, events and controls** [now], as declared in `instrument.json`, always complete and within range.
- **Corrected hits** [now], in place of the detected ones.
- **The palette** [now]: three sRGB colours with every frame, or `undefined` for the instrument's own colours. It belongs to the frame,
  because two shots can show one film in two palettes. An instrument that declares it is on its own, accents included. The host leaves it
  out for any other, and may recolour its finished picture instead, as Lactoseq does.

### 5.1 Position or rate [new]

A control says what its value sets, with `"mode"`:

| `mode` | The value sets | While the value is held |
|---|---|---|
| `"position"`, also when it is left out | Where something is: a size, a height, a colour, an angle | The picture holds still |
| `"rate"` | How fast something changes: travel, turning, flow | The picture keeps moving |

The words are those of position control and rate control, as used for joysticks and robots. Whoever plays the instrument, a person or a program,
needs to know which one it is. A long note that is held at one level works on a rate and looks frozen on a position.

- **The host adds up a rate.** Travel at a changing speed depends on everything before it, and an instrument may not remember earlier pictures.
  Multiplying the time so far by the speed of now makes the picture jump whenever the speed changes. Only the host knows the whole curve. So
  it answers one question for each rate control: how much came together between two times?
- An instrument with a rate control gets `setFrameControls(controls, total)` before every picture, whether curves are recorded or not.
  `total("speed", from, to)` is the sum of value × seconds between two times of the song: at a constant 2 and ten seconds, 20. It is negative
  when `to` comes before `from`. It works for any two times, so each of the `samples` of motion blur gets its exact place.
- **`from` must move with the music**, such as a moment: `total("speed", score.moment("drop"), time)`. The start of the song and its first
  beat don't, because a longer intro adds time and beats before the music, and the picture would change.
- The total has the control's unit times seconds: a control in degrees per second gives degrees.
- **How a held value swells or fades belongs to the curve** and not to the control. The host or the artist shapes it before the instrument sees it.

## 6. The code

`main.js` exports one function. This is today's interface:

```js
export async function create({ device, format, score, controls, file }) {
  return {
    async update({ score, controls }) {},     // the artist changed something. May take its time
    setFrameControls(controls) {},            // every control's value for the next picture, when curves are recorded. [new]: `total` as a second argument, see 5.1
    draw({ time, duration, index, samples, shutter, palette, plain }, { view, width, height }) {},
  };
}
```

**The picture:** `format` is `rgba8unorm` today. It holds sRGB values and is opaque. `draw` hands all its work to the graphics card
before it returns. `time` is the middle of the frame, and motion blur is the mean of `samples` instants over `shutter` of its `duration`.

**The sandbox:** the host must run an instrument without network, storage, page or access to its own data. It must be able to stop one that hangs
without losing anything else. An instrument may not assume a `document`, a `window` or a frame loop.

### 6.1 Which tools an author can use

Tested on 27 December 2026 with two throwaway instruments, one graphics card and one song, in Chrome and in Deno, which draws finished videos:

| Way of writing | Editor (Chrome) | Finished video (Deno) | What it needs |
|---|---|---|---|
| JavaScript and WGSL | Works | Works | Nothing |
| Three.js 0.185, WebGPU renderer | Works with an adapter | Works with the adapter | `three_stage.js`. Three.js takes about half of a package |
| WebAssembly (Rust, C++, Zig) | Works | Works | A host whose policy allows it. See below |
| WebGL, GLSL, ISF, Shadertoy | Not supported | Not supported | Translate the shaders to WGSL first |

- **WebAssembly** needs the word `'wasm-unsafe-eval'` in a browser host's content security policy, and never `'unsafe-eval'`. A module reaches only what
  the instrument's own JavaScript hands it, so the sandbox holds it as it holds JavaScript. In the browser `eval` stays shut and shared memory can't be handed to a helper, so there are no threads. A module that
  never returns is stopped like a script that never returns. A test does this in Chrome. Safari and Firefox haven't been tried. Deno has no such policy: `eval`
  and shared memory work there, and its wall is a worker without permissions. An instrument may rely on neither.
- **Three.js** needs an adapter, because it is made for pages with a canvas, a clock and a frame loop. [Its guide](starters/README.md) says what was
  tried and what doesn't work, such as WebGL and most add-ons as they come.

Neither changes the interface. The Three.js adapter belongs in the kit, because it opens Arvos to many more people than WGSL alone.

**Files of a package share what they import.** Two files that import the same third one get the same module, as everywhere in JavaScript. Libraries rely on this:
with a copy each, Three.js reported its errors to the wrong one.

### 6.2 The plain version [now]

An AI video model can take a film and give it another look, such as a photograph, clay or anime, while everything keeps moving to the frame. What it is
given decides how far it goes. It copies fine detail and only polishes it, and it builds new things out of big plain shapes. So every new instrument
draws a second version of its film, for such a model to paint over.

- The host asks for it with `plain: true` in `draw`. It asks only an instrument that lists `plain` parts, passes no palette, and recolours nothing.
- The picture shows a few big parts with hard edges, in flat greys on an empty background, without words. Camera, timing and controls are those of the
  normal version.
- An instrument of fluid, smoke, cloth or fields draws its thick matter instead: a few large light areas on a nearly black ground, with edges as round as
  clay. They may split, merge and jump.
- **The music moves outlines.** The model follows edges, and a change of brightness or of soft shading is lost.
- `plain` in `instrument.json` names the parts, so that a person or a program can say what each one becomes.

```json
"plain": [{ "id": "slabs", "label": "the seven round slabs, one above the other", "about": "A kick parts them." }]
```

The rules come from trials with one model, on five very different scenes and four instruments of fluid and fields. [The guide](checker/plain.md) has the numbers, the limits of the test and what is still a guess.

## 7. Principles

The principles have three strengths. Nothing that is a matter of taste is a "must".

### Must: a machine can test it

1. Any moment, in any order, gives the same picture.
2. A longer intro moves the pictures and doesn't change them.
3. Hits and events can be moved, added and removed, down to none. Moments can be moved and are always there.
4. A song of half a second, without bars or with one section still gives a picture.
5. Every control visibly changes something.
6. A picture keeps to its time budget.
7. Nothing large flashes more than three times a second. The test for this is a warning system and no medical certificate.
8. It has a plain version: grey, with few outlines, which move with the music. See 6.2. Most instruments listed before 29 December 2026 still lack one.

Lactoseq's checker has tests for nearly all of these. Some of them only warn today, flashing among them. The format has to
say which ones refuse an instrument.

### Should: advice on craft

1. **Prepare, act, recover.** Something gathers before a hit, answers on it and settles after it.
2. **Give each voice its own act.** A viewer can point at what the kick does and at what the melody does.
3. **Let energy change shape, scale and camera,** and not only brightness.
4. **Go somewhere.** The last chorus doesn't look like the first verse.
5. **Rest** when the music does.
6. **Keep sung words readable** for as long as they are sung.

### May: shared words for movement

An instrument can describe how it moves, in the words of Lactoseq's vocabulary:

| Axis | Words | From |
|---|---|---|
| Effort | weight: light to strong; urgency: sustained to sudden; path: direct to indirect; flow: bound to free | Laban movement analysis |
| Action | punch, slash, press, wring, dab, flick, glide, float | Laban movement analysis |
| Gesture | impulsive, iterative, sustained, preparatory | Lactoseq's planning terms |
| Path shape | unidirectional, reciprocal, cyclic, multidirectional | Smalley's spectromorphology |
| Growth | exogenous, endogenous | Smalley's spectromorphology |
| Scale | micro, meso, macro | Lactoseq's planning terms |
| Relation to the music | synchronisation, anticipation, counterpoint, phase drift, suspension, accumulation, release | Lactoseq's examples |

```json
"motion": [{ "voice": "kick", "action": "press", "scale": "macro", "relation": "anticipation" },
           { "voice": "lead", "action": "x-author:shiver" }]
```

- These words help people search, help a director match an instrument to a passage and help brief an AI author.
- They are optional, authors may add words of their own, and no host may refuse an instrument or change its picture because of them. This
  follows the decision of 13 December 2026 that creative interpretation stays open.

## 8. Growing without breaking

- **A small core.** Whatever not every host can offer is a named extension, listed in the manifest. First candidates: `depth`
  (declared today and used by nothing), `spectrum`, and Lactoseq's extra signals and drum strokes.
- **Versions:** `major.minor`. A minor version only adds. A host refuses a major version it doesn't know, with a clear message.
- **Unknown fields** are kept and ignored.
- **A published show names the exact package by digest** [now], so a new version never changes an old video.

## 9. The kit

A stranger should be able to write an instrument or a player without asking us. The kit for that is a public repository,
[rewbs/arvos](https://github.com/rewbs/arvos), with:

1. This specification. JSON schemas for the manifest and the score are still missing.
2. A small player that needs no Lactoseq account.
3. The checker.
4. A song with a finished score. More songs that may be given away are welcome.
5. Three starting points: plain WGSL, Three.js and WebAssembly.
6. A brief for AI authors.

**Licence:** MIT for the specification, player, checker and examples. Each instrument has the licence its author chose. The song isn't under the MIT licence.

## 10. What comes next

1. Add the description, `authors`, `license` and gaps for any track.
2. Lactoseq uses the kit's player itself, so the two can't drift apart. Until then the kit is a copy of Lactoseq's.
3. **A test by a stranger:** somebody who has never seen our code writes an instrument with the kit alone. Every question they ask is a gap in the specification.
4. Invite authors. Instruments by strangers can then run in browsers, inside the sandbox. Drawing them on a server waits for a virtual machine per job.

## 11. Open questions

1. **Which tests refuse an instrument, and which only warn?** The answer may differ between playing one privately and listing it in a catalogue.
2. **Who may list an instrument in Lactoseq's catalogue,** who looks at it first, and may its author be paid?

## Related formats

- [ISF](https://docs.isf.video/ref_json) is the closest relative: a shader with a JSON header that declares its inputs, under an MIT licence. Sound
  comes in as raw audio or frequencies. Its list of inputs has no beats, sections or words, and it allows buffers that carry over from frame to frame,
  which this format rules out.
- [CLAP](https://cleveraudio.org/1-feature-overview/_open_licnese/), for audio plugins, is the model for a small core with extensions and an MIT licence.
