// The print look in GLSL: the parts that a picture needs to read as ink on paper. `print.ts` has the pass that prints any
// picture with a set of inks. These chunks are for a scene that writes its own print shader. Both go after `GLSL_COMMON`,
// which an `FSPass` puts in front of its shader.

/**
 * The screen and the edge of a print. `screenAt(px, cell, ang)` is the threshold (0..1) of a halftone screen: ink shows
 * where the tone is over it, with `PRINT_SOFT` as the soft edge. `printWander(px, seed, bleed)` moves the edges of the
 * print: a new seed 12 times a second makes it boil.
 */
export const PRINT_SCREEN_GLSL = /* glsl */ `
#ifdef PRINT_FIELDS
// light effects: the soft noise of the print is drawn small and seldom (print-fields.ts), and the print reads it while uPrintLight is 1
uniform float uPrintLight;
uniform sampler2D uPrintWander; // the two fields of printWander for uSeed (slow xy, fine zw)
uniform sampler2D uPrintPaper;  // still: mottle of the paper, its tooth, mottle of a spot ink
vec4 _printField(sampler2D f, vec2 px) { return textureLod(f, px / vec2(1920.0, 1080.0), 0.0); }
#endif
const float PRINT_SOFT = 0.06;
float screenAt(vec2 p, float cell, float ang) {
  vec2 q = rot2(ang) * p / cell;
  return 0.5 + 0.25 * (cos(6.2831853 * q.x) + cos(6.2831853 * q.y));
}
// px the print moves at px: a slow field by bleed px, a fine one roughens the edges (s: the boil seed)
// A pass with this function has the seed in its uniform uSeed.
vec2 printWander(vec2 px, float s, float bleed) {
#ifdef PRINT_FIELDS
  if (uPrintLight > 0.5) {
    vec4 f = _printField(uPrintWander, px);
    return f.xy * bleed + f.zw * 0.7;
  }
#endif
  vec2 wv = vec2(BAKE_SEED(px, s, fbm(px * 0.028 + vec2(s * 1.7, 3.1), 3)), BAKE_SEED(px, s, fbm(px * 0.028 + vec2(31.0, s * 1.3), 3)));
  vec2 wf = vec2(BAKE_SEED(px, s, snoise(px * 0.21 + s * 3.0)), BAKE_SEED(px, s, snoise(px * 0.21 + 9.0 - s * 3.0)));
  return wv * bleed + wf * 0.7;
}
// the mottle of the paper
float printMottle(vec2 px) {
#ifdef PRINT_FIELDS
  if (uPrintLight > 0.5) return _printField(uPrintPaper, px).x;
#endif
  return BAKE(px, fbm(px * 0.013 + 4.0, 2));
}
`;

/**
 * One black plate and spot inks on bone paper. A grey prints as a halftone (a thin grey prints flat), a saturated colour
 * as a flat spot ink in its own hue with a paper rim round it, over a sparse grain and scratches.
 * The host defines `vec4 printSrc(vec2 uv)` (straight linear colour and coverage) before it. It contains
 * `PRINT_SCREEN_GLSL`.
 */
export const PRINT_GLSL = /* glsl */ `${PRINT_SCREEN_GLSL}const float PRINT_CELL = 4.5;
// a grey as a halftone screen: 1 where paper shows. Over its whole range; only the very ends are clean (darker than
// 0.03 solid ink, lighter than 0.97 bare paper, by a margin wider than the soft edge), so flat fills carry no dots
float printL(float lum) { return remap(pow(sat(lum), 1.0 / 2.2), 0.03, 0.97, -0.08, 1.08); }
float printTone(float lum, vec2 px, float cell) {
  return smoothstep(-PRINT_SOFT, PRINT_SOFT, printL(lum) - screenAt(px, cell, 0.26));
}
// how much ink a source pixel puts down (0 bare .. 1 solid ink)
float printInk(vec4 v) { return v.a * (1.0 - pow(sat(luma(v.rgb)), 1.0 / 2.2)); }
// 1 where the pixel is part of a feature thinner than about two screen cells (a fold line, the tone of a small
// figure): along some axis both neighbours 0.8 cell away differ from it. The edge of a wide fill differs on one side
// only and keeps its screen
float printThin(vec2 uv, float k, float r) {
  vec2 e = r / vec2(1920.0, 1080.0);
  float t = 0.0;
  for (int i = 0; i < 4; i++) {
    float a = float(i) * 0.7853982;
    vec2 d = vec2(cos(a), sin(a)) * e;
    t = max(t, step(0.18, abs(printInk(printSrc(uv + d)) - k)) * step(0.18, abs(printInk(printSrc(uv - d)) - k)));
  }
  return t;
}
// the tone of source pixel v (at uv): a screen, but a thin grey prints as a flat tint (a screen there is only specks)
float printToneAt(vec2 uv, vec4 v, vec2 px, float cell) {
  float lum = sat(luma(v.rgb)), L = printL(lum), paper = printTone(lum, px, cell);
  if (L > -0.08 && L < 1.08) paper = mix(paper, sat(L), printThin(uv, printInk(v), cell * 0.8));
  return paper;
}
float _printTooth(vec2 px) {
#ifdef PRINT_FIELDS
  if (uPrintLight > 0.5) return _printField(uPrintPaper, px).y;
#endif
  return BAKE(px, fbm(vec2(px.x * 0.0025, px.y * 0.04), 2));
}
float _printSpotMottle(vec2 px) {
#ifdef PRINT_FIELDS
  if (uPrintLight > 0.5) return _printField(uPrintPaper, px).z;
#endif
  return BAKE(px, fbm(px * 0.02 + 9.0, 3));
}
// bone paper: mottled, with fine horizontal tooth
vec3 printPaper(vec2 px) {
  vec3 p = C_BONE * (0.9 + 0.1 * printMottle(px));
  return p * (0.992 + 0.008 * (_printTooth(px) * 0.5 + 0.5) + 0.005 * (hash12(floor(px)) - 0.5));
}
// spot ink: a saturated colour prints in its own hue, flat and mottled like a riso drum. rgb: the ink, a: how much
// the colour is a spot colour (0 grey .. 1 saturated)
vec4 printSpot(vec3 raw, vec2 px) {
  float m = max(raw.r, max(raw.g, raw.b));
  float sat_ = m - min(raw.r, min(raw.g, raw.b));
  float spot = smoothstep(0.25, 0.45, sat_ / max(m, 1e-3)) * smoothstep(0.03, 0.08, m);
  return vec4(raw / max(m, 1e-3) * (0.84 + 0.16 * _printSpotMottle(px)), spot);
}
// how much spot ink lands (screened): full on a full colour, a screen on a dark or faded one. Where it is partial
// (the edge of a red fill on ink) the paper under the knocked-out black plate shows: the rim of a riso trap
float printSpotCov(vec3 raw, float a, vec2 px, float cell) {
  float m = max(raw.r, max(raw.g, raw.b));
  return smoothstep(-PRINT_SOFT, PRINT_SOFT, remap(sat(m * 1.6) * a, 0.08, 0.7, -0.08, 1.08) - screenAt(px, cell, 0.785));
}
// a pixel of anti-aliased text, flat: a glyph's rim is a blend of its ink and its ground. Split the pixel into its
// coverage of one spot ink and of a grey, and print each flat. So the rim goes straight from the ink of the glyph to
// its ground: no grey of a fading spot, no screen. A spot as it is drawn prints in full, as a fill of it does: a full
// spot ink has a chroma of 0.88 or more in sRGB bytes, a lit spot face 0.75 or more. The grey prints as printToneAt prints
// a flat grey.
// lin: straight linear colour. canvas 1: the blend is in sRGB bytes (a Canvas2D sheet, read as coverage as tone()
// does); 0: the blend is linear (the MSAA of the 3D world)
vec3 printText(vec3 lin, vec2 px, vec3 paperCol, float canvas) {
  vec3 c = canvas > 0.5 ? pow(sat(lin), vec3(1.0 / 2.2)) : sat(lin);
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float s = sat((mx - mn) / (canvas > 0.5 ? 0.88 : 0.75));
  float g = max(mx - s, 0.0) / max(1.0 - s, 1e-3);
  vec3 r = sat((c - max(mx - s, 0.0)) / max(s, 1e-3));
  vec3 spot = printSpot(canvas > 0.5 ? pow(r, vec3(2.2)) : r, px).rgb;
  return mix(mix(C_INK, paperCol, canvas > 0.5 ? g : pow(g, 1.0 / 2.2)), spot, s);
}
// overlays: sparse 2 px grain (8 fps) and rare short vertical scratches (17 fps), amount 1 as printed, 0 clean
float printSpeck(vec2 px, float grainF, float noise, float amount) {
  float grain = step(1.0 - 0.0007 * amount, hash12(floor(px / 2.0) + grainF * 7.31));
  float colB = floor(px.x / 2.0);
  float scr = step(1.0 - 0.0006 * amount, hash12(vec2(colB, floor(noise / 3.0)))) * step(0.8, hash12(vec2(colB, floor(px.y / 140.0) + noise)));
  return max(grain, scr);
}`;
