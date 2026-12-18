// pve assets cache: the preview files of the assets, made with ffmpeg and ffprobe. They live in
// out/cache/assets/<sha[0:2]>/<sha>/ (git ignores out/), keyed by the content of the asset, so a rename or a move keeps
// them. recipe.json in the folder holds the recipe version of each file: a new version (RECIPES) makes the file again.
//
//   probe.json   ffprobe of the file (streams and format)          footage, image, audio
//   poster.webp  one frame at 10% of the length, 320 px wide        footage, image (no svg)
//   strip.webp   20 frames at 160 px wide side by side, one sprite  footage
//   proxy.mp4    H.264 540p, a keyframe every 12 frames             footage above 1080p, with variable frame rate, or
//                                                                   in a codec that Chrome cannot play
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import path from 'node:path';
import type { Asset, Library, MediaInfo } from '@pve/core/library';
import { assetPath, readLinks } from '@pve/core/links';
import { loadLibrary } from './library';
import { CliError } from './out';
import type { ProjectRef } from './project';
import { probeEncoder } from './render';

export const CACHE_ROOT = 'out/cache/assets';
export const RECIPE_FILE = 'recipe.json';

/** The recipe version of each cache file. Raise a number when its recipe changes: the next `pve assets cache` makes it again. */
export const RECIPES = { 'probe.json': 1, 'poster.webp': 1, 'strip.webp': 1, 'proxy.mp4': 1 } as const;
export type CacheItem = keyof typeof RECIPES;
export type Recipes = Record<CacheItem, number>;

/** The cheap items that `pve assets add` and `adopt` make at once. */
export const CHEAP_ITEMS: readonly CacheItem[] = ['probe.json', 'poster.webp'];

export const STRIP_FRAMES = 20;

/** The cache folder of the asset with SHA-256 `sha`. */
export function assetCacheDir(ref: Pick<ProjectRef, 'dir'>, sha: string): string {
  return path.join(ref.dir, CACHE_ROOT, sha.slice(0, 2), sha);
}

/** Video codecs that Chrome plays on every machine (HEVC plays only with some hardware). */
const CHROME_CODECS: Record<string, true> = { h264: true, vp8: true, vp9: true, av1: true };

/** True when footage needs a proxy: above 1080p, a variable frame rate, or a codec that Chrome cannot play. */
export function needsProxy(m: MediaInfo | undefined): boolean {
  if (!m?.codec) return false;
  const long = Math.max(m.width ?? 0, m.height ?? 0), short = Math.min(m.width ?? 0, m.height ?? 0);
  return long > 1920 || short > 1080 || m.vfr === true || !Object.hasOwn(CHROME_CODECS, m.codec);
}

/** The cache items of an asset by its kind and media. A set has none. */
export function cacheItems(a: Asset): CacheItem[] {
  if (a.kind === 'footage') return ['probe.json', 'poster.webp', 'strip.webp', ...(needsProxy(a.media) ? ['proxy.mp4' as const] : [])];
  // ffmpeg reads no svg
  if (a.kind === 'image') return a.file.toLowerCase().endsWith('.svg') ? ['probe.json'] : ['probe.json', 'poster.webp'];
  if (a.kind === 'audio') return ['probe.json'];
  return [];
}

/** recipe.json of a cache folder: file -> recipe version. Other tools write their files into it too. */
export function readRecipe(dir: string): Record<string, number> {
  const f = path.join(dir, RECIPE_FILE);
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, number>) : {};
}

function writeRecipe(dir: string, item: string, version: number): void {
  const r = { ...readRecipe(dir), [item]: version };
  writeFileSync(path.join(dir, RECIPE_FILE), `${JSON.stringify(r, null, 2)}\n`);
}

/** One cache file to make. */
export interface CacheJob { id: string; sha: string; item: CacheItem; src: string; media?: MediaInfo }

export interface CacheOptions {
  /** These asset ids only (default: all). */
  ids?: string[];
  /** These items only (default: all that the kind has). */
  only?: readonly CacheItem[];
  /** Recipe versions (default RECIPES). */
  recipes?: Recipes;
}

/** The cache files that are missing or have an old recipe, and the linked assets with no file on this machine. */
export function cachePlan(ref: ProjectRef, lib: Library, o: CacheOptions = {}): { jobs: CacheJob[]; unlinked: string[] } {
  const recipes = o.recipes ?? RECIPES;
  const links = readLinks(ref.dir);
  const list = o.ids?.length ? o.ids.map((id) => {
    const a = lib.assets.find((x) => x.id === id);
    if (!a) throw new CliError({ rule: 'library', message: `no asset '${id}'`, fix: 'pve assets list' });
    return a;
  }) : lib.assets;
  const jobs: CacheJob[] = [], unlinked: string[] = [];
  for (const a of list) {
    const items = cacheItems(a).filter((i) => !o.only || o.only.includes(i));
    if (!items.length) continue;
    const src = assetPath(ref.dir, a, links);
    if (!src || !existsSync(src)) {
      if (a.linked) unlinked.push(a.id);
      continue;
    }
    const dir = assetCacheDir(ref, a.sha256);
    const recipe = readRecipe(dir);
    for (const item of items) {
      if (existsSync(path.join(dir, item)) && recipe[item] === recipes[item]) continue;
      jobs.push({ id: a.id, sha: a.sha256, item, src, ...(a.media ? { media: a.media } : {}) });
    }
  }
  return { jobs, unlinked };
}

const FF = ['ffmpeg', '-hide_banner', '-nostdin', '-v', 'error', '-y'];
const WEBP = ['-c:v', 'libwebp', '-quality', '80', '-f', 'webp'];

/** NVENC H.264 encodes no frame below 145x49 (NVIDIA's minimum). */
const NVENC_MIN = [145, 49] as const;

/** The ffmpeg (or ffprobe) call that writes cache file `item` of `src` to `out`. `nvenc`: a test encode with NVENC works. */
function command(job: CacheJob, out: string, nvenc: boolean): string[] {
  const { src, media: m } = job;
  const dur = m?.duration ?? 0;
  switch (job.item) {
    case 'probe.json':
      return ['ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', src];
    case 'poster.webp':
      return [...FF, ...(dur > 0 ? ['-ss', (dur * 0.1).toFixed(3)] : []), '-i', src, '-frames:v', '1', '-vf', 'scale=320:-2', ...WEBP, out];
    case 'strip.webp': {
      // one fast seek per frame: no decode of the whole file
      const inputs: string[] = [];
      const chains: string[] = [];
      for (let i = 0; i < STRIP_FRAMES; i++) {
        inputs.push('-ss', ((dur * i) / STRIP_FRAMES).toFixed(3), '-i', src);
        chains.push(`[${i}:v:0]scale=160:-2,setsar=1,trim=end_frame=1[f${i}]`);
      }
      const graph = `${chains.join(';')};${Array.from({ length: STRIP_FRAMES }, (_, i) => `[f${i}]`).join('')}hstack=inputs=${STRIP_FRAMES}[s]`;
      return [...FF, ...inputs, '-filter_complex', graph, '-map', '[s]', '-frames:v', '1', ...WEBP, out];
    }
    case 'proxy.mp4': {
      const w = m?.width ?? 0, h = m?.height ?? 0;
      const portrait = h > w;
      const scale = portrait ? "scale=w='min(540,iw)':h=-2" : "scale=w=-2:h='min(540,ih)'";
      const short = Math.min(540, Math.min(w, h)), long = (short * Math.max(w, h)) / Math.max(1, Math.min(w, h));
      const rate = m?.vfr && m.fps ? ['-fps_mode', 'cfr', '-r', `${m.fps[0]}/${m.fps[1]}`] : [];
      const video = nvenc && long >= NVENC_MIN[0] && short >= NVENC_MIN[1]
        ? ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '24', '-b:v', '0', '-profile:v', 'high']
        : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-keyint_min', '12', '-sc_threshold', '0'];
      return [
        ...FF, '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-vf', `${scale},format=yuv420p`, ...rate,
        ...video, '-g', '12', '-bf', '0', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-f', 'mp4', out,
      ];
    }
  }
}

/** Runs one cache job at low priority. Writes a temporary file and renames it, so a broken run leaves no file. */
async function runJob(ref: ProjectRef, job: CacheJob, nvenc: boolean, recipes: Recipes): Promise<void> {
  const dir = assetCacheDir(ref, job.sha);
  mkdirSync(dir, { recursive: true });
  const out = path.join(dir, job.item);
  const part = `${out}.part`;
  const args = command(job, part, nvenc);
  const proc = Bun.spawn(args, { stdout: job.item === 'probe.json' ? 'pipe' : 'ignore', stderr: 'pipe' });
  setPriority(proc.pid, constants.priority.PRIORITY_BELOW_NORMAL);
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    proc.stdout instanceof ReadableStream ? new Response(proc.stdout).text() : Promise.resolve(''),
    new Response(proc.stderr).text(),
  ]);
  if (code !== 0) {
    rmSync(part, { force: true });
    throw new Error(`${args[0]} exit ${code}: ${stderr.trim().split('\n').slice(-2).join(' | ')}`);
  }
  if (job.item === 'probe.json') writeFileSync(part, stdout);
  renameSync(part, out);
  writeRecipe(dir, job.item, recipes[job.item]);
}

/** One line of the cache run for a UI (`--progress-json`). */
export interface CacheProgress {
  status: 'running' | 'made' | 'failed' | 'complete';
  done: number;
  total: number;
  id?: string;
  item?: CacheItem;
  error?: string;
}

export interface CacheResult {
  made: { id: string; item: CacheItem }[];
  failed: { id: string; item: CacheItem; error: string }[];
  /** Linked assets with no file on this machine (pve assets relink). */
  unlinked: string[];
}

/**
 * Makes the missing and outdated cache files, one job at a time at low priority. The proxy uses NVENC when a test
 * encode works and the frame is not below NVENC's minimum size, else x264. A failed job is reported and the run goes on.
 */
export async function cacheAssets(ref: ProjectRef, o: CacheOptions & { onProgress?: (p: CacheProgress) => void } = {}): Promise<CacheResult> {
  const recipes = o.recipes ?? RECIPES;
  const { jobs, unlinked } = cachePlan(ref, loadLibrary(ref), o);
  const r: CacheResult = { made: [], failed: [], unlinked };
  const nvenc = jobs.some((j) => j.item === 'proxy.mp4') && probeEncoder({ encoder: 'nvenc' }).ok;
  const report = o.onProgress ?? (() => {});
  for (const [i, job] of jobs.entries()) {
    report({ status: 'running', done: i, total: jobs.length, id: job.id, item: job.item });
    try {
      await runJob(ref, job, nvenc, recipes);
      r.made.push({ id: job.id, item: job.item });
      report({ status: 'made', done: i + 1, total: jobs.length, id: job.id, item: job.item });
    } catch (e) {
      const error = (e as Error).message;
      r.failed.push({ id: job.id, item: job.item, error });
      report({ status: 'failed', done: i + 1, total: jobs.length, id: job.id, item: job.item, error });
    }
  }
  report({ status: 'complete', done: jobs.length, total: jobs.length });
  return r;
}

/** Removes the cache folders of content that no asset of the library has. Returns the SHA-256 of each removed folder. */
export function pruneCache(ref: ProjectRef): string[] {
  const root = path.join(ref.dir, CACHE_ROOT);
  if (!existsSync(root)) return [];
  const keep = new Set(loadLibrary(ref).assets.map((a) => a.sha256));
  const removed: string[] = [];
  for (const pre of readdirSync(root, { withFileTypes: true })) {
    if (!pre.isDirectory()) continue;
    const preDir = path.join(root, pre.name);
    for (const e of readdirSync(preDir, { withFileTypes: true })) {
      if (keep.has(e.name)) continue;
      rmSync(path.join(preDir, e.name), { recursive: true, force: true });
      removed.push(e.name);
    }
    if (!readdirSync(preDir).length) rmSync(preDir, { recursive: true, force: true });
  }
  return removed.sort();
}
