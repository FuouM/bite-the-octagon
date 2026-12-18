// pve assets intra <id>: the intra pack of a footage asset, for a frame-exact picture in the page (engine footage.ts).
// ffmpeg encodes the footage at its exact frame rate to an all-intra H.264 stream in Annex B form: every frame is an IDR
// frame with an access unit delimiter and its own SPS and PPS, so the page decodes one frame from its own bytes. Width up
// to 1920 px (even size), 8-bit 4:2:0, BT.709 limited range. The pack lives in the cache folder of the asset, keyed by its
// SHA-256: out/cache/assets/<sha[0:2]>/<sha>/intra.h264 and intra.json (IntraIndex: codec, size, fps, per-frame byte range
// and time). recipe.json there gives the recipe version of each file: a pack of an older recipe is not current.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Asset } from '@pve/core/library';
import type { IntraIndex } from '@pve/engine/footage';
import { ASSETS_DIR } from './assets';
import { CliError } from './out';
import type { ProjectRef } from './project';

/** Recipe version of intra.h264 and intra.json. A change to the encode or the index makes a new version. */
export const INTRA_RECIPE = 1;
export const INTRA_STREAM = 'intra.h264';
export const INTRA_INDEX = 'intra.json';
/** Widest intra pack: wider footage is scaled down to this width. */
const MAX_WIDTH = 1920;

/** The cache folder of the asset with content `sha` in project folder `dir`. */
export function assetCacheFolder(dir: string, sha: string): string {
  return path.join(dir, 'out/cache/assets', sha.slice(0, 2), sha);
}

function readRecipe(folder: string): Record<string, number> {
  const f = path.join(folder, 'recipe.json');
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, number>) : {};
}

/** True when the cache folder of `sha` holds an intra pack of the current recipe. */
export function intraCurrent(dir: string, sha: string): boolean {
  const folder = assetCacheFolder(dir, sha);
  if (!existsSync(path.join(folder, INTRA_STREAM)) || !existsSync(path.join(folder, INTRA_INDEX))) return false;
  const r = readRecipe(folder);
  return r[INTRA_STREAM] === INTRA_RECIPE && r[INTRA_INDEX] === INTRA_RECIPE;
}

/** The access units of an Annex B stream that starts each one with an access unit delimiter (NAL type 9). */
export function accessUnits(b: Uint8Array): { offset: number; length: number; nals: number[] }[] {
  const starts: { at: number; nal: number }[] = [];
  for (let i = 0; i + 3 < b.length; i++) {
    if (b[i] !== 0 || b[i + 1] !== 0) continue;
    let at = -1, head = -1;
    if (b[i + 2] === 1) { at = i; head = i + 3; } else if (b[i + 2] === 0 && b[i + 3] === 1) { at = i; head = i + 4; }
    if (at < 0) continue;
    starts.push({ at, nal: b[head]! & 0x1f });
    i = head;
  }
  const units: { offset: number; length: number; nals: number[] }[] = [];
  for (const s of starts) {
    if (s.nal === 9) units.push({ offset: s.at, length: 0, nals: [] });
    else if (!units.length) throw new Error('the stream does not start with an access unit delimiter');
    units.at(-1)!.nals.push(s.nal);
  }
  for (let k = 0; k < units.length; k++) units[k]!.length = (k + 1 < units.length ? units[k + 1]!.offset : b.length) - units[k]!.offset;
  return units;
}

/** The WebCodecs codec string (avc1.PPCCLL) from the first SPS of an Annex B stream. */
export function avcCodec(b: Uint8Array): string {
  for (let i = 0; i + 7 < b.length; i++) {
    if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1 && (b[i + 3]! & 0x1f) === 7) {
      const hex = (n: number) => n.toString(16).padStart(2, '0');
      return `avc1.${hex(b[i + 4]!)}${hex(b[i + 5]!)}${hex(b[i + 6]!)}`;
    }
  }
  throw new Error('the stream has no SPS');
}

export interface IntraResult {
  id: string;
  /** The cache folder, relative to the project. */
  folder: string;
  made: boolean;
  frames: number;
  width: number;
  height: number;
  fps: [number, number];
  bytes: number;
}

/** Makes the intra pack of footage asset `a` (again with `force`, or when it is not current). */
export function makeIntra(ref: ProjectRef, a: Asset, o: { force?: boolean } = {}): IntraResult {
  const fail = (message: string, fix?: string) => new CliError({ rule: 'intra', file: `video/assets/${a.file}`, message: `${a.id}: ${message}`, ...(fix ? { fix } : {}) });
  if (a.kind !== 'footage') throw fail(`is ${a.kind}, not footage`);
  const src = path.join(ref.dir, ASSETS_DIR, a.file);
  if (!existsSync(src)) throw fail('the file is missing', `pve assets fetch -p ${ref.id}`);
  const fps = a.media?.fps;
  if (!fps) throw fail('the library has no frame rate for it', `pve assets refresh ${a.id}`);
  const folder = assetCacheFolder(ref.dir, a.sha256);
  const rel = path.relative(ref.dir, folder).replaceAll('\\', '/');
  const stream = path.join(folder, INTRA_STREAM), indexFile = path.join(folder, INTRA_INDEX);
  if (!o.force && intraCurrent(ref.dir, a.sha256)) {
    const ix = JSON.parse(readFileSync(indexFile, 'utf8')) as IntraIndex;
    return { id: a.id, folder: rel, made: false, frames: ix.frames.length, width: ix.width, height: ix.height, fps: ix.fps, bytes: statSync(stream).size };
  }
  mkdirSync(folder, { recursive: true });
  const tmp = `${stream}.part`;
  const vf = [
    `fps=${fps[0]}/${fps[1]}`,
    `scale=w='min(${MAX_WIDTH},trunc(iw/2)*2)':h=-2:flags=bicubic:out_color_matrix=bt709:out_range=tv`,
    'format=yuv420p',
  ].join(',');
  const ff = Bun.spawnSync([
    'ffmpeg', '-v', 'error', '-y', '-i', src, '-map', '0:v:0', '-an', '-sn', '-dn', '-vf', vf,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '12', '-profile:v', 'high',
    '-x264-params', 'keyint=1:min-keyint=1:scenecut=0:bframes=0:aud=1:repeat-headers=1',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-f', 'h264', tmp,
  ]);
  if (ff.exitCode !== 0) {
    rmSync(tmp, { force: true });
    throw fail(`ffmpeg failed: ${ff.stderr.toString().trim().split('\n').slice(-3).join(' | ')}`);
  }
  const bytes = new Uint8Array(readFileSync(tmp));
  const units = accessUnits(bytes);
  const bad = units.findIndex((u) => !u.nals.includes(7) || !u.nals.includes(8) || !u.nals.includes(5));
  if (bad >= 0) throw fail(`frame ${bad} of the stream is not an IDR frame with its own SPS and PPS`);
  const probe = Bun.spawnSync(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', tmp]);
  if (probe.exitCode !== 0) throw fail('ffprobe cannot read the intra stream');
  // (the JSON of ffprobe -show_entries stream=width,height)
  const probed = JSON.parse(probe.stdout.toString()) as { streams?: { width: number; height: number }[] };
  const st = probed.streams?.[0];
  if (!st) throw fail('ffprobe finds no video stream in the intra stream');
  const usPerFrame = (1e6 * fps[1]) / fps[0];
  const index: IntraIndex = {
    v: 1,
    codec: avcCodec(bytes),
    width: st.width,
    height: st.height,
    fps,
    matrix: 'bt709',
    range: 'tv',
    frames: units.map((u, i) => [u.offset, u.length, Math.round(i * usPerFrame)]),
  };
  // the recipe goes last: a pack that stopped half-way is never current
  const recipe = readRecipe(folder);
  delete recipe[INTRA_STREAM];
  delete recipe[INTRA_INDEX];
  writeFileSync(path.join(folder, 'recipe.json'), JSON.stringify(recipe, null, 2) + '\n');
  renameSync(tmp, stream);
  writeFileSync(indexFile, JSON.stringify(index) + '\n');
  writeFileSync(path.join(folder, 'recipe.json'), JSON.stringify({ ...readRecipe(folder), [INTRA_STREAM]: INTRA_RECIPE, [INTRA_INDEX]: INTRA_RECIPE }, null, 2) + '\n');
  return { id: a.id, folder: rel, made: true, frames: index.frames.length, width: index.width, height: index.height, fps, bytes: bytes.length };
}
