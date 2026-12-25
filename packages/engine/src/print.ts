// Prints any picture as a riso or a screen print: `PrintPass` separates it into one to four inks, screens each ink at its
// own angle and lays them on paper, a little out of register. The inks are transparent, so pink over blue gives purple.
// The separation is worked out per pixel from the inks you give (`RISO` has the usual drums): no colour table to make.
// Tones hold: ink and open paper together are about as light as the picture, down to the solid of the darkest ink.
// The print is a pure function of `t`: the edges boil 12 times a second. The GLSL parts are in glsl/print.ts.
import * as THREE from 'three';
import { FSPass } from './gl';
import { PRINT_SCREEN_GLSL } from './glsl/print';
import { hexToLinear } from './util';

export type RGB = readonly [number, number, number];

export interface PrintInk {
  /** Its colour as a solid on white paper, linear. */
  color: RGB;
  /** The angle of its screen in radians. Default: 15, 75, 0 and 45 degrees by its place in the list. */
  angle?: number;
  /** How far it lands off its place, times `register` (default: a direction of its own). */
  off?: readonly [number, number];
}

/** Riso drums on white paper. A screen shows close to these, a real drum is brighter. */
export const RISO = {
  black: hexToLinear('#28262c'),
  blue: hexToLinear('#3255a4'),
  teal: hexToLinear('#00838a'),
  green: hexToLinear('#00a95c'),
  yellow: hexToLinear('#ffe800'),
  orange: hexToLinear('#ff6c2f'),
  red: hexToLinear('#f15060'),
  pink: hexToLinear('#ff48b0'),
} as const;

export interface PrintOpts {
  /** One to four inks. Put the key ink (black, or the darkest) last: the colours take what they can first. */
  inks: readonly PrintInk[];
  /** The paper, linear (default a warm white). */
  paper?: RGB;
}

export interface PrintLook {
  /** The colour of the picture that prints as bare paper, linear (default white). Set it to the ground of an off-white
   *  picture, or its ground prints as fine dots. */
  white?: RGB;
  /** The halftone cell in px (default 7). A larger cell reads as a coarser, cheaper print. */
  cell?: number;
  /** Px that the inks land off their place (default 2). 0 is in register. */
  register?: number;
  /** Px that the edges wander (default 1). */
  bleed?: number;
  /** The wear: mottled ink, open grain, paper tooth (0..1, default 1). */
  wear?: number;
  /** 0 the picture as it is .. 1 printed (default 1). */
  amount?: number;
  /** New edges and grain this many times a second (default 12, 0 for a still print). */
  boil?: number;
}

const ANGLES = [0.262, 1.309, 0, 0.785], OFFS = [[0.8, -0.6], [-0.7, 0.7], [0.25, 0.95], [-0.2, -0.3]] as const;
const WHITE: RGB = [1, 1, 1];
/** The darkest a colour counts: under it, the density has no end. */
const FLOOR = 0.012;

const frag = (n: number) => /* glsl */ `
#define N ${n}
uniform sampler2D src;
uniform vec3 uInk[N];
uniform vec3 uDen[N];    // -log(ink)
uniform vec3 uFit[N];    // uDen over its squared length
uniform vec3 uPlace[N];  // the offset (px), the angle
uniform vec3 uPaper, uWhite;
uniform float uCell, uSeed, uBleed, uWear, uAmount;
${PRINT_SCREEN_GLSL}
// how much of each ink makes colour c: the best fit of the sum of their densities, each from 0 to 1
void separate(vec3 c, out float a[N]) {
  vec3 r = -log(clamp(c, ${FLOOR}, 1.0));
  for (int i = 0; i < N; i++) a[i] = 0.0;
#ifdef SOFT_GL
  // (written out: a CPU is slow at an array with an index that it learns late)
#define FIT(i) { float b = clamp(a[i] + dot(r, uFit[i]), 0.0, 1.0); r -= (b - a[i]) * uDen[i]; a[i] = b; }
  for (int k = 0; k < (N > 1 ? 10 : 1); k++) {
    FIT(0)
#if N > 1
    FIT(1)
#endif
#if N > 2
    FIT(2)
#endif
#if N > 3
    FIT(3)
#endif
  }
#else
  // (one ink is exact after one round)
  for (int k = 0; k < (N > 1 ? 10 : 1); k++) for (int i = 0; i < N; i++) {
    float b = clamp(a[i] + dot(r, uFit[i]), 0.0, 1.0);
    r -= (b - a[i]) * uDen[i];
    a[i] = b;
  }
#endif
}
// the part of the paper that the dots cover for an ink at strength a, so that ink and open paper together are as light as
// a flat tint of it
float dotArea(float a, float ink) { return (1.0 - pow(ink, a)) / (1.0 - ink); }
// the threshold of screenAt under which the part c of the sheet lies
float level(float c, float soft) {
  float v = 2.0 * c - 1.0;
  float t = 0.5 + v * (0.20534 + 0.32171 * abs(v) - 0.02868 * v * v);
  // the soft edge must not touch bare paper or a solid: push only the two ends out
  float e = v * v * v;
  return t + soft * e * e * v;
}
void main() {
  vec2 px = FRAG_PX, size = vec2(1920.0, 1080.0);
  vec2 wob = printWander(px, uSeed, uBleed) * step(0.001, uBleed);
  // the edge of a dot is one device px wide
  float soft = min(0.8 / (uCell * PX_SCALE), 0.25);
  vec3 col = uPaper * (1.0 - uWear * (0.03 - 0.03 * printMottle(px) + 0.03 * hash12(floor(px))));
  float a[N];
  for (int i = 0; i < N; i++) {
    separate(texture(src, (px + wob - uPlace[i].xy) / size).rgb / uWhite, a);
    float id = float(i), c = dotArea(a[i], max(luma(uInk[i]), 0.004));
    float cov = smoothstep(-soft, soft, level(c, soft) - screenAt(px - uPlace[i].xy, uCell, uPlace[i].z));
    // the ink of a drum is uneven: it thins in patches, and single grains stay open
#ifdef SOFT_GL
    float mott = 0.5 + 0.5 * (i == 0 ? BAKE(px, fbm(px * 0.012, 3)) : i == 1 ? BAKE(px, fbm(px * 0.012 + 7.3, 3)) : i == 2 ? BAKE(px, fbm(px * 0.012 + 14.6, 3)) : BAKE(px, fbm(px * 0.012 + 21.9, 3)));
#else
    float mott = 0.5 + 0.5 * fbm(px * 0.012 + id * 7.3, 3);
#endif
    cov *= 1.0 - uWear * 0.22 * mott;
    cov *= 1.0 - uWear * step(1.0 - 0.05 * mott, hash12(floor(px / 1.5) + id * 41.7 + uSeed));
    col *= mix(vec3(1.0), uInk[i], cov);
  }
  fragColor = vec4(uAmount < 1.0 ? mix(texture(src, vUv).rgb, col, uAmount) : col, 1.0);
}`;

export class PrintPass {
  private pass: FSPass;
  private inks: readonly PrintInk[];

  constructor(o: PrintOpts) {
    const n = o.inks.length;
    if (n < 1 || n > 4) throw new Error(`PrintPass: ${n} inks. It takes 1 to 4`);
    const den = o.inks.map((k) => new THREE.Vector3(...k.color.map((v) => -Math.log(Math.min(0.999, Math.max(FLOOR, v))))));
    this.pass = new FSPass(frag(n), {
      src: { value: null },
      uInk: { value: o.inks.map((k) => new THREE.Vector3(...k.color)) },
      uDen: { value: den },
      uFit: { value: den.map((d) => d.clone().divideScalar(d.lengthSq())) },
      uPlace: { value: o.inks.map(() => new THREE.Vector3()) },
      uPaper: { value: new THREE.Vector3(...(o.paper ?? hexToLinear('#f4efe2'))) },
      uWhite: { value: new THREE.Vector3(1, 1, 1) }, uCell: { value: 7 }, uSeed: { value: 0 }, uBleed: { value: 1 }, uWear: { value: 1 }, uAmount: { value: 1 },
    });
    this.inks = o.inks;
  }

  /** Compiles the shader now (at load). */
  warm(renderer: THREE.WebGLRenderer) { this.pass.warm(renderer); }

  /** Prints `src` (linear, the size of the frame) into `out` at `t` (s). `src` must not be the texture of `out`. */
  render(renderer: THREE.WebGLRenderer, src: THREE.Texture, out: THREE.WebGLRenderTarget | null, t: number, l: PrintLook = {}) {
    const u = this.pass.u, reg = l.register ?? 2;
    u.src!.value = src;
    this.inks.forEach((k, i) => {
      const [x, y] = k.off ?? OFFS[i]!;
      (u.uPlace!.value as THREE.Vector3[])[i]!.set(x * reg, y * reg, k.angle ?? ANGLES[i]!);
    });
    (u.uWhite!.value as THREE.Vector3).set(...(l.white ?? WHITE));
    u.uCell!.value = l.cell ?? 7;
    // the seed wraps, so a late frame keeps its precision
    u.uSeed!.value = Math.floor(t * (l.boil ?? 12) + 1e-4) % 97;
    u.uBleed!.value = l.bleed ?? 1;
    u.uWear!.value = l.wear ?? 1;
    u.uAmount!.value = l.amount ?? 1;
    this.pass.render(renderer, out);
  }

  dispose() { this.pass.dispose(); }
}
