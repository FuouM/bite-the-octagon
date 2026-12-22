# Follow Probable Audio Editor

Probable Audio Editor (PAE) edits the song. pve shows the picture. When both run on one computer, the studio can follow the playhead of PAE.

## Use

1. Put the PAE session in `projects/<id>/pae/audio.json`.
2. In PAE, run `pae open <project folder>`. PAE opens the session in its studio.
3. Open the pve studio with `?project=<id>`.

A `PAE` button shows in the transport bar while PAE runs for the project. It is on by default. The studio then shows the frame that PAE plays, and it makes no sound itself.

Seek or press play in pve to take the playhead back. If PAE plays at that moment, the picture stops. Press `PAE` to follow again. The button keeps its state between sessions.

pve still uses the song in `user_input/`. An edit in PAE changes the times in pve only after you export the mix and update the song folder.

## Files

PAE owns `pae/`. pve reads only `pae/cache/live.json` and writes nothing there. A change in `pae/` does not reload the page.

## Protocol

- `pae/cache/live.json` holds `{ "schema": "pae.live/1", "url", "pid" }`. It exists while PAE runs. pve accepts only an address on `127.0.0.1`.
- PAE sends server-sent events on `/api/live`. pve uses the event `transport`: `{ playing, frame, sampleRate, at, loop }`. `frame` counts samples from the start of the song. `at` is the clock of the computer in milliseconds when that sample was heard. `loop` has `start` and `end` in samples, and the end is exclusive.
- PAE sends an event on each change and four times per second while it plays. pve computes the position between two events. After 3 seconds without an event, pve treats the playhead as paused.
- The page does not connect to PAE. The dev server reads the events and passes them on (`app/scripts/api-pae.ts`). The formats and the position are in `packages/core/src/paelive.ts`.
