# Bite the Octagon web player

This build uses the PVE WebGL2 player and one project, `octagon`. The player loads the mix, lyrics, timing and scene assets from the same host.

1. Run `bun studio.ts check` to set up the editor.
2. After changing the inputs or assets, run `bun run site:data octagon`. Keep the generated snapshot and its matching MP3 together in `projects/octagon/site/`.
3. Run `bun run site:build` and then `bun run site:preview`. Open http://localhost:4173/?project=octagon.
4. Serve the contents of `out/site/` over HTTP. Relative paths support hosting under a repository subdirectory.

## Phones

Beside the menu and the transport, the picture on a phone gets about as many screen pixels as the 0.5x output has (960×540), upright or sideways. 1x only shows when the picture fills the screen. Safari on iPhone has no element fullscreen, so there the Fullscreen button makes the frame fill the window instead (`.pl-fill` in `app/src/ui/styles/controls.css`): turn the phone sideways. The transport shows while the song is paused and for three seconds after a touch.

Add `&debug=pictures` to the address to see what a device shows: the output size, how many screen pixels the picture covers, how many pictures are at their largest size, which ones failed to load and whether the browser can decode clips beside the page. `&debug=audio` logs the media element.

The [upstream player guide](UPSTREAM-SITE.md) documents the controls and the original multi-project deployment. This edition includes its own audio snapshot.
