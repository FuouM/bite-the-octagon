# Follow Probable Audio Editor

Probable Audio Editor (PAE) edits the song. pve shows the picture. When both run on one computer, the studio can follow the playhead of PAE, and a clip can show the movie cuts of the session.

## Use

1. Put the PAE session in `projects/<id>/pae/audio.json`.
2. In PAE, run `pae open <project folder>`. PAE opens the session in its studio.
3. Open the pve studio with `?project=<id>`.

A `PAE` button shows in the transport bar while PAE runs for the project. It is on by default. The studio then shows the frame that PAE plays, and it makes no sound itself.

Seek or press play in pve to take the playhead back. If PAE plays at that moment, the picture stops. Press `PAE` to follow again. The button keeps its state between sessions.

pve still uses the song in `user_input/`. An edit in PAE changes the times in pve only after you export the mix and update the song folder.

## Show the movie cuts

An otomad cuts its picture together with its sound. PAE knows which movie shows at each moment, and pve can draw that from the original movies. PAE renders nothing for it.

1. Write a scene, `video/scenes/cuts.ts`:

   ```ts
   import { PaeScene } from '@pve/engine/pae/scene';

   export default class Cuts extends PaeScene {}
   ```

2. Add a clip with `"scene": "cuts"`. The scene shows the arrangement at the song time, wherever the clip starts.

A saved edit in PAE shows in pve after about two seconds, without a page reload. The params of the clip:

| Param | Value |
|---|---|
| `tracks` | Track ids of the session. The scene then shows only their cuts, so two clips can put two tracks side by side. |
| `fit` | `"contain"` (default) or `"cover"`. |
| `background` | CSS colour of gaps and borders. Default black. |

- Stills and exports wait for the exact picture. Playback shows the newest picture that is ready.
- An export reads the last `pae/cuts.json`. `pae open` writes it after each change. Without PAE open, run `pae cuts` first.
- A cut past the end of its movie shows the cut below it. Transparent movies do not show the cut below.
- The movies are in `pae/`, in any format that Chrome plays. The static site has no `pae/` folder, so a published project needs the clip as a movie.

## The picture inside PAE

While the pve studio server runs (`bunx --bun vite` in `app/`), PAE can show the pve picture in its Video monitor. pve connects to each running `pae open` of its projects and sends the address of the page `?project=<id>&view=picture` in the header `x-pve`. PAE embeds that page. The page shows only the picture, follows PAE at all times and takes no input. When the server stops, the connection closes and PAE drops the picture.

## Files

PAE owns `pae/`. pve reads `pae/cache/live.json`, `pae/cuts.json` and the movies that it names, and writes nothing there. A change in `pae/` does not reload the page. A new `pae/cuts.json` reloads only the scenes that show it.

## The cut list

`pae/cuts.json` holds `{ "schema": "pae.cuts/1", "session", "revision", "sampleRate", "frames", "movies", "cuts" }`.

- `movies`: `{ path, sha256, offline }`. `path` is relative to `pae/`.
- `cuts`: `{ event, track, label, movie, start, end, runs }`, in samples of the song, the end exclusive. The first cut in the list that covers a sample is the visible one.
- `runs`: `[from, seconds, speed]`. From sample `from` on, the movie time is `seconds + speed * (sample - from) / sampleRate`.

The reader is `packages/engine/src/pae/cuts.ts`.

## Protocol

- `pae/cache/live.json` holds `{ "schema": "pae.live/1", "url", "pid" }`. It exists while PAE runs. pve accepts only an address on `127.0.0.1`.
- PAE sends server-sent events on `/api/live`. pve uses the event `transport`: `{ playing, frame, sampleRate, at, loop }`. `frame` counts samples from the start of the song. `at` is the clock of the computer in milliseconds when that sample was heard. `loop` has `start` and `end` in samples, and the end is exclusive.
- PAE sends an event on each change and four times per second while it plays. pve computes the position between two events. After 3 seconds without an event, pve treats the playhead as paused.
- The page does not connect to PAE. The dev server reads the events and passes them on (`app/scripts/api-pae.ts`). The formats and the position are in `packages/core/src/paelive.ts`.
