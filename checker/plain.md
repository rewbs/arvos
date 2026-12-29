# The plain version of an instrument

An AI video model can turn an instrument's film into one that looks photographed, or like clay, paint or anime, and keep every movement to
the frame. What it is given decides how far it goes. From a finished, detailed picture it changes little: it copies fine detail and only
polishes it. From a few big plain shapes it builds a new world and still moves everything as the shapes move.

So every new instrument draws a second version of its film, made to be painted over. It is never shown to anybody by itself.

## What it has to be

- **Big shapes with hard edges**, in flat greys on an empty background. No glow, haze, grain, texture, pattern, particles or words, and
  nothing thin or small. Simple shading that shows the form is fine.
- **The music moves outlines.** The model follows edges. A change of brightness, or of soft shading inside a shape, is lost on the way. So a kick
  moves, turns or resizes a big shape. Flashes and glow can be laid over the finished film afterwards.
- **The same film otherwise**: the same camera, timing, moments, events and controls. A place or size may be simpler or stronger than in the normal version.
- **One to eight kinds of part, with names.** `"plain"` in `instrument.json` lists them, so that whoever writes the wish for the model, a person or a program, can say what each one
  becomes: "the seven round slabs are weathered whale bones". Name what one sees, with number and shape. The list counts kinds: a hundred drops are one entry.
- **It leaves nothing behind.** Normal and plain pictures can be asked for in turn.

Two pieces of advice that have not been measured: give parts that look alike greys of their own, because the model sometimes swaps two of them, and keep
the background clearly lighter or darker than all of them.

## Fluid, ink, smoke, cloth and fields

These have no objects to count, so think of matter and ground:

- Draw the thick matter as **a few large light areas on a nearly black, empty ground**. Leave out everything thin, and blur a field before you cut it in two.
- **Make every edge between matter and ground as round as clay.** This decides whether the model follows: the same veils were ignored when they were almost flat.
  [`clay.js`](clay/clay.js) does it for you. Copy it into the instrument's folder as it is, list it in `files`, and draw the flat picture into the view it gives you. Its first lines show how.
- A second kind of matter may lie on the first one in a grey of its own. Two or three greys are enough.
- The areas may split, merge, jump and be replaced as a whole on a hit. A large area that only trembles is held still.

`gone_off`, `three_against_two`, `unmixed_feelings` and `plughole` are done this way.

## Drawing and testing it

```sh
node checker/render.mjs <song folder> plain.mp4 --instrument <id> --plain
node checker/plain.mjs <song folder> --instrument <id> --out plain.png
```

Both take `--library <folder>`. The second one takes about ten seconds, needs no browser, and saves some moments with the normal version above the plain one. It ends with 0
when all is well, 1 when something is wrong, and 2 when it could not tell. The lines that start with `FAIL` say what:

| `reasons` | What was found |
|---|---|
| `coloured` | More than 0.5 % of a picture is not grey |
| `detailed` | In the middle one of all pictures, more than 15 % of the pixels are outlines. Aim for less than 9 %: between the two, some pictures are copied as they are |
| `stiff` | The music moves less than 10 % of the outlines, in the quarter of the pictures where it moves most. The song is drawn again without hits and with level signals to find out, and only moments count where that changes the normal picture. An instrument whose normal picture never changes is let through |
| `empty` | More than a quarter of the pictures are dark or empty where the normal ones are not |
| `words` | The plain picture changes when the song's words are taken away |
| `order` | A plain picture looks different after a normal one than in a film that is plain throughout, or a normal picture looks different after a plain one |

It can't tell whether the parts are well chosen, or whether their names fit. Look at the saved picture: could a stranger point at each part of the list?

## Asking the model

The model gets the plain film, a sentence or two, and one still picture that shows the look. What helped in the trials:

- **Paint the still over the first frame of the clip.** Stills made from a frame in the middle came back as films that hardly moved.
- **Begin the clip where matter and ground are both large.** Otherwise the picture model takes one for the other.
- **Compare the still with the frame before paying for the film.** Its outlines have to lie where those of the frame lie.
- **Ask for a material that can move as the shapes do.** A field that is replaced several times a second froze twice as a landscape of clay, and was followed as liquid metal.
- Name a material and no animal, unless you want one. "Squid flesh" and "living skin" became creatures in front of the shapes.

## Where the rules come from

Measured on 29 and 30 December 2026 with the model LTX-2.5 (layout to render), one still picture as a guide to the look, and clips of five to six seconds. Two were 16 seconds long, the most that the model takes.

**Shapes.**

- Three scenes were given to the model at several levels of detail. The detailed ones came back almost as they were. The plain ones came back as something new, with the
  hits in place.
- Five very different scenes then got a plain version: falling blocks, turning rings, a swarm, a cloth, and floating slabs. In all five the edges of the new film
  fitted those of the input best at exactly the same frame, also at the twenty biggest jumps of each. The movement of the cloth was only soft shading, and the
  model ignored it.
- A filter over the finished picture was tried too. Blurring and flattening took the beat away together with the detail.

**Fluid matter.** Four instruments: a field, curdled veils, ink, and a pool of paint. The first number says how much stronger the edges of the new film are along the outlines of
the input at the same frame than in the whole picture. At 1 it does not follow. The second one is the share of frames that fit the input best at the same frame, or one beside it.
The veils, ink and pool were compared on the same clip. The two halves of the field's row are different clips, so they say nothing about roundness.

| Input | Drawn flat, or nearly | Round as clay |
|---|---|---|
| Veils | 1.04 and 1.09, 22 to 29 % | 2.47, 2.50 and 2.85, 84 to 85 % |
| Ink | 3.36, 98 % | 3.60 and 3.69, 90 to 98 % |
| Pool | 1.74 | 2.13 and 3.11 |
| Field, as a landscape of clay | 1.31 and 1.58, 57 to 85 % | 1.06 and 1.06, 19 to 22 % |
| Field, as liquid metal | | 1.68, 84 % |
| Ink, 16 seconds | | 3.54, 98 % |
| Field, as liquid metal, 16 seconds | | 1.80, 84 % |

Right after a whole picture is replaced, the new film is smeared for a few frames.

**Outlines** cover 2.3 to 6.1 % of the picture in the six inputs with shapes that worked, 2.5 to 14.9 % in the four with fluid matter, and 9.8 to 45.6 % in six of the seven detailed
ones. The seventh had 5.1 % and long, very detailed stretches. So the limit only stops what is surely too much.

Few clips and one model: expect the limits to move.
