---
name: pve
description: Make a code-rendered music video for a finished Lyric-Sync song with pve. Use to block out the edit, write scenes, check them, look at real frames, measure their cost and resolve director notes.
---

# pve: make a music video with code

pve renders a music video from code. The song comes timed from Lyric-Sync. You write the edit (`video/video.json`) and the scenes (`video/scenes/*.ts`). The CLI checks your work and shows real frames from the engine.

Run every command from the repository root as `bun run pve <command> -p <id>`. `<id>` is the folder name in `projects/`. `bun run pve help` lists the commands.

## Files

| File | You |
|---|---|
| `projects/<id>/user_input/`, `generated/` | Read only. Lyric-Sync owns the song: mix, beats, lyrics, sections, features. |
| `video/video.json` | Write. The edit: markers and clips. |
| `video/scenes/<name>.ts` | Write. One scene class per file. Helper files: `<name>-*.ts` or `_*.ts`. |
| `video/assets/` | Write. Textures, data, `palette.json`, fonts. |
| `video/treatment.md` | Read. The idea of the video from the human. |
| `video/notes.json` | Read. Write only with `pve notes resolve`. |
| `packages/` | Do not edit. Report what you need from the engine. |

## The loop

Do the steps in this order. The cheapest evidence comes first.

1. Read the brief: `pve outline` and `video/treatment.md`. The outline prints clips, markers, sections, lyric lines and open notes with times and `bar.beat`. `pve outline <clip>` prints only that clip and the lyric lines inside it.
2. Block out the edit. Write clips with a `brief` and no `scene`. Each clip without a scene renders a storyboard card. Run `pve check`.
3. Make a scene: `pve scene new <name>`. Set `"scene": "<name>"` on the clip. The template renders as it is.
4. Check: `pve check`. It takes under a second. Fix every error before you render. It does not compile GLSL and does not type-check. `pve check --watch` runs it again after each change in `video/` or `user_input/` until you stop it.
5. Look and probe: `pve look <clip>` for a contact sheet. `pve still <time...>` for full-size frames. `pve look cuts` for both sides of every cut. When scenes mark what they draw (`mark(name, x, y, w, h, c?)` from `@pve/engine/marks`, e.g. `syl:<text>`, `word:<text>`, `first-i`), use `pve probe <from..to> -t <name>` to track an object box and save a zoomed crop strip, and `pve probe --lyrics <clip...>` to verify every sung syllable is on screen. For motion, read numbers, not stills: `pve probe <from..to> --cams --jumps` lists the frames where the camera of the picture jumps (place, turn, roll, lens, a switch of camera), and `--metrics` lists the values that scenes report with `metric(name, ...v)`. To see the shape of a move (easing, overshoot, a stop, a pop), run `pve motion <from..to>`: it lists the things that move (cameras, marks, metrics). Then run `pve motion <from..to> --of <thing>` and read the PNG: one panel per channel with the value, its rate per second, the bars and the jumps. A shader that does not compile or a scene that throws makes `look`, `still` and `probe` fail with the browser error.
6. Measure: `pve bench <clip>` (GPU timer). For Canvas2D or real-time playback: `pve perf <clip>` (`--from/--to <expr>`, `--frames`, `--slow <ms>`, `--profile`). Keep the median scene cost under 16.7 ms. When the studio plays slower than `pve perf` says, run `pve live <time...>` (`--trace --paint --ops`): it profiles the studio page itself, where Chrome's GPU process (Canvas2D and DOM raster) and page repaints can be the limit.
7. Gate before you report a scene done: `pve gate`. It runs the type-check of each project, `pve check`, `bun test` and (when the work tree changes the engine or `pdoom_original`) the golden stills, at the same time. It stops at the first failure and prints its first lines (about 20 s in all). `--keep-going` runs every step. `--skip typecheck:app` leaves one step out. `bun run typecheck` alone is still there.
8. Read notes: `pve notes`. Fix each note, then run `pve notes resolve <id>`.
9. Render a range only when motion must be judged: `pve render --from @a --to @b`. The human starts the final render.

## Sweeps, boards and commits

- A range of stills: `pve still 38.68..40.3 --step 0.1` (one PNG per step, at most 240). Both ends can be expressions.
- A transition: `pve still --transition <id> --count 6` gives 6 stills from the start to the last frame of an Over transition. `pve look --transition <id> --n 8` puts them on one sheet.
- Boards: `pve look 38.68..40.3 --n 6 --cols 3` (a range on one sheet, or `--step`), `pve look clips` (one tile per clip, `--n` for more). Each tile has its time, clip and `bar.beat`.
- Exploration boards: `pve board video/scenes/<file>.ts` renders a scene file that `video.json` does not name (a type specimen, a layout sketch, a contact board of candidates) as one PNG in `out/boards/`. `--at s` sets the time into the scene. For candidates that the human picks from, make the scene show another candidate at each time and run `--at 0.05,0.15,0.25 --sheet <out.png> --cols 3`: it makes one labeled contact sheet. Delete the file when the exploration ends.
- Models: put the models of a place in a module with a `PropTable` (`@pve/engine/props`: each entry builds one model) and default-export `propBoard(table)`. The scene builds from the same table. `pve props video/scenes/<file>.ts [model...]` then shows each model alone from five views with its size and triangles. Check a new or changed model there before you judge it in a shot (a silhouette that reads wrong, a part too small to see).
- Figures: a 2D figure rig gets a board module (`rigBoard` from `@pve/engine/rig`, default `video/scenes/rig.ts`) and the scenes call `rigCapture` where they draw it. Then `pve rig show <pose[@t]...>` shows the bones and joints over the figure, `pve rig sweep <pose> key=a..b` or `key=a|b|c` shows one setting over its values, `pve rig matrix <pose...> --turns 8 --renderers 2d,gpu` shows poses x renderers x turns on one sheet with the faults ringed, `--focus head` (or other joints) zooms the tiles on a part to design it outside the video, `--debug side|layer|part` tints the draw pieces by their tags, `pve rig film --range a..b` shows the figure frame by frame as the scenes draw it (onion bones, faults ringed), `pve rig check <pose>` and `pve rig check --range a..b` list rig faults (reach, bone length, hand in the body, sunk sole, joint jump, sliding sole, layer flicker) as numbers, `pve rig cost <pose>` splits the draw time into JS, raster and parts, and `pve rig regress` compares the figure's regression frames with its approved PNGs (`--approve` after a wanted change). Read the faults, then the film, before you judge motion in stills. A new character is a `figure({ proportions, style, parts })` of `@pve/engine/figure/character`. The engine mannequin (`figure/mannequin`) is the example.
- Figure or scene: `pve still <times> --figures --precision float --sheet <out.png>` renders the figures alone, clean, on a transparent ground, at their place and size in the video (a figure renderer calls `recordFigure`, see docs/ENGINE.md "The figure pass"). Compare two runs with `pve diff --figures a.figures.png b.figures.png`: a difference there is on a figure, a difference only in the normal stills is on the scene.
- Time and lyric questions: `pve at "bar:129+2b"`, `pve at "bar 38..42" --syl` (syllables, words, glyphs and phrases with times) and `pve at "<text>"` answer them. Do not write a script for this.
- Frames: every command that takes a time takes a frame too: `f433` or `frame:433` (0-based, at the fps of the video). Paste the frame of a note as it is: `pve still f2675`.
- Review notes: `pve still --note e866` (a note file id, note ids or globs) renders a still per note and one sheet with a tile per note, cropped to the area the human drew (`--pad` px around it) and outlined in red. Do not re-type the time and the area of a note.
- Edit loop: `pve job still <times> --sheet <out.png> --watch` renders the stills again each time a scene, engine or app file changes. Read the sheet after each edit. Stop the job when you are done (`pve job list` names it, `taskkill /PID <pid> /T /F`).
- Before and after: copy `out/stills` aside, edit, then `pve still <times> --before <copy>`: each still gets a diff line and a `.diff.png` (the difference in red). `pve diff <folderA> <folderB>` compares two folders of PNGs by file name (`--sheet` shows the boxes that differ).
- Page diagnostics: `pve still|probe ... --console` prints the `console.log` lines of the page with the time of the frame. Do not turn them into `console.warn`.
- Reference videos: `pve frames <video.mp4> --every 2` makes a contact sheet of any video file with ffmpeg (time in each tile). Do not write frame-sampling scripts.
- Flash parity: `pve swf parity a,b,c -p <id> --against <folder>` runs several movies and compares each with an earlier record (`<folder>/<movie>-gpu.jsonl`): it prints the ticks that changed, got worse or got wrong, and exits 1 on a regression. A `--ticks` run writes `<movie>-gpu.ticks.jsonl` and never replaces the record of a whole run. The masks of a movie live in `video/swf/<movie>.parity.json`. `pve swf probe <time> --at x,y --shapes` names the objects under a point, top first, with the contours and fills of each shape.
- Old output: `pve clean -p <id> --dry` lists the size of the stills, sheets, probe strips, render frames and job logs. Without `--dry` it moves them to the Recycle Bin (`--older 7d`, `--kinds`, `--all-projects`). Never delete them with `rm`.
- Join the segments of a render into one MP4: `pve render --name <name> --encode-only`. It names the first missing segment. Add `--format webm` for a WebM.
- Continue a stopped render: `pve render --resume --name <name>`. It keeps the frames and settings of that job. To change them, start a new render with another name.
- Commit: `pve commit -p <id> -m "<summary>"` runs the gate, then commits `projects/<id>/` and the `--paths` (comma-separated) and nothing else. The message gets a `Ran:` list of the steps that passed. Run it only when the human asks for a commit. Another agent works in the same project: `--files <your paths>` commits only those, `--exclude <paths>` leaves some out, `--patch <file.diff>` commits only your hunks. Work outside a project (engine, app, CLI, docs): `pve commit --no-project --paths <a>,<b> -m ...`. Check with `--dry` first. Never commit with raw git.
- Determinism after an edit: `pve determinism -p <id> --changed` checks only the clips that the changes of the work tree can touch (`--clips a,b` names them). `pve gate --determinism` adds it as a step.
- Publish a video on the web player: `pve publish -p <id> --upload --pr` runs the site data, the gate, uploads the MP3 and checks the release copy against `site/manifest.json`, then opens a pull request from one squash commit on `release/<id>`. Without `--push` or `--pr` it pushes nothing. It never pushes the working branch.
- Docs: `pve doc lint` checks the changed markdown files (dollar signs, LaTeX, curly quotes, semicolons, machine paths). `pve doc dossier -p <id>` writes the evidence for a making-of paper as small files in `.scratch/<id>/making-of/`.

## video.json

```json
{ "v": 2, "title": "Song", "fps": 60, "size": [1920, 1080],
  "markers": { "drop": { "at": "lyric:fall down@beat<=" } },
  "clips": [
    { "id": "intro", "at": 0, "brief": "Black. One line draws in." },
    { "id": "drop", "at": "@drop", "scene": "drop", "params": { "hue": 2 }, "xfade": 0.25 }
  ],
  "transitions": [
    { "id": "glass", "scene": "over_glass", "at": "clip:drop.start", "pre": 0.2, "post": 1.2 }
  ] }
```

- Clips form one ordered track. A clip ends at the `at` of the next clip, or at `to` when you set it.
- `params` go to the scene unchanged (`this.ctx.params`). One scene can serve several clips.
- `xfade` is the seconds of crossfade into the next clip. Most cuts are hard cuts on a beat.
- `transitions` (optional): "Over" transitions, decoupled from both clips. Each runs from `at - pre` to `at + post` and is drawn after the clips, on top of them. Its scene gets the composited clips as `f.under` and must draw them where it draws nothing (`f.p` runs 0..1 over its span, and `this.ctx.params.at` is the resolved `at`). An id must not be a clip id. `pve outline` lists them, and the studio shows them on the OVER lane.
- `overlay` (optional) names a scene file that draws over every clip.

## Time expressions

Use expressions, not seconds. Then a cut follows the song when the human re-times it.

| Target | Means |
|---|---|
| `12.5` | Seconds. |
| `@name` | A marker. |
| `clip:id.start`, `clip:id.end` | A clip edge. |
| `bar:12` | The 12th downbeat (1-based). |
| `beat:40` | Beat 40 (0-based). |
| `section:Chorus 1`, `section:Chorus 1.end` | A section edge. |
| `lyric:text`, `word:text`, `syl:text` | A line that contains the text, a word or a syllable that equals it. Add `.end` for the end. Add `#n` (0-based) when it matches more than once. |
| `end` | The end of the song. |

After the target: `@beat<=` snaps to the beat at or before it (20 ms tolerance), `@beat~` to the nearest beat, `@downbeat<=` and `@downbeat~` to downbeats. Then offsets: `+2b` (beats), `-1bar`, `+3f` (frames), `+0.1s`. `A || B` uses B when A does not resolve.

By default, a beat offset is 60 / BPM seconds of the song and a bar offset is 4 beats. When the tempo or the meter changes, `bar:12+1bar` is then not `bar:13`. Set `"timing": { "offsets": "measured" }` in `video.json` to move each `b` and `bar` offset along the measured beat and downbeat grid. Frame and second offsets do not change. The default is `"linear"`.

A marker name can contain `-`. `@hook-2` resolves to the marker `hook-2` when it exists. Otherwise it is the marker `hook` minus 2 seconds. To subtract, put a space before the offset (`@hook -2`). `pve check` warns when both markers exist. Every time must be finite, and a clip must end after its start: `pve check` reports a clip that does not as an error.

`pve find <text>` prints every match with an expression that resolves, and its distance from the beat. It searches the romaji, and the Japanese and English of the lyric map when the song has one.

## Locate

Do not parse the song JSON by hand. Run `pve at "<where>"`. It prints one JSON object per line with the time, the frame, `bar.beat`, the beat offset, the section, the clip, the lyric line and the syllable that sound there. `<where>` is `bar 111`, `bar 111.3`, `beat 250`, `f5665`, `1:34.4`, `line 38`, `syl 38.5`, any time expression, a range (`bar 111..115`) or lyric text in romaji, Japanese or English. Separate several queries with `;`. `--syl` adds the syllables, the Japanese glyphs and the English phrases of each line with their times (`--frames` writes frames). It works on a song folder without `video/video.json`.

Some songs have `user_input/lyrics.map.json`. It maps each calibrated syllable to its Japanese glyph and English phrase. A ghost syllable (`(o)` in the calibrated text) exists only to sync the timing: never draw it. An English phrase marked loose (`"~"`) is a best-guess split. The format and the `pve at` keys are in `docs/LYRICMAP.md`.

## Scene contract

```ts
import type * as THREE from 'three';
import { Scene, type Frame, type PostOverrides } from '@pve/engine/scene';

export default class Drop extends Scene {
  override init() {}           // load and build resources once (`override` on every Scene method you write)
  render(f: Frame, out: THREE.WebGLRenderTarget): PostOverrides {
    // draw the whole of `out` (linear HDR) as a function of f.t
    return { bloom: 0.6 };
  }
}
```

- `f.t` song time, `f.lt` and `f.p` time and progress in the clip, `f.beat`, `f.bar`, `f.beatPhase`, `f.barPhase`.
- `f.a`: audio at `f.t`. Envelopes `rms`, `low`, `mid`, `high` exist in every song. `vocal`, `drums`, `bass`, `other` and the hits `kick`, `snare`, `hat`, `vonset` exist only when the song has them. `pve check` names each one that your scene reads and the song does not have.
- `this.ctx.lyrics.get('text')` finds a line. Use its word times. Do not type times into a scene. `this.ctx.lyrics.linesIn(this.ctx.start, this.ctx.end)` gives the lines of the clip.
- `this.ctx.audio`: `beats`, `downbeats`, `timeOfBeat(i)`, `events(kind, t0, t1)`, `env(name, t)`. `f.beat` and `f.bar` are continuous (12.5 is half way to beat 13).
- `this.ctx.asset('id')` is the URL of an asset of `video/library.json` (`pve assets list -p <id>`). `this.ctx.asset('set-id', 'file.svg')` picks a file inside a set (a folder). Write each whole id as a string in the code (a table of ids is fine). The studio refuses an id that the code does not name. Add a file with `pve assets add <file> -p <id>`.

`docs/ENGINE.md` describes the drawing API: `FSPass`, `Layer2D`, `LineBatch`, the `GLSL_COMMON` functions with their signatures, the type and stroke fonts, the palette keys, the post overrides, and the lit low-poly kit (`lit`, `litview`, `textlayer`: a 640×360 world in real light). Use these. `projects/breaked_neuro/video/scenes/without.ts` and `room.ts` are complete scenes of about 300 lines. The `pdoom_original` scenes are longer and use more of the engine.

## Use the engine first

The engine has many helpers: easing, springs, seeded random, render targets, passes, GLSL functions, text and figure parts. Do not write a second copy in a scene.

1. Before you write a helper, run `pve api "<job>"`, such as `pve api "ease out"` or `pve api "wrap text into lines"`. Each hit has its signature, its import line, its doc and a real use in a project. When nothing fits, try other words for the job. `docs/ENGINE-INDEX.md` lists every export by module.
2. Import the export. Read only its range (`file:line`) when you need the details.
3. `pve check` fails on a new copy of an engine export and names the import. Replace the copy. When it does something else, put `// dupe-ok <reason>` on the line of the symbol or the line before it. `pve dupes` lists all copies, best score first. The copies in `video/dupes.baseline` are older than this check and give only a warning. When you replace one, run `pve dupes --baseline` to take it off the list. Never add a new copy to the list without the human.

## Rules for scenes

1. A frame is a pure function of `f.t`. Do not use `Math.random`, `Date.now` or `performance.now`. Use `hash()`, `noise1()` or `mulberry32(seed)` from `@pve/engine/util`. `pve check` finds these calls.
2. The export renders each frame as the average of many sub-frames, in any order. A scene that keeps state from frame to frame must set `stateful = true`, reset in `reset()` and step with `f.dt`.
3. Lay out in logical 1920×1080 px (`W`, `H`). The engine scales to 4K.
4. Colours are linear. Use the palette: `rgba('signal')` in Canvas2D, `LIN.signal` for GL, `C_SIGNAL` in GLSL.
5. Write only your files (see Files).

## Budget

The median scene cost at preview scale must stay under 16.7 ms (60 fps live preview). `pve bench <clip>` prints the GPU time per frame (`median`, `p90`) and marks `OVER BUDGET`. Only the median counts. `wall med` adds the CPU work and the frame readback of the measurement. Measure before you add more work to a scene. Each Canvas2D layer costs a texture upload. Build geometry and text layouts in `init()`, not in `render()`.

## Evidence

- Say that a scene works only after you looked at a `pve look` or `pve still` PNG of it.
- Give the bench median of each scene that you changed.
- A command that fails prints the file, the JSON path or line, and the fix. Do the fix. Exit codes: 0 success, 1 error, 2 wrong arguments.
- Each command that renders takes a free Chrome profile from a pool of 8. It fails at once when all are busy. Do not measure (`bench`, `perf`) while another command renders.
