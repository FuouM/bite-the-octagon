// The 2D print of igaku: one Canvas2D sheet per page, drawn flat in tones, then printed on the GPU with a grungy
// print (boiling ink edges, halftone screens, mottled spot inks, sparse grain and scratches).
//
// A plate draws on the sheet with plain Canvas2D and the colours of `P` and `tone()`:
//   P.ink, P.paper     solid black ink and bare paper
//   tone(v)            a grey that prints as a halftone dot screen (v = how much paper shows, 0 ink .. 1 paper)
//   P.red, P.green     spot inks: flat and mottled like a riso drum, a halftone at partial alpha
//   transparent        the ground (paper or ink), or the `under` texture (a 3D break seen through a cut hole)
//
// Every random thing takes a seed: a frame is a pure function of song time.
import * as THREE from 'three';
import { Scene, perRenderer, type Frame, type PostOverrides } from '@pve/engine/scene';
import type { Line } from '@pve/engine/lyrics';
import { NO_FILM_POST } from '@pve/engine/post';
import type { FigureSurface } from '@pve/engine/figure/show';
import { FSPass, H, Layer2D, SCALE, W, makeRT } from '@pve/engine/gl';
import { Jpeg, type JpegOpts } from '@pve/engine/jpeg';
import { clamp01, stepN, stepT } from '@pve/engine/util';
import { fillLabel } from '@pve/engine/draw2d';
import { PRINT_GLSL } from '@pve/engine/glsl/print';
import { C } from './_rig3d';
import { clearMask, coverMask, holdMask, maskOfCanvas, maskTextureOf, pixelFont } from './_textmask';
import { FONT_IDS } from './_stage';

// ---------- colours ----------

const css = (c: readonly number[]) => {
  // linear -> sRGB css
  const s = (v: number) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
  return `rgb(${s(c[0]!)},${s(c[1]!)},${s(c[2]!)})`;
};

/** The inks of the sheet (CSS colours for fillStyle and strokeStyle). */
export const P = {
  ink: '#000000',
  paper: '#ffffff',
  red: css(C.red),
  green: css(C.green),
} as const;

/** A grey that prints as a halftone screen: v is how much paper shows (0 solid ink .. 1 bare paper). */
export function tone(v: number): string {
  const k = Math.round(255 * Math.min(1, Math.max(0, v)));
  return `rgb(${k},${k},${k})`;
}

/** The output calibration of the cel-shaded GPU pieces of a figure on the sheet (`StyleSpec.sheet` of
 *  `@pve/engine/figure/style`): their linear ink becomes the sheet's ink, their lit paper its paper. */
export const PIECE_SHEET = { ink: 0.0035, paper: 0.89 } as const;

/** Font families of the sheet: Noto Sans JP and Noto Serif JP (variable weight), Fusion Pixel 12 px Japanese (the
 *  mono/pixel face), and Noto Sans (variable weight) for the Latin marks the Japanese faces lack (the lenny). */
export const FONT = { gothic: 'IgSans', mincho: 'IgSerif', mono: 'IgDot', latin: 'IgLatin' } as const;
pixelFont(FONT.mono);

// ---------- the print pass ----------

const PRINT_FRAG = /* glsl */ `
uniform sampler2D tSheet;
uniform sampler2D tUnder;
uniform float uUseUnder;
uniform float uGround;  // 0 paper, 1 ink, 2 none (clean only: transparent)
uniform float uSeed;    // boil field (12 fps), wrapped
uniform float uGrainF;  // grain field (8 fps), wrapped
uniform float uNoise;   // scratch field (17 fps), wrapped
uniform float uBleed;   // px of ink-edge wander
uniform float uCell;    // halftone cell px
uniform float uGrain;   // grain and scratch amount
uniform vec3 uGrainIn; // grain only inside this circle (x, y in px from the bottom, radius); radius < 0: everywhere
uniform vec2 uReg;      // px the spot plate sits off the black plate (riso registration)
uniform float uClean;   // 1: the sheet as drawn over a flat grey, without the print (lab boards)
uniform sampler2D tCrisp; // a: where a crisp GPU figure shows (SheetFigures.crisp): no ink-edge wander there
uniform float uUseCrisp;
uniform sampler2D tText;  // a: where the sheet's text lies (_textmask.ts): no ink-edge wander there
uniform float uUseText;

// The sheet arrives as the canvas holds it: rows top down, premultiplied, sRGB bytes (the fast upload path). Turn it
// into straight linear colour here. PRINT_GLSL reads the picture it prints through printSrc.
vec4 sheetAt(vec2 uv) {
  vec4 v = texture(tSheet, vec2(uv.x, 1.0 - uv.y));
  vec3 c = v.a > 0.0 ? clamp(v.rgb / v.a, 0.0, 1.0) : vec3(0.0);
  c = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  return vec4(c, v.a);
}
vec4 printSrc(vec2 uv) { return sheetAt(uv); }

${PRINT_GLSL}

void main() {
  if (uClean > 0.5) {
    vec4 v = sheetAt(vUv);
    fragColor = uGround > 1.5 ? v : vec4(mix(vec3(uGround > 0.5 ? 0.0 : 0.45), v.rgb, v.a), 1.0);
    return;
  }
  vec2 px = FRAG_PX;
  float s = uSeed;
  // the shared print (PRINT_GLSL, the same as the 3D rig's): the edges wander, bone paper, spot drums, a screen
  vec2 off = printWander(px, s, uBleed) / vec2(1920.0, 1080.0);
  // a crisp figure and the text keep their edges: no wander where they show, here or where the wander would read from
  // (a soft-printed figure like the passport mugshot writes a fractional alpha into tCrisp, keeping partial boil/print)
  float crisp = 0.0, fig = 0.0, txt = 0.0;
  vec2 at = vec2(vUv.x, 1.0 - vUv.y), from = vec2(vUv.x + off.x, 1.0 - vUv.y - off.y);
  vec2 e = 1.5 / vec2(1920.0, 1080.0);
  if (uUseCrisp > 0.5) {
    fig = max(texture(tCrisp, at).a, max(
      max(texture(tCrisp, at + vec2(e.x, 0.0)).a, texture(tCrisp, at - vec2(e.x, 0.0)).a),
      max(texture(tCrisp, at + vec2(0.0, e.y)).a, texture(tCrisp, at - vec2(0.0, e.y)).a)));
    crisp = max(fig, texture(tCrisp, from).a);
  }
  // text under a crisp figure is hidden by it: the figure shows there, so the text mask counts only where no crisp
  // figure covers it (a canvas layer drawn over a figure takes it out of tCrisp, so text over her keeps its mask)
  float figHere = uUseCrisp > 0.5 ? texture(tCrisp, at).a : 0.0;
  if (uUseText > 0.5) {
    txt = max(texture(tText, at).a, max(
      max(texture(tText, at + vec2(e.x, 0.0)).a, texture(tText, at - vec2(e.x, 0.0)).a),
      max(texture(tText, at + vec2(0.0, e.y)).a, texture(tText, at - vec2(0.0, e.y)).a)));
    txt *= 1.0 - smoothstep(0.0, 0.15, figHere);
    crisp = max(crisp, smoothstep(0.0, 0.15, max(txt, texture(tText, from).a * (1.0 - figHere))));
  }
  off *= 1.0 - crisp;
  vec2 regOff = uReg / vec2(1920.0, 1080.0);
  if (uUseCrisp > 0.5 || uUseText > 0.5) {
    vec2 atReg = vec2(vUv.x + off.x + regOff.x, 1.0 - vUv.y - off.y - regOff.y);
    float noReg = 0.0;
    if (uUseCrisp > 0.5) noReg = max(noReg, max(fig, texture(tCrisp, atReg).a));
    if (uUseText > 0.5) noReg = max(noReg, max(txt, texture(tText, atReg).a));
    regOff *= 1.0 - smoothstep(0.0, 0.15, noReg);
  }
  vec4 sh = sheetAt(vUv + off);
  vec4 sp = sheetAt(vUv + off + regOff);
  vec3 paperCol = printPaper(px);
  float soft = PRINT_SOFT;

  // crisp anti-aliased ink coverage (crisp figures keep their full AA alpha and zero spot bleed/white-edge halftone)
  float figMask = smoothstep(0.0, 0.15, fig);
  float txtMask = smoothstep(0.0, 0.15, txt);
  float cleanMask = figMask;
  float cov = mix(smoothstep(0.18, 0.72, sh.a + 0.03 * uBleed * (1.0 - crisp) * BAKE_SEED(px, s, snoise(px * 0.3 + s * 5.0))), sh.a, cleanMask);
  vec3 rgb = sh.rgb;

  // tone: the shared halftone, a thin grey flat (printToneAt)
  float paper = printToneAt(vUv + off, sh, px, uCell);
  vec3 ground = mix(paperCol, C_INK, uGround);
  if (uUseUnder > 0.5) ground = texture(tUnder, vUv).rgb;
  vec3 col = mix(ground, mix(C_INK, paperCol, paper), cov);

  // spot ink, as the rig prints it: the black plate is knocked out to paper where the colour is a spot colour, and
  // the spot drum screens onto it. Full red prints solid; at the soft edge of a fill (and in a fade) the spot thins
  // and the paper rim shows round it. Crisp figures blend spot cleanly from ink without misregistration or paper rim
  vec4 spot = printSpot(sp.rgb, px);
  float spotCov = printSpotCov(sp.rgb, sp.a, px, uCell);
  vec3 spotCol = mix(mix(paperCol, spot.rgb, spotCov), mix(C_INK, spot.rgb, clamp(max(sp.r, max(sp.g, sp.b)) * 1.4, 0.0, 1.0)), cleanMask);
  float spotA = spot.a * mix(smoothstep(0.02, 0.15, sp.a), sp.a, cleanMask);
  col = mix(col, spotCol, spotA);

  // text prints flat (printText): its rim goes straight from the ink or spot of the glyph to its ground, with no grey
  // of a fading spot and no halftone dots. A pixel face (black in the mask, _textmask.ts pixelFont) has hard edges: a
  // rim pixel takes the sheet of its most covered neighbour (of 8) or of its least, the one it is nearer to. Only where
  // the sheet is a blend of the two: a mask also keeps text that a fill later painted over. The sheet's colour decides
  // the side, not the mask's cover, so a pixel only ever takes the colour of the glyph or of its ground
  vec4 tx = sh;
  // the mask is premultiplied: its green over its alpha is the green of the text (0 for a pixel face)
  vec4 mk = texture(tText, at);
  if (uUseText > 0.5 && mk.a > 0.004 && mk.a < 0.996 && mk.g < 0.5 * mk.a * mk.a) {
    vec2 tp = 1.0 / vec2(textureSize(tText, 0));
    float mIn = mk.a, mOut = mk.a;
    vec4 sIn = sh, sOut = sh;
    for (int i = 0; i < 9; i++) {
      if (i == 4) continue;
      vec2 d = vec2(float(i % 3 - 1), float(i / 3 - 1)) * tp;
      float m = texture(tText, at + vec2(d.x, -d.y)).a;
      if (m > mIn) { mIn = m; sIn = sheetAt(vUv + off + d); }
      if (m < mOut) { mOut = m; sOut = sheetAt(vUv + off + d); }
    }
    // the sheet as canvas bytes, premultiplied (the canvas blends there): how far the pixel is along the line from the
    // ground to the glyph, and how far it is off that line
    vec4 bIn = vec4(pow(sIn.rgb, vec3(1.0 / 2.2)) * sIn.a, sIn.a), bOut = vec4(pow(sOut.rgb, vec3(1.0 / 2.2)) * sOut.a, sOut.a);
    vec4 b = vec4(pow(sh.rgb, vec3(1.0 / 2.2)) * sh.a, sh.a), span = bIn - bOut;
    float len2 = dot(span, span), k = dot(b - bOut, span) / max(len2, 1e-6);
    vec4 e = abs(bOut + span * k - b);
    if (mIn - mOut > 0.5 && len2 > 0.04 && abs(k - 0.5) < 0.6 && max(max(e.r, e.g), max(e.b, e.a)) < 0.08) tx = k >= 0.5 ? sIn : sOut;
  }
  col = mix(col, mix(ground, printText(tx.rgb, px, paperCol, 1.0), tx.a), txtMask);

  // grain and scratches, as the rig's: paper on ink and ink on paper
  float grainIn = uGrainIn.z < 0.0 ? 1.0 : step(length(px - uGrainIn.xy), uGrainIn.z);
  col = mix(col, luma(col) > 0.3 ? C_INK : paperCol, printSpeck(px, uGrainF, uNoise, uGrain) * 0.85 * grainIn);
  fragColor = vec4(col, 1.0);
}`;

export interface PrintOpts {
  /** The ground where the sheet is empty (default paper). `none` (with `clean` only): transparent, the sheet's own
   *  alpha (linear colour, straight alpha), for the figure pass (`surface`). */
  ground?: 'paper' | 'ink' | 'none';
  /** Px the ink edges wander (default 2.2, as the 3D rig's print). */
  bleed?: number;
  /** Halftone cell px (default 4.5, as the 3D rig's print). */
  cell?: number;
  /** Grain and scratch amount (default 1, as the 3D rig's print; 0 is clean). */
  grain?: number;
  /** Grain and scratches only inside this circle (x, y, radius in sheet px, y down), as for an iris that closes in
   *  ink: its ink stays clean (default: everywhere). */
  grainIn?: [number, number, number];
  /** Px the spot plate sits off the black plate, steady per plate (default [1, -1]; at most 2 px). */
  reg?: [number, number];
  /** The sheet as drawn, over a flat grey (black with `ground: 'ink'`), without the print: no wander, halftone,
   *  spot screen, paper or grain. For lab boards that judge the drawing itself. */
  clean?: boolean;
  /** A picture shown where the sheet is empty (a 3D break seen through a cut hole), instead of the ground. */
  under?: THREE.Texture | null;
  /** JPEG re-saves of the printed frame (`@pve/engine/jpeg`): the frame as a lossy copy (default none). */
  jpeg?: JpegOpts;
}

/**
 * Figures drawn on the GPU between two layers of the sheet (the lead, `DRAWER` of `_cast.ts`). `render` draws the
 * figures added after cut `layer` into `target` (sheet px, rows top down, premultiplied sRGB bytes) over what it
 * holds; `clear` drops them all for the next frame. `crisp` figures print without the ink-edge wander of the print
 * (`bleed`): the print reads a mask of where they show (`Print2D.composite`), which `render` draws with `mask` set
 * (its alpha: how much of the wander is left out).
 */
export interface SheetFigures {
  render(target: THREE.WebGLRenderTarget, layer: number, mask?: boolean): void;
  clear(): void;
  readonly crisp?: boolean;
}

const OVER_FRAG = /* glsl */ `uniform sampler2D src; void main() { fragColor = texture(src, vUv); }`;
const DIM_FRAG = /* glsl */ `uniform float uCut; void main() { fragColor = vec4(0.0, 0.0, 0.0, uCut); }`;

/** A box in device px of the sheet: x0, y0, x1, y1. */
type Box = [number, number, number, number];

/** The tracking of a sheet's context (`trackSheet`). */
interface SheetTrack {
  state: { clipped: boolean; box: Box | null; drawn: boolean };
  /** The states below the current one (each as it was when saved). */
  stack: readonly { clipped: boolean; box: Box | null }[];
  reset(): void;
}

/**
 * Tracking on the sheet's context, for the GPU figure layers (`Print2D.cut`): whether anything was drawn since the
 * last cut (`drawn`), and the clip at the current save depth. A clip of one axis-aligned rect (the path a `beginPath`
 * and a `rect` give, under a transform without turn) is a box (`box`, the boxes of nested clips intersect); any other
 * clip sets `clipped`.
 */
function trackSheet(c: CanvasRenderingContext2D): SheetTrack {
  const stack: { clipped: boolean; box: Box | null }[] = [];
  const state = { clipped: false, box: null as Box | null, drawn: false };
  // the current path as a box, while it is one rect and nothing else
  let pathBox: Box | null = null, plain = true;
  const o = c as unknown as Record<string, (...a: unknown[]) => unknown>;
  const wrap = (name: string, before: () => void) => {
    const f = o[name]!;
    o[name] = function () {
      before();
      // eslint-disable-next-line prefer-rest-params
      return f.apply(c, arguments as unknown as unknown[]);
    };
  };
  for (const name of ['fill', 'stroke', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'drawImage', 'putImageData']) {
    wrap(name, () => { state.drawn = true; });
  }
  for (const name of ['moveTo', 'lineTo', 'bezierCurveTo', 'quadraticCurveTo', 'arc', 'arcTo', 'ellipse', 'closePath', 'roundRect']) {
    wrap(name, () => { plain = false; });
  }
  wrap('beginPath', () => { pathBox = null; plain = true; });
  const rect = c.rect.bind(c), save = c.save.bind(c), restore = c.restore.bind(c), clip = c.clip.bind(c) as (...a: unknown[]) => void;
  c.rect = (x: number, y: number, w: number, h: number) => {
    const m = c.getTransform();
    if (plain && !pathBox && Math.abs(m.b) < 1e-9 && Math.abs(m.c) < 1e-9) {
      const xa = m.a * x + m.e, xb = m.a * (x + w) + m.e, ya = m.d * y + m.f, yb = m.d * (y + h) + m.f;
      pathBox = [Math.min(xa, xb), Math.min(ya, yb), Math.max(xa, xb), Math.max(ya, yb)];
    } else plain = false;
    rect(x, y, w, h);
  };
  c.save = () => { stack.push({ clipped: state.clipped, box: state.box }); save(); };
  c.restore = () => {
    const s = stack.pop();
    state.clipped = s?.clipped ?? false;
    state.box = s?.box ?? null;
    restore();
  };
  (c as { clip: (...a: unknown[]) => void }).clip = (...a: unknown[]) => {
    const p = pathBox, b = state.box;
    if (typeof a[0] === 'object' || !plain || !p) state.clipped = true;
    else state.box = b ? [Math.max(b[0], p[0]), Math.max(b[1], p[1]), Math.min(b[2], p[2]), Math.min(b[3], p[3])] : p;
    clip(...a);
  };
  return {
    state,
    stack,
    reset() {
      stack.length = 0;
      state.clipped = false;
      state.box = null;
      state.drawn = false;
    },
  };
}

/** The drawing state of a context that `save` keeps (without the clip): `clearUnder` sets it again. */
const STATE_KEYS = [
  'fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'miterLimit', 'lineDashOffset', 'font', 'textAlign',
  'textBaseline', 'direction', 'letterSpacing', 'wordSpacing', 'fontKerning', 'fontStretch', 'fontVariantCaps',
  'textRendering', 'globalAlpha', 'globalCompositeOperation', 'imageSmoothingEnabled', 'imageSmoothingQuality',
  'shadowBlur', 'shadowColor', 'shadowOffsetX', 'shadowOffsetY', 'filter',
] as const;

interface CtxState {
  props: unknown[];
  dash: number[];
  m: DOMMatrix;
  box: Box | null;
}

/**
 * Clear the whole canvas of `c` under the box clips that `t` tracks (a clear inside a clip clears only the clip):
 * restore the saved states down to the first, clear, then save and set each state again with its clip box. The
 * first state must have no clip (`Print2D.cut` checks it).
 */
function clearUnder(c: CanvasRenderingContext2D, t: SheetTrack) {
  const o = c as unknown as Record<string, unknown>;
  const snap = (): CtxState => ({ props: STATE_KEYS.map((k) => o[k]), dash: c.getLineDash(), m: c.getTransform(), box: t.state.box });
  const levels: CtxState[] = [snap()];
  while (t.stack.length) {
    c.restore();
    levels.push(snap());
  }
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, c.canvas.width, c.canvas.height);
  for (let i = levels.length - 1; i >= 0; i--) {
    const s = levels[i]!;
    if (i < levels.length - 1) c.save();
    if (s.box && s.box !== levels[i + 1]?.box) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.beginPath();
      c.rect(s.box[0], s.box[1], s.box[2] - s.box[0], s.box[3] - s.box[1]);
      c.clip();
    }
    STATE_KEYS.forEach((k, j) => { o[k] = s.props[j]; });
    c.setLineDash(s.dash);
    c.setTransform(s.m);
  }
}

/** The prints of the page by their sheet's context (`sheetOf`). */
const SHEETS = new WeakMap<CanvasRenderingContext2D, Print2D>();
/** The print whose sheet a context draws on, if it is a sheet's. */
export const sheetOf = (c: CanvasRenderingContext2D): Print2D | undefined => SHEETS.get(c);

/** The print sheet. It is the host of the lead's GPU figures (`TetoHost` of `@pve/characters/teto/draw`: `renderer`,
 *  `gpu`, `cut`, `surface`; `_cast.ts` gives it to the drawer through `sheetOf`). */
export class Print2D {
  /** The sheet: 1920x1080 logical px, y down. In a live browser it may raster on the GPU (nothing reads it back; it
   *  reaches WebGL only as `printTex`, RGBA8); exports keep the software canvas. */
  readonly sheet = new Layer2D(W, H, SCALE, { readback: false });
  readonly pass = new FSPass(PRINT_FRAG, {
    tSheet: { value: null }, tUnder: { value: null }, uUseUnder: { value: 0 }, uGround: { value: 0 },
    uSeed: { value: 0 }, uGrainF: { value: 0 }, uNoise: { value: 0 }, uBleed: { value: 2.2 }, uCell: { value: 4.5 },
    uGrain: { value: 1 }, uGrainIn: { value: new THREE.Vector3(0, 0, -1) }, uReg: { value: [0, 0] }, uClean: { value: 0 }, tCrisp: { value: null }, uUseCrisp: { value: 0 },
    tText: { value: null }, uUseText: { value: 0 },
  });
  /** The sheet as the print pass reads it: the same canvas, uploaded as is (premultiplied, top row first, sRGB bytes
   *  in RGBA8). This skips the conversions of an sRGB texture: on a GPU canvas an SRGB8_ALPHA8 upload stalls the GPU
   *  for tens of ms. The print pass decodes it. */
  readonly printTex = sheetTexture(this.sheet.canvas);
  /** The plate and the frame time of the last print, with its options: `again` prints it once more. */
  private last: { owner: object; t: number; o: PrintOpts } | null = null;
  private next: { owner: object; t: number } | null = null;
  /** The layers of the sheet cut off under GPU figures this frame: each its own upload of the canvas, or none when
   *  nothing was drawn on the canvas since the cut before (figures straight over figures), and the figures that go
   *  over it. Several kinds of figures can share a frame (Teto, the far ranges of the intro). */
  private cuts: { tex: THREE.CanvasTexture; drawn: boolean; box: Box | null; figures: SheetFigures | null; crisp: number }[] = [];
  private nCuts = 0;
  /** The composite (see `composite`): rows top down, as the canvas, so the print reads it as it reads the canvas.
   *  Its stencil keeps each GPU figure's face, for the face features. The stencil is only used while
   *  the scene draws into the multisampled buffer, so the resolve leaves it out: ANGLE on D3D11 resolves a
   *  multisampled stencil in about 9 ms for each blit (0.4 ms on OpenGL). */
  private comp = new THREE.WebGLRenderTarget(this.sheet.canvas.width, this.sheet.canvas.height, {
    type: THREE.UnsignedByteType, format: THREE.RGBAFormat, samples: 4, depthBuffer: true, stencilBuffer: true,
    resolveStencilBuffer: false,
  });
  private over = new FSPass(OVER_FRAG, { src: { value: null } }, { blending: THREE.CustomBlending, transparent: true });
  /** Where crisp figures show (`SheetFigures.crisp`), in alpha, rows top down as `comp`: each crisp figure layer
   *  drawn again into it, and each canvas layer over it takes it away (`erase`). Built with the composite. */
  private crisp = new THREE.WebGLRenderTarget(this.sheet.canvas.width, this.sheet.canvas.height, {
    type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: true, stencilBuffer: true,
  });
  private erase = new FSPass(OVER_FRAG, { src: { value: null } }, { blending: THREE.CustomBlending, transparent: true });
  private dim = new FSPass(DIM_FRAG, { uCut: { value: 0 } }, { blending: THREE.CustomBlending, transparent: true });
  /** Whether the last composite drew a crisp figure (the print then reads `crisp`). */
  private crispUsed = false;
  /** Text that a later fill covers leaves the text mask (`coverMask`): the reset for a new frame. */
  private uncover = coverMask(this.sheet.ctx);
  private track = trackSheet(this.sheet.ctx);
  /** Whether the plate drawing now takes its figures on the GPU (`DRAWER` of `_cast.ts`); `Plate` sets it every
   *  frame. */
  gpu = false;
  constructor(readonly renderer: THREE.WebGLRenderer) {
    SHEETS.set(this.sheet.ctx, this);
    // the print keeps the edges of the sheet's text (`_textmask.ts`), also on the layers that cuts take off
    holdMask(this.sheet.canvas);
    maskTextureOf(this.comp.texture, this.sheet.canvas, true);
    const m = this.over.mat;
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.OneMinusSrcAlphaFactor;
    m.blendSrcAlpha = THREE.OneFactor;
    m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
    // a canvas layer over a figure covers it: the mask keeps 1 - the layer's coverage
    const e = this.erase.mat;
    e.blendSrc = e.blendSrcAlpha = THREE.ZeroFactor;
    e.blendDst = e.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
    const d = this.dim.mat;
    d.blendSrc = d.blendSrcAlpha = THREE.ZeroFactor;
    d.blendDst = d.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
    // the programs of the passes that only some frames use are made now, not on such a frame
    for (const p of [this.over, this.dim]) p.warm(renderer);
    this.jpegPass.warm(renderer);
  }

  /** Upload the sheet as it is now and composite it with its GPU figures (`warmPrint` in `_kit.ts` calls it to
   *  compile the figure programs at init). */
  sync() {
    if (this.track.state.drawn) this.printTex.needsUpdate = true;
    this.composite();
  }

  /**
   * Cut the sheet under a GPU figure: what the canvas holds so far becomes a layer of its own (uploaded now, when
   * anything was drawn since the cut before), the canvas starts empty with its state kept, and the figures that
   * `figures` adds now go between the two. Returns the layer index for `SheetFigures.render`, or -1 when a clip is
   * active (a GPU figure would not follow it: draw it on the canvas).
   */
  cut(figures: SheetFigures, crisp: number | boolean = Boolean(figures.crisp)): number {
    const st = this.track.state, box = st.box;
    // a clip that is not a box, or a box clip that `clearUnder` cannot clear under: the canvas draws the figure
    if (st.clipped || (box && (this.track.stack.length ? this.track.stack[0]!.box : box))) return -1;
    let L = this.cuts[this.nCuts];
    if (!L) this.cuts.push((L = { tex: sheetTexture(this.sheet.canvas), drawn: false, box: null, figures: null, crisp: 0 }));
    if (st.drawn) {
      // the layer is the canvas as it is: upload it, then clear the canvas (under a box clip: all of it)
      L.tex.needsUpdate = true;
      this.renderer.initTexture(L.tex);
      const c = this.sheet.ctx;
      if (box) clearUnder(c, this.track);
      else {
        c.save();
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.globalAlpha = 1;
        c.globalCompositeOperation = 'source-over';
        c.clearRect(0, 0, this.sheet.canvas.width, this.sheet.canvas.height);
        c.restore();
      }
    }
    L.figures = figures;
    L.crisp = typeof crisp === 'number' ? clamp01(crisp) : crisp ? 1 : 0;
    L.drawn = st.drawn;
    L.box = box;
    st.drawn = false;
    return this.nCuts++;
  }

  /** The sheet with its GPU figures, composited: the cut layers, each with its figures over it, then the canvas. The
   *  crisp figures' mask is built alongside (`crisp`). */
  private composite(): THREE.Texture {
    const r = this.renderer, comp = this.comp, keep = r.getClearAlpha(), keepC = new THREE.Color();
    r.getClearColor(keepC);
    r.setClearColor(0x000000, 0);
    r.setRenderTarget(comp);
    r.clear(true, true, true);
    this.crispUsed = this.cuts.slice(0, this.nCuts).some((L) => L.crisp > 0);
    if (this.crispUsed) {
      r.setRenderTarget(this.crisp);
      r.clear(true, true, true);
    }
    r.setClearColor(keepC, keep);
    let masked = false;
    for (let i = 0; i <= this.nCuts; i++) {
      const L = i < this.nCuts ? this.cuts[i]! : null;
      if (L ? L.drawn : this.track.state.drawn) {
        const src = L ? L.tex : this.printTex;
        this.over.u.src!.value = src;
        this.over.render(r, comp);
        if (masked) {
          this.erase.u.src!.value = src;
          this.erase.render(r, this.crisp);
        }
      }
      if (L) {
        // a figure under a box clip draws only inside the box (comp rows run top down, as the canvas)
        const targets = L.crisp > 0 ? [comp, this.crisp] : [comp];
        for (const tg of targets) {
          if (L.box) {
            const x0 = Math.max(0, Math.floor(L.box[0])), y0 = Math.max(0, Math.floor(L.box[1]));
            tg.scissor.set(x0, y0, Math.max(0, Math.ceil(L.box[2]) - x0), Math.max(0, Math.ceil(L.box[3]) - y0));
            tg.scissorTest = true;
          }
          L.figures!.render(tg, i, tg === this.crisp);
          if (tg === this.crisp && L.crisp < 0.999) {
            this.dim.u.uCut!.value = 1 - L.crisp;
            this.dim.render(r, this.crisp);
          }
          tg.scissorTest = false;
        }
        masked ||= L.crisp > 0;
      }
    }
    return comp.texture;
  }

  /**
   * The frame of plate `owner` at frame time `t` (see `frameT`). When the last print came from the same plate at the
   * same `t`, print it again into `out` from the sheet as it is (no drawing, no upload) and return true: the plate
   * skips its frame. Otherwise remember the key for the next `print` and return false: the plate draws as usual. A
   * plate is a pure function of `t`, so the reprint is the same picture in any render order.
   */
  again(owner: object, t: number, out: THREE.WebGLRenderTarget): boolean {
    const l = this.last;
    if (l && l.owner === owner && l.t === t) {
      this.print(out, t, l.o, true);
      return true;
    }
    this.next = { owner, t };
    return false;
  }

  /** Clear the sheet (transparent) and return its context, reset (no transform, alpha 1, source-over). */
  begin(): CanvasRenderingContext2D {
    this.last = null;
    // each kind of figures ends its frame once
    for (const f of new Set(this.cuts.slice(0, this.nCuts).map((L) => L.figures))) f?.clear();
    this.nCuts = 0;
    this.sheet.clear();
    this.track.reset();
    this.uncover();
    clearMask(this.sheet.canvas);
    const c = this.sheet.ctx;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    return c;
  }

  /** The sheet's context: a drawing that goes onto it can take a GPU figure layer (`cut`). */
  get ctx(): CanvasRenderingContext2D {
    return this.sheet.ctx;
  }

  /** The sheet as a figure surface (`FigureSurface` of @pve/engine/figure/show): `begin` clears it (figures on the GPU
   *  when `gpu`), `end` prints it clean on a transparent ground. The rig board and the figure pass draw Teto on it. */
  surface(gpu: boolean): FigureSurface {
    return (this.surfaces[gpu ? 1 : 0] ??= {
      begin: () => {
        const c = this.begin();
        this.gpu = gpu;
        return c;
      },
      end: (out, t) => this.print(out, t, { clean: true, ground: 'none' }),
    });
  }
  private surfaces: [FigureSurface?, FigureSurface?] = [];

  /** Print the sheet into `out` (overwrites it). `t` is song time: the boil, grain and scratches step with it. */
  print(out: THREE.WebGLRenderTarget, t: number, o: PrintOpts = {}, reuse = false) {
    const u = this.pass.u;
    const step = (fps: number) => stepN(t, fps, 0) % 997;
    if (!reuse) this.printTex.needsUpdate = true;
    // with GPU figures the print reads the composite (built once: a reprint reads it again)
    u.tSheet!.value = this.nCuts ? (reuse ? this.comp.texture : this.composite()) : this.printTex;
    const crisp = this.nCuts > 0 && this.crispUsed;
    u.tCrisp!.value = crisp ? this.crisp.texture : null;
    u.uUseCrisp!.value = crisp ? 1 : 0;
    const text = maskOfCanvas(this.sheet.canvas, false);
    u.tText!.value = text;
    u.uUseText!.value = text ? 1 : 0;
    if (!reuse) {
      this.last = this.next ? { ...this.next, o } : null;
      this.next = null;
    }
    u.tUnder!.value = o.under ?? null;
    u.uUseUnder!.value = o.under ? 1 : 0;
    if (o.ground === 'none' && !o.clean) throw new Error('print: ground none takes clean');
    u.uGround!.value = o.ground === 'ink' ? 1 : o.ground === 'none' ? 2 : 0;
    u.uSeed!.value = step(12); u.uGrainF!.value = step(8); u.uNoise!.value = step(17);
    u.uBleed!.value = o.bleed ?? 2.2;
    u.uCell!.value = o.cell ?? 4.5;
    u.uGrain!.value = o.grain ?? 1;
    const gi = o.grainIn;
    (u.uGrainIn!.value as THREE.Vector3).set(gi ? gi[0] : 0, gi ? H - gi[1] : 0, gi ? gi[2] : -1);
    u.uClean!.value = o.clean ? 1 : 0;
    const r = o.reg ?? [0, 0];
    u.uReg!.value = [Math.max(-2, Math.min(2, r[0])), Math.max(-2, Math.min(2, r[1]))];
    if (!o.jpeg) {
      this.pass.render(this.renderer, out);
      return;
    }
    this.jpegMid ??= makeRT();
    this.pass.render(this.renderer, this.jpegMid);
    this.jpegPass.render(this.renderer, this.jpegMid.texture, out, o.jpeg);
  }
  private jpegMid: THREE.WebGLRenderTarget | null = null;
  private jpegPass = new Jpeg();
}

function sheetTexture(cv: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(cv);
  tex.premultiplyAlpha = true;
  tex.flipY = false;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

/**
 * A Canvas2D drawing as a figure layer of the sheet (`Print2D.cut`): it is drawn on a canvas of its own and goes
 * between the sheet's layers as a GPU figure does. `draw` takes how much it prints as a crisp GPU figure (0..1 a
 * frame): at 1 the print keeps its edges (no ink-edge wander), and each colour inside it is the nearest of its inks
 * `palette` (sheet bytes), as a GPU figure's fragments take one ink each: the canvas's anti-aliasing between two
 * inks (a line over the fill) does not print as a third colour. Its edges on the ground keep their coverage, as the
 * GPU's multisampling. At 0 it prints as the sheet.
 */
export class CanvasFigure implements SheetFigures {
  readonly crisp = true;
  private readonly sheet = new Layer2D(W, H, SCALE, { readback: false });
  private readonly tex = sheetTexture(this.sheet.canvas);
  private readonly pass: FSPass;
  /** The sheet layer of this frame's drawing (`Print2D.cut`), or -1; how much it prints as a GPU figure. */
  private layer = -1;
  private amount = 1;
  constructor(readonly renderer: THREE.WebGLRenderer, palette: readonly (readonly number[])[]) {
    if (!palette.length) throw new Error('CanvasFigure: the palette has no inks');
    this.pass = new FSPass(
      /* glsl */ `
uniform sampler2D src;
uniform float uK;
uniform float uSnap;
uniform vec3 uPal[${palette.length}];
void main() {
  vec4 v = texture(src, vUv);
  if (v.a > 0.0 && uSnap > 0.0) {
    vec3 c = v.rgb / v.a, best = uPal[0];
    for (int i = 1; i < ${palette.length}; i++) if (distance(c, uPal[i]) < distance(c, best)) best = uPal[i];
    v.rgb = mix(v.rgb, best * v.a, uSnap);
  }
  fragColor = v * uK;
}`,
      { src: { value: null }, uK: { value: 1 }, uSnap: { value: 0 }, uPal: { value: palette.map((p) => new THREE.Vector3(p[0], p[1], p[2])) } },
      { blending: THREE.CustomBlending, transparent: true },
    );
    // premultiplied colour over the layer below, as the sheet canvas composites
    const m = this.pass.mat;
    m.blendSrc = m.blendSrcAlpha = THREE.OneFactor;
    m.blendDst = m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
    this.pass.warm(renderer);
  }

  /** Draw `fn` on the figure's canvas (in sheet px, as the sheet's context) and put it on the sheet of `print` now,
   *  between what the sheet holds and what it draws next, printed `gpu` (0..1) as a crisp GPU figure. Under a clip
   *  that is not a box, `fn` draws on the sheet. */
  draw(print: Print2D, gpu: number, fn: (c: CanvasRenderingContext2D) => void) {
    const layer = print.cut(this);
    if (layer < 0) {
      fn(print.ctx);
      return;
    }
    this.layer = layer;
    this.amount = clamp01(gpu);
    this.sheet.clear();
    const c = this.sheet.ctx;
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    fn(c);
    c.restore();
    this.tex.needsUpdate = true;
  }

  render(target: THREE.WebGLRenderTarget, layer: number, mask?: boolean) {
    if (layer !== this.layer) return;
    this.pass.u.src!.value = this.tex;
    this.pass.u.uSnap!.value = this.amount;
    this.pass.u.uK!.value = mask ? this.amount : 1;
    this.pass.render(this.renderer, target);
  }

  clear() {
    this.layer = -1;
  }
}

/** The frame time of song time t: t held on the 30 fps output grid, not before the clip's `start`. A plate draws at
 *  this time, so the frames of live playback between two output frames are the same picture and `Print2D.again` can
 *  reprint them. */
export const frameT = (t: number, start: number) => Math.max(start, hold(t, 30));

/** The work that each print does once, before its first frame with a figure (`print2d`), and the prints made so
 *  far. */
const warmers: ((p: Print2D) => void)[] = [];
const prints: Print2D[] = [];
/** Do `fn` once on each print: `_kit.ts` compiles the programs of the GPU figures there, so the first frame with a
 *  figure does not stall on them. A print that a plate made before the module of `fn` loaded (the scene modules load
 *  one by one) does it now. `fn` clears the sheet. */
export function warmPrint(fn: (p: Print2D) => void) {
  warmers.push(fn);
  for (const p of prints) fn(p);
}

/** The print of this page (one per renderer, shared by all clips), with the sheet fonts loaded. */
export const print2d = perRenderer(async (ctx): Promise<Print2D> => {
  const faces = [
    new FontFace(FONT.gothic, `url(${ctx.asset(FONT_IDS.sans)})`, { weight: '100 900' }),
    new FontFace(FONT.mincho, `url(${ctx.asset(FONT_IDS.serif)})`, { weight: '200 900' }),
    new FontFace(FONT.mono, `url(${ctx.asset(FONT_IDS.dot)})`),
    new FontFace(FONT.latin, `url(${ctx.asset(FONT_IDS.latin)})`, { weight: '100 900' }),
  ];
  for (const f of await Promise.all(faces.map((f) => f.load()))) document.fonts.add(f);
  const p = new Print2D(ctx.renderer);
  for (const w of warmers) w(p);
  prints.push(p);
  return p;
});

/**
 * A plate of the video: a clip that draws one Canvas2D page on the shared print sheet. `init` gets the print and the
 * lyric lines, then calls `setup`. `render` holds song time on the output grid (`frameT`), prints the last frame again
 * when it repeats (`Print2D.again`), else clears the sheet and calls `plate`.
 */
export abstract class Plate extends Scene {
  protected p!: Print2D;
  protected L: Line[] = [];
  /** Draw Teto on the GPU (`DRAWER` of `_cast.ts`) on this plate's sheet. */
  protected gpuTeto = true;

  override async init() {
    this.p = await print2d(this.ctx);
    this.L = this.ctx.lyrics.lines;
    await this.setup();
  }

  /** The plate's own resources, made after the print. */
  protected setup(): Promise<void> | void {}

  render(f: Frame, out: THREE.WebGLRenderTarget): PostOverrides {
    const t = frameT(f.t, this.ctx.start);
    if (this.p.again(this, t, out)) return NO_FILM_POST;
    this.p.gpu = this.gpuTeto;
    return this.plate(this.p.begin(), t, out);
  }

  /** Draw the page at frame time t on the cleared sheet `c`, and print it into `out`. */
  protected abstract plate(c: CanvasRenderingContext2D, t: number, out: THREE.WebGLRenderTarget): PostOverrides;
}

// ---------- time ----------

/** Step a layer's time to its own rate (24 type, 12 objects, 8 boil): t held on the 1/fps grid. */
export const hold = (t: number, fps: number) => stepT(t, fps, 0);

// ---------- paths ----------

export type Pt = [number, number];

// ---------- marks ----------

export interface LabelOpts {
  size?: number;
  font?: keyof typeof FONT;
  weight?: number;
  align?: CanvasTextAlign;
  baseline?: CanvasTextBaseline;
  color?: string;
  rot?: number;
}

/** Plain type at x, y (`fillLabel` of `@pve/engine/draw2d`) in a sheet face (default mono) and a sheet colour (default
 *  ink). */
export function label(c: CanvasRenderingContext2D, text: string, x: number, y: number, o: LabelOpts = {}) {
  fillLabel(c, text, x, y, { ...o, family: FONT[o.font ?? 'mono'], color: o.color ?? P.ink });
}

export { W, H };
