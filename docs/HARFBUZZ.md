# HarfBuzz and hb-gpu text (igaku study)

This document records the HarfBuzz work of the `igaku` project (November 2026). Use it to decide whether to move this text path into the engine or into other projects.

Status: the code lives in `projects/igaku/` only. The engine (`packages/`) does not use it. No golden still changes.

## Summary

- HarfBuzz itself is compiled to WebAssembly. It gives shaping, variable fonts, outlines and the hb-gpu encoder. hb-gpu is the GPU glyph renderer of HarfBuzz (the Slug algorithm). It draws exact glyph coverage in the fragment shader at any scale.
- For 1500 moving glyphs, one frame costs about 2.5 ms with hb-gpu and about 337 ms with Canvas2D (CPU and GPU together).
- hb-gpu text does not match Canvas2D text pixel for pixel. With the `gamma` knob at 0.45, text of 24 px and more looks the same at 1x. Small hinted text looks softer.
- Recommendation: keep it in the project now. Make it an opt-in engine backend later, when a second project needs moving, zooming or variable type.

## Evidence files

The PNG files below are in `.scratch/igaku-hb/`. They are scratch files. Git does not keep them, so they can be gone on another machine. Run the boards again to make them (see "Rebuild and reproduce").

| File | Shows |
|---|---|
| `.scratch/igaku-hb/hb-d3d11.png` | `hbtest-board.ts` sheet on ANGLE D3D11 (glyph field, 400x zoom, X-ray) |
| `.scratch/igaku-hb/hb-gl.png` | the same sheet on ANGLE over OpenGL |
| `.scratch/igaku-hb/hb-0.1667.png`, `hb-0.6333.png`, `hb-0.8333.png` | full-size stills (D3D11) |
| `.scratch/igaku-hb/hbgl-0.1667.png`, `hbgl-0.6333.png`, `hbgl-0.8333.png` | the same stills on OpenGL |
| `.scratch/igaku-hb/canvas-d3d11.png` | `hbtest-canvas-board.ts` (the Canvas2D comparison) |
| `.scratch/igaku-hb/interop/m0.png` | interop board, Canvas2D |
| `.scratch/igaku-hb/interop/m1.png` .. `m6.png` | interop board, hb-gpu with the knobs of the "Interop study" table |
| `.scratch/igaku-hb/interop/m7-plex.png` | zoom x8 of Plex Mono 16 px: Canvas2D above, hb-gpu below |
| `.scratch/igaku-hb/interop/m8.png` | difference Canvas2D - hb-gpu (gamma 0.45), times 8 |
| `.scratch/igaku-hb/interop/m9.png` | zoom x8 of Noto Sans JP 16 px: Canvas2D above, hb-gpu below |

## What was built

### Route: the full library in WebAssembly

There were two routes: compile HarfBuzz to wasm, or port the hb-gpu encoder to TypeScript and use `harfbuzzjs` for shaping. `harfbuzzjs` 1.6.4 has no hb-gpu exports. The wasm route was cheaper and safer:

- zig comes from pip (`ziglang`) into `.scratch/tools/py`. The build takes about 7 s.
- The encoder and the GLSL come from one HarfBuzz source. The shaders are not copies: the page reads them from the wasm (`hb_gpu_shader_source`, `hb_gpu_draw_shader_source`). A rebuild against a newer HarfBuzz updates both.
- The wasm has no imports. It is a wasi reactor, and `_hb.ts` calls `_initialize()`.
- Size: 558.7 KB, 188.7 KB with gzip.

### Files

| File | Purpose |
|---|---|
| `projects/igaku/video/hb/build.ts` | Builds `video/assets/hb/igaku-hb.wasm` with zig c++. It checks the exports and prints the imports. |
| `projects/igaku/video/hb/glue.cc` | C glue: font from bytes, set variations, shape to an int array, outline to a float command stream, hb-gpu encode of a glyph or a path, shader sources, malloc and free. |
| `projects/igaku/video/hb/config.h` | The HarfBuzz configuration (see below). |
| `projects/igaku/video/hb/subset.ts` | Subsets the fonts to the characters of the video. |
| `projects/igaku/video/hb/charset.txt` | Extra characters, written by hand. Append characters here. |
| `projects/igaku/video/hb/charset.all.txt` | The full character set of the last subset run (generated). |
| `projects/igaku/video/assets/hb/igaku-hb.wasm` | The built library. |
| `projects/igaku/video/assets/type/*.ttf` + `OFL-*.txt` | The subset fonts and their licences. |
| `projects/igaku/video/scenes/_hb.ts` | The TypeScript module: loader, fonts, atlas, glyph batch. |
| `projects/igaku/video/scenes/_hbtest.ts` | Shared layout and motion of the test boards. |
| `projects/igaku/video/scenes/hbtest-board.ts` | The reproducible test board: glyph field, 400x zoom, X-ray. |
| `projects/igaku/video/scenes/hbtest-glyphs-board.ts` | The glyph field of `hbtest-board.ts` only, for the benchmark. |
| `projects/igaku/video/scenes/hbtest-canvas-board.ts` | The same glyph field with Canvas2D, for the benchmark. |
| `.scratch/igaku-hb/interop/hbinterop.ts` | The interop board (scratch). Copy it into a project's `video/scenes/` to run it. |
| `.scratch/igaku-hb/interop/*.ts` | Scratch analysis scripts for the interop PNGs (`bands.ts`, `curve.ts`, `shift.ts`, `adv.ts`, `px.ts`). |

The `hbtest*.ts` boards are the reproducible benchmark. Keep them while this document refers to them.

### Configuration

`config.h` is not `HB_TINY`. `HB_TINY` sets `HB_NO_VERTICAL` and `HB_NO_VAR`, and the video needs vertical text and variable fonts. The configuration is lean in the same way, but it keeps hb-gpu, variations, metrics, vertical layout, draw and paint. Do not set `HB_NO_ERRNO`: it redefines `errno`, and the libc++ headers of zig then do not compile.

### Fonts

| Font | Full | Subset |
|---|---|---|
| Noto Sans JP `[wght]` (google/fonts, OFL) | 9365 KB | 193.5 KB |
| Noto Serif JP `[wght]` (google/fonts, OFL) | 13256 KB | 281.3 KB |
| DotGothic16 (from `projects/sardine/video/assets/`, OFL) | 2021 KB | 81.6 KB |

The subset keeps the variation tables and the features `kern`, `palt`, `vert`, `vrt2` and `liga`. The character set (500 characters in the last run) is the union of:

- every character of `user_input/lyrics.jp.txt` and `user_input/lyrics.en.txt`,
- printable ASCII, full-width digits and Latin, half-width katakana (U+FF61 to U+FF9F), the ideographic space,
- every character of `hb/charset.txt`.

The full fonts are not committed. They stay in `.scratch/igaku-hb/fonts/`. `subset.ts` downloads them again when they are missing.

### The `_hb.ts` API

The header comment of `_hb.ts` is the reference. In short:

- `loadHb(assets)` gives `Hb`, one instance per page. Await it before you make a `GlyphAtlas` or a `GlyphBatch`.
- `hb.font(url)` gives `HbFont`, one per URL.
- `font.shape(text, { vars, features, dir })` gives `{ glyphs: [{ gid, cluster, x, y, ax, ay }], advance }` in font units, y up. `cluster` is a UTF-16 index. `features` is a comma-separated list of HarfBuzz feature strings. `dir: 'ttb'` sets vertical text. The language is always `ja`.
- `font.outline(gid, vars)`, `font.contours(gid, vars)` and `font.extents(gid, vars)` give path commands (`M`, `L`, `Q`, `C`, `Z`) and ink boxes in font units.
- `new GlyphAtlas(renderer)` is one RGBA16I integer texture, 4096 texels wide. `atlas.ref(font, gid, vars)` encodes a glyph once and gives `{ loc, x0, y0, x1, y1, upem }`. `atlas.refPath(key, cmds, upem)` encodes any outline.
- `new GlyphBatch(atlas, capacity)` draws instanced glyph quads. Call `clear()`, then `add(ref, { x, y, size, rot, color, alpha, skewX, scaleX })`, then `render(renderer, target, camera?)`. Positions are logical 1920x1080 px, y down, and the baseline is at `y`. The output is premultiplied linear colour. The quads grow by half a physical pixel (`hb_gpu_dilate`), so edges stay exact at any zoom and at 4K.

## Rebuild and reproduce

Install the tools once. Put all caches in the repository:

```sh
export PIP_CACHE_DIR=$PWD/.scratch/tmp/pip TMP=$PWD/.scratch/tmp/t TEMP=$PWD/.scratch/tmp/t
python -m pip install --target .scratch/tools/py ziglang fonttools brotli
```

The HarfBuzz source must be a clean checkout in `.scratch/harfbuzz`.

- Build the wasm: `bun projects/igaku/video/hb/build.ts`
- Subset the fonts again: `bun projects/igaku/video/hb/subset.ts`
- Test board. A board is a one-second clip, so the test time is `3 * lt`. `--at 0.1667,0.5,0.6333,0.8333` gives the test times 0.5, 1.5, 1.9 and 2.5:
  `PVE_NO_SERVE=1 bun run pve board video/scenes/hbtest-board.ts -p igaku --at 0.1667,0.5,0.6333,0.8333 --sheet .scratch/igaku-hb/hb.png`
- The same on ANGLE over OpenGL: put `PVE_ANGLE=gl` in front.
- Benchmark (`--dry` writes nothing to `bench/results.jsonl`):
  `PVE_NO_SERVE=1 bun run pve job bench -p igaku --dry --board video/scenes/hbtest-board.ts,video/scenes/hbtest-glyphs-board.ts,video/scenes/hbtest-canvas-board.ts`

## Benchmark

Machine: RTX 3060, headless Chrome 138. The glyph field has 1500 Noto Sans JP glyphs. Each glyph turns, scales and steps its wght from 100 to 900. `hbtest_glyphs` and `hbtest_canvas` draw the same glyphs at the same places.

| Measure | hb-gpu | Canvas2D |
|---|---|---|
| Fetch, compile and initialize the wasm | 10 to 14 ms, once per page | - |
| Load a font (194 KB subset) | 5 to 6 ms | FontFace load |
| Shape 1500 glyphs | about 8 ms first, 1.5 ms after | - |
| Encode one CJK glyph | 0.028 to 0.037 ms | - |
| Atlas of the lyric set (174 glyphs x 9 weights) | 6.6 MB, 4.21 KB per glyph, texture 4096x256 | - |
| GPU median, D3D11 | 0.73 ms | 0.83 ms |
| GPU median, ANGLE over OpenGL | 0.78 ms | 1.69 ms |
| GPU median, D3D11, 4K (`--scale 2`) | 1.13 ms | 3.24 ms |
| Frame wall time (CPU, GPU, readback), D3D11 | 2.5 ms | 337 ms |
| Frame wall time, ANGLE over OpenGL | 3.2 ms | 365 ms |
| Frame wall time, D3D11, 4K | 2.95 ms | 406 ms |
| First compile | 9.6 to 42 ms | 494 to 595 ms |

The full `hbtest` board (all three parts) costs 0.49 ms on the GPU and 1.95 ms wall time.

`pve perf` cannot play boards (it takes clips only). The "wall" column of `pve bench` is the CPU comparison.

The stills of the two ANGLE backends differ by at most 1 level, in 3 to 99 pixels of a frame.

## Interop study: hb-gpu next to the text of the existing projects

### Inventory of text paths

Counts are grep matches in each project's `video/scenes/`.

| Text path | pdoom_original | god_ish | breaked_neuro | sardine | Can hb-gpu replace it? |
|---|---|---|---|---|---|
| Canvas2D `fillText` with the `type.ts` fonts (`layout`, `glyphX`, `fitSize`) | 334 (46 layout calls) | 151 (Noto JP by FontFace) | 4 | 2 | Yes. This is the main target. |
| Canvas2D `strokeText` (outlined type) | 29 | 2 | 0 | 0 | No. `GlyphBatch` only fills. An outline needs offset contours through `refPath`. |
| `stroke.ts` single-stroke fonts (`drawStrokeText`) | 37 | 2 | 0 | 0 | No. These fonts are centre lines, not filled outlines. |
| opentype.js outlines (`textPath2D`, `textPathCommands`, `textPoints`) | 12 | 0 | 0 | 0 | Yes. `outline()` and `contours()` give the same data with real shaping. |
| PixelFont, `TextLayer`, `Ui.text` (640x360 pixel interface) | 0 | 0 | 0 | 83 + 14 | No. This text is pixel-exact on purpose. |
| Engine `storyboard.ts` (6 `fillText`), `dompaint.ts` (3, DOM text) | - | - | - | - | Not useful. The DOM painter needs CSS line layout. |
| god_ish `_page.ts`: Noto JP as woff2 | - | yes | - | - | Only with TTF files. The wasm cannot read woff2 (no brotli decoder). |

### Method

The interop board draws the same strings at 12, 16, 24, 40 and 72 px in six faces: Archivo w875/700, Archivo w1000/300, Cormorant 400, IBM Plex Mono 400, Noto Sans JP, and the Archivo variable font at wdth 87.5 and wght 700. Each row starts at another x fraction (0, 0.37, 0.74, 0.11, 0.48). Canvas2D draws through `Layer2D` and the compositor. hb-gpu draws through `GlyphBatch`. Both draw bone on ink with the post effects off.

### Advances and features

| Face | Canvas2D width - HarfBuzz width |
|---|---|
| Archivo static, Archivo variable, Plex Mono | 0.00 px for the run and for each glyph x, at all sizes |
| Cormorant 400, HarfBuzz with `lnum` | up to -6 px at 72 px |
| Cormorant 400, HarfBuzz without `lnum` | 0.00 px |
| Noto Sans JP, HarfBuzz with `kern` | up to +2.9 px at 72 px |
| Noto Sans JP, HarfBuzz with `-kern` | 0.00 px |

Two findings:

- Chrome's canvas does not use the `featureSettings` of a `FontFace`. `type.ts` loads Cormorant with `'"lnum" 1'`, but the canvas draws old-style figures. See "Engine bug: Cormorant lnum".
- Chrome's canvas sets this Japanese run without the GPOS `kern` of Noto Sans JP.

### Pixel differences

The values are per row: mean difference / pixels over 16 levels / ink ratio. The ink ratio is the total ink of hb-gpu divided by the total ink of Canvas2D, so a value under 1 means hb-gpu is lighter.

| Row | hb-gpu, linear coverage | hb-gpu, gamma 0.45 |
|---|---|---|
| Archivo 875/700, 24 px | 3.96 / 1966 / 0.86 | 2.55 / 868 / 0.93 |
| Archivo 875/700, 72 px | 1.67 / 2285 / 0.95 | 1.02 / 944 / 0.98 |
| Archivo 1000/300, 16 px | 4.30 / 1334 / 0.74 | 2.55 / 604 / 0.90 |
| Cormorant 400, 16 px | 3.87 / 1180 / 0.65 | 2.54 / 656 / 0.84 |
| Plex Mono 400, 24 px | 5.37 / 2220 / 0.83 | 4.30 / 1497 / 0.94 |
| Noto Sans JP, 24 px | 3.84 / 1959 / 0.81 | 2.56 / 947 / 0.93 |
| Archivo variable (vs static), 72 px | 1.60 / 2176 / 0.95 | 1.02 / 976 / 0.98 |

Pixels over 16 levels, all rows together:

| hb-gpu knobs | Pixels over 16 levels |
|---|---|
| linear coverage (`m1`) | 47 082 |
| stem darkening (`m2`) | 48 792 |
| gamma 0.5 (`m3`) | 23 413 |
| gamma 0.45 (`m4`) | 22 314 |
| gamma 0.45, glyph x on 1/4 px (`m5`) | 21 484 |
| gamma 0.45, glyph x on whole px (`m6`) | 34 395 |

`pve diff` of the whole frame gives a mean of 1.54 (linear) and 1.04 (gamma 0.45). The maximum stays 150 to 215 levels in every mode. Most "differing pixels" of the whole frame are a 1-level dither in the background, because each mode renders at another time.

### Root causes

1. **Coverage transfer.** The Canvas2D glyph mask is gamma-boosted. On the edge pixels of the 40 and 72 px rows, the Canvas2D coverage is about the hb-gpu coverage to the power 0.34 to 0.57 (median about 0.45). This is the largest cause. `gamma = 0.45` brings the middle coverage bins to within 8 %. The curve is not a pure power: below 0.2 coverage Canvas2D boosts more, and at 12 px gamma 0.45 makes hb-gpu slightly too heavy (ink 1.05 to 1.25).
2. **Hinting.** The canvas hints the fonts. IBM Plex Mono has TrueType instructions, and the canvas puts its stems on whole pixels (`interop/m7-plex.png`: Canvas2D is sharper and heavier). The other faces differ most at x-height and cap height (rows -9 and -10 at 24 px), which suggests vertical snapping. hb-gpu has no hinting. These edges are 0.5 to 0.7 px apart, which gives the 150+ level maximum.
3. **Subpixel x.** Glyph x on a 1/4 px grid helps only a little. Glyph x on whole pixels is worse. The exact rule of Chrome was not found, and its effect is small.
4. **Features.** Canvas2D ignores `lnum` from the FontFace and does not kern the Japanese run (see above). hb-gpu must use the same feature set to match.
5. **woff2.** god_ish loads Noto JP as woff2. The wasm reads TrueType and OpenType files only.
6. **Static instance and variable font.** No difference. The Archivo variable font at the axes of a static instance matches as well as the static file.
7. **8-bit storage.** Canvas2D keeps coverage as 8-bit alpha through an 8-bit sRGB upload. This gives a floor of about 1 level.

### What cannot match

- Max diff 0 against Canvas2D is not possible. A diff of a few levels on edges only is also not possible for hinted fonts or small sizes. That needs the rasterizer of Chrome with hinting, and hb-gpu computes exact unhinted coverage on the GPU.
- With `gamma = 0.45`, Archivo, Cormorant and Noto JP at 24 px and more look the same at 1x next to each other (mean diff about 1, ink within 2 to 7 %).
- Plex Mono up to 24 px, and all text up to 16 px, looks softer with hb-gpu.

### Golden stills

The golden rule (`AGENTS.md`: max diff 0 for each `pdoom_original` still) stays true only while the hb-gpu path is opt-in and `pdoom_original` does not use it. If text in `pdoom_original` moves to hb-gpu, it needs a new golden set that the human approves after a side-by-side look.

## Knobs and pitfalls

| Knob | Where | Effect |
|---|---|---|
| `batch.gamma` | `GlyphBatch` | Raises edge coverage to this power. 1 is exact coverage (default). 0.45 matches Canvas2D best. |
| `batch.stemDarken` | `GlyphBatch` | Applies `hb_gpu_stem_darken`. It acts only under about 48 px per em, and it did not bring hb-gpu closer to Canvas2D. Default off. |
| `atlas.varStep` | `GlyphAtlas` | Rounds variation values to multiples of this step before the cache lookup (default 1). A larger step means fewer encodes and less atlas memory. |
| `features` | `font.shape` | Use `-kern` for Japanese runs and no `lnum` to match Canvas2D. |

Pitfall: the default instance of `NotoSansJP-wght.ttf` is wght 100 (Thin). Canvas2D draws the same file at CSS weight 400. Always give `{ wght }` to `shape`, `ref` and `outline`. If you do not, hb-gpu draws Thin glyphs (ink ratio 0.41 in the first interop run).

## Limits

- **The atlas never frees space.** Each new variation value is a new encode (about 0.03 ms) and about 4 to 5 KB of atlas for a CJK glyph. When the atlas is full, its height doubles, and the full texture uploads again. A continuous wght sweep over a whole song makes the atlas grow without end. Use `varStep` or fixed steps.
- **Coordinate quantization.** The blob format keeps coordinates in steps of 0.25 font units, in a range of about +-8000 units. At 400x zoom of a 700 px em, one font unit is 280 px, so control points move on a grid of about 70 px. Edges stay smooth and anti-aliased, but the shape is a little wrong at such zooms.
- **Shaping language.** The language is always `ja`. Clusters are UTF-16 indexes.
- **Not tested:** the camera mode of `GlyphBatch`, `skewX` and `refPath`.
- **Not exposed:** colour glyphs (the hb-gpu paint encoder is in the wasm, but `_hb.ts` does not use it).
- **No woff2.** Ship TTF files.

## Engine bug: Cormorant lnum

`packages/engine/src/type.ts` loads Cormorant with `features: '"lnum" 1'` to get lining figures ("10" must not read as "IO"). Chrome's canvas does not use the `featureSettings` of a `FontFace`. The measured canvas width equals the HarfBuzz width without `lnum` (6959 font units against 7042 for "AVATAR Type 10"). The existing projects thus draw old-style figures in Cormorant. The fix is in the engine and is not part of this work. A fix changes the pixels of every still with Cormorant figures, so it needs a new golden set when `pdoom_original` uses such text.

## Migration plan

### Step 1: project only (now)

- Status: done in `igaku`.
- To do: a map from the `type.ts` family names (for example `Archivo-875-700`) to font URLs and variation values, if `igaku` needs the engine faces. Effort: half a day.

### Step 2: opt-in engine backend (later)

Do this step when a second project needs moving, zooming or variable type. The benchmark entry that `AGENTS.md` asks for exists (2.5 ms against 337 ms per frame).

| Item | From | To |
|---|---|---|
| Module | `projects/igaku/video/scenes/_hb.ts` | `packages/engine/src/hb.ts` (import `@pve/engine/hb`) |
| Wasm | `projects/igaku/video/assets/hb/igaku-hb.wasm` | `app/public/hb/pve-hb.wasm` |
| Build | `projects/igaku/video/hb/build.ts`, `glue.cc`, `config.h` | a script folder of the engine (for example `packages/engine/hb/`) |
| Font registry | URLs in each scene | a hook in `type.ts` (for example `hbFont(family)`) that maps each registered family to its TTF file and axes |
| Default knobs | none | a "canvas match" preset: `gamma = 0.45`, the Canvas2D feature set |
| Benchmark | `hbtest-glyphs-board.ts`, `hbtest-canvas-board.ts` | an engine bench entry (`hb.bench.ts`) in the same commit as the module |
| Docs | this file | a "GPU text" part in `docs/ENGINE.md` |

- Canvas2D stays the default text path. No existing scene changes.
- Golden impact: none while the backend is opt-in.
- Effort: about 2 to 3 days.

### Step 3: per-project moves (optional)

- Move only text that moves, zooms or changes its axes. Static text drawn once gains little.
- Keep Canvas2D for small hinted text (Plex Mono interface text up to 24 px).
- god_ish needs TTF in place of woff2.
- `pdoom_original` needs a new golden set for every text that moves.

## Open questions

1. Do we fix the Cormorant `lnum` bug in the engine first? It changes the figures in existing projects.
2. Is a softer look acceptable for small text, or does small text stay on Canvas2D?
3. Is a fitted coverage curve worth it? A curve fitted to Chrome's mask (a lookup table in place of one power) can close the gap at low coverage and at 12 px.
4. Should the atlas free space (an LRU of glyph blobs) before a song-long variable-axis sweep?
5. Where do the full source fonts live for an engine build? The repository keeps subsets only.
6. Do the web player and the studio Chrome (ANGLE over OpenGL) give the same coverage? The stills of both ANGLE backends differ by at most 1 level, but the web player was not tested.
