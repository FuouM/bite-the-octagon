import { afterEach, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { codeTokens } from '@pve/core/tokens';
import { checkProject, scanScene, stripComments } from '../src/check';
import { makeProject, SCENE, VIDEO } from './fixture';

let cleanup = () => {};
afterEach(() => cleanup());

async function check(video: unknown = VIDEO, scenes?: Record<string, string>) {
  const p = makeProject(video, scenes);
  cleanup = p.cleanup;
  const r = await checkProject({ id: 'song', dir: p.dir });
  return r.problems.map((x) => ({ severity: x.severity, rule: x.rule, file: x.file, at: x.at }));
}

const clips = (...extra: object[]) => ({ ...VIDEO, clips: [...VIDEO.clips, ...extra] });

describe('pve check findings', () => {
  test('a valid project has no problems', async () => {
    expect(await check()).toEqual([]);
  });

  test('a missing input file is an error that names the file', async () => {
    const p = makeProject();
    cleanup = p.cleanup;
    rmSync(path.join(p.dir, 'user_input/lyrics.calibrated.json'));
    const r = await checkProject({ id: 'song', dir: p.dir });
    expect(r.project).toBeUndefined();
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]!.message).toContain('lyrics.calibrated.json');
  });

  test('invalid JSON and schema errors name the file and the JSON path', async () => {
    expect(await check('{ "v": 2,')).toEqual([{ severity: 'error', rule: 'json', file: 'video/video.json', at: undefined }]);
    expect(await check({ ...VIDEO, fps: 0 })).toEqual([{ severity: 'error', rule: 'schema', file: 'video/video.json', at: 'fps' }]);
  });

  test('an expression that does not resolve names its path', async () => {
    const bad = { ...VIDEO, clips: [VIDEO.clips[0], { id: 'x', at: 'lyric:nowhere' }] };
    expect(await check(bad)).toEqual([{ severity: 'error', rule: 'expression', file: 'video/video.json', at: 'clips[1].at' }]);
  });

  test('overlap is an error, gap and cut off the beat are warnings', async () => {
    const v = {
      ...VIDEO,
      clips: [
        { id: 'a', at: 0, to: 'beat:2' }, // ends 1.5, b starts 1.0: overlap
        { id: 'b', at: 'beat:1' },
        { id: 'c', at: 'beat:3', to: 'beat:4' }, // b ends at c (2.0); c ends 2.5, d starts 3.25: gap
        { id: 'd', at: 'syl:gain' }, // 3.25: half a beat off
      ],
    };
    expect(await check(v)).toEqual([
      { severity: 'error', rule: 'clip-overlap', file: 'video/video.json', at: 'clips[1].at' },
      { severity: 'warning', rule: 'clip-gap', file: 'video/video.json', at: 'clips[3].at' },
      { severity: 'warning', rule: 'cut-off-beat', file: 'video/video.json', at: 'clips[3].at' },
    ]);
  });

  test('a marker reference that names two defined markers is a warning; the exact name resolves', async () => {
    const v = { ...VIDEO, markers: { ...VIDEO.markers, 'hook-2': { at: 'beat:2' }, hook: { at: 'beat:4' }, x: { at: '@hook-2' } } };
    const p = makeProject(v);
    cleanup = p.cleanup;
    const r = await checkProject({ id: 'song', dir: p.dir });
    expect(r.problems.map((x) => ({ severity: x.severity, rule: x.rule, file: x.file, at: x.at }))).toEqual([
      { severity: 'warning', rule: 'marker-ambiguous', file: 'video/video.json', at: 'markers.x.at' },
    ]);
    expect(r.problems[0]!.message).toBe("'@hook-2' resolves as @hook-2. It can also read as @hook -2s");
    expect(r.project!.resolved.markers.x).toBe(1.5);
  });

  test('a clip that ends at or before its start is an expression error at the field that ends it', async () => {
    const v = { ...VIDEO, clips: [{ id: 'intro', at: 1, to: 0.5 }, ...VIDEO.clips.slice(1)] };
    expect(await check(v)).toEqual([{ severity: 'error', rule: 'expression', file: 'video/video.json', at: 'clips[0].to' }]);
  });

  test('a scene that a clip names must exist and default-export a class', async () => {
    expect(await check(clips({ id: 'z', at: 'beat:7', scene: 'nope' }))).toEqual([
      { severity: 'error', rule: 'scene-missing', file: 'video/video.json', at: 'clips[3].scene' },
    ]);
    expect(await check(VIDEO, { verse: 'export class Verse {}\n' })).toEqual([
      { severity: 'error', rule: 'scene-export', file: 'video/scenes/verse.ts', at: undefined },
    ]);
  });

  test('a scene file that does not compile gives its line', async () => {
    expect(await check(VIDEO, { verse: SCENE, broken: 'const a = 1;\nconst b = ;\n' })).toEqual([
      { severity: 'error', rule: 'scene-syntax', file: 'video/scenes/broken.ts', at: 'line 2:11' },
    ]);
  });

  test('banned calls are errors with their line, also in helper files; comments do not count', async () => {
    const helper = '// Math.random() is banned\nexport const r = () => Math.random();\n/* Date.now() */\nexport const n = performance.now();\n';
    expect(await check(VIDEO, { verse: SCENE, _helper: helper })).toEqual([
      { severity: 'error', rule: 'banned-call', file: 'video/scenes/_helper.ts', at: 'line 2' },
      { severity: 'error', rule: 'banned-call', file: 'video/scenes/_helper.ts', at: 'line 4' },
    ]);
  });

  test('text in strings and comments is not a banned call; a call split over lines is', async () => {
    const helper = [
      'export const a = "Math.random()";', // 1: a caption string
      "export const b = 'Date.now() と performance.now() — 乱数 Math.random()';", // 2: a multilingual string
      'export const c = `時刻 Date.now()`; // Math.random()', // 3: template text and a comment
      'export const d = () => Math', // 4: a real call, split over lines
      '  .random();',
      '/* new Date() */ export const e = new Date(0);', // 6: a comment and a call with an argument
      'export const f = Math?.random?.() + Math[\'random\']();', // 7: two calls on one line
      'export const g = { random: 1 }.random + new Date;', // 8: new Date without arguments reads the clock
    ].join('\n');
    expect(await check(VIDEO, { verse: SCENE, _helper: helper })).toEqual([
      { severity: 'error', rule: 'banned-call', file: 'video/scenes/_helper.ts', at: 'line 4' },
      { severity: 'error', rule: 'banned-call', file: 'video/scenes/_helper.ts', at: 'line 7' },
      { severity: 'error', rule: 'banned-call', file: 'video/scenes/_helper.ts', at: 'line 7' },
      { severity: 'error', rule: 'banned-call', file: 'video/scenes/_helper.ts', at: 'line 8' },
    ]);
  });

  test('a call in a template interpolation is code; the template text is not', async () => {
    const helper = [
      'export const a = (n: number) => `x ${n} Math.random() ${',
      '  [1].map((k) => ({ k }).k + Math.random()).join(`, ${Date.now()}`)', // 2: two calls, one in a nested template
      '} y`;',
      'export const b = `${`${"performance.now()"}`}`;', // 4: a string in nested interpolations
      'export const c = 1 / 2 / 3, r = /Math.random()/.test("x");', // 5: division and a regular expression
    ].join('\n');
    expect(await check(VIDEO, { verse: SCENE, _helper: helper })).toEqual([
      { severity: 'error', rule: 'banned-call', file: 'video/scenes/_helper.ts', at: 'line 2' },
      { severity: 'error', rule: 'banned-call', file: 'video/scenes/_helper.ts', at: 'line 2' },
    ]);
  });

  test('the default class must be code, not text', async () => {
    expect(await check(VIDEO, { verse: 'const caption = "export default class";\n' })).toEqual([
      { severity: 'error', rule: 'scene-export', file: 'video/scenes/verse.ts', at: undefined },
    ]);
    expect(await check(VIDEO, { verse: '// export default class Verse {}\nexport class Verse {}\n' })).toEqual([
      { severity: 'error', rule: 'scene-export', file: 'video/scenes/verse.ts', at: undefined },
    ]);
    // a comment between the keywords does not hide the declaration
    expect(await check(VIDEO, { verse: SCENE.replace('export default class', 'export /* the scene */ default\nclass') })).toEqual([]);
  });

  test('broken syntax is a scene-syntax error with its line, never a crash', async () => {
    const broken = 'export default class X {\n  a = `open ${Math.random()\n  b = "no end\n';
    const r = await check(VIDEO, { verse: SCENE, broken });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ severity: 'error', rule: 'scene-syntax', file: 'video/scenes/broken.ts' });
    expect(r[0]!.at).toMatch(/^line \d+:\d+$/);
  });

  test('a scene that reads a feature the song lacks gets one error per feature', async () => {
    // the fixture song has the vocal and drums envelopes and vocal onsets only
    const src = SCENE.replace('{}', `{
    const k = f.a.kick + f.a.vonset + f.a.vocal + f.a.rms;
    const b = this.ctx.audio.env('bass', f.t) + this.ctx.audio.env('bass', 0);
    const { snare, drums } = f.a; const k2 = f.a.kick;
  }`);
    expect(await check(VIDEO, { verse: src })).toEqual([
      { severity: 'error', rule: 'feature-missing', file: 'video/scenes/verse.ts', at: 'lines 5, 7' },
      { severity: 'error', rule: 'feature-missing', file: 'video/scenes/verse.ts', at: 'line 6' },
      { severity: 'error', rule: 'feature-missing', file: 'video/scenes/verse.ts', at: 'line 7' },
    ]);
  });
});

describe('scene scan', () => {
  test('comments are blanked, strings and template code are kept, lines stay', () => {
    const src = "const u = 'http://x'; // c\nconst s = `a ${f(/* no */ 1)} // b`;\n/* x\ny */ z();";
    const out = stripComments(src);
    expect(out.split('\n')).toHaveLength(src.split('\n').length);
    expect(out).toContain("'http://x';");
    expect(out).toContain('`a ${f(');
    expect(out).toContain(' // b`');
    expect(out).not.toContain('no');
    expect(out).not.toContain('// c');
    expect(out.trimEnd().endsWith('z();')).toBe(true);
  });

  test('the token scan never throws on broken source and keeps the lines', () => {
    for (const src of ['`a ${', '"no end', '/* open', '}}} ${ `', 'a = /[/', 'x = `${`${', '\u{1F600} Math.random(']) {
      expect(() => scanScene(src)).not.toThrow();
    }
    expect(scanScene('const s = `a\nb`;\n\nMath.random(').banned).toEqual([{ line: 4, call: 'Math.random()' }]);
    const t = codeTokens('const x = `line 1\nline 2 ${y}`;\nz');
    expect(t.find((k) => k.text === 'y')!.line).toBe(2);
    expect(t.at(-1)).toMatchObject({ text: 'z', line: 3 });
  });

  test('feature reads map AudioSample keys and AudioData methods to features.json entries', () => {
    const scan = scanScene("f.a.kick; au.hit('snare', t); au.events(\"hat\", 0, 1); au.envPeak('bass', t); this.a.push(1); f.a.rms;");
    expect(scan.reads.map((r) => r.feature)).toEqual(['onsets.kick', 'onsets.snare', 'onsets.hat', 'envelopes.bass']);
  });
});
