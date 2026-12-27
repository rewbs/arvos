# Checking an instrument: more tools

The promises that `check.mjs` tests are in section 7 of [the draft](../SPEC.md). Its first lines say what each test does.

## The JavaScript alone

```
node checker/dry_run.mjs <song folder> [--instrument <id>] [--library <folder>]
```

It takes seconds and needs neither a browser nor a graphics card, so run it before `check.mjs`. It reads `instrument.json` and joins the
modules by the sandbox's own rules: every import is a listed file, written `"./name.js"`, and **modules must not import each other in a
circle**. Then it calls `create`, and `draw` at 400 moments of the song, with a stand-in that takes every call to the graphics card and
draws nothing. It does so again with a longer intro, and with scores unlike the one you work on: cut to 0.5, 1.5 and 4 seconds, without
hits, without sections and bars and, for an instrument that uses words, with five voices at once and with a line of 300 words.

- `FAIL` names the file, line, moment and odd score of an error, or the buffer and the byte of a write that the graphics card would refuse,
  such as one past the buffer's end. The command then exits with 1.
- `note` fails nothing. It lists the numbers that [a longer intro moves](#what-a-longer-intro-moves), and the buffers that may be given a
  NaN or an infinity. Whole numbers written as bare bytes can look like one.
- One step, such as `create` or one picture, may take 30 seconds, or `--limit`, and the whole run ten times that. After that it is stopped and
  reported as `hung` or `too_slow`.
- `--moments` draws fewer or more moments. `--shaders <folder>` saves every shader module as the instrument makes it, ready for the check below.

**It cannot find** mistakes in shaders, wrong bind groups, vertex layouts or formats, or anything about the picture, and not whether letters
can be read: every piece of text is a solid block here. Only `check.mjs` sees those. Of the buffers it tests only the size and the
place of writes, copies and clears. An error in a timer is noticed up to a second after the last picture, and named with what ran then.

**It is not a sandbox.** The instrument runs with all your rights and can read files and use the network. Use it for your own code only.

## Editing while a check runs

The check reads the instrument once, at the start, and gives every sandbox that copy, so you can go on editing. The report ends with the
start of the copy's digest, the whole of it is `package.digest` in the JSON, and publishing the same files gives the same one. If files changed on disk
since, a `note` names them. It changes no verdict: run the check again for the new version. Only a save in the very moment of
reading, a fraction of a second, can still mix two versions, and then that note appears too. Lactoseq's own files, such as `score.js`, are not in the copy.

## Dark frames and drum hits

Every black patch comes with the hits from two frames before it to two frames after it, or `hits: none`. It fails the check, unless the music
explains it: a kick, snare, hat or tom falls in the last two frames up to the first dark one, and a later one after that frame and in the last two
frames up to the first lit one. Then it is a `WARN`. Every pixel is followed by itself, so two dark places do not share their hits, and the frame
fails when the pixels without such hits cover 5 % of the picture or more. A `lead` hit is listed and explains nothing, two hits struck together
count as one, and a dark run cut off by the edge of the frames looked at is not excused. In the JSON, `reason` says for each frame what was missing.

The pictures are read with 8 bits, where a `NaN` is simply black. So a shader that breaks only between two hits gets the same warning: look at the frame.

## Noise that can cut straight lines

`check.mjs` reads the shaders, also those inside `.js` files, and prints a `note` for every function that makes random numbers from fractions and
is called for the next corner of a cell, such as `hash(i + vec2f(1., 0.))`. Two cells can round the corner they share differently, and such a function turns that into two unrelated numbers.
Count the corners in whole numbers instead, `let c = vec2i(floor(p))` and then `hash(vec2f(c + vec2i(1, 0)))`, or better, make the random numbers from whole
numbers too. The note changes no result. In the JSON it is `noise_cuts`, with the file and line of each function and of the call. It knows the usual way
to write noise only: corners counted in a loop, or put into a `let` first, are not found.

## What the loudness moves

**A film on a clock passes the test with a longer intro**, even if its biggest moves are the same in a quiet passage as in a loud one and only its
colours follow the music. To see what the loudness moves, add `--vary loud`, or another signal from `needs.signals`. The check then
also draws the song with every sample of that signal at 0.1 and again at 0.9, all else the same, and saves one sheet to
`.check-lens` in the song folder, or to `--lens-out`: six times, the quiet picture above the loud one. It never fails for what they
show, because following only with colour can be meant. It says nothing about an instrument that measures a signal against the song's
own quietest and loudest parts, for which both songs are equally flat, nor about loudness read from the hits or the spectrum.

## What a longer intro moves

`dry_run.mjs`, [above](#the-javascript-alone), draws every moment of the song twice, as it is and with a longer intro, and compares what is
written to buffers. It lists the numbers that change most, with buffer, place and time, and says when one is off by just the longer intro:
that is a time taken from the start of the file. Give your buffers a `label`, as it otherwise names them by the line that makes them.

It is a list and not a verdict. Many films that pass `check.mjs` have such numbers, because they don't show in the picture: a random
seed, a phase that goes round, a hit that falls into the frame before. Only `check.mjs` compares the pictures. Read the list when it says that a
longer intro changes them. Numbers in textures and in the shaders themselves are not compared.

## Whether a change made it slower

Add `--only time --against <folder>` with the library folder of an earlier version, such as a
`git worktree` of the last commit. It draws both in turn and prints how much longer this one takes, which a busy card hardly changes.

## Whether a change made it flash more

Add `--only scan --against <folder>`, also with `--from` and `--to`. It scans the earlier version at the same times and ends with a line that
names where this one flashes more, the largest increase first, with both values, the loudness and the hits:

```
note  against: more flashing than in the other version at 1 place(s) — 179.5-181.0 s (nothing over 3 flashes/s, at most 2.0 -> 15.0% of frame, 5.0 flashes/s; loud 0.18, louder than 6% of the song; hits: hat 9)
```

Places that flash less are only counted. An increase counts from 2 % of the frame, or from 2 flashes a second where both versions are over the limit.
More flashing can be what you want, so it changes no verdict. When the earlier version fails or the time runs out, the line begins with `WARN`
and says which seconds were compared. The made-up drums are not compared.

## Close-ups and loudness

A brief close-up comes with how loud the song is there, and with the hits from 0.15 s before it to 0.15 s after it. The one in the quietest
music comes first, because there a shape that rushes past the lens is seldom meant. Of the eight pictures, four go to the largest close-ups and
four to the quietest. A song without the signal `loud` lists them in its own order, and the pictures go to the largest.

## Standing still in loud music

An instrument that is meant to travel can stop just when the music is loudest, and stills do not show it. So the scan asks, where the song is louder
than half of itself, how much of the picture is unchanged after 0.1 s: in the 0.3 s after a kick or a snare, and just before the next one. It names
the drum after which the picture, or a third of it, is clearly stiller, and the longest places:

```
note  standing still in loud music: the lower third stops after 12 of 16 snares (62% of its edges unchanged just after one, 39% just before the next); longest: 70.75-71.25 s (91% unchanged, 0.00 s after the snare)
```

Only pixels near an edge count, as the inside of a flat shape cannot show that it moves. A picture that is as still before a drum as after it gets
no such line, so **the check cannot find a stop that has nothing to do with a kick or a snare**. Standing still can be what you want: this
changes no verdict. A song without the signal `loud`, or with drums less than 0.45 s apart only, is not tested, nor is a picture with hardly an edge.
The line then says so.

## The sandbox without a browser

Without a browser the instrument's worker runs in Deno, with every permission taken away: it can't read files or variables of the
computer, reach the network or start programs. That is one wall fewer than in a browser, whose worker also sits in a process that
the computer itself shuts in. So it is fit for our own instruments, and not yet for code that strangers can influence.
