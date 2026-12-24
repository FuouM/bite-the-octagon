# Bite the Octagon V9 · WebM clips

## Takes of the player

The takes that the video shows are footage assets of the project: [`projects/octagon/video/assets/takes/`](../../projects/octagon/video/assets/takes), listed in [`video/library.json`](../../projects/octagon/video/library.json). The studio, the export and the web player read the same files through the footage code of Probable Video Editor. [`takes.json`](../../projects/octagon/video/assets/takes.json) says what each frame of a take is: a cell of a performer bank (`cells`), or a still of a sequence (`sequence`). `rect` places a trimmed take in the original 720×400 coordinate system. [How the player loads them](../../docs/OCTAGON.md)

The takes hold only the exposures of the B arrangement. The other cells stay in the original sheets (`video/assets/sheets/`), which the scene loads for another arrangement.

The first octagon holds pose 18 and eases just the lips through exposures 17 to 15 as the frame moves. The Street shot (`take-st.webm`) keeps the separate performance from the 640×360 edit. `python webm/street.py` removes the border, sharpens and upscales that take to 1248×702.

### Singer

All ten poses (`take-poses.webm`) are keyed from Mortdani's 1080p blue-screen footage, at 1920×1080. The expression take (`take-vox.webm`) contains 60 lower-face frames followed by 10 blinks. Each lower face moves the HD jaw and blends the mouth inside it. A continuous warp carries jaw motion through the neck and shoulders while the eye anchor stays fixed. The score still addresses all 120 combinations. Pose frame numbers are 50, 131, 237, 322, 479, 515, 36, 637, 451 and 543.

The 244 moving Octagon exposures use the same blue-screen source. `sourceFrames` in `takes.json` records the zero-based frame of each one. The cells keep the original eye and sign anchors. The microphone, hat, throw and backing performances use sharpened frames from the original project sheets. Those performances were filmed separately.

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
