# The web player (GitHub Pages)

The site plays the videos of this repository in real time: `breaked_neuro`, `god_ish`, `sardine` and `igaku`. The visitor's browser runs the engine and draws every frame to the song. The site holds no video file. The page looks like the studio: both use the SoulWindow design system (see "Look" below). The page has no timeline or editor.

## Look

The studio and the player use [SoulWindow](https://github.com/FuouM/soulwindow) (`soulwindow` in `app/package.json`). SoulWindow gives the tokens, the light, dark and high-contrast themes, the primitives (`.win-button`, `.group-box`, `.ds-modal-*`) and the editor chrome (`soulwindow/css/pro/daw.css`: menu bar, transport, VFD readout, seek bar, chips). The Theme menu sets the theme. The studio and the player keep the same choice (`pve-theme` in local storage). The Vite plugin (`soulwindow/vite`, options in `app/src/ui/soulwindow-options.ts`) paints the saved theme before the first paint.

The pve rules are in `app/src/ui/styles/` (studio entry `nle.css`) and `app/site/player.css`. All of them are in `@layer app` and take their colours from tokens. The canvases (timeline, performance graph) read their colours with `readTokens()` from the `--tl-*` and `--perf-*` tokens of `styles/tokens.css`, and read them again after a change of theme. A missing part goes into SoulWindow first, then pve takes the new version.

## Controls

| Control | Does |
|---|---|
| Play / pause (Space, K, click or tap on the picture) | Starts and stops the song and the picture. |
| Seek bar | Click or drag to go to a time. A tick marks the start of each section. |
| Start, previous section, next section (Home, PageUp, PageDown) | Jump in the song. |
| Arrow left and right, J | Go back 5 s, go on 5 s, go back 10 s. |
| Keys 0 to 9 | Go to 0 % to 90 % of the song. |
| Loop (L) | Plays the song again from the start when it ends. |
| Volume, mute (Arrow up and down, M) | Set the volume. |
| CC (C) and the language list | Show the subtitles. See "Subtitles". |
| VIDEO | Opens another video. The page loads again (see "Videos"). |
| Project options (`EN FONT` for god_ish) | See "Project options". |
| SPEED (`<` and `>`) | 0.5x to 2x. The song plays faster or slower with its pitch. |
| BLUR | Off, 4 or 12 sub-frames of motion blur. See "Motion blur". |
| EFFECTS | Full (the default), Light or Auto. See "Light effects". |
| RES | Auto (the default, see "Automatic quality"), or a fixed 0.5x (960 x 540), 1x (1920 x 1080) or 2x (3840 x 2160). |
| Fullscreen (F, double click on the picture) | Shows the picture and the transport bar full screen. |

In fullscreen the bar is hidden. It shows while the pointer is over the bottom edge of the picture, and it hides at once when the pointer leaves. On a touch screen a tap on the picture shows it for 3 s, and a second tap pauses. While the song is paused it stays. It shows the video, the output size, the frames per second and the CPU time of one frame (the group box title does that outside fullscreen).

## On a phone

The page has a phone layout, `data-layout="mobile"` of SoulWindow. Auto (the default) takes it on a narrow or touch screen. The Theme menu can set Desktop or Mobile. The studio has no phone layout, so `PLAYER_OPTIONS` in `app/src/ui/soulwindow-options.ts` turns it on for the player only.

The page is one column that scrolls: the picture at the width of the screen, the seek bar, the transport, then the other videos. Before Play, the cover is in the place of the picture. The language list, SPEED, BLUR, EFFECTS, RES and the project options are in a sheet that the Settings button opens. The buttons of the phone set the volume, so the page shows only Mute.

`attachPlayer()` of SoulWindow does the rest, and swfkit's player uses the same code:

- A tap acts at once. It does not wait for a double click.
- Safari on iPhone has no fullscreen for a page element. There the frame covers the window.
- While the song plays on a phone held sideways, the picture covers the whole window. It goes back when the phone is turned back.
- The screen stays on while the song plays.

## Loading screen

One box (`app/src/ui/loader.ts`, `.ld-*` in `app/src/ui/styles/loader.css`) in the start dialog of the player and in the monitor of the studio. It shows four steps: project data, fonts, scenes and audio. Each scene has a chip that turns green when the scene is ready. One bar covers all steps and never moves back. The studio waits for the decoded audio too. A failed step turns red and shows its message.

The load compiles the shaders and does not draw full frames. A clip that keeps a picture of another clip (`keepOnce` in `projects/god_ish/video/scenes/_page.ts`) draws it before its own first frame. Firefox has no `KHR_parallel_shader_compile`: there the programs compile one after the other and hold up the page, so each program that a clip adds makes the load longer.

While the player has nothing to draw (before Play, and in a pause), it draws the first frame of the other clips off screen, one at a time (`Engine.warmNext`). Playback then does not stall at their first frames.

## Clock

The song time comes from the audio clock through `SoundClock` (`app/src/ui/sound-clock.ts`). A browser moves the audio clock in steps. In Firefox the steps of an `AudioContext` are 12 to 29 ms and those of an `<audio>` element 40 ms, so a picture drawn at the raw time repeats frames and jumps. `SoundClock` runs on the page clock between the steps and follows the sound. The studio and the movie page use it too. Code that draws the song reads `StudioAudioEngine.frameTime(now)`, with the time of the animation frame. Safari can take long to start the audio context. The song time stands still until the sound starts, and a pause in that time cancels the start.

## Load errors

A file that does not load stops the load. The inline script of `app/site/index.html` (`pveLoadFailure`) finds the cause and shows the help. It must work before any module runs, because a script of the page can fail first. `player.ts` and `boot.ts` call it for the files that they load themselves.

| Cause | How the page finds it | Help |
|---|---|---|
| A new deploy while the page was open, or an old `index.html` in the cache | The entry script of the live `index.html` (fetched with `cache: 'no-store'`) differs from the entry script of the page. | The page reloads once. Then: "This site was updated", and a Reload button. |
| An error answer of the server | A failed file has a response in the Resource Timing list, or a file has an HTTP error status. Right after a deploy, GitHub Pages answers 404 (an HTML page, which a browser refuses as a module) or 503 for a short time. | The page reloads once. Then: "The server sent an error", and a Reload button. |
| An ad blocker, a privacy extension or no network | The request has no response. | The help about blockers (`#blocked`). |

The key `pve.player.reloaded` in session storage stops a reload loop. The player clears it when the video is ready. Safari's module errors do not name the file, so in Safari a failed module counts as an error answer only when the site changed.

## Videos

A video is a project. The page without `?project=` shows only the cover cards of the videos ("Choose a video") and loads nothing. A card opens `?project=<id>`, which loads that video and shows its Play button. The palette of a project is baked into the engine modules, so a change of video loads the page again. The cover is `projects/<id>/site/thumbnail.jpg`. The page keeps `?scale=`.

The PVE PLAYER mark at the top left is a link to that page, so a visitor can choose again. It keeps `?scale=`.

## Motion blur

The offline render blurs by drawing sub-frames and averaging them. The player draws one sample by default. The BLUR list asks for 4 or 12 sub-frames (`Engine.render` in adaptive mode, shutter 0.5 of a frame of the film, so the blur is as wide as in the render). The caps in `video.json` still apply: a clip with `samples.max` 1 stays sharp and costs one sample. In god_ish that is every clip, so only the transitions blur (`feed`, `forme`). The choice stays in the browser. A project whose `video/player.ts` exports `motionBlur = false` has no blur in the player and no BLUR list: `sardine` (pixel art, which a sub-frame average smears).

Cost: each blurred frame draws once per sub-frame. In a transition of god_ish on headless software GL the CPU time of one frame went from 3.5 ms (no blur) to 7 to 9 ms (4 or 12 samples). A clip that is capped at 1 sample costs the same as without blur. Adaptive sampling needs scenes without state between frames (`Scene.stateful`). No scene of the two videos has state.

## Subtitles

`projects/<id>/site/subtitles.json` holds the tracks. `app/scripts/subtitles.ts` makes them from the calibrated lyrics. Nothing is translated or aligned again: each token has the time of the unit it comes from.

| Song | Tracks |
|---|---|
| No lyric map (`breaked_neuro`) | English: the words. |
| Lyric map (`god_ish`, `sardine`, `user_input/lyrics.map.json`) | English: the phrases of the map. Romaji: the words. Japanese: the glyph units of the map. |

The line shows 0.25 s before its first token and 0.7 s after its last. The 0.7 s stop 0.25 s before the next line starts. A line that is sung stays on the screen until its last token ends, so the next line can show late. The player and `pve subs` use the same display times (`showGroups` in `app/src/subtitles.ts`). A token that is sung now is yellow, a token that was sung is white, and a token to come is dim. English phrases are in reading order, so their highlight can jump in a line. The choice (on or off, and the language of each video) stays in the browser.

### A project's own look

A video that draws no subtitle line of its own gives the player its look: `subtitles` (type `SubtitleStyle`, `packages/engine/src/options.ts`) in `projects/<id>/video/player.ts`. It names the faces (files in `video/assets/`), the size and the row height, the place over the bottom edge, capitals or not, and the colours of the ink, its outline and the strip behind it. Sizes are pixels of a frame 360 px high, so the line scales with the picture. In this look a token that has started shows on its strip and a token to come keeps its place but does not show, so the line builds up as it is sung. The subtitles of such a video are on until the viewer turns them off, and that choice is kept for the video alone. `jaWords` makes the Japanese track one token for each romaji word instead of one for each unit of the map (`site:data` reads it), for a map of single kana. `sardine` uses both: the English line of the game (Silkscreen, capitals, an outline and a dark strip), and Japanese by word.

### The files for YouTube

`bun run pve subs -p <id>` writes the same tracks as files for YouTube: `projects/<id>/out/subs/<id>.<lang>.ttml`, one file for each language (`--lang en,ja`, `--format ttml|srt|ass|ytt|all`, `--out <dir>`). The formats are TTML, SRT, ASS (Advanced SubStation Alpha) and YTT (YouTube timed text, srv3). The cue model and the writers are in the `lyricsync/formats` module of Lyric-Sync. `pve subs` builds the cues from the player tracks. `lyricsync export subs` builds them from the calibration files of a song folder. `pve subs` reads `site/subtitles.json`, so run `site:data` after a change of the lyrics. A subtitle file has no running highlight, so every change of state is its own cue: the whole line again, with the next token lit (yellow, white and grey as in the player). The cues start and end as in the player, and none runs past the end of the film.

| Language | Rows |
|---|---|
| `en` | The English words (no lyric map) or phrases (lyric map). |
| `ja` (lyric map only) | Two rows: the romaji above the Japanese. Both are lit by the same time. |

Upload each file in YouTube Studio as its own track. Check the track in the player: YouTube can ignore or restyle the colours.

## Project options

A project can offer choices to the viewer. It exports `options` from `projects/<id>/video/player.ts` (type `PlayerOption`, `packages/engine/src/options.ts`). The player shows one list for each option and remembers the choice. `apply` changes the state that the scenes read and names the scenes to load again. The engine loads them again with `Engine.reload`: the old scene draws until the new scene is ready.

`god_ish` has one option, `EN FONT`: the face of the small English text (the glosses and the credit roles, `GLOSS` in `_page.ts`). The calls (Gott ist tot, My God, Do you know?) and the title stay Fraktur, because they are big enough to read. The faces are UnifrakturMaguntia (the film), Pirata One and IM Fell English, all under the SIL Open Font License (`video/assets/type/OFL-*.txt`).

## Automatic quality

RES is on Auto when the page URL has no `?scale=`. The player then lowers the quality while the song plays when the computer is too slow, and raises it again when there is time. The page does not load again, and no shader compiles. The rules are in `app/src/ui/auto-quality.ts`, and `tests/auto-quality.test.ts` plays them on simulated computers.

| Step | Draws |
|---|---|
| 1 | Each screen refresh, at 1920 x 1080. |
| 2 | Each frame of the film (30 a second for most videos), as the rendered video has. |
| 3 | The same without motion blur (only when the visitor chose BLUR). |
| 4 | The same at 1440 x 810. |
| 5 | The same at 960 x 540. |

- **Down:** the player measures the time between frames. After 0.5 to 1 s of late frames it goes straight to the step that should fit. One long stall does not count.
- **Up:** after 6 s of good playback the player tries the next better step. It waits for a cut of the film, where the change does not show. A clip without a cut gets its try after 18 s. When a try fails, the wait doubles, up to 2 minutes.
- **No gain:** when fewer pixels do not make the frames faster, the limit is something else (the CPU, the video decoder). The player then gives the pixels back.
- **Memory:** a clip that needed a lower step starts on that step when it plays again.
- **Pause:** a paused picture is drawn at the full resolution.

A lower step makes the render targets of the engine smaller (`Engine.setResolution`). The canvas layers of the scenes keep their size, so type stays sharper than with `?scale=0.5`. The full screen bar shows the size that the player draws now. On a software renderer, step 5 drew a frame of `breaked_neuro`, `god_ish` and `igaku` in 29 to 54 % of the time of 1920 x 1080.

A scene can make its own targets follow with `makeRT(w, h, { live: true })`. Do it only for a target that the scene draws in full before each read, because a change of size drops the picture in it. A project whose `video/player.ts` exports `autoResolution = false` keeps its resolution, and only steps 1 to 3 apply: `sardine` (pixel art). Footage keeps the copy that it loaded.

## Light effects

EFFECTS is on Full: each frame is the same as in the rendered video. Light is for slow GPUs. The two heaviest effects of the sample projects take a faster form, and the rest of the picture stays as it is at full size:

- **Print look** (`packages/engine/src/print-fields.ts`; `igaku` and `breaked_neuro`): the soft noise of the print is drawn at half size, and again only when it changes (12 times a second). Drawing, type and screens stay at full size.
- **JPEG effect** (`packages/engine/src/jpeg-light.ts`; `god_ish`, and a few beats of `igaku`): one re-save of the frame in place of up to three, with the colour in planes of a quarter of the pixels. The blocks keep their size and place.

**Auto** starts on the full effects and changes to the light form while the song plays, when the computer is too slow. It never changes the resolution. The rules are in `app/src/ui/auto-effects.ts`, and `tests/auto-effects.test.ts` plays them on simulated computers:

- **To light:** after 0.5 to 1 s of late frames (under about 48 a second). One long stall does not count.
- **Back to full:** a try at a cut of the film, after 6 s of good playback. When a try fails, the wait doubles, up to 2 minutes.
- **Memory:** a clip that was too slow starts in the light form when it plays again.

The numbers next to the title of the video say "light effects" while Auto has them on. The change needs no reload and no shader compile: with Light and Auto, the load makes both forms (`allowLightEffects` and `setLightEffects` in `gl.ts`).

The player remembers the setting. A change of the setting loads the page again at the same song time, as RES does. Renders and stills never use the light form.

## Resolution

The engine reads its output scale once, from `?scale=` in the page URL. The RES list reloads the page with the new scale and the same song time (`?t=`). The song stops, and the start dialog shows "Resume". 0.5x is for slow GPUs. `SCALE` can be 0.5, or a whole number from 1 to 4. The golden stills (scale 1) are the same at every scale setting.

## Files

| File | Purpose |
|---|---|
| `app/site/` | The page: `index.html`, `player.ts`, `player.css`, `boot.ts`. |
| `app/src/ui/loader.ts` | The loading screen, shared with the studio. |
| `app/src/subtitles.ts` | The subtitle types and the line lookup. |
| `app/vite.site.config.ts` | The static build. It writes `out/site/`. |
| `app/scripts/site-data.ts` | Writes the snapshot of a project (see below). |
| `app/scripts/site-sources.ts` | Hashes the files the snapshot is made from. |
| `app/scripts/subtitles.ts` | Makes the subtitle tracks. |
| `projects/<id>/site/` | The snapshot: `inputs.json`, `subtitles.json`, `thumbnail.jpg`, `manifest.json` and `footage/` (in git), `<id>.mp3` and `<id>.<asset>.h264` (not in git). |
| `.github/workflows/pages.yml` | Builds and deploys the site. |

The build writes `out/site/data/projects.json` (the list of videos) and, for each video, `out/site/data/<id>/`: `inputs.json`, `subtitles.json`, `audio.mp3`, `thumbnail.jpg` and `assets/` (the folder `video/assets/` of the project, which the scenes fetch at run time, without its footage files) and `footage/` (the web packs).

## The snapshot

The dev server builds the project inputs from the Lyric-Sync song folder. The CI has no Lyric-Sync. So `bun run site:data -- <project>` runs on your machine and writes the same inputs as `projects/<id>/site/inputs.json`. It also writes the subtitles, makes `thumbnail.jpg` from `projects/<id>/out/thumbnail.png` (1280 x 720), encodes the mix as MP3 (192 kbit/s) and writes `manifest.json` with the SHA-256 of every source file and of the MP3.

It makes a web pack of each footage asset that a clip uses (see "Footage" below).

Run it again after you change `video/video.json`, `video/assets/`, the timing, the features, the calibrated lyrics or the lyric map. Commit the JSON files and the thumbnail. Scene code needs no snapshot: the build always bundles the current scenes. `--keep-audio` does not encode the mix again. It keeps the MP3 and its manifest entry, so the release asset stays valid.

The build fails when a source file is newer than the snapshot, and it names the files. Hashes use LF line endings, so a Windows checkout and the CI agree.

## The cover

Each project has a scene that `video.json` does not name: `projects/<id>/video/scenes/thumbnail.ts`. Render it with `bun run pve board video/scenes/thumbnail.ts -p <id> --out projects/<id>/out/thumbnail.png` (`breaked_neuro` has `video/make-thumbnail.ts` for the same). Then run `site:data`.

## The audio

The MP3 is a release asset, not a file in git. The release is `site-audio`. The asset is `<id>.mp3`. A browser cannot fetch a release asset from another site (GitHub sends no CORS headers). So the CI downloads the assets and the build copies each one into the site as `data/<id>/audio.mp3`. The build checks the SHA-256 against `manifest.json` and fails when they differ.

To change the audio, run `bun run site:data -- <project>`, then upload the new file:

```sh
gh release upload site-audio projects/<id>/site/<id>.mp3 --clobber
```

`bun run pve publish -p <id> --upload` does these steps in one command: it runs `site:data`, the gate and the upload, then downloads the release asset again and checks its SHA-256 against `manifest.json`. `--pr` then opens a pull request from one squash commit: the tree of HEAD on `origin/main`, pushed to `release/<id>`. It never pushes the working branch, because a pull request shows every commit of its branch and GitHub keeps the pull request.

A new video needs its MP3 in the release before the CI can build the site. A project whose `video/assets/` is not in git (it has `video/assets.json`, see `docs/AVIUTL.md`) needs those files in its release too: the CI downloads them with `pve assets fetch` before the build.

## Footage

A scene that shows footage with `footageLayer` or `footageFrames` needs no change for the site. `site:data` makes web packs for each footage asset that a clip uses. A web pack is the intra pack of the studio with a stronger compression. The sizes are:

| Pack | Width | Quality | Used at |
|---|---|---|---|
| large | At most 1920 px | crf 16 for footage of 10 seconds or less (the quality of the studio), crf 20 for longer footage | The output scales from 1x |
| small | 960 px | crf 23 | The output scale 0.5x |

Footage that is 960 px wide or less has no small pack. The page loads one of the two. For a minute of footage, three test clips gave 26 to 122 MB (large) and 14 to 26 MB (small). The files are:

| File | Purpose |
|---|---|
| `projects/<id>/site/footage/<asset>.json` | The index of the large pack. Commit it. The small pack has `<asset>.small.json`. |
| `projects/<id>/site/<id>.<asset>.h264` | The stream (`<id>.<asset>.small.h264` for the small pack). Git ignores it. It is an asset of the release `site-audio`, as the MP3 is, and the CI downloads it. |

`pve publish -p <id> --upload` uploads the streams with the MP3. Without it:

```sh
gh release upload site-audio projects/<id>/site/<id>.*.h264 --clobber
```

- The pack holds the whole file, also the parts that no clip shows, and the release and the site are public. Cut the file first when a part must not be public. `site:data` refuses footage that is marked private, and linked footage. The source file does not go to the site.
- The page downloads only the parts that it plays, in blocks of 256 kB (HTTP range requests, which GitHub Pages answers). A server without range requests sends the whole file.
- On a slow computer or network the picture shows fewer frames and can be a little behind the sound. The sound does not stop.
- The page needs WebCodecs in the browser. Without it, a scene with footage does not load, and the page says so. The page prefers the software decoder. A browser without one can use its hardware decoder, whose pixels can differ a little.
- `site:data` keeps a pack while its footage file and the settings of the encode are the same. GitHub Pages limits a site to 1 GB.

## Build and preview on your machine

```sh
bun run site:data -- <project>   # only after a source changed
bun run site:build               # writes out/site/
bun run site:preview             # http://localhost:4173
```

The build needs the local MP3 from `site:data` of each video. Set `PVE_SITE_AUDIO_DIR` to a folder with the MP3 files to use other files. Set `PVE_SITE_PROJECTS` (comma list) to build other videos or fewer. The list sets the order of the cards. Set `PVE_SITE_BASE` for a site that is not at the root of its host (the default `./` works at any path).

## The rebuild rule

Nothing renders in the CI. A build is one `vite build`, a few seconds. The workflow runs on a push to `main` only when a file the page is made of changes: `app/`, `packages/engine/`, `packages/characters/`, `packages/core/`, `projects/*/video/`, `projects/*/site/`, `package.json`, `bun.lock` or the workflow. Docs, benchmarks and golden stills do not start it. A newer run replaces a deploy that is still running. The "Run workflow" button starts it by hand.

Set the Pages source to "GitHub Actions" once (Settings, Pages).
