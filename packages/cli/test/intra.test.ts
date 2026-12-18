import { afterEach, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { IntraIndex } from '@pve/engine/footage';
import { assetCacheDir } from '../src/assetcache';
import { accessUnits, intraCurrent, makeIntra } from '../src/intra';
import { addAssets } from '../src/library';
import { makeProject } from './fixture';

let cleanup: (() => void) | undefined;
afterEach(() => cleanup?.());

/** A project with footage asset `clip`: `seconds` of testsrc2 at `rate`, `size` px. */
function footageProject(rate: string, seconds: number, size: string) {
  const p = makeProject();
  cleanup = p.cleanup;
  const src = path.join(p.dir, 'clip.mp4');
  const ff = Bun.spawnSync(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=${rate}:duration=${seconds}`, '-pix_fmt', 'yuv420p', src]);
  expect(ff.exitCode).toBe(0);
  const ref = { id: 'song', dir: p.dir };
  const [a] = addAssets(ref, [src], { id: 'clip', tags: [] }).added;
  return { ref, a: a! };
}

test('intra pack: one IDR access unit with SPS and PPS per frame, at the exact rate, odd size made even', () => {
  const { ref, a } = footageProject('30000/1001', 1, '322x181');
  const r = makeIntra(ref, a);
  expect(r.made).toBe(true);
  const folder = assetCacheDir(ref, a.sha256);
  const index = JSON.parse(readFileSync(path.join(folder, 'intra.json'), 'utf8')) as IntraIndex;
  expect(index.fps).toEqual([30000, 1001]);
  expect([index.width % 2, index.height % 2]).toEqual([0, 0]);
  expect(index.codec).toMatch(/^avc1\.64[0-9a-f]{4}$/);
  const bytes = new Uint8Array(readFileSync(path.join(folder, 'intra.h264')));
  const units = accessUnits(bytes);
  expect(units.length).toBe(30);
  expect(index.frames.map(([o, n]) => [o, n])).toEqual(units.map((u) => [u.offset, u.length]));
  for (const u of units) expect([7, 8, 5].every((t) => u.nals.includes(t))).toBe(true);
  // presentation times on the exact 1001/30000 s grid
  expect(index.frames[29]![2]).toBe(Math.round((29 * 1e6 * 1001) / 30000));
  expect(intraCurrent(ref.dir, a.sha256)).toBe(true);
  expect(makeIntra(ref, a).made).toBe(false);
});

test('intra pack: a pack of another recipe version is not current and is made again', () => {
  const { ref, a } = footageProject('25', 0.2, '64x48');
  makeIntra(ref, a);
  const recipe = path.join(assetCacheDir(ref, a.sha256), 'recipe.json');
  writeFileSync(recipe, JSON.stringify({ 'intra.h264': 0, 'intra.json': 0, 'poster.webp': 3 }));
  expect(intraCurrent(ref.dir, a.sha256)).toBe(false);
  expect(makeIntra(ref, a).made).toBe(true);
  // the versions of the other files of the folder stay
  expect(JSON.parse(readFileSync(recipe, 'utf8'))).toEqual({ 'intra.h264': 1, 'intra.json': 1, 'poster.webp': 3 });
});
