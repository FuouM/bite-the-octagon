// Noise that stays, on a software renderer (software.ts). Paper, ink wear and the boil of a print are noise of the pixel and of a seed, and
// a pass works them out again for every pixel of every frame. In a shader, `BAKE(p, expr)` marks such a part. On a GPU it is `(expr)`. On a
// software renderer the engine draws the marked parts into float textures, again only when a uniform in them changes, and the pass
// reads them: the same picture, to one level of 255.
//
// `expr` is one float. It may use `p` (the vec2 that holds FRAG_PX there), numbers, the functions of GLSL_COMMON and plain uniforms of the
// pass. No other variable. Where `p` is not FRAG_PX, the pass works `expr` out as before. `BAKE_SEED(p, s, expr)`: `s` is the uniform uSeed.
import * as THREE from 'three';
import { cpuEffects, writeTarget } from './cpu/cpu';
import { noisePart, type NoisePart } from './cpu/noise';
import type { FSPass } from './gl';

export interface BakePart { p: string; seed: string | null; expr: string }

/** Up to four marked parts with the same uniforms: one texture. */
export interface BakeGroup {
  /** The body of the pass that draws them. */
  frag: string;
  /** The uniforms that they read. */
  uses: string[];
  /** The parts (1 to 4): the name of the pixel, the name of the seed or null, the expression. */
  parts: BakePart[];
}

/** The text from `open` (the index of a parenthesis) to its partner, split at the commas of the outer level. */
function args(src: string, open: number): { list: string[]; end: number } {
  const list: string[] = [];
  let depth = 0, from = open + 1;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '(' || c === '[') depth++;
    else if ((c === ')' || c === ']') && --depth === 0) return { list: [...list, src.slice(from, i).trim()], end: i + 1 };
    else if (c === ',' && depth === 1) { list.push(src.slice(from, i).trim()); from = i + 1; }
  }
  throw new Error('BAKE: a parenthesis stays open');
}

/** The plain uniforms that `frag` declares: name to type. */
function uniformTypes(frag: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [, type, names] of frag.matchAll(/\buniform\s+(?:(?:highp|mediump|lowp)\s+)?(float|int|vec[234]|ivec[234])\s+([^;]+);/gm))
    for (const n of names!.split(',')) if (!n.includes('[')) out.set(n.trim(), type!);
  return out;
}

const COMP = 'xyzw';
/** Splits a shader: the marked parts as groups, and the shader that reads group `i` from `_bake<i>` while `_bakeOn<i>` is 1. */
export function splitBakes(frag: string): { frag: string; groups: BakeGroup[] } {
  const types = uniformTypes(frag), lists = new Map<string, { uses: string[]; parts: BakePart[] }>();
  // comments do not hold parts, and an apostrophe or a parenthesis in one must not count
  const src = frag.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  let text = '', at = 0;
  for (const m of src.matchAll(/\bBAKE(_SEED)?\s*\(/g)) {
    if (m.index < at) throw new Error('BAKE: one part lies in another');
    const { list, end } = args(src, m.index + m[0].length - 1);
    const seed = m[1] ? list[1]! : null, p = list[0]!, expr = list.slice(seed ? 2 : 1).join(', ');
    text += src.slice(at, m.index);
    at = end;
    if (seed && !types.has('uSeed')) { text += `(${expr})`; continue; }
    const uses = [...new Set([...expr.match(/\b[a-zA-Z_]\w*/g) ?? [], ...(seed ? ['uSeed'] : [])])].filter((w) => types.has(w)).sort();
    const part: BakePart = { p, seed, expr };
    const key = uses.join(), group = lists.get(key) ?? { uses, parts: [] };
    lists.set(key, group);
    let i = group.parts.findIndex((o) => o.p === p && o.seed === seed && o.expr === expr);
    if (i < 0) i = group.parts.push(part) - 1;
    text += `(\u0001${key}\u0002${i}\u0003 && ${p} == FRAG_PX ? \u0004${key}\u0002${i}\u0003 : (${expr}))`;
  }
  text += src.slice(at);
  if (!lists.size) return { frag, groups: [] };
  const groups: BakeGroup[] = [], first = new Map<string, number>();
  for (const [key, { uses, parts }] of lists) {
    first.set(key, groups.length);
    for (let i = 0; i < parts.length; i += 4) {
      const some = parts.slice(i, i + 4);
      groups.push({
        uses, parts: some,
        frag: `${uses.map((u) => `uniform ${types.get(u)} ${u};\n`).join('')}void main() {\n  float V; vec4 o = vec4(0.0);\n${some.map((s, k) => `  { vec2 ${s.p} = FRAG_PX; ${s.seed ? `float ${s.seed} = uSeed; ` : ''}V = ${s.expr}; } o.${COMP[k]} = V;\n`).join('')}  fragColor = o;\n}`,
      });
    }
  }
  const where = (key: string, i: string) => ({ g: first.get(key)! + (+i >> 2), c: COMP[+i & 3]! });
  text = text
    .replace(/\u0001([^\u0002]*)\u0002(\d+)\u0003/g, (_, k: string, i: string) => `_bakeOn${where(k, i).g}`)
    .replace(/\u0004([^\u0002]*)\u0002(\d+)\u0003/g, (_, k: string, i: string) => { const { g, c } = where(k, i); return `_bakeV${g}.${c}`; });
  // each texture is read once, at the start of the pass
  const head = groups.map((_, g) => `uniform highp sampler2D _bake${g};\nuniform bool _bakeOn${g};\nvec4 _bakeV${g} = vec4(0.0);\n`).join('');
  const reads = groups.map((_, g) => ` if (_bakeOn${g}) _bakeV${g} = texelFetch(_bake${g}, ivec2(gl_FragCoord.xy), 0);`).join('');
  const main = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/g;
  if (!main.test(text)) throw new Error('BAKE: the shader has no main()');
  return { frag: head + text.replace(main, (m) => m + reads), groups };
}

/** Bytes that the textures may hold together. Past it, the ones not used for the longest time go. */
const LIMIT = 384 * 2 ** 20;
interface Field { pass: FSPass; parts: BakePart[]; n: number; rt: THREE.WebGLRenderTarget | null; key: string; used: number }
/** Passes with the same marked parts share a texture. */
const fields = new Map<string, Field>();
let clock = 0;
const bytes = (f: Field) => (f.rt ? f.rt.width * f.rt.height * 4 * (f.n === 3 ? 4 : f.n) : 0);

const valueKey = (v: unknown): string => (typeof v === 'object' && v !== null && 'toArray' in v ? (v as THREE.Vector4).toArray().join() : String(v));

export interface BakeDeps {
  make(frag: string, uniforms: Record<string, THREE.IUniform>): FSPass;
  /** The size of the frame in physical px. */
  w: number;
  h: number;
}

/** The textures of one pass. */
export class Bakes {
  private readonly list: { f: Field; tex: THREE.IUniform; on: THREE.IUniform; uses: string[] }[];

  /** Adds the uniforms of the groups to `uniforms`, those of the pass. */
  constructor(groups: BakeGroup[], private readonly uniforms: Record<string, THREE.IUniform>, private readonly d: BakeDeps) {
    this.list = groups.map((g, i) => {
      let f = fields.get(g.frag);
      if (!f) fields.set(g.frag, (f = { pass: d.make(g.frag, Object.fromEntries(g.uses.map((u) => [u, { value: uniforms[u]!.value }]))), parts: g.parts, n: g.parts.length, rt: null, key: '', used: 0 }));
      const tex = (uniforms[`_bake${i}`] = { value: null }), on = (uniforms[`_bakeOn${i}`] = { value: false });
      return { f, tex, on, uses: g.uses };
    });
  }

  /** Draws a texture with effects.c, where that can work out all its parts. */
  private onCpu(renderer: THREE.WebGLRenderer, f: Field, uses: string[]): boolean {
    const cpu = cpuEffects('noise');
    if (!cpu) return false;
    const env: Record<string, number> = {}, list: NoisePart[] = [];
    for (const u of uses) {
      const v: unknown = this.uniforms[u]!.value;
      if (typeof v !== 'number') return false;
      env[u] = v;
    }
    for (const { p, seed, expr } of f.parts) {
      const part = noisePart(expr, p, seed ? { ...env, [seed]: env.uSeed! } : env);
      if (!part) return false;
      list.push(part);
    }
    writeTarget(renderer, f.rt!, cpu.drawNoise(list));
    return true;
  }

  /**
   * Before the pass draws into a target of `w` x `h` px: draws the textures that are out of date. `skip` leaves out the groups that read this
   * uniform. The render target of the renderer changes.
   */
  update(renderer: THREE.WebGLRenderer, w: number, h: number, skip?: string) {
    const now = ++clock;
    for (const { f, tex, on, uses } of this.list) {
      on.value = w > 1 && w <= this.d.w && h <= this.d.h && !(skip && uses.includes(skip));
      if (!on.value) { tex.value = null; continue; }
      const key = uses.map((u) => valueKey(this.uniforms[u]!.value)).join('|');
      f.used = now;
      if (!f.rt || f.key !== key) {
        f.rt ??= new THREE.WebGLRenderTarget(this.d.w, this.d.h, {
          type: THREE.FloatType, format: f.n === 1 ? THREE.RedFormat : f.n === 2 ? THREE.RGFormat : THREE.RGBAFormat,
          minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
        });
        for (const u of uses) f.pass.u[u]!.value = this.uniforms[u]!.value;
        if (!this.onCpu(renderer, f, uses)) f.pass.render(renderer, f.rt);
        f.key = key;
      }
      tex.value = f.rt.texture;
    }
    let sum = 0;
    for (const f of fields.values()) sum += bytes(f);
    for (const f of [...fields.values()].sort((a, b) => a.used - b.used)) {
      if (sum <= LIMIT || f.used === now) break;
      sum -= bytes(f);
      f.rt?.dispose();
      f.rt = null;
    }
  }
}
