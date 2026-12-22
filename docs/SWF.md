# Flash movies (SWF)

pve plays a Flash movie (`.swf`) as a video. The way is one way: `pve swf` reads the SWF file as data and writes a movie folder. The engine reads only the movie folder. It never reads a SWF file.

## Safety

A SWF file is untrusted input.

- No ActionScript runs. pve does not run AS1, AS2 or AS3 code, in Node or in the browser.
- The parser (`swfkit/format`, in the package swfkit) checks every read against the end of its data. A bad file gives a `SwfError`. The uncompressed size has a limit (256 MB), and so has the tag count.
- A broken definition (one shape, one bitmap) becomes a warning. The other definitions still load.
- pve decodes the JPEG bitmaps itself (`decodeJpeg` of `swfkit/format`), as Flash Player decodes them (see "JPEG" below). A JPEG that is not baseline or extended sequential (a progressive JPEG) gives a `SwfError`. ffmpeg decodes the PNG and GIF bitmaps and the sound, and encodes the embedded video, from pipes. Only the `pipe` protocol is open (`file` too for the audio and video outputs), so a file cannot make ffmpeg open other files or the network.
- LZMA files (`ZWS`) are not read yet.

## Steps

1. `bun run pve swf info <file.swf>` prints a JSON summary: stage, frame rate, frames, characters, the sound stream, the sprites with streamed sound, the embedded video, the frames to play (`play`), the labels and the frame scripts.
2. `bun run pve swf init <file.swf> --bpm <n>` makes `projects/<id>/`:
   - the song folder: the sound of the movie as `user_input/<id>.wav` (see "Sound"), a fixed beat grid at `--bpm` from `--first-downbeat` (default 0), one section `Movie`, no lyrics.
   - the movie folder `video/assets/swf/<name>/`, a set of the asset library with the id `<name>`. The name is `<id>` with `-` for each `_`.
   - `video/video.json` with one clip `movie` that plays the movie (scene `swf`, at the frame rate of the movie).
   `--from`, `--to` and `--frames` replace the frames to play that pve finds (see "The frames to play").
3. Optional: run Lyric-Sync on the mix for tracked beats (`beatsync`) and audio features (`beatsync features`). Lyric-Sync can also add lyrics later.
4. `bun run pve still -p <id> <times> --sheet <out.png>` shows the movie.

`bun run pve swf import <file.swf> -p <id> [--name n]` writes the movie folder again (for example after a parser fix) and hashes its asset again. The name is an asset id: a-z, 0-9 and `-`. `bun run pve swf audio <file.swf> <out.wav> [--from f]` writes the sound alone.

The movie page shows every converted movie of every project: start the dev server (`cd app && bunx --bun vite`) and open `http://localhost:5173/swf.html`. Each movie plays alone, its frames to play with its mixed sound, without a project edit. The list marks movies with video, held movies, silent movies and warnings, and the filter takes the words `video`, `held`, `silent` and `warn`. The Renderer menu selects the GPU renderer or the Canvas2D reference. `?m=<project>/<movie>` opens a movie.

A project from before the asset library has a movie folder but no asset, and its clips fail with an error. Register the folder once: `bun run pve assets adopt --set swf/<name> -p <id>`.

## The frames to play

A Flash movie often waits before the song: a preloader and a title frame with a play button. Both stop with `stop()`. `play` is the longest run of root frames between two root `stop()`s (or the first or the last frame). Song time 0 is the first frame to play.

Some movies stop the root on one frame and play the whole movie in a clip there: a menu (quality, play) on the frames before, and a clip with its own sound on the stop frame. When a clip on a root stop frame has more frames than the longest run, `play` holds the root on that frame (`from` = `to`) for the frames of the clip (`frames`), and the clip plays. When pve finds the wrong part, give `init` the part: `--from f --to t` plays root frames f..t, and `--frames n` holds the root on `--to` until the video has n frames.

The clip params `from` and `to` (0-based root frames) set the part of the movie that a clip shows. The clip start shows frame `from`, and the clip plays one movie frame per frame of clip time. So a clip can show any part of the movie at any song time: an edit can cut, reorder and repeat parts. The objects keep the ages that they have in the whole movie (a clip that loops keeps its phase).

## Sound

`pve swf init` and `pve swf audio` mix the sound as the movie plays it, frame by frame (`swfkit/node/audio`):

- the streamed sound of the root and of every clip: a stream plays one frame of sound for each frame that its timeline moves forward, so a clip that stops, loops or jumps sounds as it does in Flash.
- the event sounds that frames start (with their loops, in and out points) and stop.

MP3 and raw sound decode. ADPCM, Nellymoser and Speex sounds are left out with a warning.

## The movie folder

| File | Content |
|---|---|
| `movie.json` | The movie document (`SwfDoc` of `swfkit/format/doc`): stage, frame rate, characters, the root timeline, the frame scripts, warnings. |
| `bitmaps/<id>.png` | Each bitmap as a straight-alpha PNG. |
| `video/<id>.webm` | Each embedded video stream as VP9 WebM (see "Embedded video"). |
| `stream.mp3` | The MP3 frames of the root sound stream. |
| `sound.webm` | The mixed sound of the frames to play (see "Sound"), as Opus. `sound` in `movie.json` names its frames. A silent movie has none. |

The kinds of characters (`shape`, `morph`, `font`, `text`, `edittext`, `sprite`, `button`, `bitmap`, `video`) and their rules are in [swfkit docs/FORMAT.md](https://github.com/FuouM/swfkit/blob/main/docs/FORMAT.md). A bitmap is a PNG file of `bitmaps/`, a video a WebM file of `video/`.

## Embedded video

Many Flash movies of the time carry a video (Sorenson H.263 or On2 VP6) and little or no vector art. `pve swf import` encodes each video stream as VP9 in WebM: browsers decode neither codec, and VP9 keeps the file near the size of the video in the SWF. `--video-crf n` sets the quality (default 36, lower is better and larger). A key frame comes every second.

Such a movie is marked: `movie.json` has `video: true`, `pve swf info` lists the streams, and `init`, `import`, `shots` and `eject` say so. The video is pixels, not shapes: an ejected scene can move, fade and tint it, but not change its picture.

The engine decodes the video with WebCodecs (`swfkit/video`). A scene decodes the frames that a render needs in its `prepare` (`Scene.prepare`, docs/ENGINE.md). Stills and exports wait for it. Live playback does not wait: it shows the newest decoded frame.

## The player

The player, its two renderers and the rules that make them draw as Flash Player are in the package swfkit (https://github.com/FuouM/swfkit, MIT OR Apache-2.0): [docs/RENDERING.md](https://github.com/FuouM/swfkit/blob/main/docs/RENDERING.md). How a frame script and a motion tween play is in [docs/FORMAT.md](https://github.com/FuouM/swfkit/blob/main/docs/FORMAT.md).

`@pve/engine/swf/scene` (`SwfScene`) is the scene `swf`. It fits the stage in the frame, with black around it. It turns off the film post effects and the tone shoulder (post `tone: 0`), so the colours of the movie stay the same. The clip param `renderer` selects the renderer: `"gpu"` (the default) or `"2d"`. To compare the two, render the same time with each and run `pve diff` on the stills.

### Compare with Flash Player

`bun run pve swf oracle <file.swf> -p <id> [--name n] [--from a] [--to b] [--step n] [--quality q] [--browser <exe>] [--plugins <dir>]` gives the frames of the movie as Adobe Flash Player draws them. Use them to find where the pve players are wrong.

- The command does not run ActionScript in pve. It starts a browser with the NPAPI Flash plugin, outside pve: Pale Moon (`--browser` or the environment variable `PVE_FLASH_BROWSER`: its `Palemoon.exe`) and the folder of the plugin (`--plugins` or `PVE_FLASH_PLUGINS`: the folder with `NPSWF64_*.dll`). pve does not include them.
- The browser uses its own profile in `out/cache/palemoon-profile/` (Flash runs without a click there). The profile of the browser stays as it is. The profile tells the browser not to count crashes: the command stops the browser with a kill, and after a few kills the browser would open its safe mode window and wait there.
- `--quality low|medium|high|best` sets the quality of Flash Player (default `high`, the quality that the pve renderers draw). Use it to see what a quality changes: `best` gives the same frames as `high` for vector art.
- A local HTTP server on `127.0.0.1` gives a page with a small harness movie (one AS3 class, written as bytes) and a copy of the movie. The harness downloads the whole movie, plays it, mutes the sound and draws the stage into a bitmap after each frame. For a tick to write, it posts the pixels of the bitmap (`BitmapData.getPixels`: ARGB, not compressed) to the same server. The server writes them as PNG. The PNG encoder of Flash Player was slower and gave the same pixels.
- The copy has no streamed sound. Flash Player holds or skips frames to keep a stream in time with its sound. Without the stream, each tick is the next frame of the movie, as in the pve players.
- The harness plays at 60 fps, also when the movie's rate is lower. Flash Player plays as fast as it can (about 50 to 60 fps in Pale Moon). A late frame does not move the ticks: a capture at 60 fps gives the same pixels and root frames as a capture at 12 fps. A script that reads the clock sees another time than in real play.
- The harness draws the stage on every tick, also on a tick that it does not write. A draw can change later frames: in chirumiru, tick 1500 shows other background art when the ticks before it are not drawn.
- The movie starts at its first frame to play, as in the pve players. In the copy of an AS1/AS2 movie, frame 0 gets `gotoAndPlay` to that frame and that frame gets `play()`, so a preloader and a title frame that waits for a click do not stop it. The harness sends an AS3 movie there with `gotoAndStop` when it loads and `play()` on the first tick. A preloader of an AS3 movie can fail inside the harness (it expects to be the main movie).
- A tick is a pve tick: tick 0 is the first frame to play. `--from` and `--to` select the ticks to write (default: every frame to play). `--step n` writes only the ticks `from`, `from + n`, `from + 2n` and so on (default 1). All other ticks play too, so a late range or a big step takes as long as the frames that play. With `--step 10`, a movie of 3584 frames takes about 66 s. The browser window shows while it plays. The command stops the browser at the end.
- The output goes to `<project>/out/swf-oracle/<name>/`: `<tick>.png` at stage size and `oracle.json` (`SwfOracle` of `swfkit/format/oracle`). Each frame has the clock of Flash Player (`ms`) and the root frame of an AS3 movie (`frame`, but AS3 cannot read the frame of an AS1/AS2 movie, so it is -1). The capture code is `swfkit/node/oracle`. The pve command gives it the profile folder `out/cache/palemoon-profile` and the output folder.
- The command prints the missing ticks and `late`: the steps between two written frames that took more than `step + 0.5` frame times at 60 fps. Flash Player is often late at this rate. A late step does not change the frames.

`bun run pve swf parity <movie> -p <id>` compares the pve frames with the Flash Player frames, tick by tick. It draws each tick at stage size with the renderer of the movie page (`--renderer gpu`, the default, or `2d`).

- A pixel is wrong when a channel differs by more than 40 levels, and no pixel within 1 px in the other frame is that close (so anti-aliasing and a 1 px edge shift do not count). A tick is wrong when more than `--share` of its pixels are wrong (default 0.002).
- An AS3 movie can show another root frame at a tick than the pve players (in chirumiru, a clip whose script calls `gotoAndPlay` holds the whole movie for one frame in Flash Player). The command compares each Flash tick with the pve tick of the same root frame, and names that tick (`pve`).
- `--from`, `--to` and `--step` select the ticks. For a capture with `--step n`, give the same `--step n`: then the command compares only the written ticks. The output is `<project>/out/swf-parity/<movie>-<renderer>.jsonl` (one line per tick) and a sheet of the worst ticks, one per run of wrong ticks (`--worst n`): pve, Flash Player and the difference (red: wrong).
- `--ticks a,b,...` compares those ticks, puts them on the sheet and writes the pve frames (`<movie>-<renderer>-<tick>.png`) to read their pixels. Its records go to `<movie>-<renderer>.ticks.jsonl`: a run of chosen ticks never replaces the record of a whole run. `--crop x,y,w,h` and `--zoom n` show one part of the sheet bigger.
- Give more than one movie (`parity a,b,c` or `parity a b c`) to compare them one after the other in one command: one summary line per movie. Run it as a job (`pve job swf parity ...`).
- `--against <file.jsonl|folder>` compares the run with an earlier record (a folder holds `<movie>-<renderer>.jsonl` per movie). The summary line gets `against`: the ticks that changed, got worse or got better, the ticks that are wrong now and were not (`newWrong`), the ticks that were wrong and are not (`fixed`), and the change of the mean. The command exits 1 when a tick got worse. Copy the records of a whole run to a folder before a change, then run with `--against` that folder: a refactor must show `changed: 0`.
- The masks of a movie go into `video/swf/<movie>.parity.json` (`{ "masks": [[x, y, w, h]] }`, stage px). The command uses them when `--mask` is not given.
- `--mask x,y,w,h` (stage px) leaves a box out of the comparison. Put `;` between two boxes and quotes around the value: `--mask "383,2,85,19;0,340,480,20"`. A pixel in a mask is not a wrong pixel, and it is not in the mean or in the pixel count of a tick: `bad` is a part of the pixels that are left. On the sheet, the difference is dark in a mask and each mask has a light outline in the three pictures. The summary line names the boxes (`masks`). Use a mask for a part that only ActionScript changes. Example: in `iosys_cirnoeng`, a script shows the button `LYRICS ON` while the mouse is over it, and the mouse of the capture was over it (`--mask 383,2,85,19`).
- Other parts that only ActionScript changes: in `iosys_d4_hinacle` ticks 2780 to 2830, a script of a game interface (a LocalConnection, the list `niceShotPointList`) shows sprite 237, a mark next to a figure, that its own frame script hides. The pve players keep it hidden.

The movie page shows the frames: View `Flash Player` shows the Flash Player frame in place of the pve frame (F switches the two), and `Side by side` shows both.

## Edit a movie

A converted movie is source material, as the scenes of other projects are. The steps go from the whole movie to code:

1. **Look.** `bun run pve swf probe -p <id> <time|a..b>` prints the display list as JSON lines: the depth path (`root/12/3`), the character, its kind, the instance name, the symbol name, the box on the 1920x1080 frame, the mask, alpha and filters, the fill colours and the text of static text. It runs in Bun, without a browser. `--at x,y` keeps only the objects whose box holds that point of the frame, the top one first. `--shapes` adds the contours of each shape: its fill or line style (`solid #rrggbb`, a gradient, `bitmap <id>`), its box in the shape's own px and its points.
2. **Name.** `bun run pve swf symbols -p <id> [--kinds sprite] [--page n]` renders a contact sheet of the symbols (40 a page), each with its id. Write the names in `video/swf/<movie>.names.json` (`{ "cirno_body": 517 }`). The probe, the shots, the sheets and the ejected scenes use them. AS3 class names of the movie are names too.
3. **Cut.** `bun run pve swf shots -p <id>` lists the shots: a cut is a frame where most objects of the display list are new. `--write` replaces the one swf clip of `video.json` with one clip per shot. Each brief names the symbols and the text of the shot. All `swf` clips of one movie share the movie data, the meshes and the composition target, so the memory does not grow with the number of clips.
4. **Eject.** `bun run pve swf eject <clip> -p <id>` writes `video/scenes/<clip>.ts` and points the clip at it. The scene extends `SwfShot` (`@pve/engine/swf/shot`). It has one layer per object, at its Flash depth, with keyframe tracks: `at` (x, y in stage px, sx, sy, rot and skew in degrees), `alpha`, `cx`, `ratio` and `filters`. Keys blend linearly. A key on the next frame is a jump. A sprite plays its own timeline from `age`. From then on the file is plain scene code: change keys, add or remove layers, override `layersAt(k)` to change any layer on any frame (for example on the beats of `this.ctx.audio`), or `drawOver()` to draw more. `--force` writes over the file.

### The symbol library

`SwfLibrary` (`swfkit/library`) gives the symbols to any scene:

- `SwfLibrary.load(renderer, w, h, url, names)` loads a movie folder (`${this.ctx.assets}swf/<movie>/`) for the engine renderer and a frame of `w` x `h` device px.
- `draw(layers, view, px)` draws a list of layers: `{ sym, depth, at, alpha, cx, ratio, filters, blend, mask, tick }`. `tick` is the tick of a sprite's own timeline. The sprite plays as in Flash (its `stop()` and its loops). Call it between `lib.renderer.begin(bg)` and `lib.renderer.end(out)`. `lib.renderer.clip(rect)` clips what follows to a rectangle of device px, and `lib.renderer.fillRect(rect, colour)` fills one.
- `clip(sym, tick)` gives a sprite on a tick of its own timeline.
- The art is data. `shape(sym)` gives the fills, lines and paths of a shape or morph to change. Call `changed(sym)` after the change. `warp(sym, fn)` moves every point of a shape. `recolor(from, to, syms?)` replaces a colour. `copy(sym, name)` makes a copy under a new id, so a change does not change the other uses. `define(char, name)` adds a new character (a shape or a sprite that code builds).

`placeMatrix(place)` turns a place into a Flash matrix. `fitView(stage, w, h)` (`swfkit/geom`) is the view that fits the stage into the frame.

## Not supported yet

- ADPCM, Nellymoser and Speex sound.
- Video with alpha (VP6 alpha draws opaque).
- Movies that need a click in their own scripts to go on (a menu whose buttons run code): use `init --from/--to/--frames`.
- LZMA-compressed files.
