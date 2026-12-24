# Bite the Octagon V9 · WebM clips

## Live player

The [playback manifest](live/stage/perform.json) lists the WebM files and the time by which each take must be ready. The player uses a preview sheet while a worker decodes two clips at a time, converts their colour and cuts out their opacity. Browsers without WebCodecs seek a hidden video instead. The audio mix and cue positions are unchanged.

The opening uses the wire clip. The player prepares the vocal cutouts next, including the custom mouth and blink combinations. The 27 held backgrounds share one JPEG sheet. The live manifest includes only the exposures needed for the B arrangement. The unused takes stay available for editing. Recheck the playback manifest when changing the arrangement or switching panel versions.

The first octagon holds pose 18 and eases just the lips through exposures 17 to 15 as the frame moves. The [Street shot](live/stage/street.webm) keeps the separate performance from the 640×360 edit. Run `python webm/street.py` to remove the border, sharpen and upscale that take to 1248×702 or 768×432. The live renderer now reads each frame at the selected clip size on WebCodecs browsers.

### Live singer

All ten [poses](live/stage/poses.webm) are keyed from Mortdani’s 1080p blue-screen footage. The live puppet uses 1920×1080 poses on desktop and 960×540 on phones. The [expression clip](live/stage/jaw.webm) contains 60 lower-face frames followed by 10 blinks. Each lower face moves the HD jaw and blends the mouth inside it. A continuous warp carries jaw motion through the neck and shoulders while the eye anchor stays fixed. The score still addresses all 120 combinations. Pose frame numbers are 50, 131, 237, 322, 479, 515, 36, 637, 451 and 543.

The 244 moving Octagon exposures use the same blue-screen source. Each cell records a zero-based sourceFrame and keeps the original eye and sign anchors. The rect field places a trimmed clip in the original 720×400 coordinate system. The microphone, hat, throw and backing performances use sharpened frames from the original project sheets. Those performances were filmed separately.

Phones fetch smaller WebMs first, and so does any other device that opens the page at 0.5x. Once playback is ready, the output resolution decides the size of every picture on every device: 0.5x uses the small ones and 1x or 2x the large ones. They are replaced one at a time, also when the visitor changes the resolution up or down while the song plays. `&clips=full` in the address keeps the large ones at 0.5x. The loading is greedy. A clip that is not on the page yet loads in the size the output asks for at that moment, so a phone at 1x does not load the small one first. Other sizes are traded as soon as Play is possible, with the files of the next ones already downloading. How many load at once depends on the room there is (`room` in `rasters.ts`). While nothing plays: two clips on a phone and three elsewhere, with three still images beside them. While the song plays and the picture draws 50 frames a second or more: one clip on a phone and two elsewhere. While it plays and the picture does not keep up: one picture at a time, and none until every clip has its first size, which is what the player did before. A first greedy version without this rule made playback about three times slower in Firefox on a four-core computer. The order is that of need: each scene runs the score once on a canvas that only takes notes and tells `rasters.ts` when it shows which picture (`showsAt`), so from any point of the song the picture that shows next is next, and one that could not be ready in time waits for the next round. Other devices than phones decode on up to four workers while nothing plays, two while the picture keeps up and one while it does not. Each picture that reaches the page leaves a `picture:<name>:<size>` mark in the browser's performance timeline. `packages/engine/src/rasters.ts` makes the choice for clips, still images and the singing puppet alike: give `addRaster` the sizes a picture exists in and how to load each. A size that does not load leaves the picture as it is and is tried again after 4, 15 and 60 seconds, and at once when the network returns or the visitor changes the resolution. It stores visible pixel runs and paints a frame into a canvas when the score asks for it. A clip gets as many canvases as one draw shows of its frames. Run `bun webm/check-cues.ts` from the root to check all 19 scenes when editing the score.

### Checking the live player

Build the site first with `bun run site:build`. The scripts need Chrome, and FFmpeg for the two that read or write video.

- `bun webm/compare-live.ts --profile desktop` holds the player on 61 fixed frames across the 19 scenes and compares them with the published WebM. Each frame must look more like its own moment than like the frames around it. Add `--save name` before a change and `--against name` after it for a strict comparison.
- `bun webm/profile-live.ts --profile mobile --runs 3` records dropped frames, long tasks, decode time and upload time. Name two builds, `--site a,b`, to let them take turns. A busy computer changes the numbers more than most edits do.
- `bun webm/export-live.ts` renders the live player to a WebM without dropping frames. The published WebM was made this way. After replacing it, put the first ten digits of its SHA-256 in the `?v=` links of `watch.html` and `player.ts`.

## Original editing clips

The 27 transparent clips are cropped from the performer sheets using their native cell dimensions. Use a VP9 alpha decoder such as libvpx-vp9. Some players display transparency against black. The j and jmid banks are split by named take. The other five clips cover the intro, street and three continuous runs of moving backgrounds. The held room illustrations, sign and Elmo stills remain in the original PVE assets.

The 12 fps and 15 fps sequences follow the scene sampling rates. For banks triggered by cues without a source clock, 30 fps is a preview rate. Use the cell numbers, offsets and original TypeScript cues for exact placement and timing. The cutouts keep their native pixel size, which can differ from their display size.

All clips are silent. The PVE project retains the original mix and frame sources for exact seeking. The complete 720p30 WebM includes the soundtrack and is available from [the player](https://mistermeangreen.github.io/bite-the-octagon/watch.html).

| Clip | Pixels | Frames | FPS | Alpha |
|---|---:|---:|---:|---|
| [in](in.webm) | 1200 × 518 | 46 | 12 | No |
| [st](st.webm) | 640 × 360 | 44 | 30 | No |
| [m182](m182.webm) | 1104 × 476 | 26 | 12 | No |
| [m209](m209.webm) | 1104 × 476 | 19 | 12 | No |
| [m247](m247.webm) | 1104 × 476 | 25 | 12 | No |
| [j-sly](j-sly.webm) | 720 × 400 | 27 | 15 | Yes |
| [j-vowels](j-vowels.webm) | 720 × 400 | 75 | 15 | Yes |
| [j-hands](j-hands.webm) | 720 × 400 | 86 | 15 | Yes |
| [j-look](j-look.webm) | 720 × 400 | 42 | 15 | Yes |
| [j-heart](j-heart.webm) | 720 × 400 | 49 | 15 | Yes |
| [j-throw](j-throw.webm) | 720 × 400 | 44 | 15 | Yes |
| [j-point](j-point.webm) | 720 × 400 | 32 | 15 | Yes |
| [j-sweep](j-sweep.webm) | 720 × 400 | 55 | 15 | Yes |
| [j-stop](j-stop.webm) | 720 × 400 | 40 | 15 | Yes |
| [j-tap](j-tap.webm) | 720 × 400 | 22 | 15 | Yes |
| [j-finale](j-finale.webm) | 720 × 400 | 88 | 15 | Yes |
| [j-gasp](j-gasp.webm) | 720 × 400 | 15 | 15 | Yes |
| [jmid-look](jmid-look.webm) | 720 × 400 | 5 | 15 | Yes |
| [jmid-stop](jmid-stop.webm) | 720 × 400 | 18 | 15 | Yes |
| [jmid-finale](jmid-finale.webm) | 720 × 400 | 60 | 15 | Yes |
| [jmid-gasp](jmid-gasp.webm) | 720 × 400 | 5 | 15 | Yes |
| [lead](lead.webm) | 640 × 537 | 104 | 30 | Yes |
| [left](left.webm) | 640 × 477 | 49 | 30 | Yes |
| [right](right.webm) | 640 × 477 | 49 | 30 | Yes |
| [duoA](duoA.webm) | 220 × 380 | 15 | 30 | Yes |
| [duoB](duoB.webm) | 220 × 380 | 15 | 30 | Yes |
| [hat](hat.webm) | 760 × 664 | 100 | 30 | Yes |
| [blue](blue.webm) | 240 × 300 | 20 | 30 | Yes |
| [red](red.webm) | 450 × 480 | 24 | 30 | Yes |
| [pink](pink.webm) | 300 × 334 | 15 | 30 | Yes |
| [vox](vox.webm) | 720 × 400 | 120 | 15 | Yes |
| [throw](throw.webm) | 640 × 477 | 29 | 30 | Yes |
