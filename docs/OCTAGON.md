# Bite the Octagon edition

This repository is a fork of [Probable Video Editor](https://github.com/FuouM/probable-video-editor) (pve) with one video, `octagon`. The engine, the studio, the web player and the CLI are those of pve. [`docs/SITE.md`](SITE.md) is the player guide of pve, and [`docs/ENGINE.md`](ENGINE.md) is its engine guide.

## What differs from pve

| Part | Difference |
|---|---|
| `projects/` | Only `octagon`. The videos of pve are not here, and neither are the tests and golden stills that need them. |
| `Lyric-Sync/` | A copy of Lyric-Sync inside the repository. pve has it as a sibling folder. `studio.ts` links the copy. |
| `.gitignore` | The song, the site MP3 and the web packs of the footage are in git. The repository has no CI and no release assets, so a clone can build the site. |
| `bunfig.toml` | `bun test` leaves out the Lyric-Sync copy and the one pve test that reads the videos of pve. |
| `app/src/ui/apple-audio.ts` | The sound on an iPhone or an iPad (see "iPhone sound"). `app/site/player.ts` picks it there. |
| `app/site/edition.ts` | A phone opens at 960 x 540, and the menu bar leads to this repository and to `watch.html`. `app/site/boot.ts` imports it first. |
| `app/public/` | `watch.html` and `bite-the-octagon.webm`, the recording of the player. |
| Root files | `studio.ts`, `choose.ts`, the `.cmd` launchers, `Notices/`, `webm/`. |

Every other file is the file of pve. Keep it that way: a change to the engine or the player goes to pve first.

The automatic quality of the player (RES: Auto) came from the pve branch `claude/project-thread-cy5ftc` (pull request 47) before pve merged it. When pve merges it, `git merge upstream/main` takes its final form. Until then, a later change of pve can touch the same lines (pull request 48, the EFFECTS setting, did): keep both sides in `app/site/player.ts`, `app/site/index.html`, `packages/engine/src/gl.ts` and `docs/SITE.md`, and make `docs/ENGINE-INDEX.md` again with `bun run pve index`.

## Take the changes of pve

```sh
git fetch upstream
git merge upstream/main
```

`upstream` is the pve repository. A conflict in a shared file takes the side of pve. A file of a video of pve that the merge brings back is deleted again (`git rm -r projects/<id>`). After the merge:

```sh
bun install
bun run typecheck
bun test
bun run pve check -p octagon
bun run site:data -- octagon --keep-audio
```

## Pictures

All pictures are assets of `projects/octagon/video/library.json`.

| Asset | Holds |
|---|---|
| `take-*` (footage, `assets/takes/`) | The filmed takes as VP9 WebM, most with transparency. `takes.json` says what each frame is. |
| `bg` (set) | The 27 held backgrounds. |
| `cells` (set) | The cell tables of the performer banks: the place and the anchors of each exposure. |
| `sheets` (set) | The original sheets. Only an arrangement other than B reads them (`choose.ts`, `_version.ts`). |
| `cues`, `takes` | The score data and the frame table of the takes. |
| `stop`, `peek`, the six fonts | Stills and type. |

The takes name their colour matrix (BT.601). pve reads a file of 1280 px or more without a matrix as BT.709, which would shift the colours of the larger takes.

### How the takes load

The video has one scene file, `scenes/cabaret.ts`. The score (`_score.ts`) draws each frame on one canvas, so a take is a set of pictures for `drawImage`. The scene reads them with `footageFrames` of pve, a few frames at a time, when the song needs them (`scenes/_takes.ts`):

1. At load, the score runs once on a canvas that only takes notes. This gives the pictures of each moment.
2. Before a frame, a frame step (`ctx.beforeFrame`) asks for the pictures of that frame. A still and an export wait for them. Playback shows the frame a little late.
3. In the background, the pictures that show next load in the order of the song, from the place where the song is.
4. On a computer the page keeps all pictures (about 1.43 GB at 1x). A limit below the total made the page load pictures again for as long as the song played. A phone keeps 384 MB: the pictures that show soonest stay.

A picture is cut to the part that shows (`trim` of `footageFrames`), so the clear border of a transparent take costs no memory and no drawing. The store keeps where that part sits in the frame (`Still.at`), and `cut()` and `plate()` in `_score.ts` place it.

The singer is a take of its own, `singer` in `cabaret.ts`. Each of the 120 pairs of a pose and an expression is a finished picture: the patch, the jaw and the eyelids are done once, before the song shows it, by the same code as before. Change `applyLids` or `articulate` and the pictures follow, there is no file to make again. The ring of eight faces uses smaller copies (0.6x), because a large picture that is drawn small costs time in every frame.

## Resolution

On a computer RES is on Auto, the automatic quality of pve (see `docs/SITE.md`). It makes the render targets of the engine smaller while the song plays on a slow computer. The cost of this video is its canvas, so `cabaret.ts` draws on a canvas of the size that the player draws now (`liveFactorOf`), and keeps one canvas for each size. A visitor who wants every pixel picks 1x in RES.

A phone opens at 0.5x (960 x 540) and stays there, as before. At the output scale 0.5x a picture shows at half its size. A take wider than 960 px has a small web pack of pve. The scene makes the other takes and the backgrounds smaller as they load, so the page holds a quarter of their pixels.

`tests/octagon-takes.test.ts` runs the score the same way and fails when it draws a picture that no take holds.

## iPhone sound

Safari on an iPhone loads no sound before the tap. A seek that is made before the element makes sound never ends: the element reports the new time, plays from 0 and holds back every later seek. `AppleAudioEngine` (`app/src/ui/apple-audio.ts`) plays the song with the audio element of the phone, started inside the tap. It never seeks before the element makes sound. Then it jumps once and checks that the jump landed, with the opening muted until then. This was confirmed on a real iPhone. Every other device uses the audio engine of pve.

- `appleTouch()` finds an iPhone, an iPod or an iPad.
- `?debug=audio` shows the steps of the audio element on the page, for a phone without a console.
- `tests/apple-audio.test.js` holds its tests.

## Publish the site

The site is the branch `gh-pages`. It is updated by hand, together with `main`, with the same commit message.

```sh
bun run site:data -- octagon --keep-audio   # only after a source changed
bun run site:build                          # writes out/site/
```

Copy `out/site/` over a worktree of `gh-pages` and keep the old hashed files of `assets/`, so that an open page can still load them. A Windows checkout turns `index.html` and `watch.html` into CRLF: change them back to LF before the commit.

`site:data` makes the web packs of the takes (`projects/octagon/site/*.h264` and `site/footage/`). Commit them with the snapshot.
