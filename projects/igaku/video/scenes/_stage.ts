// The one stage of the video: exam paper (or film), hairlines, and the glyphs, shared by every clip of the page.
// A clip builds nothing of its own: it asks for the stage and draws its plate on it, so a plate can draw the tail of
// the plate before it (continuity at a cut) with the same resources.
//
// Order of a frame: paper pass -> green cuts (holes in the page) -> hairlines -> glyphs. All 2D, logical px, y down.
import * as THREE from 'three';
import { perRenderer } from '@pve/engine/scene';
import { FSPass } from '@pve/engine/gl';
import { LineBatch } from '@pve/engine/lines';
import { LIN } from '@pve/engine/palette';
import { GlyphAtlas, GlyphBatch, loadHb, type Hb, type HbFont } from '@pve/engine/hbtext';

export type RGB = [number, number, number];
const RULE: RGB = LIN.graphite as RGB;

/** Calls and sound effects of the voc stem (assets/calls.json). */
export interface Calls {
  go: [number, number][];
  sfx: [number, number][];
}

const PAPER_FRAG = /* glsl */ `
uniform float neg;   // 0 paper, 1 film negative
uniform float lamp;  // light table brightness
uniform float uvx;   // x of the UV lamp edge (px), < 0 off
uniform sampler2D under; // with useUnder: the frame not yet swept, right of the lamp
uniform float useUnder;
void main() {
  vec2 p = FRAG_PX;
  // crepe exam paper: fine horizontal creases and fibre
  float crease = fbm(vec2(p.x * 0.0025, p.y * 0.045), 3) * 0.5 + 0.5;
  float fibre = hash12(floor(p * 0.75)) - 0.5;
  vec3 paper = C_BONE * (0.955 + 0.04 * crease + 0.014 * fibre);
  // light table: a little brighter in the middle
  vec2 q = (p - vec2(960.0, 540.0)) / vec2(1100.0, 760.0);
  paper *= 1.0 - 0.06 * dot(q, q);
  vec3 film = vec3(0.010, 0.012, 0.014) * (0.8 + 0.4 * crease) + 0.004 * fibre;
  vec3 col = mix(paper * lamp, film, neg);
  if (uvx >= 0.0) {
    float d = p.x - uvx;
    if (useUnder > 0.5 && d > 0.0) col = texture(under, vUv).rgb;
    // the violet light of the lamp, on both sides of its edge
    col += C_ACID * 0.35 * exp(-abs(d) * 0.02);
  }
  fragColor = vec4(col, 1.0);
}`;

export class Stage {
  paper = new FSPass(PAPER_FRAG, { neg: { value: 0 }, lamp: { value: 1 }, uvx: { value: -1 }, under: { value: null }, useUnder: { value: 0 } });
  /** Hairlines and traces under the ink (normal blend). */
  lines = new LineBatch(20000, { screen2D: true, blend: 'normal' });
  /** Instrument overlays over the ink: scan bands, X-ray outlines and points. */
  over = new LineBatch(40000, { screen2D: true, blend: 'normal' });
  /** Green cuts: drawn before the hairlines and the ink. */
  cuts: GlyphBatch;
  /** Ink: glyphs over the paper, the cuts and the hairlines. */
  ink: GlyphBatch;
  /** Glyphs over the instrument overlays (labels inside a band, the microscope). */
  top: GlyphBatch;
  constructor(
    readonly hb: Hb,
    readonly atlas: GlyphAtlas,
    readonly sans: HbFont,
    readonly serif: HbFont,
    readonly dot: HbFont,
    readonly calls: Calls,
  ) {
    this.cuts = new GlyphBatch(atlas, 4000);
    this.ink = new GlyphBatch(atlas, 16000);
    this.top = new GlyphBatch(atlas, 4000);
    // the 2D batches map px themselves and never read their camera's projection: a -1..1 camera at the origin makes
    // the engine's camera record count them as a full-screen pass, so `pve probe --cams` and `pve motion --of cam`
    // follow the 3D camera of a plate, not this overlay
    for (const b of [this.lines, this.over, this.cuts, this.ink, this.top]) b.cam2D = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  }

  begin(o: { neg?: number; lamp?: number; uvx?: number; under?: THREE.Texture | null } = {}) {
    this.paper.u.neg!.value = o.neg ?? 0;
    this.paper.u.lamp!.value = o.lamp ?? 1;
    this.paper.u.uvx!.value = o.uvx ?? -1;
    this.paper.u.under!.value = o.under ?? null;
    this.paper.u.useUnder!.value = o.under ? 1 : 0;
    this.lines.clear();
    this.over.clear();
    this.cuts.clear();
    this.ink.clear();
    this.top.clear();
  }

  /** Draw the frame's batches into `out`. `paper: false` keeps what `out` holds (a 3D picture) under the overlay. */
  end(renderer: THREE.WebGLRenderer, out: THREE.WebGLRenderTarget, o: { paper?: boolean } = {}) {
    if (o.paper ?? true) this.paper.render(renderer, out);
    this.cuts.render(renderer, out);
    this.lines.render(renderer, out);
    this.ink.render(renderer, out);
    this.over.render(renderer, out);
    this.top.render(renderer, out);
  }

  /** A hairline in logical px. */
  rule(ax: number, ay: number, bx: number, by: number, w = 1, rgb: RGB = RULE, a = 1) {
    this.lines.seg2(ax, ay, bx, by, w, rgb, a);
  }
}

/** The font assets of the video (video/library.json): the sheet (`print2d`) and the stage load the first three; the
 *  sheet also loads the Latin face. */
export const FONT_IDS = { sans: 'noto-sans-jp-wght', serif: 'noto-serif-jp-wght', dot: 'fusion-pixel12-ja', latin: 'noto-sans-wght' } as const;

/** The stage of this page (one per renderer, shared by all clips). */
export const stage = perRenderer(async (ctx): Promise<Stage> => {
  const hb = await loadHb(ctx.asset('igaku-hb'));
  const [sans, serif, dot, calls] = await Promise.all([
    hb.font(ctx.asset(FONT_IDS.sans)),
    hb.font(ctx.asset(FONT_IDS.serif)),
    hb.font(ctx.asset(FONT_IDS.dot)),
    fetch(ctx.asset('calls')).then((r) => r.json() as Promise<Calls>),
  ]);
  const atlas = new GlyphAtlas(ctx.renderer);
  // weights animate: round them to 25 so each glyph has at most 33 encodes (the atlas never frees)
  atlas.varStep = 25;
  return new Stage(hb, atlas, sans, serif, dot, calls);
});
