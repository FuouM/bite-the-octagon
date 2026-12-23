# 八角形を噛む · Bite the Octagon · V9

**Audio by mortdani**  ·  41.58 seconds  ·  1920 × 1080  ·  30 fps project timeline  ·  60 fps clean export

Open the editor or run **Render.cmd** from the repository root. The selected cut is **B · Cut paper**. The table uses the clock iris. The STOP sign stays clear as Jack turns toward it. The end card credits the audio to mortdani. No older project is needed.

## The opening portrait

Watch the [live cut](https://mistermeangreen.github.io/bite-the-octagon/?project=octagon&playback=live&t=3) from 3.00 to 3.52 seconds. The octagon grows out of the piano shot and pulls toward the camera. Playing the full take inside it made Jack look like he was already talking before the gasp. Holding the whole face made him look frozen.

In the `wire` section of the [score](../../projects/octagon/video/scenes/_score.ts), exposure 18 holds the eyes, hair and shoulders in place. From 3.105 to 3.510 seconds, the lips ease through exposures 17, 16 and 15. Four nested ellipses soften the blend inside the beard. The same transform moves both layers and the octagon. To change the expression without changing the camera, edit the 0.405-second envelope.

## The singer and the spoken cut

The [live clips](../../webm/clips/README.md) separate ten HD poses from the mouth shapes and blinks. The jaw moves into the neck and shoulders while the eyes stay put. Carrying that movement through one continuous surface avoids a second beard line below the lower lip. Check the monochrome close-up around 16.56 seconds, where a seam is easiest to spot.

At 27.994 seconds the tunnel cuts to “What’s the word on the street?” The HD footage contains a different performance. The original 640 × 360 take keeps the right mouth shapes. [street.py](../../webm/street.py) trims the black edge, holds the clean end frames and sharpens the shot at 1248 × 702 for desktop and 768 × 432 for phones. Each word still follows its own cue.

## The clean 60 fps export and optional blur

The 60 fps MP4 uses 2,495 frames and the original stereo mix. The clean pass draws the score once at each frame time. A separate 12-sample blur test was stopped before completion. To reproduce that test, draw 12 evenly spaced moments across a 1/120-second exposure, a 180° shutter at 60 fps. The samples stay inside the active scene so a cut cannot bring the next shot in early. The exposure is averaged before flash and vignette. The comparison uses the canvas render of the score, so the live WebGL grain can differ.

Compare the edge of the clock iris, the sideways portrait exit at 18.10 seconds and the gates after 22.50. The sharp pass makes individual lettering easier to inspect. The blur pass shows the direction of travel. Held source frames stay held. All frame numbers in the editing notes below use the original 30 fps timeline. Double them to locate the same instant in the 60 fps file.

The [video-only page](https://mistermeangreen.github.io/bite-the-octagon/watch.html) retains the lighter 720p30 WebM. The live player draws the score against the audio clock and can skip picture updates if rendering falls behind.

## End card

In `projects/octagon/video/scenes/_score.ts`, find `audioCredit` to change the name. At 38.26 seconds, 音源　mortdani rises below the brush title. The smaller アストラ 6.3 で制作 follows at 38.42 seconds. Both leave with the picture.

## Choose the portraits

The project opens with **B · Cut paper**. For a direct comparison, start at 16.8 seconds and watch through 18.4. The portraits occupy frames 516–542, counting from zero. They give way to the close-up on frame 543.

| Version | Motion and styling | Windows | Terminal |
| --- | --- | --- | --- |
| A · Contact sheet | Three film frames slide in one after another. A red mark travels along the perforated edge. | **Choose_A.cmd** | `bun choose.ts A` |
| B · Cut paper | The panels tilt against each other. A sliver of red follows the silhouette of the featured face. | **Choose_B.cmd** | `bun choose.ts B` |
| C · Accordion | Brass shutters open in sequence. Each portrait expands in turn while the other two narrow. | **Choose_C.cmd** | `bun choose.ts C` |

Run a selector from the extracted folder and open or reload the project. To check the current choice, run `bun choose.ts` with no arguments. **Render.cmd** exports the selected version as `Bite_the_Octagon_v9A.mp4`, `Bite_the_Octagon_v9.mp4` or `Bite_the_Octagon_v9C.mp4`. Changing the selection only updates one letter in `video/scenes/_panels.ts`. The clock hand still leads into 「ごめん。」 in all three versions.

To tune the motion, find `function triptych` in `video/scenes/_score.ts`. Its `times` array follows the muted REAPER guide on track 42. The emphasis moves from the top portrait on *bo* (17.1699 s) to the middle on *ku* (17.3910 s), down to the bottom on *o* (17.6188 s) and back to the middle on *do* (17.8766 s). All three styles use the same source frames.

## Find the Elmo cameos

Frame ranges include both endpoints. All six appearances are shared by the three portrait settings.

| Frames | Seconds | Where to look |
| --- | --- | --- |
| 150–155 | 5.00–5.17 | Elmo peers over the right end of the bar across 隠. |
| 576–598 | 19.20–19.93 | Elmo looks over the left octagonal portrait. |
| 583–607 | 19.43–20.23 | The right portrait answers. Both are visible together through frame 598. |
| 789–809 | 26.30–26.97 | Elmo peeks above the bottom edge beside the dancer on the right. |
| 799–817 | 26.63–27.23 | A second Elmo joins from the left. Both stay above the lyric strip. |
| 1004–1018 | 33.47–33.93 | The original peek over WE stays in place. |

All the cameos use the 144 × 80 crop in `video/assets/peek.png`. It comes from the supplied `Sesame Street Jack Black defines Octagon.mp4`, frame 1979 at 66.066 seconds. The source clip is unnecessary for rendering. Set `extraPeeks` to `false` in `video/scenes/_panels.ts` to leave just the original WE peek from V7. The portrait selector preserves that setting.

## Typography

| Role in the score | Face | Use |
| --- | --- | --- |
| Lead | Kaisei Tokumin ExtraBold | Rounded terminals in the verse, the table scene and both credits |
| Fat | Reggae One | Sharp strokes in the red panels and chorus |
| Cond | Bangers | English exclamations, signs and the chant |
| Brush | Yuji Mai | Japanese end title |
| Fell | IM FELL English SC | Optional small caps for new English lines |
| Song | Noto Serif CJK JP | Small lyric strip and clock numerals |

The video loads its own character subsets. To set new characters, substitute the corresponding full font under the same file name in `video/assets`, or update the font loader in `cabaret.ts`. The original font licenses are in Notices and `video/assets`.

### Motion footage

`Motion_Frames.csv` pairs each featured performance exposure with a project pose, a source rectangle and the corresponding time in the REAPER edit. A half step is a real frame from the supplied Octagon1080p.mp4. The source-frame field is zero-based and is populated for these additional exposures. At whole steps the edit keeps the existing cutouts. Flow tracking adjusts only the alpha masks on the new exposures. The face pixels come from the source with a matching color and sharpness treatment. The separate puppet shots keep their held poses between vowels.

## Open the edit

The finished MP4 plays on its own. To change the edit on Windows, extract this archive to a short local path. Install [Bun 1.4 or later](https://bun.sh/), [Google Chrome](https://www.google.com/chrome/) and [FFmpeg](https://ffmpeg.org/download.html) with libx264 and AAC on your PATH. Use a current Git install for the studio's change indicators.

1. Run **Open_Editor.cmd**. The first launch downloads the packages in the two Bun lockfiles and runs the editor checks. It registers the included Lyric-Sync workspace with Bun. Keep the two folders together.
2. Open [the local project](http://127.0.0.1:5173/?project=octagon) if the browser hasn't opened. Press Space for playback, comma and period to step frames, or the bracket keys to move between shots.
3. Run **Render.cmd** to export the edit with the CPU encoder. Find the result under `projects/octagon/out/`. The render uses lossless segments and needs several GB of free space.

If Chrome lives outside its usual installation folder, set the environment variable `PVE_CHROME` to the full path of the Chrome executable. The editor uses the standard installation by default.

On macOS or Linux use `bun studio.ts` and `bun studio.ts render` in the extracted directory. To check the project files without starting the studio, run `bun studio.ts check`. No alignment model downloads are needed for this calibrated song. On a CPU-only Linux machine, run `ONNXRUNTIME_NODE_INSTALL=skip bun studio.ts check` before launching to skip the optional CUDA download. This archive contains the editor and Lyric-Sync sources, song and graphics. It omits platform-specific installed packages, sample projects and render caches.

## Change the cut

The project lives in `projects/octagon/`.

| File | What to change |
| --- | --- |
| `video/video.json` | The 19 shot boundaries, editorial notes, named hits, frame rate and global film treatment. |
| `video/scenes/_ink.ts` | Pen masks and the motion of 49 Japanese characters. The chosen typefaces supply the visible ink. Latin words can separate by letter. |
| `video/scenes/_wire.ts` | Tracked paths of the wire in the original artwork. |
| `video/scenes/cabaret.ts` | The PVE scene, font loader, sprite sheets and shot library shared by all clips. |
| `video/scenes/_panels.ts` | Chooses the right-hand portraits and controls the additional peeks. |
| `video/scenes/_version.ts` | Keeps the table transition on B, the clock iris. The previous drop remains available as A in this file. |
| `video/scenes/_score.ts` | The drawings, camera moves, text positions, mouths, repeated performances and transitions. Search for the clip ID. |
| `video/assets/cues.json` | Onsets for the visible Japanese characters, vowel cuts, spoken English, percussion and lead notes. Times are absolute seconds on the mix. |
| `video/assets/j.json` | Octagon footage with frame rectangles, eye anchors, mouth shapes and tracked sign positions. Other named sets use the same sprite format. |
| `video/assets/jmid.json` | Extra HD cutouts. Each entry stores its position in the original take and the matched source frame. |
| `user_input/mix.wav` | The unchanged supplied audio. The guide stem is for analysis only. |
| `user_input/lyrics.map.json` | Lyric-Sync mapping between the Japanese writing, romaji and loose English glosses. |
| `generated/` | Lyric-Sync timing, lyric and audio feature data for the editor. |

Changing clip boundaries keeps the musical cues in place. If you retime the recording, update the absolute cue sheet and song timing together. For new Japanese text, use a font that contains the additional characters. The bundled fonts contain only the characters needed for this edit and a small set of extras.

## Editing stroke shapes

The ready-to-render scene contains all of its pen masks. To change a mask, edit the centerlines in `Stroke_Tools/build_masks.py` in the top-level folder. The 100-unit grid has a baseline at 88. A slash separates groups. Each entry is a series of x and y coordinates. Adjacent strokes sometimes travel together for readability. Small punctuation and extra title characters can enter as a single piece.

With Python, NumPy and OpenCV installed, run `python Stroke_Tools/build_masks.py` from the top-level folder to regenerate the geometry. The script preserves the motion code below the masks. Make a copy first if you have manually edited the mask paths. These Python packages are optional and play no part in the editor or render.

## Retiming the edit

Open `Vocal_Timing.csv` at the root of this archive to jump from a REAPER position to the matching shot and zero-based frame. Subtract 0.576923 seconds from a project time to find it in the stereo mix. Type, syllable and sample rows can coincide. The nearest frame is a guide for editing. An entrance may anticipate the sound.

Track 42 is a muted vowel guide. The pitched mix is the listening reference. The sample rows include the source time and playback rate of the unmuted takes. The cutout poses deliberately hold between vowels. The spoken passages use the original performance.

## Adjusting the swing

Open `video/scenes/_score.ts`. The rows of `throws` follow the phrases in `video/assets/cues.json`. Each number is a rotation in radians for one character. A positive number swings clockwise first. Change the sign to reverse it. Use 0.17 for about 10°, 0.35 for 20° or zero to remove the main swing. Repeated accents live just below the comment about the second impact. The bottom lyric strip stays steady.

- `pendulum` controls the pickup, first hit, return and small final swing. The second argument sets the duration in beats. `rebound` controls the separate vertical bounce.
- For the reference shot, find `17.90`. The arrays `travel`, `tilt` and `opacity` start at master frame 537. Index 6 gives the leftward overshoot on frame 543. The singer remains under `skip===2`. Look for `function triptych` to edit the moving portraits.
- For handoffs, find `Eye-line match` for the short nods and `AE_TRANSITION_BEGIN` for all eight graphic moves. The latter are drawn over the individual scenes using absolute mix time.
- For the cutout poses, search for `vox` and `mic`. `Mouths.html` in the After Effects edition shows the character poses. The direct vocal samples keep their own source timing.

`Motion_Cues.csv` pairs the most useful edit points with the matching REAPER positions and the names to search for in the score. All cue sheets use zero-based frames. The table cues name the older transition settings explicitly. The default cut uses the clock iris.

## Treatment

Take the round shape out of the original film and give it eight sides. Follow the moving eye, then the circle in the lyric, the brass clocks, the procession of octagonal gates and the real prop in Jack's hand. The final sign shrinks until it frames the crescent above the alley.

| Seconds | Picture and sound |
| --- | --- |
| 0–3.52 | Match the original MV at about 3m37.57s. A spark follows the wire toward the eye. Jack appears in miniature in the piano scene. |
| 3.52–7.47 | Punch in on the gasp. The singer takes the chair. A moving strip briefly hides his eyes on 隠. Keep the stage clear for the first solo. |
| 7.47–11.39 | Draw ○ into an octagon at 8.61. Two different reactions appear on successive beats. STOP interrupts at 10.92. |
| 11.39–15.12 | Follow the clock hand to the opening bracket. The quote rises between the two guests. Move the camera into the wall of clocks and carry the lyric around the face. |
| 15.12–18.95 | The gong brings down strips of paper. Keep the singers monochrome and print the question in red. EIGHT rocks over the 8. The three portraits exit as the question flickers left. |
| 18.95–22.50 | Return to warm color. Seat Jack in the painted frame. Cut deeper through the room on the gongs and open the brass octagon on the microphone take. |
| 22.50–27.99 | Each gate is another copy of the same clock. Arc past the blue dancers and through the microphone handoff. Red and pink costumes take turns flanking the lead. |
| 27.99–33.23 | Use the matching spoken take and time the words individually. Return through the gates with eight faces around the microphone. The hat gesture leads into a ring of STOP signs. |
| 33.23–37.04 | Follow Jack's hand and sign. Build OC, TA and GON from the shouted samples. On the repeat, give each syllable the left half of the screen. |
| 37.04–41.58 | The last impact contracts into a portrait. A slim clock dissolves over the crescent. The brush title 八角形を噛む and 八 seal appear, followed by 音源　mortdani and アストラ 6.3 で制作. |

## Sources and checks

The mix, REAPER edit, original ZUTOMAYO video, Octagon footage and other Jack Black clips came from the supplied files. The two reference edits informed the staging. The drawn parody suggested replacing the sitter inside the original rooms. The live-action edit suggested hard changes of scale, duplicated singers, bold red type and the run through repeated gates. The lead combines the existing cutouts with additional frames from the supplied `Octagon1080p.mp4`. The red, pink and blue dance sequences come from `Nickelodeon KCAs - Jack Black-19722986.mp4`. The edit uses the supplied performances throughout.

The PVE project check reports 15 off-grid cut warnings. These cuts follow the vocal and instrumental accents intentionally. The V9 movie retains the approved stereo mix. Render.cmd uses the supplied full-length WAV for a fresh AAC encode, including the short tail after the last whole picture frame.

[Probable Video Editor](https://github.com/FuouM/probable-video-editor/tree/5c16c1d1d6a535b1952d249193b05a96390fc848) and [Lyric-Sync](https://github.com/FuouM/Lyric-Sync) are included with their licenses. Additional font notices are under Notices and video/assets.
