import { afterEach, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { IntraIndex } from '@pve/engine/footage';
import { assetCacheDir } from '../src/assetcache';
import { accessUnits, intraCurrent, makeIntra, makeSitePack, makeUsedIntra, packRate, siteSizes } from '../src/intra';
import { addAssets } from '../src/library';
import { makeProject } from './fixture';

let cleanup: (() => void) | undefined;
afterEach(() => cleanup?.());

/** A project with footage asset `clip`: the ffmpeg source `graph`, encoded with `args` to a file of type `ext`. */
function project(graph: string, args: string[], ext = 'mp4', p = makeProject()) {
  cleanup = p.cleanup;
  const src = path.join(p.dir, `clip.${ext}`);
  const ff = Bun.spawnSync(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', graph, ...args, src]);
  expect(ff.stderr.toString()).toBe('');
  const ref = { id: 'song', dir: p.dir };
  const [a] = addAssets(ref, [src], { id: 'clip', tags: [] }).added;
  return { ref, a: a! };
}

/** `seconds` of testsrc2 at `rate`, `size` px. */
const footageProject = (rate: string, seconds: number, size: string) => project(`testsrc2=size=${size}:rate=${rate}:duration=${seconds}`, ['-pix_fmt', 'yuv420p']);

/** The first frame of the pack of `a` as the page reads it: BT.709 limited range to RGB, and the alpha picture. */
function firstFrame({ ref, a }: ReturnType<typeof project>) {
  makeIntra(ref, a);
  const folder = assetCacheDir(ref, a.sha256);
  return frameOf(JSON.parse(readFileSync(path.join(folder, 'intra.json'), 'utf8')) as IntraIndex, path.join(folder, 'intra.h264'));
}

function frameOf({ width: w, height: h, alpha }: IntraIndex, stream: string) {
  const coded = alpha ? 2 * h : h;
  const b = Bun.spawnSync(['ffmpeg', '-v', 'error', '-i', stream, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-']).stdout;
  expect(b.length).toBe((w * coded * 3) / 2);
  return {
    alpha: alpha === true,
    rgb(x: number, y: number) {
      const c = (y >> 1) * (w >> 1) + (x >> 1);
      const Y = (b[y * w + x]! - 16) / 219, Cb = (b[w * coded + c]! - 128) / 224, Cr = (b[w * coded * 1.25 + c]! - 128) / 224;
      return [Y + 1.5748 * Cr, Y - 0.187324 * Cb - 0.468124 * Cr, Y + 1.8556 * Cb].map((v) => Math.round(255 * v));
    },
    a: (x: number, y: number) => b[(y + h) * w + x]!,
  };
}

/** Every channel of `got` is within `tol` levels of `want`. */
function near(got: number[], want: number[], tol: number) {
  expect(got.map((v, i) => Math.abs(v - want[i]!) <= tol), `${got} is not ${want} +-${tol}`).toEqual(want.map(() => true));
}

test('intra pack: an IDR frame with SPS and PPS every 15 frames, at the exact rate, odd size made even', () => {
  const { ref, a } = footageProject('30000/1001', 1, '322x181');
  const r = makeIntra(ref, a);
  expect(r.made).toBe(true);
  const folder = assetCacheDir(ref, a.sha256);
  const index = JSON.parse(readFileSync(path.join(folder, 'intra.json'), 'utf8')) as IntraIndex;
  expect(index.fps).toEqual([30000, 1001]);
  expect([index.width % 2, index.height % 2]).toEqual([0, 0]);
  expect(index.codec).toMatch(/^avc1\.64[0-9a-f]{4}$/);
  const bytes = new Uint8Array(readFileSync(path.join(folder, 'intra.h264')));
  const units = accessUnits([bytes]);
  expect(units.length).toBe(30);
  expect(index.frames.map(([o, n]) => [o, n])).toEqual(units.map((u) => [u.offset, u.length]));
  expect(index.gop).toBe(15);
  units.forEach((u, i) => expect([7, 8, 5].map((t) => u.nals.includes(t))).toEqual(Array(3).fill(i % 15 === 0)));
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
  expect(JSON.parse(readFileSync(recipe, 'utf8'))).toEqual({ 'intra.h264': 3, 'intra.json': 3, 'poster.webp': 3 });
});

test('intra pack: access units are the same from any chunk size', () => {
  const { ref, a } = footageProject('25', 0.2, '64x48');
  makeIntra(ref, a);
  const bytes = new Uint8Array(readFileSync(path.join(assetCacheDir(ref, a.sha256), 'intra.h264')));
  const whole = accessUnits([bytes]);
  expect(whole.length).toBe(5);
  expect(whole.reduce((n, u) => n + u.length, 0)).toBe(bytes.length);
  for (const size of [1, 2, 3, 5, 997]) {
    const chunks = Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) => bytes.subarray(i * size, (i + 1) * size));
    expect(accessUnits(chunks)).toEqual(whole);
  }
});

const RED = 'color=c=0xC83232:s=1280x720:r=30:d=0.1,format=gbrp';
const YUV709 = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p';

test('intra pack: HD footage that names no colour matrix is BT.709', () => {
  const p = project(`${RED},${YUV709},setparams=colorspace=unknown:color_primaries=unknown:color_trc=unknown`, ['-crf', '1']);
  near(firstFrame(p).rgb(640, 360), [200, 50, 50], 2);
});

const ffmpegHas = (list: string, name: string) => Bun.spawnSync(['ffmpeg', '-hide_banner', list]).stdout.toString().includes(` ${name} `);

test.skipIf(!ffmpegHas('-filters', 'zscale') || !ffmpegHas('-encoders', 'libx265'))('intra pack: HDR footage keeps its hue and stays near its SDR level', () => {
  const p = project(`${RED},zscale=tin=bt709:pin=bt709:min=gbr:rin=pc:t=arib-std-b67:p=bt2020:m=bt2020nc:r=tv:npl=203,format=yuv420p10le`,
    ['-c:v', 'libx265', '-x265-params', 'log-level=none:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc', '-crf', '4']);
  near(firstFrame(p).rgb(640, 360), [200, 50, 50], 12);
});

// red: solid on the left, half on the right, clear below
const CUTOUT = "color=c=red:s=320x180:r=30:d=0.1,format=rgba,geq=r=255:g=40:b=40:a='if(lt(X,160),255,128)*lt(Y,90)'";

test.each([
  ['ProRes 4444', 'mov', ['-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le']],
  ['VP9 with alpha', 'webm', ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-crf', '10', '-b:v', '0']],
])('intra pack: %s keeps its alpha below the picture', (_, ext, args) => {
  const f = firstFrame(project(CUTOUT, args, ext));
  expect(f.alpha).toBe(true);
  near([f.a(80, 45), f.a(240, 45), f.a(80, 135)], [255, 128, 0], 3);
  near(f.rgb(80, 45), [255, 40, 40], 8);
});

test('intra pack: opaque footage has no alpha picture', () => {
  expect(firstFrame(footageProject('25', 0.1, '64x48')).alpha).toBe(false);
});

test('makeSitePack: a large and a small pack for the web player, which leave the pack of the studio alone', () => {
  const { ref, a } = footageProject('25', 0.8, '1600x900');
  const stream = path.join(ref.dir, 'song.clip.h264');
  expect(siteSizes(a)).toEqual(['large', 'small']);
  for (const [size, w, h] of [['large', 1600, 900], ['small', 960, 540]] as const) {
    const index = makeSitePack(ref, a, stream, size);
    expect([index.width, index.height, index.gop, index.frames.length]).toEqual([w, h, 15, 20]);
    const last = index.frames.at(-1)!;
    expect(readFileSync(stream).length).toBe(last[0] + last[1]);
  }
  expect(intraCurrent(ref.dir, a.sha256)).toBe(false);
});

test('makeSitePack: small footage gets one pack', () => {
  expect(siteSizes(footageProject('25', 0.1, '640x360').a)).toEqual(['large']);
});

test('makeSitePack: a smaller cutout keeps its colour up to the edge', () => {
  // stripes of 13 clear black and 13 solid grey pixels, as a keyed clip has them: a plain scale would mix the black in
  const { ref, a } = project("color=c=gray:s=1920x96:r=25:d=0.08,format=rgba,geq=r='if(lt(mod(X,26),13),0,220)':g='if(lt(mod(X,26),13),0,220)':b='if(lt(mod(X,26),13),0,220)':a='if(lt(mod(X,26),13),0,255)'", ['-c:v', 'qtrle', '-pix_fmt', 'argb'], 'mov');
  const stream = path.join(ref.dir, 'song.clip.h264');
  const f = frameOf(makeSitePack(ref, a, stream, 'small'), stream);
  const edges = [];
  for (let x = 13; x < 940; x++) if (f.a(x, 24) > 90 && f.a(x, 24) < 200) edges.push(f.rgb(x, 24)[0]!);
  expect(edges.length).toBeGreaterThan(20);
  expect(edges.reduce((n, v) => n + v, 0) / edges.length).toBeGreaterThan(195);
});

test('packRate: a usual rate and a constant rate stay exact, the clock tick of a variable rate does not', () => {
  expect(packRate([30000, 1001], true, [2990, 100])).toEqual([30000, 1001]);
  expect(packRate([1000, 1], false)).toEqual([1000, 1]);
  expect(packRate([15, 1], false)).toEqual([15, 1]);
  expect(packRate([1000, 1], true, [30000, 1003])).toEqual([30000, 1001]);
  expect(packRate([1000, 1], true, [58, 1])).toEqual([60000, 1001]);
  expect(packRate([90000, 1], true)).toEqual([60, 1]);
});

test('makeUsedIntra: makes the packs of the clips asked for, and no pack of unused footage', () => {
  const scene = "export default class Verse { id = 'clip'; }\n";
  const { ref, a } = project('testsrc2=size=64x48:rate=25:duration=0.2', ['-pix_fmt', 'yuv420p'], 'mp4', makeProject(undefined, { verse: scene }));
  makeUsedIntra(ref, ['intro']);
  expect(intraCurrent(ref.dir, a.sha256)).toBe(false);
  makeUsedIntra(ref, ['verse']);
  expect(intraCurrent(ref.dir, a.sha256)).toBe(true);
});
