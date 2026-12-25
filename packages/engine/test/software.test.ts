// The ways of a software renderer: the noise that a pass keeps (bake.ts), and the effects for the CPU (cpu/effects.wasm) against plain code.
import { beforeAll, describe, expect, it } from 'bun:test';
import path from 'node:path';
import { splitBakes } from '../src/bake.ts';
import { Effects, filmNumbers } from '../src/cpu/cpu.ts';
import { noisePart } from '../src/cpu/noise.ts';
import { qualityScale } from '../src/jpeg.ts';
import { QC, QL } from '../src/jpeg-light.ts';
import { DEFAULT_POST, NO_FILM_POST } from '../src/post.ts';
import { isSoftwareName } from '../src/software.ts';

const W = 1920, H = 1080;

describe('isSoftwareName', () => {
  it('knows the renderers that run on the CPU', () => {
    const names = ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', 'llvmpipe (LLVM 20.1.2, 256 bits)', 'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)'];
    expect(names.map(isSoftwareName)).toEqual([true, true, true]);
    expect(isSoftwareName('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe(false);
  });
});

describe('splitBakes', () => {
  it('leaves a shader without marked parts as it is', () => {
    const frag = 'uniform float a; // it\'s one (\nvoid main() { fragColor = vec4(a); }';
    expect(splitBakes(frag)).toEqual({ frag, groups: [] });
  });
  it('puts the parts with the same uniforms into one texture, and equal parts into one place', () => {
    const { frag, groups } = splitBakes(`uniform float uSeed; uniform vec2 uB;
void main() {
  vec2 p = FRAG_PX; float s = uSeed;
  float x = BAKE(p, fbm(p * 0.5, 2)) + BAKE(p, fbm(p * 0.5, 2)) + BAKE(p, snoise(p));
  fragColor = vec4(x, BAKE_SEED(p, s, snoise(p + s)), BAKE(p, dot(p, uB)), 1.0);
}`);
    expect(groups.map((g) => [g.uses, g.parts.length])).toEqual([[[], 2], [['uSeed'], 1], [['uB'], 1]]);
    expect(groups[2]!.frag).toContain('uniform vec2 uB;');
    expect(frag).not.toContain('BAKE(');
    // where p is not the pixel, the part is worked out as written
    expect(frag).toContain('(_bakeOn1 && p == FRAG_PX ? _bakeV1.x : (snoise(p + s)))');
    expect(frag).toMatch(/void main\(\) \{ if \(_bakeOn0\)/);
  });
  it('makes a second texture after four parts', () => {
    const parts = [1, 2, 3, 4, 5].map((k) => `BAKE(p, snoise(p * ${k}.0))`).join(' + ');
    const { frag, groups } = splitBakes(`void main() { vec2 p = FRAG_PX; fragColor = vec4(${parts}); }`);
    expect(groups.map((g) => g.parts.length)).toEqual([4, 1]);
    expect(frag).toContain('_bakeV1.x');
  });
});

const f32 = Math.fround;
describe('noisePart', () => {
  it('reads places that follow the pixel', () => {
    expect(noisePart('fbm(p * 0.03 + vec2(s * 1.7, 3.1), 3)', 'p', { s: 2 })).toEqual({
      x: { a: f32(0.03), c: f32(f32(1.7) * 2), d: 0 }, y: { a: f32(0.03), c: f32(3.1), d: 0 }, octaves: 3,
    });
    expect(noisePart('snoise(px * 0.21 + 9.0 - s * 3.0)', 'px', { s: 4 })).toEqual({ x: { a: f32(0.21), c: 9, d: -12 }, y: { a: f32(0.21), c: 9, d: -12 }, octaves: 0 });
    expect(noisePart('fbm(vec2(px.x * 0.5, px.y * 2.0), 2)', 'px', {})).toEqual({ x: { a: 0.5, c: 0, d: 0 }, y: { a: 2, c: 0, d: 0 }, octaves: 2 });
  });
  it('leaves the rest to the shader', () => {
    for (const e of ['snoise(rot2(0.3) * p)', 'snoise(p) + 1.0', 'snoise(p.yx)', 'snoise(vec2(p.y, p.x))', 'fbm(p * p, 2)', 'fbm(p * uK, 2)', 'snoise(vec3(p, 1.0))', 'snoise(p + 1.0 + 2.0 + 3.0)']) expect(noisePart(e, 'p', {})).toBeNull();
  });
});

const toHalf = (v: number) => { const d = new DataView(new ArrayBuffer(2)); d.setFloat16(0, v); return d.getUint16(0); };
const fromHalf = (v: number) => { const d = new DataView(new ArrayBuffer(2)); d.setUint16(0, v); return d.getFloat16(0); };
const srgb = (c: number) => (c < 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const linear = (c: number) => (c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

describe('effects.wasm', () => {
  let e: Effects;
  beforeAll(async () => { e = await Effects.load(await Bun.file(path.join(import.meta.dir, '../src/cpu/effects.wasm')).arrayBuffer(), 0); });
  const fill = (rgb: (x: number, y: number) => [number, number, number]) => {
    for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i += 4) { e.input.set(rgb(x, y).map(toHalf), i); e.input[i + 3] = 0x3c00; }
  };

  it('a film pass without effects is the sRGB curve and a dither of half a level', () => {
    fill((x) => [x / W * 0.7, 1e-5, (W - x) / W * 0.01]);
    e.drawFilm(filmNumbers({ ...DEFAULT_POST, ...NO_FILM_POST }, 1.5, false));
    let worst = 0;
    for (let i = 0; i < W * 4 * 40; i += 4) for (const c of [0, 1, 2]) worst = Math.max(worst, Math.abs(e.film[i + c]! - srgb(fromHalf(e.input[i + c]!)) * 255));
    expect(worst).toBeLessThan(1.02);
  });

  it('the bloom spreads a light, and a dark frame stays dark', () => {
    const look = { ...DEFAULT_POST, grain: 0, vignette: 0, ca: 0 };
    fill(() => [0, 0, 0]);
    e.drawFilm(filmNumbers(look, 0, false));
    expect(e.film.reduce((m, v, i) => (i % 4 === 3 ? m : Math.max(m, v)), 0)).toBe(0);
    fill((x, y) => (Math.hypot(x - 960, y - 540) < 40 ? [8, 8, 8] : [0, 0, 0]));
    e.drawFilm(filmNumbers(look, 0, false));
    const at = (x: number, y: number) => e.film[(y * W + x) * 4 + 1]!;
    expect(at(960, 540)).toBeGreaterThan(240);
    expect(at(1040, 540)).toBeGreaterThan(at(1200, 540));
    expect(at(1200, 540)).toBeGreaterThan(5);
    // the light is round
    for (const d of [60, 120, 240]) expect(Math.abs(at(960 - d, 540) - at(960 + d, 540))).toBeLessThanOrEqual(3);
  });

  it('the HUD lies over the picture', () => {
    fill(() => [0.1, 0.1, 0.1]);
    e.hud.fill(0);
    e.hud.set([255, 0, 0, 255], (100 * W + 50) * 4);
    e.drawFilm(filmNumbers({ ...DEFAULT_POST, ...NO_FILM_POST, hud: 1 }, 0, true));
    const px = (x: number, y: number) => [...e.film.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];
    expect(px(50, 100)[0]).toBeGreaterThan(230);
    expect(px(50, 100)[1]).toBeLessThanOrEqual(1);
    expect(px(51, 100)[0]).toBe(px(400, 400)[0]!);
  });

  it('a JPEG save is the DCT, the tables and the way back, worked out the long way', () => {
    // a grey picture: the luma alone. The frame starts 16 px into the grid of the padded picture, so its blocks start at 0 and 8 too
    const grey = (x: number, y: number) => 0.5 + 0.4 * Math.sin(x * 0.7) * Math.cos(y * 0.4) + ((x ^ y) & 3) * 0.02;
    fill((x, y) => { const v = linear(grey(x, y)); return [v, v, v]; });
    const q = qualityScale(30);
    e.saveJpeg(q, 1, [3, 5]);
    const cos = (x: number, k: number) => (k ? 0.5 : Math.SQRT1_2 / 2) * Math.cos(((2 * x + 1) * k * Math.PI) / 16);
    for (const [bx, by] of [[0, 0], [800, 400], [1912, 1072]] as const) {
      const s = (x: number, y: number) => srgb(fromHalf(e.input[((by + y) * W + bx + x) * 4]!)) * 255 - 128;
      const coef = Array.from({ length: 64 }, (_, i) => {
        let v = 0;
        for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) v += s(x, y) * cos(x, i & 7) * cos(y, i >> 3);
        const t = Math.max(1, Math.floor(QL[i]! * q + 0.5));
        return Math.floor(v / t + 0.5) * t;
      });
      let worst = 0;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        let v = 128;
        coef.forEach((c, i) => { v += c * cos(x, i & 7) * cos(y, i >> 3); });
        worst = Math.max(worst, Math.abs(srgb(fromHalf(e.resaved[((by + y) * W + bx + x) * 4 + 1]!)) * 255 - Math.min(255, Math.max(0, v))));
      }
      expect(worst).toBeLessThan(0.6);
    }
  });

  it('a flat colour goes through three saves and stays within its quantization step', () => {
    fill(() => [linear(0.8), linear(0.3), linear(0.2)]);
    e.saveJpeg(1, 3, [3, 5]);
    const out = [0, 1, 2].map((c) => srgb(fromHalf(e.resaved[(540 * W + 960) * 4 + c]!)));
    for (const [i, v] of [0.8, 0.3, 0.2].entries()) expect(Math.abs(out[i]! - v) * 255).toBeLessThan(QC[0]! / 8 * 1.8 + 1);
  });

  it('the noise is that of the shader', () => {
    // snoise of glsl/common.ts in plain numbers
    const mod = (v: number) => v - Math.floor(v / 289) * 289, permute = (v: number) => mod((v * 34 + 10) * v), fract = (v: number) => v - Math.floor(v);
    const snoise = (x: number, y: number) => {
      const F = 0.366025403784439, G = 0.211324865405187, k = (x + y) * F, i = Math.floor(x + k), j = Math.floor(y + k), x0 = x - i + (i + j) * G, y0 = y - j + (i + j) * G;
      const r = x0 > y0 ? 1 : 0;
      let sum = 0;
      for (const [a, b] of [[0, 0], [r, 1 - r], [1, 1]] as const) {
        const g = 2 * fract(permute(permute(mod(j) + b) + mod(i) + a) * 0.024390243902439) - 1, h = Math.abs(g) - 0.5, u = g - Math.floor(g + 0.5);
        const dx = x0 - a + (a + b) * G, dy = y0 - b + (a + b) * G, m = Math.max(0.5 - dx * dx - dy * dy, 0) ** 4;
        sum += m * (1.79284291400159 - 0.85373472095314 * (u * u + h * h)) * (u * dx + h * dy);
      }
      return 130 * sum;
    };
    const fbm = (x: number, y: number, n: number) => {
      let s = 0, a = 0.5;
      for (; n-- > 0; a /= 2) { s += a * snoise(x, y); [x, y] = [(Math.cos(0.6) * x + Math.sin(0.6) * y) * 2.03 + 11.7, (Math.cos(0.6) * y - Math.sin(0.6) * x) * 2.03 + 11.7]; }
      return s;
    };
    const axis = (a: number, c: number) => ({ a, c, d: 0 });
    const out = e.drawNoise([{ x: axis(0.21, 3), y: axis(0.21, 3), octaves: 0 }, { x: axis(0.03, 5.1), y: axis(0.03, 3.1), octaves: 3 }]);
    expect(out.length).toBe(W * H * 2);
    let worst = 0;
    for (let n = 0; n < 4000; n++) {
      const x = (n * 7919) % W, y = (n * 104729) % H, o = (y * W + x) * 2;
      worst = Math.max(worst, Math.abs(out[o]! - snoise((x + 0.5) * 0.21 + 3, (y + 0.5) * 0.21 + 3)), Math.abs(out[o + 1]! - fbm((x + 0.5) * 0.03 + 5.1, (y + 0.5) * 0.03 + 3.1, 3)));
    }
    expect(worst).toBeLessThan(0.003);
  });
});
