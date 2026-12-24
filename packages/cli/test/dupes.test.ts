import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkProject } from '../src/check';
import { scanFile } from '../src/decls';
import { findDupes, writeBaseline } from '../src/dupes';
import { engineIndex, engineModules } from '../src/engine-index';
import { makeProject, SCENE } from './fixture';

const ENGINE: Record<string, string> = {
  'util.ts': `// Small math helpers.

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Linear interpolation from a to b. */
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const ease = {
  linear: (t: number) => t,
  inOutCubic: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
};
/** Seeded random numbers in [0, 1). */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hidden(x: number) {
  return x * 2 + 1 - Math.floor(x / 3);
}
export type V2 = { x: number; y: number };
`,
  'glsl/common.ts': `export const GLSL_COMMON = /* glsl */ \`
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
\`;
`,
  'pass.ts': `// Fullscreen passes.
import * as THREE from 'three';

/** A fullscreen pass. */
export class Pass {
  readonly mat: THREE.ShaderMaterial;
  private hiddenField = 1;
  constructor(frag: string) {
    this.mat = new THREE.ShaderMaterial({ fragmentShader: frag });
  }
  render(r: THREE.WebGLRenderer, out: THREE.WebGLRenderTarget | null): void {
    r.setRenderTarget(out);
  }
  get uniforms() {
    return this.mat.uniforms;
  }
}
`,
  'util.bench.ts': 'export const benchOnly = 1;\n',
};

let roots: string[] = [];
afterEach(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
  roots = [];
});

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'pve-dupes-'));
  roots.push(root);
  for (const [rel, src] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), src);
  }
  return root;
}

function dupes(scenes: Record<string, string>, extra: Record<string, string> = {}, all = false) {
  const engineDir = tree(ENGINE);
  const files: Record<string, string> = { ...extra };
  for (const [name, src] of Object.entries(scenes)) files[`video/scenes/${name}`] = src;
  const dir = tree(files);
  return findDupes({ id: 'song', dir }, { engineDir, all });
}

describe('declaration scan', () => {
  test('exports with signature, doc, members, and object functions as obj.key', () => {
    const r = scanFile(ENGINE['util.ts']!);
    expect(r.header).toBe('Small math helpers.');
    const by = Object.fromEntries(r.decls.map((d) => [d.name, d]));
    expect(by.lerp).toMatchObject({ kind: 'const', fn: true, exported: true, line: 5, sig: 'lerp(a: number, b: number, t: number)', doc: 'Linear interpolation from a to b.' });
    expect(by['ease.inOutCubic']).toMatchObject({ kind: 'function', line: 8, sig: 'ease.inOutCubic(t: number)' });
    expect(by.ease!.members).toEqual(['linear', 'inOutCubic']);
    expect(by.mulberry32).toMatchObject({ kind: 'function', line: 11, sig: 'mulberry32(seed: number)' });
    expect(by.hidden!.exported).toBe(false);
    expect(by.V2).toMatchObject({ kind: 'type', line: 24 });
  });

  test('class members leave out private fields and the constructor', () => {
    const cls = scanFile(ENGINE['pass.ts']!).decls.find((d) => d.name === 'Pass')!;
    expect(cls).toMatchObject({ kind: 'class', sig: 'class Pass', doc: 'A fullscreen pass.', line: 5 });
    expect(cls.members).toEqual(['mat', 'render()', 'uniforms']);
  });

  test('statements without semicolons, regular expressions and templates do not break the scan', () => {
    const src = [
      'const re = /[{(]/g',
      'const tpl = `a ${ { x: 1 }.x } }`',
      'export const after = (s: string) => s.replace(re, tpl)',
      'export function last() { return 1 }',
    ].join('\n');
    expect(scanFile(src).decls.map((d) => [d.name, d.line])).toEqual([['re', 1], ['tpl', 2], ['after', 3], ['last', 4]]);
  });

  test('GLSL functions in a template literal get their line and owner', () => {
    expect(scanFile(ENGINE['glsl/common.ts']!).glsl).toMatchObject([{ name: 'hash12', line: 2, sig: 'float hash12(vec2 p)', owner: 'GLSL_COMMON' }]);
  });
});

describe('engine index', () => {
  test('lists the exports of each module with kind, signature, file:line and doc, without benchmark files', () => {
    const text = engineIndex(engineModules(tree(ENGINE)));
    expect(text).toContain('## @pve/engine/util\n\nSmall math helpers.\n');
    expect(text).toContain('- fn `lerp(a: number, b: number, t: number)` util.ts:5 — Linear interpolation from a to b.');
    expect(text).toContain('- fn `mulberry32(seed: number)` util.ts:11 — Seeded random numbers in [0, 1).');
    expect(text).toContain('- class `class Pass` pass.ts:5 — A fullscreen pass.\n  - mat, render(), uniforms');
    expect(text).toContain('- types: `V2` :24');
    expect(text).toContain("## @pve/engine/glsl/common\n\n- const `GLSL_COMMON = '…'` glsl/common.ts:1\n  - GLSL: `float hash12(vec2 p)` :2");
    expect(text).not.toContain('hidden');
    expect(text).not.toContain('benchOnly');
  });
});

describe('pve dupes', () => {
  test('a renamed copy of an engine function is a finding with the same body', () => {
    const r = dupes({ '_kit.ts': 'export const mix = (x: number, y: number, k: number) => x + (y - x) * k;\n' });
    expect(r).toMatchObject([{ file: 'video/scenes/_kit.ts', line: 1, symbol: 'mix', kind: 'function', reason: 'same body', engine: { module: '@pve/engine/util', export: 'lerp', file: 'packages/engine/src/util.ts', line: 5 } }]);
    expect(r[0]!.score).toBe(0.9);
  });

  test('a short helper with the same name and parameter count, written otherwise, is a twin', () => {
    const r = dupes({ 'a.ts': 'const clamp01 = (v: number) => Math.max(0, Math.min(1, v));\n' });
    expect(r).toMatchObject([{ symbol: 'clamp01', reason: expect.stringContaining('same name and parameter count'), engine: { export: 'clamp01' } }]);
  });

  test('object members, function declarations and GLSL are compared', () => {
    const r = dupes({
      'b.ts': [
        'const easings = {',
        '  io: (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2),',
        '};',
        'function rng(s: number) {',
        '  let a = s >>> 0;',
        '  return () => {',
        '    a = (a + 0x6d2b79f5) >>> 0;',
        '    let t = a;',
        '    t = Math.imul(t ^ (t >>> 15), t | 1);',
        '    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);',
        '    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;',
        '  };',
        '}',
        'const FRAG = `',
        'float hash12(vec2 p) {',
        '  vec3 p3 = fract(vec3(p.xyx) * 0.1031);',
        '  p3 += dot(p3, p3.yzx + 33.33);',
        '  return fract((p3.x + p3.y) * p3.z);',
        '}',
        'void main() {}`;',
      ].join('\n'),
    });
    expect(r.map((f) => [f.symbol, f.line, f.engine.export, f.reason])).toEqual([
      ['hash12', 15, 'GLSL_COMMON › hash12', 'same GLSL, same name'],
      ['easings.io', 2, 'ease.inOutCubic', 'same body'],
      ['rng', 4, 'mulberry32', 'same body'],
    ]);
  });

  test('unrelated code, private engine functions and low scores are no findings', () => {
    expect(dupes({ 'c.ts': 'export const twice = (x: number) => x * 2 + 1 - Math.floor(x / 3);\nexport const area = (w: number, h: number) => w * h * 0.5 + Math.sqrt(w);\n' })).toEqual([]);
  });

  test('a dupe-ok mark and the ignore file leave symbols out; --all shows them', () => {
    const scenes = {
      'd.ts': '// dupe-ok: tuned copy\nconst mix = (x: number, y: number, k: number) => x + (y - x) * k;\n',
      'e.ts': 'const mix2 = (x: number, y: number, k: number) => x + (y - x) * k;\nconst mix3 = (x: number, y: number, k: number) => x + (y - x) * k;\n',
      'f.ts': 'const mix4 = (x: number, y: number, k: number) => x + (y - x) * k;\n',
    };
    const ignore = { 'video/dupes.ignore': '# kept on purpose\nscenes/e.ts:mix2\nscenes/f.ts\n' };
    expect(dupes(scenes, ignore).map((f) => f.symbol)).toEqual(['mix3']);
    expect(dupes(scenes, ignore, true).map((f) => f.symbol)).toEqual(['mix', 'mix2', 'mix3', 'mix4']);
  });

  test('pve check fails on a new copy and names the import; a copy of the baseline is a warning', async () => {
    const mix = (name: string) => `export const ${name} = (x: number, y: number, k: number) => x + (y - x) * k;\n`;
    const p = makeProject(undefined, { verse: SCENE, _kit: mix('mix') });
    roots.push(path.dirname(p.dir));
    const ref = { id: 'song', dir: p.dir };
    const seen = async () => (await checkProject(ref)).problems.map((x) => [x.severity, x.rule, x.file, x.at]);
    expect(await seen()).toEqual([['error', 'engine-dupe', 'video/scenes/_kit.ts', 'line 1']]);
    expect((await checkProject(ref)).problems[0]!.fix).toContain("import { lerp } from '@pve/engine/util'");

    // only accept adds a copy
    expect(writeBaseline(ref)).toEqual({ total: 0, added: [], removed: [], fresh: ['scenes/_kit.ts:mix'] });
    expect(writeBaseline(ref, { accept: true })).toEqual({ total: 1, added: ['scenes/_kit.ts:mix'], removed: [], fresh: [] });
    expect(await seen()).toEqual([['warning', 'engine-dupe', 'video/scenes/_kit.ts', 'line 1']]);

    // a second copy in the file is new, and the known one may move to another line
    writeFileSync(path.join(p.dir, 'video/scenes/_kit.ts'), `\n${mix('mix')}${mix('blend2')}`);
    expect(await seen()).toEqual([['error', 'engine-dupe', 'video/scenes/_kit.ts', 'line 3'], ['warning', 'engine-dupe', 'video/scenes/_kit.ts', 'line 2']]);

    // the copies are gone: the baseline gets shorter
    writeFileSync(path.join(p.dir, 'video/scenes/_kit.ts'), 'export {};\n');
    expect(writeBaseline(ref)).toEqual({ total: 0, added: [], removed: ['scenes/_kit.ts:mix'], fresh: [] });
  });

  test('a weak finding is never new', () => {
    const r = dupes({ 'a.ts': 'export const mixAll = (x: number, y: number, k: number, g: number) => x + (y - x) * k * g - g / 2;\nexport const mix = (x: number, y: number, k: number) => x + (y - x) * k;\n' });
    expect(r.map((f) => [f.symbol, f.fresh])).toEqual([['mix', true], ['mixAll', false]]);
  });
});
