# The plain version of an instrument

An AI video model can turn an instrument's film into one that looks photographed, or like clay, paint or anime, and keep every movement to
the frame. What it is given decides how far it goes. From a finished, detailed picture it changes little: it copies fine detail and only
polishes it. From a few big plain shapes it builds a new world and still moves everything as the shapes move.

So every new instrument draws a second version of its film, made to be painted over. It is never shown to anybody by itself.

## What it has to be

- **Few big shapes with hard edges**, in flat greys on an empty background. One to eight kinds of part. No glow, haze, grain, texture, pattern,
  particles or words, and nothing thin or small. Simple shading that shows the form is fine.
- **The music moves outlines.** The model follows edges. A change of brightness, or of soft shading inside a shape, is lost on the way. So a kick
  moves, turns or resizes a big shape. Flashes and glow can be laid over the finished film afterwards.
- **The same film otherwise**: the same camera, timing, moments, events and controls. A place or size may be simpler or stronger than in the normal version.
- **Parts with names.** `"plain"` in `instrument.json` lists them, so that whoever writes the wish for the model, a person or a program, can say what each one
  becomes: "the seven round slabs are weathered whale bones". Name what one sees, with number and shape.
- **It leaves nothing behind.** Normal and plain pictures can be asked for in turn.

Two pieces of advice that have not been measured: give parts that look alike greys of their own, because the model sometimes swaps two of them, and keep
the background clearly lighter or darker than all of them.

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
| `detailed` | In the middle one of all pictures, more than 9 % of the pixels are outlines |
| `stiff` | The music moves less than 10 % of the outlines, in the quarter of the pictures where it moves most. The song is drawn again without hits and with level signals to find out, and only moments count where that changes the normal picture. An instrument whose normal picture never changes is let through |
| `empty` | More than a quarter of the pictures are dark or empty where the normal ones are not |
| `words` | The plain picture changes when the song's words are taken away |
| `order` | A plain picture looks different after a normal one than in a film that is plain throughout, or a normal picture looks different after a plain one |

It can't tell whether the parts are well chosen, or whether their names fit. Look at the saved picture: could a stranger point at each part of the list?

## Where the rules come from

Measured on 29 December 2026 with the model LTX-2.5 (layout to render), one still picture as a guide to the look, and clips of about six seconds.

- Three scenes were given to the model at several levels of detail. The detailed ones came back almost as they were. The plain ones came back as something new, with the
  hits in place.
- Five very different scenes then got a plain version: falling blocks, turning rings, a swarm, a cloth, and floating slabs. In all five the edges of the new film
  fitted those of the input best at exactly the same frame, also at the twenty biggest jumps of each. The movement of the cloth was only soft shading, and the
  model ignored it.
- Outlines cover 2.3 to 6.1 % of the picture in the six inputs that worked, and 9.8 to 45.6 % in six of the seven detailed ones. The seventh had 5.1 % and long, very detailed stretches.
- A filter over the finished picture was tried too. Blurring and flattening took the beat away together with the detail.

Few clips and one model: expect the limits to move.
