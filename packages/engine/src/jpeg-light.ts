// The light form of the JPEG effect (jpeg.ts), for a player with `useLightEffects`: the same steps in fewer reads. The luma has the
// size of the frame and the chroma has its own planes, a quarter of the pixels, and the cosines come from a table. It makes one
// re-save in place of all: the blocks keep their size and place, and the loss of the saves before it is missing.
// After https://github.com/FuouM/rtjpeg (MIT), which does the same steps in one WebGPU compute pass.
import * as THREE from 'three';
import { FSPass, H, makeRT, W } from './gl';
import type { JpegOpts } from './jpeg';

/** The baseline quantization tables (quality 50), luma and chroma. */
export const QL = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
export const QC = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, ...Array<number>(32).fill(99)];
export const arr = (a: number[]) => `float[64](${a.map((v) => v.toFixed(1)).join(',')})`;

// weight of coefficient k at sample x, at [k * 8 + x]
const DCT = Array.from({ length: 64 }, (_, i) => {
  const k = i >> 3, x = i & 7;
  return (k ? 0.5 : Math.SQRT1_2 / 2) * Math.cos(((2 * x + 1) * k * Math.PI) / 16);
});

// The planes are the frame with PAD px on every side, so the blocks at the edges (shifted grid, partial
// 16 px chroma blocks) read replicated edge pixels, as a real encoder pads, instead of missing coefficients.
const PAD = 16;
const PW = W + 2 * PAD, PH = H + 2 * PAD;
// (4 more samples: a shifted grid starts up to 8 px before the padded frame)
const CW = PW / 2 + 4, CH = PH / 2 + 4;

const HEAD = /* glsl */ `
uniform sampler2D tex;
const float DCT[64] = float[64](${DCT.map((v) => v.toFixed(9)).join(',')});
vec4 texel(sampler2D t, ivec2 p) { return texelFetch(t, clamp(p, ivec2(0), textureSize(t, 0) - 1), 0); }
`;

// 1 · the planes of the picture: luma per px, or the two chroma of each 2x2 px.
const planes = (luma: boolean) => /* glsl */ `
uniform sampler2D tex;
uniform vec2 uOff;   // block grid offset, logical px (whole numbers)
uniform vec2 uPhase; // block grid offset, samples of the plane
vec3 at(vec2 P) {
  // (level 0: no derivatives, so D3D does not have to unroll the loops around it)
  return textureLod(tex, (P - ${PAD}.0 + 0.5) / vec2(${W}.0, ${H}.0), 0.0).rgb;
}
vec3 srgb(vec3 lin) { return toSRGB(clamp(lin, 0.0, 1.0)) * 255.0; }
void main() {
  vec2 p = floor(gl_FragCoord.xy);
${luma ? `
  fragColor = vec4(dot(srgb(at(p)), vec3(0.299, 0.587, 0.114)) - 128.0, 0.0, 0.0, 1.0);` : `
  vec2 q = 2.0 * (p - uPhase) + uOff;
  vec3 s = srgb((at(q) + at(q + vec2(1.0, 0.0)) + at(q + vec2(0.0, 1.0)) + at(q + vec2(1.0, 1.0))) * 0.25);
  fragColor = vec4(dot(s, vec3(-0.168736, -0.331264, 0.5)), dot(s, vec3(0.5, -0.418688, -0.081312)), 0.0, 1.0);`}
}`;

// 2 · forward DCT along uDir. The second time (uQ over 0) it also quantizes: each sample then holds coefficient (k, l) of its block.
const FWD = HEAD + /* glsl */ `
uniform vec2 uPhase;
uniform ivec2 uDir;
uniform float uQ;      // quantization table scale (quality 50 = 1)
uniform float uChroma; // 1: the chroma table
const float QL[64] = ${arr(QL)};
const float QC[64] = ${arr(QC)};
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), n = (p - ivec2(uPhase) + 8) & 7;
  int k = n.x * uDir.x + n.y * uDir.y;
  ivec2 b = p - uDir * k;
  vec2 v = vec2(0.0);
  for (int i = 0; i < 8; i++) v += texel(tex, b + uDir * i).xy * DCT[k * 8 + i];
  if (uQ > 0.0) {
    int c = n.y * 8 + n.x;
    float q = max(1.0, floor((uChroma > 0.5 ? QC[c] : QL[c]) * uQ + 0.5));
    v = floor(v / q + 0.5) * q;
  }
  fragColor = vec4(v, 0.0, 1.0);
}`;

// 3 · inverse DCT along uDir.
const INV = HEAD + /* glsl */ `
uniform vec2 uPhase;
uniform ivec2 uDir;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), n = (p - ivec2(uPhase) + 8) & 7;
  int x = n.x * uDir.x + n.y * uDir.y;
  ivec2 b = p - uDir * x;
  vec2 v = vec2(0.0);
  for (int i = 0; i < 8; i++) v += texel(tex, b + uDir * i).xy * DCT[i * 8 + x];
  fragColor = vec4(v, 0.0, 1.0);
}`;

// 4 · inverse DCT of the luma along rows, and back to linear RGB with the chroma.
const JOIN = HEAD + /* glsl */ `
uniform sampler2D uC;
uniform vec2 uOff;
uniform vec2 uPhase; // of the chroma
void main() {
  ivec2 off = ivec2(uOff);
  ivec2 p = ivec2(FRAG_PX) + ${PAD};
  int x = (p.x - off.x + 8) & 7;
  float y = 128.0;
  for (int i = 0; i < 8; i++) y += texel(tex, ivec2(p.x - x + i, p.y)).x * DCT[i * 8 + x];
  vec2 C = texel(uC, ((p - off + 8) >> 1) - 4 + ivec2(uPhase)).xy;
  vec3 rgb = vec3(y + 1.402 * C.y, y - 0.344136 * C.x - 0.714136 * C.y, y + 1.772 * C.x) / 255.0;
  fragColor = vec4(toLinear(clamp(rgb, 0.0, 1.0)), 1.0);
}`;

const zero = new THREE.Vector2(), rowDir = new THREE.Vector2(1, 0), colDir = new THREE.Vector2(0, 1);
/** Two targets of one plane that the passes write in turn. The planes hold one sample per logical px at any output scale. */
const plane = (w: number, h: number, format: THREE.RenderTargetOptions['format']) =>
  [0, 1].map(() => makeRT(w, h, { depthBuffer: false, format, pxScale: 1 })) as [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];

export class JpegLight {
  private luma = new FSPass(planes(true), { tex: { value: null } });
  private chroma = new FSPass(planes(false), { tex: { value: null }, uOff: { value: zero }, uPhase: { value: zero } });
  private fwd = new FSPass(FWD, { tex: { value: null }, uPhase: { value: zero }, uDir: { value: rowDir }, uQ: { value: 0 }, uChroma: { value: 0 } });
  private inv = new FSPass(INV, { tex: { value: null }, uPhase: { value: zero }, uDir: { value: rowDir } });
  private join = new FSPass(JOIN, { tex: { value: null }, uC: { value: null }, uOff: { value: zero }, uPhase: { value: zero } });
  readonly all = [this.luma, this.chroma, this.fwd, this.inv, this.join];
  private y = plane(PW, PH, THREE.RedFormat);
  private c = plane(CW, CH, THREE.RGFormat);

  /** As `Jpeg.render`, with `q` the scale of the tables. */
  render(renderer: THREE.WebGLRenderer, src: THREE.Texture, out: THREE.WebGLRenderTarget, o: JpegOpts, q: number) {
    // the last re-save is the one whose blocks show: this one stands in for all of them
    const g = Math.max(1, Math.round(o.passes)) - 1;
    const [sx, sy] = o.shift ?? [3, 5];
    const uOff = new THREE.Vector2(((g * sx) % 8 + 8) % 8, ((g * sy) % 8 + 8) % 8);
    const half = new THREE.Vector2(Math.ceil(uOff.x / 2), Math.ceil(uOff.y / 2));
    const run = (pass: FSPass, to: THREE.WebGLRenderTarget, u: Record<string, unknown>) => {
      for (const k in u) pass.u[k]!.value = u[k];
      pass.render(renderer, to);
    };
    const { y, c } = this;
    run(this.luma, y[0], { tex: src });
    run(this.chroma, c[0], { tex: src, uOff, uPhase: half });
    for (const [[a, b], uPhase, uChroma] of [[y, uOff, 0], [c, half, 1]] as const) {
      run(this.fwd, b, { tex: a.texture, uPhase, uChroma, uDir: rowDir, uQ: 0 });
      run(this.fwd, a, { tex: b.texture, uDir: colDir, uQ: q });
      run(this.inv, b, { tex: a.texture, uPhase, uDir: colDir });
    }
    run(this.inv, c[0], { tex: c[1].texture, uPhase: half, uDir: rowDir });
    run(this.join, out, { tex: y[1].texture, uC: c[0].texture, uOff, uPhase: half });
  }

  dispose() {
    for (const p of this.all) p.dispose();
    for (const t of [...this.y, ...this.c]) t.dispose();
  }
}
