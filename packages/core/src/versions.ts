// Code versions of the scene modules of a project: the studio's memo cache (SceneCtx.memo, app/vite.config.ts) and the
// signature of a rendered segment (segmentSignatures: the render route and the CLI). The version of a scene is a hash
// of: the scene file and the project files it imports (transitively), every source file of the workspace packages, the
// lockfile, the project inputs (`inputsHash`, see inputsHash), the files that the engine reads for every scene
// (ENGINE_FILES) and the assets that the scene's code names: each string literal of those files that is an asset id of
// video/library.json, with the content of its files. A change to any of them gives a new version, so a memo or a segment
// from older code or data is never taken as current. A new or changed asset that no scene names changes no version.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { emptyLibrary, ENGINE_FILES, LIBRARY_FILE, validateLibrary, type Library } from './library.ts';
import { readLinks } from './links.ts';
import { REPO } from './projects.ts';
import { codeTokens, SyntaxKind } from './tokens.ts';
import type { ResolvedClip, ResolvedTransition, ResolvedVideo, SceneVersion } from './types.ts';

/** `from '...'`, `import '...'`, `import('...')`. */
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g;
const EXTS = ['', '.ts', '.js', '.json', '/index.ts'];

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name))
    .sort();
}

/** One string of the code of a file: its value and line. */
export interface CodeString { text: string; line: number; start: number; end: number }

/**
 * Per file, while its size and time stay the same: its hash and, once asked for, the project files it imports and the
 * string literals of its code.
 */
const known = new Map<string, { size: number; mtime: number; hash: string; deps?: string[]; strings?: CodeString[] }>();

/** SHA-256 of a file, kept while its size and time stay the same. */
export function fileHash(f: string): string {
  return fileInfo(f).hash;
}

function fileInfo(f: string): { hash: string; deps?: string[]; strings?: CodeString[] } {
  const s = statSync(f), k = known.get(f);
  if (k && k.size === s.size && k.mtime === s.mtimeMs) return k;
  const info = { size: s.size, mtime: s.mtimeMs, hash: createHash('sha256').update(readFileSync(f)).digest('hex') };
  known.set(f, info);
  return info;
}

/**
 * The project files that a scene file imports. Only the files of a scene closure are read for imports: the workspace
 * sources go into the version by their content alone, so a comment there that looks like an import is no error.
 */
function depsOf(f: string): string[] {
  const info = fileInfo(f);
  if (info.deps) return info.deps;
  const deps: string[] = [];
  if (/\.[cm]?[jt]s$/.test(f)) {
    for (const m of readFileSync(f, 'utf8').matchAll(IMPORT)) {
      const dep = resolveImport(f, m[1]!);
      if (dep) deps.push(dep);
    }
  }
  info.deps = deps;
  return deps;
}

/** The string literals of the code of a TypeScript file (not those in comments). */
export function codeStrings(f: string): CodeString[] {
  const info = fileInfo(f);
  info.strings ??= codeTokens(readFileSync(f, 'utf8'))
    .filter((t) => t.kind === SyntaxKind.StringLiteral || t.kind === SyntaxKind.NoSubstitutionTemplateLiteral)
    .map(({ text, line, start, end }) => ({ text, line, start, end }));
  return info.strings;
}

/** One hash over every file under packages/<pkg>/src and the lockfile. */
function workspaceHash(): string {
  const h = createHash('sha256');
  const pkgs = path.join(REPO, 'packages');
  for (const p of readdirSync(pkgs).sort()) {
    for (const f of files(path.join(pkgs, p, 'src'))) h.update(path.relative(REPO, f)).update(fileInfo(f).hash);
  }
  const lock = path.join(REPO, 'bun.lock');
  h.update(existsSync(lock) ? fileInfo(lock).hash : 'no lockfile');
  return h.digest('hex');
}

/** The project file a relative import names, or null for a package import. */
function resolveImport(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const bare = path.resolve(path.dirname(from), spec.replace(/[?#].*$/, ''));
  for (const ext of EXTS) {
    const f = bare + ext;
    if (existsSync(f) && statSync(f).isFile()) return f;
  }
  throw new Error(`${path.relative(REPO, from)}: cannot resolve import '${spec}'`);
}

/** The scene file and every project file it imports, directly or through others (absolute paths, sorted). */
export function closure(file: string): string[] {
  const seen = new Set<string>([file]);
  const stack = [file];
  while (stack.length) {
    for (const dep of depsOf(stack.pop()!)) {
      if (!seen.has(dep)) { seen.add(dep); stack.push(dep); }
    }
  }
  return [...seen].sort();
}

/** A hash of the project inputs (the JSON the page gets, without `versions`). */
export function inputsHash(inputs: unknown): string {
  return createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
}

/** The library of project folder `dir`, or an empty one when it has no video/library.json. Throws for a broken file. */
export function readLibrary(dir: string): Library {
  const file = path.join(dir, LIBRARY_FILE);
  if (!existsSync(file)) return emptyLibrary();
  const { library, problems } = validateLibrary(JSON.parse(readFileSync(file, 'utf8')));
  if (!library) throw new Error(`${LIBRARY_FILE}: ${problems.map((p) => `${p.at || '$'}: ${p.message}`).join('; ')}`);
  return library;
}

/** The files of a set, relative to its folder with `/`, sorted. */
export function setFiles(dir: string, folder: string): string[] {
  const root = path.join(dir, 'video/assets', folder);
  return files(root).map((f) => path.relative(root, f).replaceAll('\\', '/'));
}

/** The SHA-256 of the content of an asset path under video/assets/ (see Asset.sha256): a file, or the files of a set. */
export function assetHash(dir: string, file: string, set: boolean): string {
  const abs = path.join(dir, 'video/assets', file);
  if (!set) return fileInfo(abs).hash;
  const h = createHash('sha256');
  for (const rel of setFiles(dir, file)) h.update(`${rel} ${fileInfo(path.join(abs, rel)).hash}\n`);
  return h.digest('hex');
}

/**
 * The files of video/assets/ (paths relative to it, with `/`) that may go to the public static site: the engine files
 * (palette.json, fonts/) and the files of the library's assets that are neither private nor linked. A file that no
 * asset holds does not go: a scene can only reach a file through its id. Footage files do not go: the site has web packs.
 */
export function publicAssetFiles(dir: string): string[] {
  const assetsDir = path.join(dir, 'video/assets');
  const out: string[] = [];
  const rel = (f: string) => path.relative(assetsDir, f).replaceAll('\\', '/');
  for (const name of ENGINE_FILES) {
    const p = path.join(assetsDir, name);
    if (existsSync(p)) out.push(...(statSync(p).isDirectory() ? files(p).map(rel) : [name]));
  }
  for (const a of readLibrary(dir).assets) {
    if (a.rights?.private || a.linked || a.kind === 'footage') continue;
    if (a.kind === 'set') out.push(...setFiles(dir, a.file).map((f) => `${a.file}/${f}`));
    else out.push(a.file);
  }
  return out.sort();
}

/** The picture cuts of an audio editor session, relative to the project folder. They name their movies by hash. */
export const PAE_CUTS = 'pae/cuts.json';

/** True when a scene with these files shows the cuts of an audio editor session (engine pae/scene.ts). */
export function showsPaeCuts(files: string[]): boolean {
  return files.some((f) => /\.[cm]?[jt]s$/.test(f) && codeStrings(f).some((s) => s.text === '@pve/engine/pae/scene'));
}

/** Asset ids that the strings of `files` name. */
export function namedIds(files: string[], ids: ReadonlySet<string>): string[] {
  const out = new Set<string>();
  for (const f of files) {
    if (!/\.[cm]?[jt]s$/.test(f)) continue;
    for (const s of codeStrings(f)) if (ids.has(s.text)) out.add(s.text);
  }
  return [...out].sort();
}

/**
 * Scene name (file of video/scenes/ without `.ts`) -> version, for the scene files of project folder `dir` (`only`: these). A scene
 * with an import that names no file (it is being written), or that names an asset whose file is missing, gets no version: its
 * module fails to load anyway, and nothing is memoized.
 */
export function sceneVersions(dir: string, inputs: string, only?: string[]): Record<string, SceneVersion> {
  const base = createHash('sha256').update(workspaceHash()).update(inputs);
  const assetsDir = path.join(dir, 'video/assets');
  for (const name of ENGINE_FILES) {
    const p = path.join(assetsDir, name);
    if (!existsSync(p)) continue;
    for (const f of statSync(p).isDirectory() ? files(p) : [p]) base.update(`${path.relative(dir, f)}:${fileInfo(f).hash}\n`);
  }
  const lib = libraryHasher(dir);
  const scenesDir = path.join(dir, 'video/scenes');
  const names = only ?? readdirSync(scenesDir).filter((n) => n.endsWith('.ts')).map((n) => n.slice(0, -3));
  const out: Record<string, SceneVersion> = {};
  for (const name of names) {
    const h = base.copy();
    let assets: string[];
    try {
      const deps = closure(path.join(scenesDir, `${name}.ts`));
      for (const f of deps) h.update(path.relative(dir, f)).update(fileInfo(f).hash);
      if (showsPaeCuts(deps)) {
        const cuts = path.join(dir, PAE_CUTS);
        h.update(existsSync(cuts) ? fileInfo(cuts).hash : 'no cuts');
      }
      assets = lib.withParts(namedIds(deps, lib.ids));
      for (const id of assets) h.update(lib.line(id));
    } catch {
      continue;
    }
    out[name] = { v: h.digest('hex').slice(0, 32), assets };
  }
  return out;
}

/** The song data that a frame can read: the beat grid, the lyrics and the lyric map. */
export interface SongData {
  timing: unknown;
  lyrics?: unknown;
  lyricMap?: { doc: unknown };
}

/**
 * The library of project `dir` for hashing: its ids, an id list with the parts of its assets (Asset.partOf), and the
 * line of an asset for a hash (id, kind, path and the content of its files). `line` throws for a missing file.
 */
function libraryHasher(dir: string) {
  const library = readLibrary(dir);
  const byId = new Map(library.assets.map((a) => [a.id, a]));
  const ids: ReadonlySet<string> = new Set(byId.keys());
  const links = library.assets.some((a) => a.linked) ? readLinks(dir) : {};
  const assetsDir = path.join(dir, 'video/assets');
  return {
    ids,
    /** `named` with the parts of each named asset (the channels of a track header), sorted. */
    withParts: (named: string[]) => [...named, ...library.assets.filter((p) => p.partOf !== undefined && named.includes(p.partOf)).map((p) => p.id)].sort(),
    line(id: string): string {
      const a = byId.get(id)!;
      if (a.linked) {
        // a linked file can be many GB: its SHA-256 of the library stands for it (relink and refresh check it)
        const p = Object.hasOwn(links, id) ? links[id]! : '';
        if (!p || !existsSync(p)) throw new Error(`asset ${id}: no linked file`);
        return `${id} ${a.kind} linked ${a.sha256}\n`;
      }
      if (!existsSync(path.join(assetsDir, a.file))) throw new Error(`asset ${id}: no file ${a.file}`);
      return `${id} ${a.kind} ${a.file} ${assetHash(dir, a.file, a.kind === 'set')}\n`;
    },
  };
}

/** The string values of a JSON value (deep). */
function jsonStrings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) jsonStrings(x, out);
  else if (typeof v === 'object' && v !== null) for (const x of Object.values(v)) jsonStrings(x, out);
  return out;
}

/** The assets that the params of one clip name (a string value that is an asset id) and a hash of their content. */
export interface ParamAssets { assets: string[]; h: string }

/**
 * For each clip and Over transition of video.json whose params name assets (a string value that is an id of the
 * library, such as `{ "footage": "teto-dance" }`): those ids with their parts and a hash of their content. A clip's
 * memo key and its render segments take the hash, and its ctx.asset gives those ids as well as the ones its code
 * names. A missing file goes into the hash as missing: the scene fails when it asks for it.
 */
export function clipParamAssets(dir: string, video: { clips?: { id?: string; params?: unknown }[]; transitions?: { id?: string; params?: unknown }[] }): Record<string, ParamAssets> {
  const lib = libraryHasher(dir);
  const out: Record<string, ParamAssets> = {};
  for (const c of [...(video.clips ?? []), ...(video.transitions ?? [])]) {
    if (!c.id || c.params === undefined) continue;
    const named = [...new Set(jsonStrings(c.params).filter((s) => lib.ids.has(s)))];
    if (!named.length) continue;
    const assets = lib.withParts(named);
    const h = createHash('sha256');
    try {
      for (const id of assets) h.update(lib.line(id));
    } catch (e) {
      h.update(`missing ${(e as Error).message}`);
    }
    out[c.id] = { assets, h: h.digest('hex').slice(0, 16) };
  }
  return out;
}

/** A segment of a render: the frames [f0, f1) of a clip. */
export interface SegmentRef {
  clip: string;
  f0: number;
  f1: number;
}

const clipKey = (c: ResolvedClip) => ({ id: c.id, scene: c.scene ?? null, start: c.start, end: c.end, params: c.params ?? null, samples: c.samples ?? null, xfade: c.xfade ?? 0, brief: c.brief ?? null });
const transitionKey = (t: ResolvedTransition) => ({ id: t.id, scene: t.scene, at: t.at, start: t.start, end: t.end, params: t.params ?? null, samples: t.samples ?? null });

/**
 * The signature of each segment: a hash of what its frames depend on. That is the settings of the edit (fps, size,
 * overlay, post), the song data, the clips and the Over transitions on screen in the segment (with a margin of the
 * longest crossfade), and the versions (sceneVersions) of their scenes and of the overlay scene. Null is unknown: a
 * scene of the segment has no version (its file or an import of it is missing).
 */
export function segmentSignatures(dir: string, video: ResolvedVideo, song: SongData, segments: SegmentRef[]): (string | null)[] {
  const inputs = inputsHash({ fps: video.fps, size: video.size, overlay: video.overlay ?? null, post: video.post ?? null, timing: song.timing, lyrics: song.lyrics ?? null, lyricMap: song.lyricMap?.doc ?? null });
  const versions = existsSync(path.join(dir, 'video/scenes')) ? sceneVersions(dir, inputs) : {};
  const version = (scene: string | undefined): string | null => (scene === undefined ? 'card' : versions[scene]?.v ?? null);
  const params = clipParamAssets(dir, video);
  const withAssets = <T extends { id: string }>(key: (x: T) => object) => (x: T) => ({ ...key(x), assets: params[x.id]?.h ?? null });
  const margin = Math.max(0, ...video.clips.map((c) => c.xfade ?? 0));
  return segments.map((s) => {
    const t0 = s.f0 / video.fps, t1 = s.f1 / video.fps;
    const near = (a: number, b: number) => a < t1 + margin && b > t0 - margin;
    const clips = video.clips.filter((c) => c.id === s.clip || near(c.start, c.end));
    const over = video.transitions.filter((t) => t.end > t0 && t.start < t1);
    const scenes = [...clips.map((c) => version(c.scene)), ...over.map((t) => version(t.scene)), ...(video.overlay ? [version(video.overlay)] : [])];
    if (scenes.includes(null)) return null;
    return createHash('sha256').update(inputs).update(JSON.stringify({ s, clips: clips.map(withAssets(clipKey)), over: over.map(withAssets(transitionKey)), scenes })).digest('hex').slice(0, 32);
  });
}
