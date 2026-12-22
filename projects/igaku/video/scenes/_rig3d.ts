// The 3D rig of igaku: one per page, shared by every plate (like the 2D stage). A plate owns its own World (a three
// scene and a BlendCamera) and draws it with `rig.draw(world, out)`: the rig renders the world into a 4x MSAA HDR target
// (static edges stay clean in one-sample stills), draws the world type (hb-gpu glyphs on planes, depth-tested), and copies
// the picture into `out`. The 2D stage then draws its overlay over `out` with `s.end(renderer, out, { paper: false })`.
//
// A plate can render another clip inside itself (the outro renders chorus_2): `draw` finishes its whole frame before it
// returns, so nested draws do not mix.
//
// Time: everything here is a pure function of song time. Camera bodies move at the video's 30 fps.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { perRenderer } from '@pve/engine/scene';
import { BlendCamera } from '@pve/engine/blendcam';
import { FSPass, H, makeRT, W } from '@pve/engine/gl';
import { markObject } from '@pve/engine/lit';
import { NO_FILM_POST, type PostParams } from '@pve/engine/post';
import { stepN } from '@pve/engine/util';
import { GlyphBatch } from '@pve/engine/hbtext';
import { stage, type RGB, type Stage } from './_stage';
import { maskOfTexture } from './_textmask';

// ---------- colours (linear) ----------

const hex = (h: string): RGB => {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b];
};
/** The palette of the 3D plates, linear. */
export const C = {
  white: hex('#F4F2EC'), // operating-theatre white
  void: hex('#090A0D'), // fluoroscope black
  green: hex('#00E676'), // surgical phosphor
  red: hex('#FF1744'), // code red
  steel: hex('#DCE7EC'), // cold steel
  uv: hex('#7A5CFF'), // sterilising violet
};
const col3 = (c: RGB, k = 1) => new THREE.Color(c[0] * k, c[1] * k, c[2] * k);

// ---------- looks ----------

/**
 * How a world is lit, what is behind it, and how the graphic pass draws it. `style` 0 is print (operating-theatre
 * white, halftone and engraved shade, black ink lines), 1 is contour (black void, phosphor and steel lines, emissives).
 * `xray` >= 0.5 draws it as X-ray film instead (dense where a surface is seen edge-on). Looks blend (`mixLook`).
 */
export interface Look {
  bg: RGB;
  /** Linear fog: colour, start and end distance (m); null for none. Ink lines fade out with it. */
  fog: [RGB, number, number] | null;
  /** Hemisphere sky/ground and its intensity, the key light colour and intensity, and the environment strength. */
  sky: RGB; ground: RGB; hemi: number;
  key: RGB; keyI: number;
  env: number;
  style: 0 | 1;
  xray: number;
}

export const LOOKS: Record<'theater' | 'void' | 'night' | 'uv', Look> = {
  theater: { bg: C.white, fog: [C.white, 18, 90], sky: C.white, ground: [0.2, 0.2, 0.22], hemi: 1.1, key: C.white, keyI: 2.2, env: 0.8, style: 0, xray: 0 },
  void: { bg: C.void, fog: [C.void, 10, 70], sky: [0.25, 0.27, 0.3], ground: [0, 0, 0], hemi: 0.25, key: C.white, keyI: 2.5, env: 0.35, style: 1, xray: 0 },
  night: { bg: [0, 0.004, 0.003], fog: [[0, 0.01, 0.008], 6, 55], sky: [0.05, 0.25, 0.15], ground: [0, 0, 0], hemi: 0.35, key: C.green, keyI: 0.6, env: 0.15, style: 1, xray: 0 },
  uv: { bg: [0.012, 0.006, 0.03], fog: [[0.03, 0.015, 0.09], 8, 60], sky: C.uv, ground: [0, 0, 0], hemi: 0.6, key: C.uv, keyI: 1.4, env: 0.3, style: 1, xray: 0 },
};

// ---------- the print pass (the grungy print of breaked_neuro, without its blue ground) ----------
//
// The world is printed, not rendered: one ink (black), one paper (bone, mottled), and spot inks (the hue of a saturated
// surface: green, red, UV). Tones are binary halftone screens. The edges of the print wander and boil 12 times a second,
// ink lines break where the paper is rough, and sparse grain and short vertical scratches come and go. Lamps and white
// emissives burn to bare paper: no glow.

/**
 * The print of igaku, shared by the 2D sheet (`_print2d.ts`) and the 3D world (`GRAPHIC_FRAG`), so a plate looks
 * the same flat and in a 3D break: one paper, one edge wander, one spot ink with the paper rim round it, one halftone
 * screen (a thin grey prints flat), one grain. Only what each prints from differs (drawn tones on the sheet, lit faces
 * in the world). The host defines `vec4 printSrc(vec2 uv)` (straight linear colour and coverage) before it.
 */
export const PRINT_GLSL = /* glsl */ `
const float PRINT_SOFT = 0.06;
const float PRINT_CELL = 4.5;
float screenAt(vec2 p, float cell, float ang) {
  vec2 q = rot2(ang) * p / cell;
  return 0.5 + 0.25 * (cos(6.2831853 * q.x) + cos(6.2831853 * q.y));
}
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
// px the print moves at px: a slow field by bleed px, a fine one roughens the edges (s: the boil seed)
vec2 printWander(vec2 px, float s, float bleed) {
  vec2 wv = vec2(fbm(px * 0.028 + vec2(s * 1.7, 3.1), 3), fbm(px * 0.028 + vec2(31.0, s * 1.3), 3));
  vec2 wf = vec2(snoise(px * 0.21 + s * 3.0), snoise(px * 0.21 + 9.0 - s * 3.0));
  return wv * bleed + wf * 0.7;
}
// bone paper: mottled, with fine horizontal tooth
vec3 printPaper(vec2 px) {
  vec3 p = C_BONE * (0.9 + 0.1 * fbm(px * 0.013 + 4.0, 2));
  return p * (0.992 + 0.008 * (fbm(vec2(px.x * 0.0025, px.y * 0.04), 2) * 0.5 + 0.5) + 0.005 * (hash12(floor(px)) - 0.5));
}
// spot ink: a saturated colour prints in its own hue, flat and mottled like a riso drum. rgb: the ink, a: how much
// the colour is a spot colour (0 grey .. 1 saturated)
vec4 printSpot(vec3 raw, vec2 px) {
  float m = max(raw.r, max(raw.g, raw.b));
  float sat_ = m - min(raw.r, min(raw.g, raw.b));
  float spot = smoothstep(0.25, 0.45, sat_ / max(m, 1e-3)) * smoothstep(0.03, 0.08, m);
  return vec4(raw / max(m, 1e-3) * (0.84 + 0.16 * fbm(px * 0.02 + 9.0, 3)), spot);
}
// how much spot ink lands (screened): full on a full colour, a screen on a dark or faded one. Where it is partial
// (the edge of a red fill on ink) the paper under the knocked-out black plate shows: the rim of a riso trap
float printSpotCov(vec3 raw, float a, vec2 px, float cell) {
  float m = max(raw.r, max(raw.g, raw.b));
  return smoothstep(-PRINT_SOFT, PRINT_SOFT, remap(sat(m * 1.6) * a, 0.08, 0.7, -0.08, 1.08) - screenAt(px, cell, 0.785));
}
// a pixel of anti-aliased text, flat: a glyph's rim is a blend of its ink and its ground. Split the pixel into its
// coverage of one spot ink and of a grey, and print each flat. So the rim goes straight from the ink of the glyph to
// its ground: no grey of a fading spot, no screen. A spot as it is drawn prints in full, as a fill of it does: P.red
// and P.green have a chroma of 0.88 in sRGB bytes, a lit spot face 0.75 or more. The grey prints as printToneAt prints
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

const GRAPHIC_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tNormal;
uniform sampler2D tDepth;
uniform sampler2D tUnder;
uniform float uUseUnder;
uniform vec2 uTexel;
uniform float uMode;   // 0 print (paper ground), 1 night print (ink ground), 2 X-ray film
uniform float uNear;
uniform float uFar;
uniform float uMix;    // the camera's perspective amount (BlendCamera)
uniform vec2 uFog;     // ink lines fade out between these distances
uniform float uSeed;   // boil field (12 fps), wrapped
uniform float uGrainF; // grain field (8 fps), wrapped
uniform float uNoise;  // scratch field (17 fps), wrapped
uniform float uBleed;  // px of ink-edge wander
uniform sampler2D tText; // r: where the world's text shows (Rig.textPass): no ink-edge wander there
uniform float uUseText;

float linD(float z) {
  float ndc = z * 2.0 - 1.0;
  float pers = (2.0 * uNear * uFar) / max(1e-4, uFar + uNear - ndc * (uFar - uNear));
  return mix(uNear + z * (uFar - uNear), pers, uMix);
}
vec4 printSrc(vec2 uv) { return vec4(texture(tColor, uv).rgb, 1.0); }
${PRINT_GLSL}

void main() {
  vec2 px = FRAG_PX;
  float s = uSeed;
  // the print wanders: a slow field moves the edges by uBleed px, a fine one roughens them. Text keeps its edges: no
  // wander where it shows, here or where the wander would read from
  vec2 wob = printWander(px, s, uBleed) / vec2(1920.0, 1080.0);
  // the text and its anti-aliased rim: the mask taken over 1.5 px each way, so the faint outer pixels of a glyph count
  float txt = 0.0;
  if (uUseText > 0.5) {
    vec2 e = 1.5 / vec2(1920.0, 1080.0);
    txt = max(max(texture(tText, vUv).r, max(texture(tText, vUv + vec2(e.x, 0.0)).r, texture(tText, vUv - vec2(e.x, 0.0)).r)),
      max(texture(tText, vUv + vec2(0.0, e.y)).r, texture(tText, vUv - vec2(0.0, e.y)).r));
  }
  if (uUseText > 0.5) wob *= 1.0 - max(txt, texture(tText, vUv + wob).r);
  vec2 uv = vUv + wob;
  vec3 raw = texture(tColor, uv).rgb;
  vec3 n0 = texture(tNormal, uv).rgb * 2.0 - 1.0;
  float z0 = texture(tDepth, uv).r;
  float d0 = linD(z0);
  float isGeo = step(z0, 0.99999);
  if (uUseUnder > 0.5 && isGeo < 0.5) {
    fragColor = vec4(texture(tUnder, vUv).rgb, 1.0);
    return;
  }

  // ink lines: normal and depth discontinuities over a cross of samples
  float edgeN = 0.0, edgeD = 0.0;
  vec2 o[4];
  o[0] = vec2(uTexel.x * 1.3, 0.0); o[1] = -o[0];
  o[2] = vec2(0.0, uTexel.y * 1.3); o[3] = -o[2];
  for (int i = 0; i < 4; i++) {
    vec3 ni = texture(tNormal, uv + o[i]).rgb * 2.0 - 1.0;
    float zi = texture(tDepth, uv + o[i]).r;
    edgeN = max(edgeN, length(n0 - ni));
    edgeD = max(edgeD, abs(d0 - linD(zi)) / max(0.6, d0 * 0.12));
  }
  float ink = clamp(smoothstep(0.32, 0.58, edgeN) + smoothstep(0.42, 0.85, edgeD), 0.0, 1.0) * isGeo;
  ink *= 1.0 - smoothstep(uFog.x, uFog.y, d0);
  // dry ink: the line breaks where the paper is rough
  ink *= smoothstep(-0.38, -0.12, fbm(px * 0.11 + vec2(s * 0.9, 7.0), 2));
  float inkB = smoothstep(0.4, 0.6, ink);

  // spot ink: a saturated surface prints in its own hue, flat and mottled like a riso drum
  vec4 sp = printSpot(raw, px);
  float spot = sp.a;
  vec3 spotCol = sp.rgb;

  float soft = PRINT_SOFT, cell = PRINT_CELL;
  float lum = sat(luma(raw));
  vec3 paperCol = printPaper(px);
  // text has no paper rim: its spot lands in full to its anti-aliased edge
  float spotCov = mix(printSpotCov(raw, 1.0, px, cell), 1.0, smoothstep(0.0, 0.15, txt));
  float speck = printSpeck(px, uGrainF, uNoise, 1.0);

  vec3 col;
  if (uMode < 0.5) {
    // print: paper ground, spot inks, black lines. Tones as the 2D sheet prints them (printToneAt), so the sheet on a
    // plane in a 3D break prints the same as the flat plate. Text prints flat (printText): no screen and no grey rim
    float paper = printToneAt(uv, vec4(raw, 1.0), px, cell);
    vec3 g = mix(C_INK, paperCol, paper);
    g = mix(g, mix(paperCol, spotCol, spotCov), spot);
    g = mix(g, printText(raw, px, paperCol, 0.0), smoothstep(0.0, 0.15, txt));
    col = mix(g, C_INK, inkB);
    col = mix(col, luma(col) > 0.3 ? C_INK : paperCol, speck * 0.85);
  } else if (uMode < 1.5) {
    // night print: ink ground; only the brightest faces print as paper, the lit middle as a sparse dot screen
    float L = remap(pow(lum, 1.0 / 2.2), 0.6, 0.88, -0.08, 1.08);
    float dots = smoothstep(-soft, soft, L - screenAt(px, cell, 0.26));
    vec3 g = mix(C_INK, paperCol * 0.85, dots);
    g = mix(g, mix(C_INK, spotCol, spotCov), spot);
    col = mix(g, paperCol * 0.8, inkB);
    col = mix(col, dots > 0.5 ? C_INK : paperCol * 0.7, speck * 0.85);
  } else {
    // X-ray film: black base, the rims of things a silver screen, lines and grain in silver
    float rim = clamp(1.0 - abs(n0.z), 0.0, 1.0);
    float dens = (0.03 + 0.42 * pow(rim, 4.0)) * isGeo;
    float fogged = smoothstep(-soft, soft, remap(dens, 0.05, 0.9, -0.08, 1.08) - screenAt(px, cell, 0.26));
    vec3 silver = C_BONE * 0.8 * (0.85 + 0.15 * fbm(px * 0.01 + 2.0, 3));
    vec3 film = mix(C_INK, silver, fogged);
    col = mix(film, spotCol, spot * spotCov);
    col = mix(col, silver, inkB);
    col = mix(col, silver * 0.8, speck * 0.85);
  }
  fragColor = vec4(col, 1.0);
}`;

// ---------- surface detail ----------

/**
 * Clinical panel detail in world space (no UVs): seams every 1.2 m, ticks every 0.3 m, a registration cross in each
 * panel, laid on the axis plane the surface faces. Injected into a standard material.
 */
function tiled(m: THREE.MeshStandardMaterial, k = 1): THREE.MeshStandardMaterial {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTileP;\nvarying vec3 vTileN;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
      {
        vec4 tp = vec4(transformed, 1.0);
        vec3 tn = objectNormal;
        #ifdef USE_INSTANCING
        tp = instanceMatrix * tp;
        tn = mat3(instanceMatrix) * tn;
        #endif
        vTileP = (modelMatrix * tp).xyz;
        vTileN = normalize(mat3(modelMatrix) * tn);
      }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTileP;\nvarying vec3 vTileN;')
      .replace('#include <map_fragment>', `#include <map_fragment>
      {
        vec3 an = abs(vTileN);
        vec2 q = an.x > 0.5 ? vTileP.zy : (an.y > 0.5 ? vTileP.xz : vTileP.xy);
        float fw = max(fwidth(q.x), fwidth(q.y));
        vec2 g = abs(fract(q / 1.2 + 0.5) - 0.5) * 1.2;
        float seam = 1.0 - smoothstep(0.0, 0.014 + fw, min(g.x, g.y));
        vec2 g2 = abs(fract(q / 0.3 + 0.5) - 0.5) * 0.3;
        float tick = 1.0 - smoothstep(0.0, 0.004 + fw, min(g2.x, g2.y));
        vec2 c = abs(fract(q / 1.2) - 0.5) * 1.2;
        float cross = (1.0 - smoothstep(0.0, 0.006 + fw, min(c.x, c.y))) * step(max(c.x, c.y), 0.07);
        diffuseColor.rgb *= 1.0 - ${k.toFixed(2)} * (0.55 * seam + 0.18 * tick + 0.6 * cross);
      }`);
  };
  m.customProgramCacheKey = () => `igaku-tiled-${k}`;
  return m;
}

// ---------- the world of a plate ----------

/** Objects on this layer are drawn but get no ink lines (glass, haze). */
export const NO_INK = 1;

/** The text pass of a surface that shows text: white where its texture's mask (`_textmask.ts`) holds text. */
const TEXT_VERT = /* glsl */ `
uniform mat3 uvT;
varying vec2 vUv;
void main() {
  vUv = (uvT * vec3(uv, 1.0)).xy;
  vec4 p = vec4(position, 1.0);
#ifdef USE_INSTANCING
  p = instanceMatrix * p;
#endif
  gl_Position = projectionMatrix * modelViewMatrix * p;
}`;
const TEXT_FRAG = /* glsl */ `
uniform sampler2D mask;
uniform sampler2D src;
uniform float uFlip;
uniform float uCut;
varying vec2 vUv;
void main() {
  vec2 q = uFlip > 0.5 ? vec2(vUv.x, 1.0 - vUv.y) : vUv;
  if (uCut > 0.5 && texture2D(src, q).a < 0.5) discard;
  gl_FragColor = vec4(vec3(texture2D(mask, q).a), 1.0);
}`;

/** The texture that a material shows (its `map`, or a shader's `map` uniform). */
function mapOf(m: THREE.Material): THREE.Texture | null {
  const map = (m as THREE.MeshStandardMaterial).map ?? (m as THREE.ShaderMaterial).uniforms?.map?.value;
  return map instanceof THREE.Texture ? map : null;
}

/** One plate's 3D world: its scene, its camera and its lights. */
export class World {
  scene = new THREE.Scene();
  cam = new BlendCamera(40, W / H, 0.05, 400);
  hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
  key = new THREE.DirectionalLight(0xffffff, 1);
  look: Look = LOOKS.theater;
  constructor(env: THREE.Texture) {
    this.scene.environment = env;
    this.key.position.set(4, 12, 6);
    this.scene.add(this.hemi, this.key, this.key.target);
    this.cam.layers.enable(NO_INK);
  }
  /** Place the camera at `pos` looking at `at`, rolled by `roll` radians (Dutch tilt). */
  aim(pos: THREE.Vector3Like, at: THREE.Vector3Like, roll = 0) {
    this.cam.position.set(pos.x, pos.y, pos.z);
    this.cam.up.set(0, 1, 0);
    this.cam.lookAt(at.x, at.y, at.z);
    if (roll) this.cam.rotateZ(roll);
    this.cam.aimDist = Math.hypot(at.x - pos.x, at.y - pos.y, at.z - pos.z);
  }
}

// ---------- the rig ----------

export interface DrawOpts {
  /** Clear colour (linear); default: the look's background. */
  clear?: RGB;
  /** A horizontal band of the frame (logical px rows y0..y1) shown as X-ray film: the scan plane of a gantry. */
  band?: [number, number];
  /** The colour of the world type inside the band (default phosphor green). */
  bandType?: RGB;
  /** Song time: the print boils from it (12 fps), its grain (8 fps) and scratches (17 fps) step with it. Without it the print stands still. */
  t?: number;
  /** Px the ink edges wander (default 2.2). */
  bleed?: number;
  /** Keep the world type after the draw: the next view of the same frame (a split screen) draws it again. */
  keepType?: boolean;
  /** An image under the 3D world (`f.under` of an Over transition): shown untouched wherever no 3D geometry is drawn. */
  under?: THREE.Texture | null;
}

export class Rig {
  /** The colour of the world (4x MSAA) and its normals and depth (one sample, for the ink lines). */
  readonly msaa = makeRT(W, H, { samples: 4 });
  readonly geo = makeRT(W, H);
  readonly normalMat = new THREE.MeshNormalMaterial();
  readonly graphic = new FSPass(GRAPHIC_FRAG, {
    tColor: { value: null }, tNormal: { value: null }, tDepth: { value: null }, tUnder: { value: null }, uUseUnder: { value: 0 },
    uTexel: { value: new THREE.Vector2() }, uMode: { value: 0 }, uNear: { value: 0.05 }, uFar: { value: 400 }, uMix: { value: 1 },
    uFog: { value: new THREE.Vector2(1e4, 2e4) },
    uSeed: { value: 0 }, uGrainF: { value: 0 }, uNoise: { value: 0 }, uBleed: { value: 2.2 },
    tText: { value: null }, uUseText: { value: 0 },
  });
  /** Type on planes in the world (hb-gpu, depth-tested). Add during a frame; `draw` renders and clears it. */
  readonly type: GlyphBatch;
  readonly env: THREE.Texture;
  /**
   * Shared materials: one program each, reused by every plate. `tile` and `tileDark` carry the clinical panel grid
   * (walls, floors, slabs); `white` and `black` are plain (small props).
   */
  readonly mat: Record<'white' | 'tile' | 'black' | 'tileDark' | 'steel' | 'chrome' | 'green' | 'red' | 'uv' | 'glass', THREE.Material>;
  /** Where the world's text shows (`textPass`), and the materials of that pass: one per text texture and side, and
   *  the black of the surfaces without text (they hide the text behind them). */
  private text = makeRT(W, H, { type: THREE.UnsignedByteType });
  private textMats = new Map<string, THREE.ShaderMaterial>();
  private blank = new Map<THREE.Side, THREE.MeshBasicMaterial>();

  constructor(readonly renderer: THREE.WebGLRenderer, readonly s: Stage) {
    const pm = new THREE.PMREMGenerator(renderer);
    this.env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
    this.geo.depthTexture = new THREE.DepthTexture(this.geo.width, this.geo.height);
    this.type = new GlyphBatch(s.atlas, 8000, { world: true });
    const std = (c: RGB, rough: number, metal: number, emit?: RGB, ei = 0) =>
      new THREE.MeshStandardMaterial({ color: col3(c), roughness: rough, metalness: metal, emissive: emit ? col3(emit) : 0x000000, emissiveIntensity: ei, flatShading: false });
    this.mat = {
      white: std(C.white, 0.55, 0),
      tile: tiled(std(C.white, 0.7, 0)),
      black: std(C.void, 0.45, 0.2),
      tileDark: tiled(std([0.06, 0.065, 0.075], 0.6, 0.25), -2),
      steel: std(C.steel, 0.35, 0.85),
      chrome: std(C.steel, 0.12, 1),
      green: std([0, 0, 0], 1, 0, C.green, 2.5),
      red: std([0, 0, 0], 1, 0, C.red, 2.5),
      uv: std([0, 0, 0], 1, 0, C.uv, 8),
      glass: new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, metalness: 0, transmission: 0, transparent: true, opacity: 0.18, depthWrite: false }),
    };
  }

  world(): World {
    return new World(this.env);
  }

  /** Draw this object without ink lines (glass, haze, light shafts). */
  noInk(o: THREE.Object3D) {
    o.traverse((c) => c.layers.set(NO_INK));
  }

  /** Make the programs of world `w` ready at load (all its objects, in and out of view) and of the normal pass: the
   *  frame where an object first shows then does not stall on its program. Add every object first. Every object is
   *  drawn once, the hidden ones too, with no frustum test: `compile` only starts a program, and the GPU links it at
   *  its first draw. */
  warm(w: World) {
    const r = this.renderer, keepRT = r.getRenderTarget(), sc = w.scene;
    this.light(w);
    const hidden: THREE.Object3D[] = [], culled: THREE.Object3D[] = [];
    sc.traverse((o) => {
      if (o.frustumCulled) {
        culled.push(o);
        o.frustumCulled = false;
      }
      if (o.visible) return;
      hidden.push(o);
      o.visible = true;
    });
    // a program depends on the target it draws into (its colour space): the targets of `draw`
    r.setRenderTarget(this.msaa);
    r.compile(sc, w.cam);
    r.render(sc, w.cam);
    // the normal pass, as `draw` does it
    const keep = sc.overrideMaterial, keepBg = sc.background, keepFog = sc.fog;
    sc.overrideMaterial = this.normalMat; sc.background = null; sc.fog = null;
    r.setRenderTarget(this.geo);
    r.render(sc, w.cam);
    sc.overrideMaterial = keep; sc.background = keepBg; sc.fog = keepFog;
    for (const o of hidden) o.visible = false;
    for (const o of culled) o.frustumCulled = true;
    r.setRenderTarget(keepRT);
  }

  /** Set the lights and the fog of the world's look (`draw` and `warm`). */
  private light(w: World) {
    const L = w.look, sc = w.scene;
    w.hemi.color.setRGB(...L.sky); w.hemi.groundColor.setRGB(...L.ground); w.hemi.intensity = L.hemi;
    w.key.color.setRGB(...L.key); w.key.intensity = L.keyI;
    sc.environmentIntensity = L.env;
    if (L.fog) {
      if (!(sc.fog instanceof THREE.Fog)) sc.fog = new THREE.Fog(0, 1, 2);
      sc.fog.color.setRGB(...L.fog[0]); sc.fog.near = L.fog[1]; sc.fog.far = L.fog[2];
    } else sc.fog = null;
  }

  /** Render a world (with the type added this frame) into `out` through the graphic pass, fully overwriting it. */
  draw(w: World, out: THREE.WebGLRenderTarget, o: DrawOpts = {}) {
    const r = this.renderer;
    const L = w.look;
    const sc = w.scene;
    const bg = o.clear ?? L.bg;
    // light and fog of the look
    this.light(w);
    w.cam.updateProjectionMatrix();
    // 1. colour and the world type (depth-tested against the world)
    r.setRenderTarget(this.msaa);
    r.setClearColor(new THREE.Color(...bg), 1);
    r.clear(true, true, true);
    r.render(sc, w.cam);
    if (this.type.count > 0) this.type.render(r, this.msaa, w.cam);
    // 2. normals and depth, without the no-ink layer
    const keep = sc.overrideMaterial, keepBg = sc.background, keepFog = sc.fog;
    sc.overrideMaterial = this.normalMat; sc.background = null; sc.fog = null;
    w.cam.layers.disable(NO_INK);
    r.setRenderTarget(this.geo);
    r.setClearColor(new THREE.Color(0.5, 0.5, 1.0), 1);
    r.clear(true, true, true);
    r.render(sc, w.cam);
    w.cam.layers.enable(NO_INK);
    sc.overrideMaterial = keep; sc.background = keepBg; sc.fog = keepFog;
    const text = this.textPass(w);
    // 3. the graphic pass into out
    const u = this.graphic.u;
    u.tColor!.value = this.msaa.texture;
    u.tNormal!.value = this.geo.texture;
    u.tDepth!.value = this.geo.depthTexture;
    u.tUnder!.value = o.under ?? null;
    u.uUseUnder!.value = o.under ? 1 : 0;
    u.tText!.value = text ? this.text.texture : null;
    u.uUseText!.value = text ? 1 : 0;
    (u.uTexel!.value as THREE.Vector2).set(1 / this.geo.width, 1 / this.geo.height);
    u.uNear!.value = w.cam.near; u.uFar!.value = w.cam.far; u.uMix!.value = w.cam.mix;
    (u.uFog!.value as THREE.Vector2).set(L.fog ? L.fog[1] : 1e4, L.fog ? L.fog[2] : 2e4);
    u.uMode!.value = L.xray >= 0.5 ? 2 : L.style;
    const t = o.t ?? 0, step = (fps: number) => stepN(t, fps, 0) % 997;
    u.uSeed!.value = step(12); u.uGrainF!.value = step(8); u.uNoise!.value = step(17);
    u.uBleed!.value = o.bleed ?? 2.2;
    this.graphic.render(r, out);
    // 4. the band: X-ray film between two rows, the world type over it in phosphor green
    if (o.band && o.band[1] > o.band[0]) {
      const k = out.height / H;
      const [y0, y1] = o.band;
      const keepS = out.scissor.clone(), keepT = out.scissorTest;
      out.scissor.set(0, Math.round((H - y1) * k), out.width, Math.max(1, Math.round((y1 - y0) * k)));
      out.scissorTest = true;
      u.uMode!.value = 2;
      this.graphic.render(r, out);
      this.type.override = o.bandType ?? C.green;
      this.type.depth = false;
      if (this.type.count > 0) this.type.render(r, out, w.cam);
      this.type.override = null;
      this.type.depth = true;
      out.scissor.copy(keepS);
      out.scissorTest = keepT;
      r.setRenderTarget(out);
    }
    if (!o.keepType) this.type.clear();
  }

  /**
   * Render where the world's text shows into `text`: the surfaces whose texture holds text (`maskOfTexture`) in white
   * where it lies, the other surfaces black, and the world type white. Lines, points and the no-ink layer are left out.
   * False (nothing rendered) when no surface shows text and there is no type.
   */
  private textPass(w: World): boolean {
    const sc = w.scene, swaps: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [], hide: THREE.Object3D[] = [];
    let any = this.type.count > 0;
    const swap = (m: THREE.Material): THREE.Material => {
      const map = mapOf(m), k = map ? maskOfTexture(map) : null;
      if (!k || !map) return this.blankOf(m.side);
      any = true;
      const key = `${k.mask.uuid}|${m.side}|${k.flip}|${k.cut}`;
      let t = this.textMats.get(key);
      if (!t) {
        t = new THREE.ShaderMaterial({
          vertexShader: TEXT_VERT, fragmentShader: TEXT_FRAG, side: m.side,
          uniforms: { mask: { value: k.mask }, src: { value: map }, uFlip: { value: k.flip ? 1 : 0 }, uCut: { value: k.cut ? 1 : 0 }, uvT: { value: new THREE.Matrix3() } },
        });
        this.textMats.set(key, t);
      }
      t.uniforms.src!.value = map;
      if (map.matrixAutoUpdate) map.updateMatrix();
      (t.uniforms.uvT!.value as THREE.Matrix3).copy(map.matrix);
      return t;
    };
    sc.traverseVisible((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        swaps.push([mesh, mesh.material]);
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
      } else if ((o as THREE.Line).isLine || (o as THREE.Points).isPoints || (o as THREE.Sprite).isSprite) hide.push(o);
    });
    if (any) {
      const r = this.renderer, keepBg = sc.background, keepFog = sc.fog;
      for (const o of hide) o.visible = false;
      sc.background = null; sc.fog = null;
      w.cam.layers.disable(NO_INK);
      r.setRenderTarget(this.text);
      r.setClearColor(0x000000, 1);
      r.clear(true, true, true);
      r.render(sc, w.cam);
      w.cam.layers.enable(NO_INK);
      sc.background = keepBg; sc.fog = keepFog;
      for (const o of hide) o.visible = true;
      if (this.type.count > 0) {
        this.type.override = [1, 1, 1];
        this.type.render(r, this.text, w.cam);
        this.type.override = null;
      }
    }
    for (const [mesh, m] of swaps) mesh.material = m;
    return any;
  }

  private blankOf(side: THREE.Side): THREE.MeshBasicMaterial {
    let b = this.blank.get(side);
    if (!b) this.blank.set(side, (b = new THREE.MeshBasicMaterial({ color: 0x000000, side })));
    return b;
  }

  /** Record the screen box of a hero object for `pve probe -t` and `pve motion --of mark:<name>`. */
  hero(name: string, obj: THREE.Object3D, w: World) {
    markObject(name, obj, w.cam, [0, 0, W, H]);
  }
}

/** The rig of this page (one per renderer, shared by all clips). */
export const rig = perRenderer((ctx) => stage(ctx).then((s) => new Rig(ctx.renderer, s)));

// ---------- post ----------

/** The post of a plate: no bloom (the print burns lamps to paper), no film grain or halation (they tint and break the loop). */
export function rigPost(o: Partial<PostParams> = {}): Partial<PostParams> {
  return { ...NO_FILM_POST, bloom: 0, bloomThreshold: 1.1, bloomKnee: 0.4, bloomRadius: 0.6, ...o };
}

// ---------- type on planes ----------

const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
/** The matrix of a text plane at `pos`, turned by Euler angles `rot` (radians, XYZ). Text x, y run along its x, y. */
export function plane(pos: [number, number, number], rot: [number, number, number] = [0, 0, 0], out = new THREE.Matrix4()): THREE.Matrix4 {
  tmpQ.setFromEuler(tmpE.set(rot[0], rot[1], rot[2]));
  return out.compose(new THREE.Vector3(...pos), tmpQ, new THREE.Vector3(1, 1, 1));
}
