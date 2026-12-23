import { describe, expect, test } from 'bun:test';
import { apiEntries, formatHit, searchApi } from '../src/api';

const entries = apiEntries();
const names = (q: string) => searchApi(q, { entries }).map((h) => h.name);

describe('pve api', () => {
  // the jobs that scenes wrote a second copy for, and common ones, in words that the engine does not always use
  test.each([
    ['linear interpolation', 'lerp'], ['clamp to 0 1', 'clamp01'], ['ease out', 'ease.outCubic'], ['cross product', 'cross3'],
    ['dot product', 'dot3'], ['subtract vectors', 'sub3'], ['add two vectors', 'add3'], ['scale a vector', 'mul3'],
    ['random with a seed', 'mulberry32'], ['convex hull', 'convexHull'], ['time a mouse move takes', 'travelTime'],
    ['rounded rectangle', 'roundRectFill'], ['srgb to linear', 'toLinear'], ['fit text to width', 'fitSize'],
    ['wrap text into lines', 'breakLines'], ['render target', 'makeRT'], ['fullscreen shader pass', 'FSPass'],
    ['two bone ik', 'ik2'], ['romaji to kana', 'romajiToKana'], ['hold on twos', 'stepT'], ['fractional part', 'fract'],
    ['wrap modulo', 'mod'], ['progress between two times', 'prog'],
  ])('%s finds %s', (query, name) => expect(names(query)).toContain(name));

  test('a name finds itself first', () => {
    for (const n of ['lerp', 'FSPass', 'smoothstep', 'ease.outBack', 'hash12']) expect(names(n)[0]).toBe(n);
  });

  test('a hit has the import line, the place and a real use', () => {
    const [h] = searchApi('ease.outBack', { entries });
    expect(h).toMatchObject({ kind: 'fn', use: "import { ease } from '@pve/engine/util';", file: 'packages/engine/src/util.ts' });
    expect(h!.example!.file).toMatch(/^projects\/.+\.ts$/);
    expect(h!.example!.code).toContain('ease.outBack');
    expect(formatHit(h!)).toContain('used in');
  });

  test('a function of GLSL_COMMON needs no import', () => {
    expect(searchApi('hash12', { entries })[0]).toMatchObject({ kind: 'glsl', use: 'every FSPass has it: call it in the fragment shader' });
  });

  test('words that fit nothing give no hits', () => {
    expect(searchApi('quantum banana', { entries })).toEqual([]);
    expect(searchApi('the of', { entries })).toEqual([]);
  });
});
