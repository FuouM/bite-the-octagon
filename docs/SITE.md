# Bite the Octagon web player

This build uses the PVE WebGL2 player and one project, `octagon`. The player loads the mix, lyrics, timing and scene assets from the same host.

1. Run `bun studio.ts check` to set up the editor.
2. After changing the inputs or assets, run `bun run site:data octagon`. Keep the generated snapshot and its matching MP3 together in `projects/octagon/site/`.
3. Run `bun run site:build` and then `bun run site:preview`. Open http://localhost:4173/?project=octagon.
4. Serve the contents of `out/site/` over HTTP. Relative paths support hosting under a repository subdirectory.

The [upstream player guide](UPSTREAM-SITE.md) documents the controls and the original multi-project deployment. This edition includes its own audio snapshot.
