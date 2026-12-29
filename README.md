# Arvos

**Audio Reactive Video Open Standard, draft 0.1.** A format for *visual instruments*: small programs that play a song as pictures, and know every beat,
drum, note, word and section before it is heard.

**[See it at arvos.dev](https://arvos.dev)**

This is a draft, and everything may still change.

## What is here

| | |
|---|---|
| [SPEC.md](SPEC.md) | The draft |
| [BRIEF.md](BRIEF.md) | The same for an AI author, in two pages. An AI that can open web pages needs only <https://arvos.dev/llms.txt> |
| [REFERENCE.md](REFERENCE.md) | Every field and call in detail, and what often fails the checks |
| [starters/](starters) | One small instrument in WGSL, one in Three.js and one in Rust |
| [instruments/](instruments) | The player: `host.js`, `score.js`, `frame.html` and what they need |
| [checker/](checker) | Draws an instrument's pictures and tests its promises |

## Play a starter

You need [Node.js](https://nodejs.org) 22 or later and a current Chrome or Edge. Pictures and videos from the command line also need [FFmpeg](https://ffmpeg.org).

```sh
node get_song.mjs                      # a song with its finished score, 26 MB. The name of another one may follow: root_lift_the_road
node checker/serve.mjs song --port 5190
```

Then open <http://localhost:5190/play.html?instrument=ring_wgsl>. Copy `starters/ring_wgsl` to `starters/my_own`, change the `id` in its `instrument.json` to `my_own`, and open
`?instrument=my_own`. Reload the page after each change.

## Check it

```sh
node checker/dry_run.mjs song --library starters --instrument my_own    # seconds, finds mistakes in the JavaScript
node times.mjs                                                          # moments worth a picture
node checker/render.mjs song pictures --library starters --instrument my_own --times 12,34,80
node checker/plain.mjs song --library starters --instrument my_own --out plain.png    # the plain version, for an AI video model
node checker/check.mjs song --library starters --instrument my_own
```

**`dry_run.mjs` is not a sandbox.** It runs the instrument with all your rights, so use it for code that you trust. The other commands keep it shut in.

`render.mjs` downloads [Deno](https://deno.com) once and checks its digest. [checker/checking.md](checker/checking.md) explains what the lines of the checker mean.

## Use the player

[play.html](play.html) is a whole player in about forty lines. An instrument runs in a sandbox without network, storage or page.
If it hangs or breaks, the player takes it away and tells you why.

## Help

[CONTRIBUTING.md](CONTRIBUTING.md) lists the open questions. The most useful report is where you got stuck.

## Licence

[MIT](LICENSE), except for these: the fonts in `instruments/fonts` have the licences that lie beside them, and Three.js in `starters/ring_three` is MIT too, by
its own authors. The songs that `get_song.mjs` fetches are here to try instruments with, and aren't under the MIT licence. They are
by rewbs, made with Suno.

The player and checker are copies of those in [Lactoseq](https://lactoseq.app), where the format comes from. Some names in the code, such as
`lactoseq.instrument/1`, still say so. They will change once, together, with the first numbered version.
