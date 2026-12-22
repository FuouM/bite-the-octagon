# Teto as an exportable character (research)

Status: done, kept as a record. The package `packages/characters` (`@pve/characters`) came from this plan. The text below describes the code before the move, so its file names and line numbers in `projects/igaku/video/scenes/` are old. For the code of today, read "Puppets" in [`docs/ENGINE.md`](../ENGINE.md).

Scope: how to turn Teto (the main character of `igaku`) into a character that other projects, the studio, the web player or outside tools can use. Every claim about the code has a `file:line` reference. A claim that this research did not check in the code or by a run has the tag `[INFERENCE]`.

## 1. Current state map

### 1.1 The engine side (no project names)

The figure system is engine code in `packages/engine/src/figure/`. It has about 12,300 lines without the bench files.

| Symbol | Where | Does |
|---|---|---|
| `figure(spec)` | `packages/engine/src/figure/character.ts:151` | Builds a `Character` from proportions, style, springs, hooks and parts (`CharacterSpec`, `character.ts:29-38`). |
| `Character.solve` | `character.ts:71-88` | Solves the rig, the spring lag, then each part in order. Parts read the volumes and channels of the parts before them. |
| `Character.paint2d` | `character.ts:96` | Paints all pieces on Canvas2D in draw order. |
| `CharacterGL` | `character.ts:208`, `draw` at `character.ts:289`, `reserve` at `character.ts:274`, `render` at `character.ts:388`, `clear` at `character.ts:413` | The GPU painter. One three.js group per figure instance. Held instances are placed again without a build. |
| `GpuFigures` | `packages/engine/src/figure/layer.ts:15-18` | The interface of GPU figures between the cuts of a layer. |
| `FigureLayer` | `layer.ts:46`, `figureLayerOf` at `layer.ts:33` | The engine's generic host: a Canvas2D layer with GPU figures between its cuts. |
| `FigureStyle`, `StyleSpec` | `packages/engine/src/figure/style.ts:58`, `style.ts:28-43` | Inks (ink, paper, accent), tone, line widths, stitch, halftone, sheet calibration. Only one accent ink exists (`style.ts:30-32`). |
| `Ink` | `packages/engine/src/figure/ink.ts:7-11` | The ink context of a draw. It carries the style (`ink.ts:10`). |
| `Part`, channels | `packages/engine/src/figure/part.ts:223`, `part.ts:66-83` | The part contract. A part never names another part (`part.ts:3`). |
| `figureKind`, `recordFigure` | `packages/engine/src/figure/show.ts:59`, `show.ts:78` | The figure pass of `pve still --figures`. |
| `rigBoard`, `RigFigure`, `rigCapture` | `packages/engine/src/rig.ts:531`, `rig.ts:61`, `rig.ts:186` | The `pve rig` board contract. |
| Mannequin | `packages/engine/src/figure/mannequin.ts:1-24` | A complete engine character. `drawMannequin` routes to 2D or GPU on a `FigureLayer` (`mannequin.ts:756-770`). `mannequinRig` is its board (`mannequin.ts:831-859`). |

The mannequin is the precedent for a reusable character: data and draw entry points in one module, a `figureKind` (`mannequin.ts:741-750`), a GPU route on the engine `FigureLayer` (`mannequin.ts:763-769`) and a rig board (`mannequin.ts:862`).

### 1.2 The project side (Teto's data and glue)

All files are in `projects/igaku/video/scenes/`.

| File | Lines | Kind | Holds | Project imports |
|---|---|---|---|---|
| `_teto2d.ts` | 693 | data + glue | `TetoPose` (`_teto2d.ts:71-104`), `TETO_STYLE` (`:110-116`), `TETO_PROPORTIONS` (`:134-163`), springs (`:167-182`), hand contacts (`:197-201`), `handsOf` (`:210-216`), `TETO_LEGWEAR` (`:225-235`), cloth wear and garments (`:242-497`), `TETO` (`:499-526`), drill helpers (`:534-566`), `lastDrills` (`:573`), `tetoSolve` (`:577-583`), the renderer hook (`:588-591`), figure kind `teto` (`:595-604`), `drawTeto` (`:610-615`), `drawTetoCanvas` (`:622-629`), `bodyVols` (`:641`), `tetoProbe` (`:661`) | `_print2d` (`:29`), `_torsogl` (`:36`), `_armgl` (`:37`), `_handrig` (`:43`), `_bootgl` (`:44`), `_headgl` (`:47`), `_tetoface` (`:49`), `_tetohair` (`:52`), `_tetoprops` (`:53`), `_genes` (`:58`) |
| `_tetogl.ts` | 133 | glue | `TetoGL` (`_tetogl.ts:17-19`), one painter per print page (`:21-27`), `reserveFigures` (`:30`), `holdFigures` (`:48`), `prebuildFigures` (`:68`), `printedFigures` (`:84`), `installTetoGL` (`:100-133`) | `_print2d` (`:13`), `_teto2d` (`:14`) |
| `_tetoface.ts` | 351 | data + Canvas2D art | `TETO_FACE_LATHE` (`_tetoface.ts:26`), `TETO_HEAD` (`:36`), card art (`:126-169`), `TETO_FACE` (`:178`) | `_print2d` (`:18`), `_tetohair` (`:19`), `_headmat` (`:20`) |
| `_tetohair.ts` | 196 | data | `HAIR` (`_tetohair.ts:128`), drills (`:174`), `TETO_HAIR_PLAIN` (`:188`), `TETO_HAIR` (`:196`) | none (engine only, `:6-8`) |
| `_torsogl.ts` | 219 | data + Canvas2D art | `BODICE_RINGS` (`_torsogl.ts:22`), `PEPLUM_RINGS` (`:35`), `TETO_TOP` (`:88`) | `_print2d` (`:19`) |
| `_armgl.ts` | 74 | data + Canvas2D art | `TETO_SLEEVE` (`_armgl.ts:23`) | `_print2d` (`:13`), `_torsogl` (`:14`) |
| `_bootgl.ts` | 78 | data | `TETO_BOOT` (`_bootgl.ts:11`) | none |
| `_handrig.ts` | 29 | data | `TETO_HAND` (`_handrig.ts:9`) | `_handgl` (`:6`) |
| `_handgl.ts` | 14 | data | `TETO_HAND_LOOK` (`_handgl.ts:7`) | none |
| `_headgl.ts` | 87 | three.js build | `makeHead`, `poseHead` (`_headgl.ts:34`, `:78`) | `_teto2d` type (`:14`), `_tetohair` (`:15`), `_tetoface` (`:16`) |
| `_headmat.ts` | 98 | GLSL strings | card shaders (`_headmat.ts:6`, `:38`, `:74`, `:89`) | none |
| `_tetoprops.ts` | 304 | igaku parts | `lastProps` (`_tetoprops.ts:27`), phone grip (`:43-87`), `phonePart` (`:124`), `variantPart` (`:217`) | `_teto2d` type (`:22`), `_genes` (`:23`), `_variantgl` (`:24`) |
| `_genes.ts` | 631 | igaku story | variant genes (`_genes.ts:1-9`), `GENERA` (`:44`) | `_print2d` (`:10`), `_teto2d` type (`:11`) |
| `_variantgl.ts` | 534 | igaku story GPU | gene geometry (`_variantgl.ts:1-14`) | `_print2d` (`:22`), `_genes` (`:23-26`), `_tetohair` (`:28`) |
| `_gait.ts` | 172 | motion library | `act` (`_gait.ts:57`), `ACTS` (`:21`) | `_teto2d` (`:11`) |

Character data and generic glue: `_teto2d`, `_tetoface`, `_tetohair`, `_torsogl`, `_armgl`, `_bootgl`, `_handrig`, `_handgl`, `_headgl`, `_headmat`, `_gait`. That is about 2,000 lines. Story data that belongs to igaku: `_tetoprops`, `_genes`, `_variantgl`, the named poses in `_kit.ts`.

### 1.3 What Teto depends on

**The print sheet (`_print2d.ts`).** The style takes its inks from `P` and `tone` of the print (`_teto2d.ts:110-116`). `P.red` and `P.green` come from the 3D palette `C` of `_rig3d.ts` (`_print2d.ts:19`, `_print2d.ts:34-35`, `_rig3d.ts:29-36`). `_rig3d.ts` imports the hb-gpu glyphs, the stage and the text mask (`_rig3d.ts:18-20`). So an import of `_teto2d.ts` loads the igaku 3D rig and the glyph modules. The GPU calibration `PIECE_SHEET` is a print value (`_print2d.ts:44-46`). The Canvas2D art reads `P` directly, not the style: `_torsogl.ts:59-78`, `_armgl.ts:18-19`, `_tetoface.ts:131-160`. The face card uses the font family `FONT.mono` (`_tetoface.ts:142`), and `print2d` loads that font from the igaku assets (`_print2d.ts:664-669`).

**The GPU host.** `installTetoGL` finds the print of a context with `sheetOf` (`_tetogl.ts:116`), checks the plate flag `Print2D.gpu` (`_tetogl.ts:118`, `_print2d.ts:352`) and cuts the sheet with a crispness (`_tetogl.ts:126`, `_print2d.ts:390`). The print's `SheetFigures` (`_print2d.ts:179-183`) is a second form of the engine's `GpuFigures` (`layer.ts:15-18`) with a mask flag and `crisp`. The figure pass surface is the print sheet (`_teto2d.ts:597-602`, `_print2d.ts:505-514`).

**Colours in the data.** Many GPU colours are numbers inside the data, not style values: the sleeve shader (`_armgl.ts:61`, `:69-70`), the boot leather and metal (`_bootgl.ts:69-76`), the hand look (`_handgl.ts:7-14`), the face ink (`_tetoface.ts:22`). They are calibrated to the print's sheet bytes (`_tetogl.ts:7-8`).

**Time helpers, audio, lyrics.** `_teto2d.ts` itself reads no audio and no time grid. Its motion comes from the caller (`TetoMotion`, `_teto2d.ts:107`). The music lives in `_kit.ts`: `pose` holds time on a 24 fps grid with `hold` of the print (`_kit.ts:122`, `_print2d.ts:711`), reads the kick, the snare, the melody pitch and the vocal (`_kit.ts:123-125`), the bar and the beat of `_time.ts` (`_kit.ts:17`, `_time.ts:6-7`, 170 BPM), and does lip-sync from the lyrics (`_kit.ts:233-236`).

**The scene context.** `_teto2d.ts` does not read the scene context. The GPU painter takes the renderer of the print (`_tetogl.ts:25`). The fonts need `ctx.assets` (`_print2d.ts:665-667`).

**Story fields in the pose.** `TetoPose` carries igaku fields: the held phone (`_teto2d.ts:74`), the genes (`:88-92`) and Canvas2D callbacks `under`, `underCaps`, `hips`, `over` (`:93-103`). `TETO` lists two igaku parts, `variantPart` and `phonePart` (`_teto2d.ts:517`, `:523`). The cloth solve reads the gene legs (`_teto2d.ts:322-328`). The hands grip the phone (`_teto2d.ts:215`).

**Module state.** `lastDrills` (`_teto2d.ts:573`), the renderer hook (`:588`), `canvasDraw` (`:618`), `lastProps` (`_tetoprops.ts:27`), and in `_tetogl.ts` the page painters (`:21`), `holding` (`:36`), `prebuilt` (`:60`) and `crispness` (`:80`).

### 1.4 Where project code reaches into her internals

| Reach | Where it is defined | Callers |
|---|---|---|
| `drawTeto` routing (GPU hook first, Canvas2D when it refuses) | `_teto2d.ts:610-615`, hook at `:588-591` | `_kit.ts:254` (`tetoAt`), `_papers.ts:56`, `pre.ts:730`, `rig.ts:158`, `teto-proof-board.ts:65-128`, `teto2d-board.ts:18-32`, `tetogl-board.ts:53-59` |
| `drawTetoCanvas` (hook off) | `_teto2d.ts:622-629` | `rig.ts:167` |
| `installTetoGL` (sets the hook) | `_tetogl.ts:100-133` | at import of `_kit.ts` (`_kit.ts:20`), `rig.ts:15`, `teto-proof-board.ts:17`, `tetogl-board.ts:16` |
| GPU warm-up draw at print creation | `_kit.ts:23-30` | every plate that imports `_kit.ts` |
| `holdFigures` | `_tetogl.ts:48` | `onTwos` (`_kit.ts:360`) |
| `prebuildFigures` | `_tetogl.ts:68` | `prebuildTwos` (`_kit.ts:391-394`), `chorus.ts:114` |
| `reserveFigures` | `_tetogl.ts:30` | `chorus.ts:35`, `chorus.ts:118` |
| `printedFigures` | `_tetogl.ts:84` | `_papers.ts:8`, `_papers.ts:56` |
| `lastDrills` (read after a draw) | `_teto2d.ts:573`, written by `tetoSolve` at `:577-583` | `intro.ts:638`, `:693`, `:809`, `:828`, `pre.ts:740`, `verse1.ts:820`, `verse2.ts:433` |
| Drill helpers | `drawDrillSpiral` `_teto2d.ts:534`, `drawDrillAt` `:551`, `drillInks` `:563` | `verse1.ts:18`, `verse2.ts:27` |
| `tetoSolve` direct | `_teto2d.ts:577` | `verse1.ts:18`, `_tetogl.ts:130` |
| `lastProps` (phone place) | `_tetoprops.ts:27`, written at `:183` | `verse2.ts:725-726` |
| Named poses `pose()` | `_kit.ts:121-238`, `PoseName` at `_kit.ts:55` | `teto()` `_kit.ts:244-247`, `rig.ts:11`, `outro.ts:275`, `verse2.ts:416`, `verse2.ts:722` |
| `tetoAt` | `_kit.ts:251-255` | `interlude.ts:322`, `intro.ts:617`, `outro.ts:275`, `verse1.ts:575`, `:600`, `verse2.ts:416`, `:722` |
| `mixPoses` with a rest pose | `_kit.ts:258-275` | the scenes through `_kit.ts` |
| Acting loops `act` | `_gait.ts:57` | `rig.ts:14`, `cloth-board.ts:19`, `teto-proof-board.ts:16`, `tetogl-board.ts:14`, `pose/export.ts:25` |
| Scene drawings inside her draw (`under`, `hips`, `hide`) | `_teto2d.ts:85-103` | `_gamelab.ts:642` |
| `TetoPose` type | `_teto2d.ts:71` | about 20 files (see the import list of `_teto2d` in `projects/igaku/video/`) |
| `TETO_STYLE` | `_teto2d.ts:110` | `_chorus2.ts:12`, `_lines3d.ts:11`, `outro.ts:19`, `pre.ts:16` |
| `TETO_PROPORTIONS` | `_teto2d.ts:134` | `_chorus1.ts:10`, `_gamelab.ts:10`, `boot-board.ts:10`, `_gait.ts:11`, `pose/export.ts:26`, `pose/import.ts:20` |
| `tetoBody`, `tetoClothOf` | `_teto2d.ts:393`, `:374` | `pose/export.ts:26`, `pose/import.ts:20`, `cloth-board.ts:18` |

Two facts limit any move:

- The 2D route is off in the video. A Teto that the GPU cannot draw logs an error and is not drawn (`_tetogl.ts:94-99`, `_tetogl.ts:101-109`). The video pixels are the GPU pixels.
- The part order is a draw-order input. It sets the solve order, the GPU build order and the order of pieces at one draw order (`character.ts:36`). Materials' ranks fix the order at equal depth (`_tetogl.ts:5-6`).

### 1.5 Paths that exist already

- Rig board: `pve rig` with renderers `gpu` and `2d` and nine regression frames (`rig.ts:153-182`). The approved PNGs are in `projects/igaku/video/rig/approved/<board>/`, named after the board file (`packages/cli/src/main.ts:609`).
- Pose-Bridge: `pose/export.ts` writes Teto's skeleton frames for SMPL-X fitting (`pose/export.ts:1-19`, `pose/README.md:1-13`). It runs in Bun without a browser (`pose/README.md:23`). So the solve modules load and run in Bun.
- Figure pass: `pve still --figures` renders the figures alone on a transparent ground (`AGENTS.md:88`). `pve diff --figures` fails when a figure kind's count changes (`AGENTS.md:90`).

## 2. Options

"Exportable" can mean four things. Each option below names what it gives, its cost, its risk and its fit with the rule "The engine has no project names" (`AGENTS.md:16`).

### 2a. A character package in the repo

A workspace package, such as `packages/characters` with the import path `@pve/characters/teto/*`. The root workspaces already include `packages/*` (`package.json:5`). The engine exports its files as `./*` (`packages/engine/package.json:5-7`), and a new package can do the same.

A top-level `characters/teto/` folder that is not a workspace needs relative imports, its own `include` in a tsconfig (`AGENTS.md:118`) and a Vite path. A folder `projects/_teto/` does not work: the root and app tsconfigs exclude `projects/_*` (`tsconfig.json:5`, `app/tsconfig.json:5`).

API shape (a sketch, not code to merge):

```ts
// @pve/characters/teto/character.ts
export interface TetoPose extends FigurePose, HandParams, HairParams, FaceParams<'band', 'taped'> {
  skirtSway?: number
  drape?: boolean
  strapSway?: number
  wind?: { v: V3, phase: number }
  hide?: { drills?: boolean, legs?: boolean, ahoge?: boolean }
}

/** The slots where a project adds its own parts, in the order the video needs. */
export interface TetoSlots<P extends TetoPose> {
  afterHair?: Part<P>[]      // igaku: variantPart
  afterHands?: Part<P>[]     // igaku: phonePart
  legCaps?: (p: P, X: Xf) => Capsule[]   // igaku: gene legs and `underCaps`
  grip?: HandGrip<P>         // igaku: phoneGrip
}

export function tetoStyle(inks: { ink: string, paper: string, accent: string, tone: (v: number) => string, sheet: { ink: number, paper: number } }): FigureStyle
export function tetoCharacter<P extends TetoPose>(style: FigureStyle, slots?: TetoSlots<P>): Character<P, HandArm, LagKey>
export function tetoProbe(ch, p, t?, at?): RigProbe
export function tetoBody(ch, p, motion?, scale?, layers?)

// @pve/characters/teto/draw.ts
export interface TetoHost {          // the print sheet, or an engine FigureLayer
  readonly renderer: THREE.WebGLRenderer
  cut(figs: GpuFigures, crisp?: number): number
  surface(): FigureSurface
}
export function tetoDrawer<P extends TetoPose>(ch, o: { host: (c: CanvasRenderingContext2D) => TetoHost | null, coarseBelow?: number }): {
  draw(c, x, y, scale, p: P, motion?): TetoDrawn     // GPU when a host exists
  draw2d(c, x, y, scale, p: P, motion?): TetoDrawn   // Canvas2D
  hold(key, fn): boolean
  prebuild(key, fn): void
  reserve(c, n): void
}
export interface TetoDrawn { drills: DrillTrack[] }  // in place of the module value `lastDrills`

// @pve/characters/teto/acts.ts
export function act(ch, name: Act, t: number, yaw?: number): TetoPose
export function mixPoses(ps: readonly [TetoPose, number][]): TetoPose

// @pve/characters/teto/board.ts
export function tetoRig(o): RigFigure<TetoPose>   // as mannequinRig
```

Assets: the package ships no image. Teto is procedural. It needs one font family for the blindfold card (`_tetoface.ts:142`). The package names the family and the host loads it. The reference sheet stays in `user_input/` of igaku, which is read-only song data (`skills/pve/SKILL.md:16`).

Igaku keeps its story: the genes (`_genes.ts`), the gene geometry (`_variantgl.ts`), the phone and variant parts (`_tetoprops.ts`), the named music poses (`_kit.ts:121`), the print host and `onTwos`.

### 2b. A data-only export (JSON with a schema)

The plain numbers can be JSON: proportions (`_teto2d.ts:134-163`), springs (`:167-182`), legwear (`:225-235`), boot (`_bootgl.ts:11-78`), hand (`_handrig.ts:9-29`), sleeve numbers (`_armgl.ts:24-73`).

The data is not only numbers:

- Canvas2D art callbacks: `tipArt`, `keeperArt` (`_teto2d.ts:427-437`), `armBadgeArt` (`_armgl.ts:17-20`), the face cards (`_tetoface.ts:126-169`, wired at `:320-347`), the torso art (`_torsogl.ts:59-78`).
- GLSL strings for the face cards (`_headmat.ts:6`, `:38`, `:74`, `:89`).
- Class instances: `Lathe` (`_tetoface.ts:26`, `_tetohair.ts:13`).
- Code that turns a pose into data: the skirt lathes (`_teto2d.ts:242-266`), the cloth wear (`:308-365`), the peplum rest (`:289-301`), the hand settle hook (`:210-216`), the body volumes (`:641`).
- Pose fields that are functions (`_teto2d.ts:93-103`). `pose/export.ts` strips them with a JSON round trip (`pose/export.ts:32`).

So JSON can hold about the numeric half. The other half stays code. A JSON loader adds a second form of the same data (TS objects and JSON) and a schema to keep in step. The engine takes TS objects today, so JSON gives no new reader inside pve. JSON is useful for one case: a pose (plain fields) as an exchange format, as Pose-Bridge does now.

### 2c. Runtime targets

- **Studio.** The studio loads scene modules from `projects/*/video/scenes/*.ts` (`app/src/project.ts:12`). A scene module can import a workspace package. Hot reload keys scenes by name (`app/src/project.ts:17-38`). A change in a package file reaches the page through Vite, but this research did not check the reload of the scene that imports it. `[INFERENCE]`
- **Static web player.** The site plays the projects that have a snapshot (`app/vite.site.config.ts:26-31`). Igaku has no `projects/igaku/site/` folder now, and `docs/SITE.md:3` lists `breaked_neuro`, `god_ish` and `sardine`. The build bundles the engine and the scenes (`app/vite.site.config.ts:3-4`), so a package that a scene imports comes with it. Teto in the player needs no format change. It needs the igaku snapshot (`docs/SITE.md:112-118`), or another project that uses the package.
- **Embeddable widget.** A widget needs a WebGL renderer, a host for the cuts (the engine `FigureLayer`, `layer.ts:46`), the font, a clock and a pose source. It needs no pve `Scene`. The mannequin shows the route: `CharacterGL` on a `FigureLayer` (`mannequin.ts:763-769`). Without the print, Teto's GPU colours (calibrated to sheet bytes, `_tetogl.ts:7-8`, `_print2d.ts:44-46`) go through the `FigureLayer` decode (`layer.ts:22-28`). Her look on a plain layer can differ from the video. `[INFERENCE]` The bundle carries three.js and the figure modules. Garment bakes use `document.createElement` (`packages/engine/src/figure/bake.ts:31-32`), so the widget runs in a browser only.

### 2d. Outside formats

- **PNG sprite sheets per pose.** This fits the design best. The rig board already draws any pose at any turn on both renderers (`rig.ts:153-169`), and the figure pass gives clean figures on a transparent ground (`AGENTS.md:88`). A command can render poses x turns x frames into a sheet. Limits: the line widths follow the ink factor of the draw scale (`ink.ts:2-3`, `ink.ts:14`) and the halftone has a level of detail (`style.ts:21-24`), so a sheet is right for one size. Render one sheet per target size.
- **SVG.** Only the Canvas2D painter could record paths (`character.ts:96`). The video does not use that painter (`_tetogl.ts:94-99`), so an SVG would not match the video. The halftone is a pattern on a device px grid (`style.ts:5-6`), which gives very large SVG files. The GPU path has no vector form. Cost high, fit poor.
- **A Live2D-like layered rig.** Not possible from this design. A Live2D rig is fixed art layers with deformers. Teto is solved again for each pose: the cloth solves per pose (`garment.ts:9-11`), pieces sort per frame (`character.ts:5-7`), arm layers change with the pose (`body.ts:12-14`). A per-pose layer dump (one PNG per piece with its tag, `part.ts:32-39`) is possible, but it is not a rig.
- **glTF mesh.** The GPU path builds three.js meshes per instance (`character.ts:236-248`). A snapshot of one solved frame could go through a glTF exporter. `[INFERENCE]` Limits found in the code:
  - The legs are capsule impostors in a fragment shader, not triangles (`gpu.ts:75-83`, `legwear.ts:6-8`).
  - The materials are custom shaders (`gpu.ts:5-6`) with ink hulls (`character.ts:230`). A glTF viewer shows none of this without baked textures.
  - The meshes are dynamic and solved per pose (`gpu.ts:3`). There are no skin weights. An animation needs one mesh per frame (a point cache).
  - The depth is 2.5D. The camera is orthographic along -z (`gpu.ts:1-2`, `character.ts:210`). Drills and hair are pushed in depth for draw order (`drill.ts:9-10`, `part.ts:78-83`). A perspective camera shows these cheats.
- **Skeleton motion (SMPL-X, BVH).** This works now through Pose-Bridge (`pose/README.md:1-13`). A BVH writer from the same frames is a small step. It exports motion, not the look.

### Comparison table

| Option | Cost | Risk to the video | Engine rule | What it gives |
|---|---|---|---|---|
| 2a package in repo | Medium: move about 2,000 lines, add slots and a host interface, change imports in about 30 files | Low with the step plan of section 4 (each step pixel-identical) | Fits: the engine does not import the package | Reuse in any pve project, the studio and the player |
| 2b JSON data | High: a schema and a loader for half of the data, art and solve code stay TS | Low (new code only) | Fits | A pose exchange format. Little else inside pve |
| 2c studio and player | Low after 2a | None for the video | Fits | Teto in other videos and in the player |
| 2c widget | Medium: a small host (renderer, `FigureLayer`, clock, font) | None | Fits | Teto on a web page outside pve |
| 2d PNG sprite sheets | Low: a board or CLI mode over the existing rig board | None | Fits (CLI only) | Pictures for outside tools, one size per sheet |
| 2d SVG | High | None | Fits | A 2D look that differs from the video |
| 2d Live2D-like | Not possible as a rig | None | n/a | At most per-pose layer dumps |
| 2d glTF | High, partial | None | Fits | One posed frame without legs or look, no skinning |
| 2d SMPL-X / BVH motion | Low (exists for SMPL-X) | None | Fits | Motion for outside tools |

## 3. Recommendation

1. Do 2a: a workspace package `packages/characters` with `teto/` inside. Keep the data in TypeScript. Do not make the engine import it. Keep igaku's story parts, poses and print host in igaku.
2. Make the host an interface of the package (`TetoHost`). Igaku's `Print2D` implements it. The engine `FigureLayer` implements it through a small adapter. No engine change is needed for this.
3. Replace the module values (`lastDrills`, `lastProps`, the renderer hook, `holding`, `prebuilt`, `crispness`) with per-drawer state and return values. Do this as its own step, after the move.
4. Add a PNG sprite sheet export on top of the rig board as the first outside format. Keep SMPL-X motion through Pose-Bridge. Do not build SVG, Live2D or glTF now.
5. Do not do 2b. Use JSON only for poses.
6. Start the move only after the human says the video is stable enough. Every step changes imports in active scene files.

## 4. Migration plan

Each step keeps the igaku video pixel-identical and ends with the checks of section 5. One step is one commit (when the human asks for commits). Every pve command that starts a browser runs as `bun run pve job <command> --wait` with `PVE_NO_SERVE=1`.

**Step 0. Baseline.** Record the references before any change:
- `pve still --figures --precision float` at a fixed list of times that covers every scene that draws Teto: `intro`, `pre`, `verse1`, `verse2`, the choruses, `interlude`, `outro` and the papers plate (see the callers in section 1.4). Also the normal stills at the same times.
- `pve rig check` JSON for each named pose and act, and `pve rig check --range` over the same times.
- `pve rig regress` for `rig.ts` and `mannequin-board.ts` (the approved PNGs exist).
- `bun run determinism -p igaku`.

**Step 1. Palette through the style.** Change the Canvas2D art to read `ic.style.ink`, `ic.style.paper`, `ic.style.accent` and `ic.style.tone` instead of `P` and `tone` (`_torsogl.ts:59-78`, `_armgl.ts:18-19`, `_tetoface.ts:131-160`, `_teto2d.ts:427-437`). The strings are the same (`_teto2d.ts:110-111`), so the pixels are the same. `P.green` has no style slot (`style.ts:30-32`): move its value into Teto's face data as a named constant. Add a unit test that this constant equals `P.green`. Keep `FONT.mono` as a family name in the face data.

**Step 2. Story parts into slots.** Make `TETO` a factory with the slots `afterHair`, `afterHands`, `legCaps` and `grip`. Igaku passes `variantPart`, `phonePart`, the gene leg caps and `phoneGrip`. The part list must stay in the same order (`_teto2d.ts:505-525`), because the order is a draw-order input (`character.ts:36`). Split `TetoPose` into the base pose and igaku's extension (phone, genes, the Canvas2D callbacks). This step changes no file location.

**Step 3. Move the pure data.** Move `_tetohair`, `_handgl`, `_handrig`, `_bootgl`, `_headmat`, `_tetoface`, `_torsogl`, `_armgl` and `_headgl` into the package. After step 1 none of them imports `_print2d`. Change every import to the package path. Run `pve kit` again (`KIT.md` indexes only the scene modules, `AGENTS.md:84`). Park the old files under `.scratch/` (project rule: no hard delete).

**Step 4. Move the character core.** Move the body, the cloth, the factory, `tetoBody`, `tetoProbe`, the drill helpers and `act` (`_gait.ts`) into the package. Move `mixPoses` with its rest pose (`_kit.ts:258-275`). Keep `pose`, `teto`, `tetoAt`, `bonnou` and `onTwos` in `_kit.ts`. They hold the music direction.

**Step 5. The host and the drawer.** Move the GPU route of `_tetogl.ts` into the package behind `TetoHost`. `Print2D` gets `TetoHost` (it has `renderer`, `cut` and `surface` now, `_print2d.ts:353`, `:390`, `:505`). Keep the figure kind name `teto` (`_teto2d.ts:596`), because `pve diff --figures` compares counts by kind. Keep the error text and the refusal rules (`_tetogl.ts:101-127`). Keep `orderFrom: 0` and `coarse: COARSE_BELOW` (`_tetogl.ts:25`), because they set the order and the grids of the approved pictures (`character.ts:189-193`). Keep the warm-up draw at print creation (`_kit.ts:23-30`).

**Step 6. Module state out.** Replace `lastDrills` and `lastProps` with return values of the drawer. Callers: `intro.ts`, `pre.ts`, `verse1.ts`, `verse2.ts` (section 1.4). Keep one behaviour: on a held GPU figure the solve does not run (`character.ts:284-287`), so `lastDrills` keeps the value of an earlier solve. A scene can depend on that. Read each caller before the change.

**Step 7. A second host.** Add a board in the package (as `mannequinRig`, `mannequin.ts:831-859`) that draws Teto on an engine `FigureLayer`, outside the print. Its pictures are new, so its approved PNGs need a side-by-side review by the human. This is the first proof of reuse.

**Step 8 (optional). Sprite sheet export.** A `pve rig` mode or a board that writes poses x turns x frames as PNG sheets at a given scale.

Shims to avoid:
- No re-export of moved symbols from the old igaku paths. Change every caller.
- No alias names (`TetoPoseBase` and `TetoPose` for one thing). One name for one thing.
- No second copy of the palette: after step 1 the style is the only source of the inks.
- No third GPU figures interface. `SheetFigures` (`_print2d.ts:179-183`) and `GpuFigures` (`layer.ts:15-18`) exist already. `TetoHost.cut` takes `GpuFigures`.
- No `as never` or `any` casts to make the generic pose compile. The current part list has one cast (`_teto2d.ts:525`). Do not add more.
- No engine edit for the move. If a later step moves `holdFigures` or `prebuildFigures` into `CharacterGL`, that is an engine change and needs `bun run golden` (`AGENTS.md:9`).

Tests to add:
- **Import boundary.** A unit test that the package imports nothing from `projects/`. It can scan the import lines of the package files.
- **Style equality.** A unit test that Teto's style values in igaku equal `P`, `tone` and `PIECE_SHEET` of the print.
- **Solve fixture.** A Bun test that solves a set of poses (`tetoProbe` and `tetoBody`, as `pose/export.ts` does in Bun) and compares the JSON with a stored fixture. It catches a change of part order or data before a render.
- **Pose round trip.** A plain pose goes to JSON and back without change.
- **Determinism lint.** `pve check` scans only `video/scenes/` (`packages/cli/src/check.ts:20-28`). The package needs its own test that finds `Math.random`, `Date.now` and `performance.now`.
- **Typecheck.** Add the package to the `typecheck` script (`package.json:7`).

## 5. Verification

Run these after each step. A step passes only when all of them pass.

| Check | Command | Pass |
|---|---|---|
| Types and lint | `bun run pve gate -p igaku` | exit 0 |
| Figures alone | `pve still -p igaku <times> --figures --precision float`, then `pve diff --figures` against step 0 | max diff 0, no kind count change |
| Whole frames | `pve still -p igaku <times> --precision float`, then `pve diff` | max diff 0 |
| Rig numbers | `pve rig check -p igaku <poses>` and `--range` | JSON identical to step 0 |
| Rig pictures | `pve rig regress -p igaku` and `pve rig regress -p igaku --rig video/scenes/mannequin-board.ts` (no `PVE_ANGLE`) | `regress: pass` |
| Order | `bun run determinism -p igaku` | pass |
| Engine | `bun run golden` (no `PVE_ANGLE`) | only when a step touches `packages/engine` |
| Unit tests | `bun test` | the new tests pass |

Golden and determinism use the default backend: the approved and golden pictures were made on it (`packages/cli/src/main.ts:541` for regress, `AGENTS.md:9` for golden).

## 6. Risks

- **Draw order.** A change of the part order or of the material ranks moves pieces at equal depth (`character.ts:36`, `_tetogl.ts:5-6`). The solve fixture and the figure stills catch it.
- **Import order.** `_kit.ts` sets the GPU hook and the warm-up at import (`_kit.ts:20-30`). A move changes the order in which modules run. That can change when programs compile and when the first painter is made. The pixels should stay, but determinism can show an order fault. `[INFERENCE]`
- **Held figures.** The hold key includes the place and the scale (`_tetogl.ts:129`, `character.ts:300-301`). A drawer that builds keys in another way changes which instances are reused.
- **`lastDrills` on held frames.** See step 6.
- **Colour calibration.** The GPU data has its own colours calibrated to the print (section 1.3). On another host Teto can look different. A neutral style can need a second set of GPU colours.
- **One accent ink.** `FigureStyle` has one accent (`style.ts:30-32`). The green sticker and the red ink cannot both be style values without an engine change.
- **Lint gap.** Code outside `video/scenes/` escapes the `pve check` scans (`packages/cli/src/check.ts:20-28`).
- **Rig paths.** The approved folder name comes from the board file name (`packages/cli/src/main.ts:609`). Keep igaku's board at `video/scenes/rig.ts`.
- **Licence.** Teto's design is (c) Sen / TWINDRILL. Igaku is a non-commercial fan drawing under the TWINDRILL character guidelines (`_teto2d.ts:2-3`). A package that other projects or outside tools use extends that use.
- **Active video.** Every step edits imports in scene files that are in active work. Merge conflicts with the video work are likely.
- **The engine already names igaku once** in a comment (`packages/engine/src/gl.ts:301`). The package must not add more of that.

## 7. Open questions for the human

1. Who must use Teto first: another pve video, the web player, a web page outside pve, or outside tools? The order of steps 7 and 8 follows the answer.
2. Does the TWINDRILL guideline allow use outside igaku (other videos, a public widget, sprite sheets for outside tools)?
3. Package place and name: `packages/characters` (`@pve/characters/teto`) or another name?
4. Which items are Teto's and which are igaku's: the PATIENT blindfold, the smiley sticker, the cheek plaster, the phone? This research puts the genes and the phone in igaku and the face cards in Teto.
5. Must the package carry the print look (halftone, sheet calibration), or a neutral style plus the print style in igaku?
6. When can the move start? After the final render, or between review rounds?
7. Sprite sheets: which sizes, turns, frame rate and poses?
8. Are glTF and a Live2D-like rig still wanted with the limits of section 2d?
9. May a later step move `holdFigures` and `prebuildFigures` into the engine's `CharacterGL` (an engine change with a golden run)?
