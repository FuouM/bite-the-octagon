# [VVMV] Bite the Octagon (GPT-6.3 Astra)

[Live WebGL](https://mistermeangreen.github.io/bite-the-octagon/?project=octagon) · [Source clips](webm/clips) · [Watch WebM](https://mistermeangreen.github.io/bite-the-octagon/watch.html)

The live WebGL player is the web player of Probable Video Editor. It draws every frame in your browser, and loads each filmed take shortly before the song shows it. When a device falls behind, the picture shows fewer frames and the sound goes on. Phones open at 960×540. [Notes on this edition](docs/OCTAGON.md) · [Take details](webm/clips/README.md) · [Watch WebM](https://mistermeangreen.github.io/bite-the-octagon/watch.html) plays a 720p30 recording of the live player, with its bloom, halation and grain.

| Video | Live in your browser | YouTube |
|---|---|---|
| `octagon` · 八角形を噛む | [Run the player](#web-player) | [VibeVisual](https://www.youtube.com/@vibevisualsindustries) |

[![Three cut-paper portraits from Bite the Octagon](projects/octagon/site/thumbnail.jpg)](projects/octagon/video/treatment.md)

## Project

- **Track** — ZUTOMAYO, “Bite the Second Hand” (秒針を噛む). Audio edit by mortdani. 130 BPM, 41.58 seconds.
- **Idea** — Jack Black takes the singer’s seat. The circle in the original video picks up eight sides, becoming a clock, a tunnel and finally the STOP sign in his hand. [Treatment](projects/octagon/video/treatment.md)
- **Architecture** — [19 clips](projects/octagon/video/video.json) share [six TypeScript scene files](projects/octagon/video/scenes). The vocal guide drives mouth shapes and Japanese lettering. The spoken samples cue the English callouts. V9 opens with the B cut selected.
- **Making of** — [Timing, motion, portrait variations and sources](docs/making_of/octagon.md)
- **Visuals** — MisterMeanGreen with GPT-6.3 Astra, using [Probable Video Editor](https://github.com/FuouM/probable-video-editor) and [Lyric-Sync](https://github.com/FuouM/Lyric-Sync).

## Web player

Install [Bun](https://bun.sh/) 1.4 or newer and FFmpeg. From the repository root, run

```sh
bun studio.ts check
bun run site:build
bun run site:preview
```

Open [the player](http://localhost:4173/?project=octagon) in a WebGL2 browser. Press Space to play, 0–9 to seek and F for fullscreen. The browser draws the frames live. [Player guide](docs/SITE.md) · [Edition and publishing notes](docs/OCTAGON.md)

## Edit or render

Run `bun studio.ts` for the editor or `bun studio.ts render` for the 1080p30 export. On Windows use **Open_Editor.cmd** or **Render.cmd**. The first check installs the pinned dependencies and links the included Lyric-Sync workspace. The render goes to `projects/octagon/out/`.

The [PVE license](LICENSE), [Lyric-Sync license](Lyric-Sync/LICENSE) and [font notices](Notices) cover their respective components. Music, recordings and footage belong to their respective rights holders.
