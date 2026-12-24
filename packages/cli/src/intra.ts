// pve assets intra <id>: the intra pack of a footage asset, for a frame-exact picture in the page (engine footage.ts).
// ffmpeg encodes the footage at its exact frame rate to an H.264 stream in Annex B form. Every GOP-th frame is an IDR frame
// with its own SPS and PPS and there are no B-frames, so the page gets any frame by a short decode from the IDR frame before
// it. Width up to 1920 px (even size), 8-bit 4:2:0, BT.709 limited range. Footage with transparency gets its alpha as a
// second picture below the first one in the same frame, so colour and alpha never drift apart. The pack lives in the cache
// folder of the asset, keyed by its SHA-256: out/cache/assets/<sha[0:2]>/<sha>/intra.h264 and intra.json (IntraIndex: codec, size, fps, per-frame byte range
// and time). recipe.json there gives the recipe version of each file: a pack of an older recipe is not current.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Asset } from '@pve/core/library';
import { assetPath } from '@pve/core/links';
import { readLibrary } from '@pve/core/versions';
import type { IntraIndex } from '@pve/engine/footage';
import { assetCacheDir, readRecipe, RECIPE_FILE } from './assetcache';
import { assetUsage } from './library';
import { CliError } from './out';
import type { ProjectRef } from './project';

/** Recipe version of intra.h264 and intra.json. A change to the encode or the index makes a new version. */
export const INTRA_RECIPE = 3;
export const INTRA_STREAM = 'intra.h264';
export const INTRA_INDEX = 'intra.json';
/**
 * Frames from one key frame to the next. All frames as key frames (recipe 2) made packs 3 to 5 times as large and playback
 * 2 to 3 times as slow to decode. More than 15 saves little more, and a jump then decodes more frames.
 */
const GOP = 15;
/** Widest intra pack: wider footage is scaled down to this width. */
const MAX_WIDTH = 1920;

/** True when the cache folder of `sha` holds an intra pack of the current recipe. */
export function intraCurrent(dir: string, sha: string): boolean {
  const folder = assetCacheDir({ dir }, sha);
  if (!existsSync(path.join(folder, INTRA_STREAM)) || !existsSync(path.join(folder, INTRA_INDEX))) return false;
  const r = readRecipe(folder);
  return r[INTRA_STREAM] === INTRA_RECIPE && r[INTRA_INDEX] === INTRA_RECIPE;
}

/** One access unit (one frame) of an Annex B stream: its bytes and the types of its NAL units. */
export interface AccessUnit { offset: number; length: number; nals: number[] }

const START_CODE = Uint8Array.of(0, 0, 1);

/**
 * The access units of an Annex B stream that starts each one with an access unit delimiter (NAL type 9). The stream comes
 * in chunks of any size: the stream of a long clip is larger than one buffer can be.
 */
export function accessUnits(chunks: Iterable<Uint8Array>): AccessUnit[] {
  const units: AccessUnit[] = [];
  let rest = Buffer.alloc(0), base = 0, before = -1; // `rest` starts at stream byte `base`; `before` is the byte ahead of it
  for (const chunk of chunks) {
    const b = Buffer.concat([rest, chunk]);
    for (let i = b.indexOf(START_CODE); i >= 0 && i + 3 < b.length; i = b.indexOf(START_CODE, i + 3)) {
      // a start code has 3 or 4 bytes: the zero before it belongs to it
      const at = base + i - ((i > 0 ? b[i - 1] : before) === 0 ? 1 : 0);
      const nal = b[i + 3]! & 0x1f;
      if (nal === 9) {
        if (units.length) units.at(-1)!.length = at - units.at(-1)!.offset;
        units.push({ offset: at, length: 0, nals: [] });
      } else if (!units.length) throw new Error('the stream does not start with an access unit delimiter');
      units.at(-1)!.nals.push(nal);
    }
    // a start code that begins in the last 3 bytes has its NAL type in the next chunk
    const keep = Math.max(0, b.length - 3);
    if (keep > 0) before = b[keep - 1]!;
    base += keep;
    rest = b.subarray(keep);
  }
  if (units.length) units.at(-1)!.length = base + rest.length - units.at(-1)!.offset;
  return units;
}

/** The bytes of a file in chunks. */
function* fileChunks(file: string, size = 1 << 23): Generator<Uint8Array> {
  const fd = openSync(file, 'r');
  try {
    for (;;) {
      const b = new Uint8Array(size), n = readSync(fd, b, 0, size, null);
      if (n === 0) return;
      yield b.subarray(0, n);
    }
  } finally {
    closeSync(fd);
  }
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

/** What the encode must know about the picture of a source file (ffprobe). */
export interface SourcePicture {
  width: number;
  height: number;
  codec: string;
  pixFmt: string;
  /** Matrix and transfer as ffprobe names them, undefined when the file does not say. */
  matrix?: string;
  transfer?: string;
  /** The base rate and the average rate, undefined when ffprobe has none. */
  base?: [number, number];
  average?: [number, number];
  /** The file has transparency. */
  alpha: boolean;
}

/** Pixel formats with an alpha channel. (pal8 is left out: ffprobe does not say if a palette has a transparent colour.) */
const ALPHA_FMT = /^(yuva|gbrap|rgba|bgra|argb|abgr|ya\d|ayuv|vuya)/;

function sourcePicture(file: string): SourcePicture | null {
  const p = Bun.spawnSync(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_streams', '-of', 'json', file]);
  if (p.exitCode !== 0) return null;
  // (the JSON of ffprobe -show_streams)
  const st = (JSON.parse(p.stdout.toString()) as { streams?: { width?: number; height?: number; codec_name?: string; pix_fmt?: string; color_space?: string; color_transfer?: string; r_frame_rate?: string; avg_frame_rate?: string; tags?: Record<string, string> }[] }).streams?.[0];
  if (!st?.width || !st.height) return null;
  const said = (x?: string) => (x && x !== 'unknown' && x !== 'reserved' ? x : undefined);
  const rate = (x?: string): [number, number] | undefined => {
    const [n, d] = (x ?? '').split('/').map(Number);
    return n && d ? [n, d] : undefined;
  };
  // VP8 and VP9 keep alpha beside the picture: only a tag of the WebM says so
  const tagged = Object.entries(st.tags ?? {}).some(([k, v]) => k.toLowerCase() === 'alpha_mode' && v === '1');
  const pixFmt = st.pix_fmt ?? '';
  return {
    width: st.width, height: st.height, codec: st.codec_name ?? '', pixFmt,
    matrix: said(st.color_space), transfer: said(st.color_transfer),
    base: rate(st.r_frame_rate), average: rate(st.avg_frame_rate),
    alpha: tagged || ALPHA_FMT.test(pixFmt),
  };
}

const RATES: [number, number][] = [[24000, 1001], [24, 1], [25, 1], [30000, 1001], [30, 1], [48, 1], [50, 1], [60000, 1001], [60, 1], [120, 1], [240, 1]];

/**
 * The frame rate of the pack. Footage with a variable rate (a screen recording, a phone) can have a base rate that is only
 * the tick of its clock, such as 1000 fps: the pack would hold each picture many times. It then gets the lowest usual rate
 * that is not below its average rate. Every other rate stays exact.
 */
export function packRate(fps: [number, number], vfr: boolean, average?: [number, number]): [number, number] {
  const f = fps[0] / fps[1];
  if (!vfr || RATES.some(([n, d]) => Math.abs(n / d - f) < 0.005)) return fps;
  if (!average) return [60, 1];
  const avg = average[0] / average[1];
  // (1 %: the average of a 30 fps recording with a few late frames is just off 30)
  return RATES.find(([n, d]) => n / d >= avg * 0.99 && n / d < f) ?? fps;
}

const HDR: Record<string, true> = { smpte2084: true, 'arib-std-b67': true };

/** The ffmpeg filter graph of the pack: input 0:v:0, output [v]. */
export function intraGraph(s: SourcePicture, fps: [number, number], width = MAX_WIDTH): string {
  const size = `w='min(${width},trunc(iw/2)*2)':h=-2:flags=bicubic`;
  // ffmpeg reads YCbCr with no matrix as BT.601. HD video with no matrix is BT.709, as every player reads it
  const hd = s.width >= 1280 || s.height > 576;
  const from = !s.matrix && hd && /^(yuv|nv|p0)/.test(s.pixFmt) ? ':in_color_matrix=bt709' : '';
  const colour = s.transfer && Object.hasOwn(HDR, s.transfer)
    // HDR (PQ, HLG) to SDR: diffuse white at 203 nits (ITU-R BT.2408), then a tone curve that leaves the darks as they are
    ? `scale=${size},zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=mobius:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p`
    : `scale=${size}${from}:out_color_matrix=bt709:out_range=tv,format=yuv420p`;
  const rate = `[0:v:0]fps=${fps[0]}/${fps[1]}`;
  if (!s.alpha) return `${rate},${colour}[v]`;
  // a smaller picture takes the colour of each pixel by its alpha: the colour under the clear pixels (black in a keyed clip)
  // would make a dark line around the cutout
  const shrink = s.width > width ? `,scale=iw:ih${from},format=gbrap,premultiply=inplace=1,scale=${size},unpremultiply=inplace=1,format=gbrap` : '';
  // the alpha goes into the luma as it is (0 to 255, no range conversion), below the picture
  const label = 'setparams=range=tv:colorspace=bt709';
  return `${rate}${shrink},split[p][q];[p]${shrink ? colour.replace(from, '') : colour},${label}[c];[q]alphaextract,scale=${size}:in_range=full:out_range=full,format=yuv420p,${label}[a];[c][a]vstack[v]`;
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
  /** The pack holds transparency. */
  alpha: boolean;
}

const failure = (a: Asset, message: string, fix?: string) => new CliError({ rule: 'intra', file: `video/assets/${a.file}`, message: `${a.id}: ${message}`, ...(fix ? { fix } : {}) });

/** The file of footage asset `a`. Throws when `a` cannot have a pack. */
function sourceFile(ref: ProjectRef, a: Asset): string {
  if (a.kind !== 'footage') throw failure(a, `is ${a.kind}, not footage`);
  const src = assetPath(ref.dir, a);
  if (!src || !existsSync(src)) throw failure(a, 'the file is missing', a.linked ? `pve assets relink --search <folders> -p ${ref.id}` : `pve assets fetch -p ${ref.id}`);
  if (!a.media?.fps) throw failure(a, 'the library has no frame rate for it', `pve assets refresh ${a.id}`);
  return src;
}

/** Encodes `src`, the file of `a`, to the stream `tmp` and gives its index. On an error it leaves no file. */
function encodePack(a: Asset, src: string, tmp: string, o: { width: number; crf: number }): IntraIndex {
  const pic = sourcePicture(src);
  if (!pic) throw failure(a, 'ffprobe finds no picture in the file');
  if (pic.transfer && Object.hasOwn(HDR, pic.transfer) && !/ zscale /.test(Bun.spawnSync(['ffmpeg', '-hide_banner', '-filters']).stdout.toString())) {
    throw failure(a, `is HDR (${pic.transfer}), and this ffmpeg has no zscale filter to convert it`, 'install an ffmpeg build with libzimg (the full builds have it)');
  }
  const fps = packRate(a.media!.fps!, a.media!.vfr === true, pic.average);
  // the VP8 and VP9 decoders of ffmpeg itself drop the alpha
  const decoder = pic.alpha && (pic.codec === 'vp8' || pic.codec === 'vp9') ? ['-c:v', pic.codec === 'vp8' ? 'libvpx' : 'libvpx-vp9'] : [];
  const ff = Bun.spawnSync([
    'ffmpeg', '-v', 'error', '-nostdin', '-y', ...decoder, '-i', src, '-filter_complex', intraGraph(pic, fps, o.width), '-map', '[v]', '-an', '-sn', '-dn',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', String(o.crf), '-profile:v', 'high',
    '-x264-params', `keyint=${GOP}:min-keyint=${GOP}:scenecut=0:bframes=0:aud=1:repeat-headers=1`,
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-f', 'h264', tmp,
  ]);
  if (ff.exitCode !== 0) {
    rmSync(tmp, { force: true });
    throw failure(a, `ffmpeg failed: ${ff.stderr.toString().trim().split('\n').slice(-3).join(' | ')}`);
  }
  const units = accessUnits(fileChunks(tmp));
  const bad = units.findIndex((u, i) => (i % GOP ? u.nals.includes(5) : ![7, 8, 5].every((n) => u.nals.includes(n))));
  if (!units.length || bad >= 0) {
    rmSync(tmp, { force: true });
    throw failure(a, units.length ? `frame ${bad} of the stream ${bad % GOP ? 'is an IDR frame out of place' : 'is not an IDR frame with its own SPS and PPS'}` : 'ffmpeg gave no frames');
  }
  const probe = Bun.spawnSync(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', tmp]);
  if (probe.exitCode !== 0) throw failure(a, 'ffprobe cannot read the intra stream');
  // (the JSON of ffprobe -show_entries stream=width,height)
  const probed = JSON.parse(probe.stdout.toString()) as { streams?: { width: number; height: number }[] };
  const st = probed.streams?.[0];
  if (!st) throw failure(a, 'ffprobe finds no video stream in the intra stream');
  const [head] = fileChunks(tmp, 1 << 16);
  const usPerFrame = (1e6 * fps[1]) / fps[0];
  return {
    v: 1,
    codec: avcCodec(head!),
    width: st.width,
    height: pic.alpha ? st.height / 2 : st.height,
    ...(pic.alpha ? { alpha: true as const } : {}),
    fps,
    gop: GOP,
    matrix: 'bt709',
    range: 'tv',
    frames: units.map((u, i) => [u.offset, u.length, Math.round(i * usPerFrame)]),
  };
}

/** Version of the web packs. A change to their encode makes a new version. */
export const SITE_RECIPE = 2;
/** The sizes of a web pack: `large` for the output scales from 1x, `small` for 0.5x (960x540). */
export type SiteSize = 'large' | 'small';
const SITE_WIDTH: Record<SiteSize, number> = { large: MAX_WIDTH, small: 960 };
/** Footage up to this many seconds keeps the quality of the studio on the web: poses and short takes are a small download. */
const SHORT = 10;

/** The web packs that footage asset `a` gets: no small one when the footage is small itself. */
export const siteSizes = (a: Asset): SiteSize[] => ((a.media?.width ?? Infinity) > SITE_WIDTH.small ? ['large', 'small'] : ['large']);

/** Writes a web pack of footage asset `a` (app/scripts/site-data.ts) to the file `stream` and gives its index. */
export function makeSitePack(ref: ProjectRef, a: Asset, stream: string, size: SiteSize): IntraIndex {
  const tmp = `${stream}.${process.pid}.part`;
  const crf = size === 'small' ? 23 : (a.media?.duration ?? Infinity) <= SHORT ? 16 : 20;
  const index = encodePack(a, sourceFile(ref, a), tmp, { width: SITE_WIDTH[size], crf });
  renameSync(tmp, stream);
  return index;
}

/** Makes the intra pack of footage asset `a` (again with `force`, or when it is not current). */
export function makeIntra(ref: ProjectRef, a: Asset, o: { force?: boolean } = {}): IntraResult {
  const src = sourceFile(ref, a);
  const folder = assetCacheDir(ref, a.sha256);
  const rel = path.relative(ref.dir, folder).replaceAll('\\', '/');
  const stream = path.join(folder, INTRA_STREAM), indexFile = path.join(folder, INTRA_INDEX);
  if (!o.force && intraCurrent(ref.dir, a.sha256)) {
    const ix = JSON.parse(readFileSync(indexFile, 'utf8')) as IntraIndex;
    return { id: a.id, folder: rel, made: false, frames: ix.frames.length, width: ix.width, height: ix.height, fps: ix.fps, bytes: statSync(stream).size, alpha: ix.alpha === true };
  }
  mkdirSync(folder, { recursive: true });
  // (the process id: two commands can make the same pack at once)
  const tmp = `${stream}.${process.pid}.part`;
  const index = encodePack(a, src, tmp, { width: MAX_WIDTH, crf: 16 });
  // the recipe goes last: a pack that stopped half-way is never current
  const recipe = readRecipe(folder);
  delete recipe[INTRA_STREAM];
  delete recipe[INTRA_INDEX];
  writeFileSync(path.join(folder, RECIPE_FILE), JSON.stringify(recipe, null, 2) + '\n');
  renameSync(tmp, stream);
  writeFileSync(indexFile, JSON.stringify(index) + '\n');
  writeFileSync(path.join(folder, RECIPE_FILE), JSON.stringify({ ...readRecipe(folder), [INTRA_STREAM]: INTRA_RECIPE, [INTRA_INDEX]: INTRA_RECIPE }, null, 2) + '\n');
  return { id: a.id, folder: rel, made: true, frames: index.frames.length, width: index.width, height: index.height, fps: index.fps, bytes: statSync(stream).size, alpha: index.alpha === true };
}

/**
 * Makes the packs that are missing or out of date for the footage that the edit uses (`clips`: that these clips use).
 * A pack that fails does not stop the command: it is reported, and the scene that asks for the footage shows its error.
 */
export function makeUsedIntra(ref: ProjectRef, clips?: readonly string[]): void {
  const lib = readLibrary(ref.dir);
  const old = lib.assets.filter((a) => a.kind === 'footage' && !intraCurrent(ref.dir, a.sha256));
  if (!old.length) return;
  const { byId } = assetUsage(ref, lib);
  for (const a of old) {
    // a scene names its footage; a track or a mention in another file needs no pack
    const by = byId.get(a.id)?.clips ?? [];
    if (!(clips ? by.some((c) => clips.includes(c)) : by.length)) continue;
    const t0 = performance.now();
    console.error(`pve: making the intra pack of footage '${a.id}' (once per file)`);
    try {
      const r = makeIntra(ref, a);
      console.error(`pve: '${a.id}': ${r.frames} frames in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    } catch (e) {
      console.error(`pve: ${(e as Error).message}`);
    }
  }
}
