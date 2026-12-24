// pve assets adopt|add|list|find|info|usage|tag|set|mv|rm|refresh: the asset registry video/library.json (@pve/core/library).
// A scene asks for an asset by id (SceneCtx.asset). An asset is used where its whole id is a string literal in the code
// of video/ (a scene, a module it imports, player.ts) or a string value of the params of a clip in video.json.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  carriedUse, ENGINE_FILES, freeId, formatLibrary, ID_RE, idFromName, kindOf, LIBRARY_FILE, searchAssets, USE_RANK,
  type Asset, type AssetUse as AssetRightsUse, type Library, type MediaInfo,
} from '@pve/core/library';
import { assetPath, LINKS_FILE, readLinks, writeLinks } from '@pve/core/links';
import { REPO } from '@pve/core/projects';
import { codeTokens, SyntaxKind } from '@pve/core/tokens';
import { assetHash, closure, codeStrings, fileHash, readLibrary, setFiles } from '@pve/core/versions';
import { ASSETS_DIR } from './assets';
import { CliError, type Problem } from './out';
import type { ProjectRef } from './project';

/** Folders of video/assets/ that are no assets of the registry: the Flash movies have their own tools (pve swf). */
const NOT_ASSETS: Record<string, true> = { swf: true };
/** Code files of video/assets/ are modules that scenes import, not assets. */
const CODE_FILE = /\.[cm]?[jt]s$/;

const rel = (p: string) => p.replaceAll('\\', '/');

/** The library of the project, or a CliError that names the broken field. */
export function loadLibrary(ref: ProjectRef): Library {
  try {
    return readLibrary(ref.dir);
  } catch (e) {
    throw new CliError({ rule: 'library', file: LIBRARY_FILE, message: (e as Error).message, fix: 'fix the field by hand, then run pve check' });
  }
}

/** Writes library.json. A file with CRLF line ends (a Windows checkout) keeps them, so an unchanged library stays unchanged. */
export function saveLibrary(ref: ProjectRef, lib: Library): void {
  const file = path.join(ref.dir, LIBRARY_FILE);
  const text = formatLibrary(lib);
  const crlf = existsSync(file) && readFileSync(file, 'utf8').includes('\r\n');
  writeFileSync(file, crlf ? text.replaceAll('\n', '\r\n') : text);
}

function assetOf(lib: Library, id: string): Asset {
  const a = lib.assets.find((x) => x.id === id);
  if (!a) throw new CliError({ rule: 'library', file: LIBRARY_FILE, message: `no asset '${id}'`, fix: 'pve assets list' });
  return a;
}

/** Stream facts with ffprobe: duration, exact frame rate, size, codec, audio. Undefined for a file that is no media. */
export function probeMedia(file: string): MediaInfo | undefined {
  const p = Bun.spawnSync(['ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
  if (p.exitCode !== 0) return undefined;
  const j = JSON.parse(p.stdout.toString()) as {
    streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number; r_frame_rate?: string; avg_frame_rate?: string; sample_rate?: string; channels?: number; disposition?: { attached_pic?: number } }[];
    format?: { duration?: string };
  };
  const v = j.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const a = j.streams?.find((s) => s.codec_type === 'audio');
  const info: MediaInfo = {};
  const dur = Number(j.format?.duration);
  if (Number.isFinite(dur) && dur > 0) info.duration = Math.round(dur * 1000) / 1000;
  if (v) {
    if (v.width) info.width = v.width;
    if (v.height) info.height = v.height;
    if (v.codec_name) info.codec = v.codec_name;
    const frac = (s?: string) => (s && /^\d+\/\d+$/.test(s) && !s.endsWith('/0') ? (s.split('/').map(Number) as [number, number]) : undefined);
    const r = frac(v.r_frame_rate), avg = frac(v.avg_frame_rate);
    // a still image reports 25/1 with no duration: only a stream with a duration has a frame rate
    if (r && info.duration !== undefined) {
      info.fps = r;
      if (avg && Math.abs(avg[0] / avg[1] - r[0] / r[1]) > 0.01) info.vfr = true;
    }
  }
  if (a?.codec_name) info.audio = { codec: a.codec_name, rate: Number(a.sample_rate ?? 0), channels: a.channels ?? 0 };
  return Object.keys(info).length ? info : undefined;
}

const MEDIA_KINDS: Record<string, true> = { footage: true, audio: true, image: true };

/**
 * A new library entry for the file or set at `file` (path under video/assets/). `o.linked`: the absolute path of a
 * linked file, which is read instead. `o.sha`: the SHA-256 when the caller knows it.
 */
function entry(ref: ProjectRef, id: string, file: string, set: boolean, extra: Partial<Asset> = {}, o: { linked?: string; sha?: string } = {}): Asset {
  const abs = o.linked ?? path.join(ref.dir, ASSETS_DIR, file);
  const kind = set ? 'set' : kindOf(file);
  const size = set ? setFiles(ref.dir, file).reduce((n, f) => n + statSync(path.join(abs, f)).size, 0) : statSync(abs).size;
  const media = Object.hasOwn(MEDIA_KINDS, kind) ? probeMedia(abs) : undefined;
  const sha256 = o.sha ?? (o.linked ? fileHash(o.linked) : assetHash(ref.dir, file, set));
  return { id, kind, file, sha256, size, ...(media ? { media } : {}), added: new Date().toISOString().slice(0, 10), ...extra, ...(o.linked ? { linked: true as const } : {}) };
}

/** The largest file of a GitHub release: a bigger file can only be a linked asset. */
export const RELEASE_MAX_BYTES = 2 * 1024 ** 3;

/** The link of linked asset `a`, or a CliError that names relink. */
function linkOf(ref: ProjectRef, a: Asset): string {
  const p = assetPath(ref.dir, a);
  if (!p || !existsSync(p)) throw new CliError({ rule: 'asset-missing', message: `linked asset '${a.id}': ${p ? `no file ${p}` : `no path in ${LINKS_FILE}`}`, fix: `pve assets relink --search <folder> -p ${ref.id}` });
  return p;
}

/** Paths under video/assets/ that the registry does not cover: no asset, not inside a set, not an engine file or code. */
export function unregistered(ref: ProjectRef, lib: Library): string[] {
  const root = path.join(ref.dir, ASSETS_DIR);
  if (!existsSync(root)) return [];
  const files = new Set(lib.assets.filter((a) => a.kind !== 'set').map((a) => a.file));
  const sets = lib.assets.filter((a) => a.kind === 'set').map((a) => `${a.file}/`);
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel(path.relative(root, path.join(dir, e.name)));
      if ((ENGINE_FILES as readonly string[]).includes(r) || Object.hasOwn(NOT_ASSETS, r) || sets.includes(`${r}/`)) continue;
      if (e.isDirectory()) walk(path.join(dir, e.name));
      else if (!CODE_FILE.test(e.name) && !files.has(r) && !sets.some((s) => r.startsWith(s))) out.push(r);
    }
  };
  walk(root);
  return out;
}

/** Registers the files of video/assets/ that have no asset yet. `sets`: folders that become one set asset each. */
export function adoptAssets(ref: ProjectRef, sets: string[]): Asset[] {
  const lib = loadLibrary(ref);
  const taken = new Set(lib.assets.map((a) => a.id));
  const added: Asset[] = [];
  for (const folder of sets.map(rel)) {
    const abs = path.join(ref.dir, ASSETS_DIR, folder);
    if (!existsSync(abs) || !statSync(abs).isDirectory()) throw new CliError({ rule: 'library', message: `--set ${folder}: no folder ${ASSETS_DIR}/${folder}/` });
    if (lib.assets.some((a) => a.file === folder)) continue;
    const id = freeId(idFromName(folder), taken);
    taken.add(id);
    added.push(entry(ref, id, folder, true));
    lib.assets.push(added.at(-1)!);
  }
  for (const file of unregistered(ref, lib)) {
    const id = freeId(idFromName(file), taken);
    taken.add(id);
    added.push(entry(ref, id, file, false, { original: path.basename(file) }));
  }
  lib.assets.push(...added.filter((a) => a.kind !== 'set'));
  saveLibrary(ref, lib);
  return added;
}

/** Registers the folder `folder` of video/assets/ as the set `id`, or hashes it again when it is that set already. */
export function registerSet(ref: ProjectRef, folder: string, id: string): void {
  const lib = loadLibrary(ref);
  const known = lib.assets.find((a) => a.file === folder);
  if (known) {
    refreshAssets(ref, [known.id]);
    return;
  }
  if (lib.assets.some((a) => a.id === id)) throw new CliError({ rule: 'library', message: `the id '${id}' is an asset already: pass another name` });
  lib.assets.push(entry(ref, id, folder, true));
  saveLibrary(ref, lib);
}

/** The id of the bin with `binPath`, made when the library has none. */
function binId(lib: Library, binPath: string): string {
  const found = lib.bins.find((b) => b.path === binPath);
  if (found) return found.id;
  const b = { id: crypto.randomUUID(), path: binPath };
  lib.bins.push(b);
  return b.id;
}

export interface AddOptions {
  id?: string; bin?: string; tags?: string[]; private?: boolean; use?: AssetRightsUse;
  /** Register the files where they are (no copy): the path goes into out/cache/links.json. */
  link?: boolean;
}
export interface AddResult { added: Asset[]; duplicates: { path: string; id: string }[] }

/** Gives asset `a` the tags, bin and rights of an add. */
function markAsset(lib: Library, a: Asset, o: AddOptions): void {
  if (o.tags?.length) a.tags = [...new Set([...(a.tags ?? []), ...o.tags])];
  if (o.bin) a.bin = binId(lib, o.bin);
  if (o.private || o.use) a.rights = { ...(a.rights ?? { use: 'unknown' }), ...(o.use ? { use: o.use } : {}), ...(o.private ? { private: true } : {}) };
}

/**
 * Registers the file `tmp` (written and hashed by the caller: SHA-256 `sha`) that had the name `name`: moves it into
 * video/assets/ as `<id>.<ext>`. A file with the SHA-256 of an asset is not kept: that asset gets the tags and bin.
 */
export function importFile(ref: ProjectRef, tmp: string, name: string, sha: string, o: AddOptions = {}): { asset: Asset; duplicate: boolean } {
  const lib = loadLibrary(ref);
  const dup = lib.assets.find((a) => a.sha256 === sha && a.kind !== 'set');
  if (dup) {
    markAsset(lib, dup, o);
    saveLibrary(ref, lib);
    rmSync(tmp, { force: true });
    return { asset: dup, duplicate: true };
  }
  const base = path.basename(name);
  const ext = path.extname(base).toLowerCase().replace(/[^.a-z0-9]/g, '');
  const taken = new Set(lib.assets.map((a) => a.id));
  let id = freeId(idFromName(base), taken);
  // a file of the folder that is no asset keeps its name: the id moves on to the next free one
  while (existsSync(path.join(ref.dir, ASSETS_DIR, `${id}${ext}`))) {
    taken.add(id);
    id = freeId(idFromName(base), taken);
  }
  const file = `${id}${ext}`;
  mkdirSync(path.join(ref.dir, ASSETS_DIR), { recursive: true });
  renameSync(tmp, path.join(ref.dir, ASSETS_DIR, file));
  const a = entry(ref, id, file, false, { original: base }, { sha });
  markAsset(lib, a, o);
  lib.assets.push(a);
  saveLibrary(ref, lib);
  return { asset: a, duplicate: false };
}

/**
 * Copies files (or folders, as sets) into video/assets/ as `<id>.<ext>` and registers them. A file with the SHA-256 of an
 * asset is not copied again: that asset gets the tags and bin. `link`: files stay where they are (a folder cannot be
 * linked). A file over 2 GiB needs `link`, because a release asset cannot be that big.
 */
export function addAssets(ref: ProjectRef, paths: string[], o: AddOptions): AddResult {
  if (o.id !== undefined && paths.length !== 1) throw new CliError({ rule: 'library', message: '--id takes one path' });
  if (o.id !== undefined && !ID_RE.test(o.id)) throw new CliError({ rule: 'library', message: `--id ${o.id}: lower-case ASCII letters, digits and single dashes` });
  const lib = loadLibrary(ref);
  const taken = new Set(lib.assets.map((a) => a.id));
  const r: AddResult = { added: [], duplicates: [] };
  mkdirSync(path.join(ref.dir, ASSETS_DIR), { recursive: true });
  const links = o.link ? readLinks(ref.dir) : {};
  for (const src of paths.map((p) => path.resolve(p))) {
    if (!existsSync(src)) throw new CliError({ rule: 'library', message: `${src}: no such file or folder` });
    const st = statSync(src);
    const set = st.isDirectory();
    const name = path.basename(src);
    if (set && o.link) throw new CliError({ rule: 'library', message: `${src}: a folder cannot be linked`, fix: 'add the files of the folder with --link, or add the folder without --link' });
    if (!set && !o.link && st.size > RELEASE_MAX_BYTES) {
      throw new CliError({ rule: 'library', message: `${name} is ${(st.size / 1024 ** 3).toFixed(1)} GiB: a release asset can be 2 GiB at most`, fix: 'add it with --link (the file stays where it is)' });
    }
    if (!set) {
      const sha = fileHash(src);
      const dup = lib.assets.find((a) => a.sha256 === sha && a.kind !== 'set');
      if (dup) {
        markAsset(lib, dup, o);
        r.duplicates.push({ path: src, id: dup.id });
        continue;
      }
    }
    if (o.id !== undefined && taken.has(o.id)) throw new CliError({ rule: 'library', message: `--id ${o.id}: the library has that id` });
    const id = o.id ?? freeId(idFromName(name), taken);
    const ext = set ? '' : path.extname(name).toLowerCase();
    const file = `${id}${ext}`;
    const dest = path.join(ref.dir, ASSETS_DIR, file);
    if (existsSync(dest)) throw new CliError({ rule: 'library', message: `${ASSETS_DIR}/${file} exists and is no asset`, fix: 'pve assets adopt, or move the file away' });
    if (o.link) links[id] = src;
    else cpSync(src, dest, { recursive: set });
    taken.add(id);
    const a = entry(ref, id, file, set, { original: name }, o.link ? { linked: src } : {});
    markAsset(lib, a, o);
    lib.assets.push(a);
    r.added.push(a);
  }
  if (o.link) writeLinks(ref.dir, links);
  saveLibrary(ref, lib);
  return r;
}

export interface RelinkResult {
  /** Linked assets that got a new path. */
  relinked: { id: string; path: string }[];
  /** Linked assets whose file was found nowhere. */
  missing: string[];
}

/**
 * Finds the files of the linked assets whose path is missing below the folders `search`: a file of the same size,
 * then of the same SHA-256 (so a file of the same name and other content is never taken). Writes links.json.
 */
export function relinkAssets(ref: ProjectRef, search: string[]): RelinkResult {
  const lib = loadLibrary(ref);
  const links = readLinks(ref.dir);
  const lost = lib.assets.filter((a) => a.linked && !(Object.hasOwn(links, a.id) && existsSync(links[a.id]!)));
  const r: RelinkResult = { relinked: [], missing: [] };
  if (!lost.length) return r;
  const sizes = new Set(lost.map((a) => a.size));
  const bySize = new Map<number, string[]>();
  for (const root of search.map((s) => path.resolve(s))) {
    if (!existsSync(root) || !statSync(root).isDirectory()) throw new CliError({ rule: 'library', message: `--search ${root}: no such folder` });
    for (const e of readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (!e.isFile()) continue;
      const f = path.join(e.parentPath, e.name);
      const size = statSync(f).size;
      if (!sizes.has(size)) continue;
      const list = bySize.get(size) ?? [];
      list.push(f);
      bySize.set(size, list);
    }
  }
  for (const a of lost) {
    // the same name first: it is the likely one, and its hash is often the only one needed
    const want = a.original ?? path.basename(a.file);
    const candidates = [...(bySize.get(a.size) ?? [])].sort((x, y) => Number(path.basename(y) === want) - Number(path.basename(x) === want));
    const hit = candidates.find((f) => fileHash(f) === a.sha256);
    if (hit) {
      links[a.id] = hit;
      r.relinked.push({ id: a.id, path: hit });
    } else r.missing.push(a.id);
  }
  writeLinks(ref.dir, links);
  return r;
}

/** The SHA-256 of the content of asset `a` now: the file or set under video/assets/, or the linked file. */
function currentHash(ref: ProjectRef, a: Asset): string {
  return a.linked ? fileHash(linkOf(ref, a)) : assetHash(ref.dir, a.file, a.kind === 'set');
}

export interface DeriveOptions {
  from: string[];
  tool: string;
  version: string;
  command: string[];
  params?: Record<string, unknown>;
}

/** Records how asset `id` was made (Provenance): its sources with their SHA-256 now, the tool, the command, the date. */
export function deriveAsset(ref: ProjectRef, id: string, o: DeriveOptions): Asset {
  const lib = loadLibrary(ref);
  const a = assetOf(lib, id);
  if (!o.from.length) throw new CliError({ rule: 'library', message: 'derive needs --from <ids>' });
  if (o.from.includes(id)) throw new CliError({ rule: 'library', message: `'${id}' cannot be made from itself` });
  if (!o.command.length) throw new CliError({ rule: 'library', message: 'derive needs the command after --', fix: `pve assets derive ${id} --from <ids> --tool <name> --version <v> -- <command...>` });
  const sourceSha = Object.fromEntries(o.from.map((s) => [s, currentHash(ref, assetOf(lib, s))]));
  a.derived = { from: o.from, sourceSha, tool: o.tool, version: o.version, command: o.command, params: o.params ?? a.derived?.params ?? {}, ...(a.derived?.models ? { models: a.derived.models } : {}), made: new Date().toISOString() };
  saveLibrary(ref, lib);
  return a;
}

/**
 * Runs the stored command of derived asset `id` (in the repository root), then takes the new SHA-256, size and media
 * of the asset and the SHA-256 of its sources now. `onLine` gets each line that the command writes.
 */
export async function rebakeAsset(ref: ProjectRef, id: string, onLine: (line: string) => void = () => {}, cwd = REPO): Promise<Asset> {
  const a0 = assetOf(loadLibrary(ref), id);
  if (!a0.derived) throw new CliError({ rule: 'library', message: `'${id}' has no recipe`, fix: `pve assets derive ${id} --from <ids> --tool <name> --version <v> -- <command...>` });
  const proc = Bun.spawn(a0.derived.command, { cwd, stdout: 'pipe', stderr: 'pipe' });
  const pump = async (s: ReadableStream<Uint8Array>) => {
    let buf = '';
    const dec = new TextDecoder();
    for await (const chunk of s) {
      buf += dec.decode(chunk, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const l of lines) onLine(l);
    }
    if (buf) onLine(buf);
  };
  const [code] = await Promise.all([proc.exited, pump(proc.stdout), pump(proc.stderr)]);
  if (code !== 0) throw new CliError({ rule: 'library', message: `rebake ${id}: ${a0.derived.command.join(' ')} failed (exit ${code})` });
  // the command can have written the library itself: read it again
  const lib = loadLibrary(ref);
  const a = assetOf(lib, id);
  const fresh = entry(ref, a.id, a.file, a.kind === 'set', {}, a.linked ? { linked: linkOf(ref, a) } : {});
  a.sha256 = fresh.sha256;
  a.size = fresh.size;
  if (fresh.media) a.media = fresh.media;
  else delete a.media;
  const d = a.derived ?? a0.derived;
  a.derived = { ...d, sourceSha: Object.fromEntries(d.from.map((s) => [s, currentHash(ref, assetOf(lib, s))])), made: new Date().toISOString() };
  saveLibrary(ref, lib);
  return a;
}

/** Where an asset is used. */
export interface AssetUsage {
  /** Code strings with its id: file (relative to the project) and line. */
  refs: { file: string; line: number }[];
  /** Scene files whose code (the file and its imports) names it. */
  scenes: string[];
  /** Clips (and Over transitions, the overlay) that play those scenes or name it in their params. */
  clips: string[];
  /** The engine reads it for every scene (palette.json, fonts/). */
  engine?: boolean;
  /** The asset whose part this one is (Asset.partOf), when that asset is used. */
  via?: string;
}

export interface UsageReport {
  byId: Map<string, AssetUsage>;
  /** Strings given to `asset(...)`, `assetInfo(...)` or `asset:` that are no id of the library. */
  unknown: { file: string; line: number; id: string }[];
}

/** The .ts files of video/, without node_modules. */
function codeFiles(ref: ProjectRef): string[] {
  const root = path.join(ref.dir, 'video');
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.ts$/.test(e.name) && !e.parentPath.includes('node_modules'))
    .map((e) => path.join(e.parentPath, e.name))
    .sort();
}

/** The scene names that the edit plays per clip: clip id -> scene. */
function clipScenes(video: { clips?: { id?: string; scene?: string }[]; transitions?: { id?: string; scene?: string }[]; overlay?: string }): [string, string][] {
  const out: [string, string][] = [];
  for (const c of [...(video.clips ?? []), ...(video.transitions ?? [])]) if (c.id && c.scene) out.push([c.id, c.scene]);
  if (video.overlay) out.push(['overlay', video.overlay]);
  return out;
}

/** The string values of a JSON value, with their paths. */
function jsonStrings(v: unknown, at: string, out: { at: string; value: string }[] = []): { at: string; value: string }[] {
  if (typeof v === 'string') out.push({ at, value: v });
  else if (Array.isArray(v)) v.forEach((x, i) => jsonStrings(x, `${at}[${i}]`, out));
  else if (typeof v === 'object' && v !== null) for (const [k, x] of Object.entries(v)) jsonStrings(x, `${at}.${k}`, out);
  return out;
}

/** Params of clips and transitions in video.json that hold an asset id: clip id, JSON path, id. */
function paramRefs(video: { clips?: { id?: string; params?: unknown }[]; transitions?: { id?: string; params?: unknown }[] }, ids: ReadonlySet<string>) {
  const out: { clip: string; at: string; id: string }[] = [];
  for (const [list, key] of [[video.clips, 'clips'], [video.transitions, 'transitions']] as const) {
    (list ?? []).forEach((c, i) => {
      for (const s of jsonStrings(c.params, `${key}[${i}].params`)) if (ids.has(s.value) && c.id) out.push({ clip: c.id, at: s.at, id: s.value });
    });
  }
  return out;
}

function readVideo(ref: ProjectRef): Parameters<typeof clipScenes>[0] & Parameters<typeof paramRefs>[0] {
  const f = path.join(ref.dir, 'video/video.json');
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
}

/** Where each asset of the library is used, and the strings that ask for an id the library does not have. */
export function assetUsage(ref: ProjectRef, lib: Library): UsageReport {
  const ids = new Set(lib.assets.map((a) => a.id));
  const byId = new Map(lib.assets.map((a): [string, AssetUsage] => [a.id, { refs: [], scenes: [], clips: [] }]));
  const unknown: UsageReport['unknown'] = [];
  const named = new Map<string, Set<string>>(); // file -> ids
  for (const f of codeFiles(ref)) {
    const file = rel(path.relative(ref.dir, f));
    const here = new Set<string>();
    for (const s of codeStrings(f)) {
      if (!ids.has(s.text)) continue;
      byId.get(s.text)!.refs.push({ file, line: s.line });
      here.add(s.text);
    }
    named.set(f, here);
    // a string handed to asset(...) / assetInfo(...) / `asset:` must be an id
    const t = codeTokens(readFileSync(f, 'utf8'));
    t.forEach((tok, i) => {
      if (tok.kind !== SyntaxKind.Identifier || (tok.text !== 'asset' && tok.text !== 'assetInfo')) return;
      const next = t[i + 1]?.kind, arg = t[i + 2];
      if ((next !== SyntaxKind.OpenParenToken && next !== SyntaxKind.ColonToken) || !arg) return;
      if ((arg.kind === SyntaxKind.StringLiteral || arg.kind === SyntaxKind.NoSubstitutionTemplateLiteral) && !ids.has(arg.text)) unknown.push({ file, line: arg.line, id: arg.text });
    });
  }
  const scenesDir = path.join(ref.dir, 'video/scenes');
  const sceneIds = new Map<string, Set<string>>();
  for (const f of existsSync(scenesDir) ? readdirSync(scenesDir).filter((n) => n.endsWith('.ts')).sort() : []) {
    const scene = f.slice(0, -3);
    let deps: string[];
    try {
      deps = closure(path.join(scenesDir, f));
    } catch {
      continue;
    }
    const s = new Set<string>();
    for (const d of deps) for (const id of named.get(d) ?? []) s.add(id);
    sceneIds.set(scene, s);
    for (const id of s) byId.get(id)!.scenes.push(scene);
  }
  const video = readVideo(ref);
  for (const [clip, scene] of clipScenes(video)) {
    for (const id of sceneIds.get(scene) ?? []) byId.get(id)!.clips.push(clip);
  }
  for (const p of paramRefs(video, ids)) {
    const u = byId.get(p.id)!;
    if (!u.clips.includes(p.clip)) u.clips.push(p.clip);
    u.refs.push({ file: 'video/video.json', line: 0 });
  }
  for (const a of lib.assets) if ((ENGINE_FILES as readonly string[]).some((e) => a.file === e || a.file.startsWith(`${e}/`))) byId.get(a.id)!.engine = true;
  for (const a of lib.assets) {
    if (a.partOf === undefined) continue;
    const parent = byId.get(a.partOf);
    if (!isUsed(parent)) continue;
    const u = byId.get(a.id)!;
    u.via = a.partOf;
    u.scenes = [...new Set([...u.scenes, ...parent!.scenes])];
    u.clips = [...new Set([...u.clips, ...parent!.clips])];
  }
  return { byId, unknown };
}

/** True when something uses the asset: code or params name it, the engine reads it, or it is a part of a used asset. */
export const isUsed = (u: AssetUsage | undefined) => !!u && (u.refs.length > 0 || u.engine === true || u.via !== undefined);

/**
 * Renames asset `from` to `to`: the library entry, its file or folder when the name is the id, every string `from` in
 * the code of video/ and every params value `from` in video.json. Stops before any change when video.json holds the
 * string `"from"` in a place that is no params value.
 */
export function renameAsset(ref: ProjectRef, from: string, to: string): { code: string[]; params: number; file?: string } {
  if (!ID_RE.test(to)) throw new CliError({ rule: 'library', message: `'${to}': lower-case ASCII letters, digits and single dashes` });
  // (the asset cache is keyed by SHA-256, so a rename keeps it)
  const lib = loadLibrary(ref);
  const a = assetOf(lib, from);
  if (lib.assets.some((x) => x.id === to)) throw new CliError({ rule: 'library', message: `the library has the id '${to}'` });
  const videoFile = path.join(ref.dir, 'video/video.json');
  const videoText = existsSync(videoFile) ? readFileSync(videoFile, 'utf8') : '';
  const params = paramRefs(readVideo(ref), new Set([from]));
  const quoted = JSON.stringify(from);
  const inText = videoText.split(quoted).length - 1;
  if (inText !== params.length) {
    throw new CliError({ rule: 'library', file: 'video/video.json', message: `"${from}" is in video.json ${inText} times, ${params.length} of them as params values`, fix: 'rename the other strings by hand first' });
  }
  // the file: renamed when its name is the id
  const dir = path.posix.dirname(a.file), base = path.posix.basename(a.file);
  const ext = a.kind === 'set' ? '' : path.posix.extname(base);
  let file: string | undefined;
  if (base === `${from}${ext}`) {
    file = dir === '.' ? `${to}${ext}` : `${dir}/${to}${ext}`;
    if (!a.linked && existsSync(path.join(ref.dir, ASSETS_DIR, file))) throw new CliError({ rule: 'library', message: `${ASSETS_DIR}/${file} exists` });
  }
  const code: string[] = [];
  for (const f of codeFiles(ref)) {
    const hits = codeStrings(f).filter((s) => s.text === from);
    if (!hits.length) continue;
    let src = readFileSync(f, 'utf8');
    // from the end, so the offsets before stay right; the quotes stay
    for (const s of [...hits].reverse()) src = `${src.slice(0, s.start + 1)}${to}${src.slice(s.end - 1)}`;
    writeFileSync(f, src);
    code.push(rel(path.relative(ref.dir, f)));
  }
  if (params.length) writeFileSync(videoFile, videoText.split(quoted).join(JSON.stringify(to)));
  if (file) {
    // a linked file keeps its place: only its name in the library changes
    if (!a.linked) renameSync(path.join(ref.dir, ASSETS_DIR, a.file), path.join(ref.dir, ASSETS_DIR, file));
    a.file = file;
  }
  if (a.linked) {
    const links = readLinks(ref.dir);
    if (Object.hasOwn(links, from)) {
      links[to] = links[from]!;
      delete links[from];
      writeLinks(ref.dir, links);
    }
  }
  a.id = to;
  for (const x of lib.assets) {
    if (x.partOf === from) x.partOf = to;
    if (!x.derived?.from.includes(from)) continue;
    x.derived.from = x.derived.from.map((f) => (f === from ? to : f));
    x.derived.sourceSha[to] = x.derived.sourceSha[from]!;
    delete x.derived.sourceSha[from];
  }
  saveLibrary(ref, lib);
  return { code, params: params.length, ...(file ? { file } : {}) };
}

/**
 * Removes asset `id` from the library (`deleteFile`: and its file or folder). A used asset needs `force`. A linked
 * asset loses its link: its file outside the project is never deleted.
 */
export function removeAsset(ref: ProjectRef, id: string, o: { force?: boolean; deleteFile?: boolean }): Asset {
  const lib = loadLibrary(ref);
  const a = assetOf(lib, id);
  const u = assetUsage(ref, lib).byId.get(id);
  if (isUsed(u) && !o.force) {
    throw new CliError({ rule: 'library', message: `'${id}' is used: ${u!.refs.map((r) => (r.line ? `${r.file}:${r.line}` : r.file)).join(', ') || 'by the engine'}`, fix: 'remove the references first, or add --force' });
  }
  lib.assets = lib.assets.filter((x) => x !== a);
  // its parts stay as assets of their own
  for (const x of lib.assets) if (x.partOf === id) delete x.partOf;
  saveLibrary(ref, lib);
  if (a.linked) {
    const links = readLinks(ref.dir);
    if (Object.hasOwn(links, id)) {
      delete links[id];
      writeLinks(ref.dir, links);
    }
  } else if (o.deleteFile) rmSync(path.join(ref.dir, ASSETS_DIR, a.file), { recursive: true, force: true });
  return a;
}

/** Changes the tags of asset `id`: `+tag` or `tag` adds, `-tag` removes. */
export function tagAsset(ref: ProjectRef, id: string, changes: string[]): Asset {
  const lib = loadLibrary(ref);
  const a = assetOf(lib, id);
  const tags = new Set(a.tags ?? []);
  for (const c of changes) {
    if (c.startsWith('-')) tags.delete(c.slice(1));
    else tags.add(c.replace(/^\+/, ''));
  }
  if (tags.size) a.tags = [...tags].sort();
  else delete a.tags;
  saveLibrary(ref, lib);
  return a;
}

export interface SetFields {
  name?: string; notes?: string; bin?: string; rating?: number; flag?: 'pick' | 'reject' | 'none';
  use?: AssetRightsUse; private?: boolean; source?: string; author?: string; licence?: string; people?: boolean;
}

/** Sets the marks, bin and rights of asset `id`. An empty string removes a text field, `--flag none` the flag. */
export function setAsset(ref: ProjectRef, id: string, f: SetFields): Asset {
  const lib = loadLibrary(ref);
  const a = assetOf(lib, id);
  const text = (key: 'name' | 'notes', v: string | undefined) => {
    if (v === undefined) return;
    if (v) a[key] = v;
    else delete a[key];
  };
  text('name', f.name);
  text('notes', f.notes);
  if (f.bin !== undefined) {
    if (f.bin) a.bin = binId(lib, f.bin);
    else delete a.bin;
  }
  if (f.rating !== undefined) {
    if (!Number.isInteger(f.rating) || f.rating < 0 || f.rating > 5) throw new CliError({ rule: 'library', message: '--rating takes 0 to 5' });
    if (f.rating) a.rating = f.rating as Asset['rating'];
    else delete a.rating;
  }
  if (f.flag !== undefined) {
    if (f.flag === 'none') delete a.flag;
    else a.flag = f.flag;
  }
  const rights = { ...(a.rights ?? { use: 'unknown' as const }) };
  if (f.use) rights.use = f.use;
  for (const k of ['source', 'author', 'licence'] as const) {
    const v = f[k];
    if (v === undefined) continue;
    if (v) rights[k] = v;
    else delete rights[k];
  }
  for (const k of ['private', 'people'] as const) {
    const v = f[k];
    if (v === undefined) continue;
    if (v) rights[k] = true;
    else delete rights[k];
  }
  if (rights.use !== 'unknown' || Object.keys(rights).length > 1) a.rights = rights;
  else delete a.rights;
  saveLibrary(ref, lib);
  return a;
}

/** Hashes the files of the assets again (all, or `ids`) and probes their media. Returns the ids whose content changed. */
export function refreshAssets(ref: ProjectRef, ids: string[]): string[] {
  const lib = loadLibrary(ref);
  const list = ids.length ? ids.map((id) => assetOf(lib, id)) : lib.assets;
  const changed: string[] = [];
  for (const a of list) {
    if (!a.linked && !existsSync(path.join(ref.dir, ASSETS_DIR, a.file))) throw new CliError({ rule: 'asset-missing', message: `asset '${a.id}': no file ${ASSETS_DIR}/${a.file}` });
    const fresh = entry(ref, a.id, a.file, a.kind === 'set', {}, a.linked ? { linked: linkOf(ref, a) } : {});
    if (fresh.sha256 !== a.sha256) changed.push(a.id);
    a.sha256 = fresh.sha256;
    a.size = fresh.size;
    if (fresh.media) a.media = fresh.media;
    else delete a.media;
  }
  saveLibrary(ref, lib);
  return changed;
}

/**
 * The derived assets whose sources changed since they were made: id -> the source ids whose SHA-256 differs from the
 * recipe (a missing source counts as changed). A linked source counts with its SHA-256 in the library: hashing a file
 * of many GB is the job of refresh and relink.
 */
export function staleSources(ref: ProjectRef, lib: Library): Record<string, string[]> {
  const links = readLinks(ref.dir);
  const now = new Map<string, string | undefined>();
  const current = (id: string) => {
    if (!now.has(id)) {
      const a = lib.assets.find((x) => x.id === id);
      const p = a ? assetPath(ref.dir, a, links) : undefined;
      now.set(id, !a || !p || !existsSync(p) ? undefined : a.linked ? a.sha256 : assetHash(ref.dir, a.file, a.kind === 'set'));
    }
    return now.get(id);
  };
  const out: Record<string, string[]> = {};
  for (const a of lib.assets) {
    const stale = a.derived?.from.filter((s) => current(s) !== a.derived!.sourceSha[s]) ?? [];
    if (stale.length) out[a.id] = stale;
  }
  return out;
}

/** The finds of `pve check` for the library: broken file, missing or changed files, unknown ids, unregistered files, stale derived assets. */
export function libraryProblems(ref: ProjectRef): { problems: Problem[]; summary?: { assets: number; used: number; unused: string[] } } {
  if (!existsSync(path.join(ref.dir, LIBRARY_FILE))) {
    const loose = unregistered(ref, { v: 1, bins: [], smart: [], assets: [] });
    return {
      problems: loose.length
        ? [{ severity: 'warning', rule: 'asset-unregistered', file: ASSETS_DIR, message: `${loose.length} file${loose.length === 1 ? '' : 's'} and no ${LIBRARY_FILE}: scenes cannot ask for them by id`, fix: `pve assets adopt -p ${ref.id}` }]
        : [],
    };
  }
  let lib: Library;
  try {
    lib = loadLibrary(ref);
  } catch (e) {
    return { problems: [{ severity: 'error', ...(e as CliError).problem }] };
  }
  const problems: Problem[] = [];
  const at = (i: number) => `assets[${i}]`;
  const links = readLinks(ref.dir);
  lib.assets.forEach((a, i) => {
    if (a.linked) {
      // a linked file can be many GB: check takes its size, refresh and relink take its SHA-256
      const p = assetPath(ref.dir, a, links);
      if (!p || !existsSync(p)) {
        problems.push({ severity: 'error', rule: 'asset-missing', file: LINKS_FILE, at: at(i), message: `linked asset '${a.id}' (${a.original ?? a.file}): ${p ? `no file ${p}` : 'no path on this machine'}`, fix: `pve assets relink --search <folder> -p ${ref.id}` });
        return;
      }
      if (statSync(p).size !== a.size) {
        problems.push({ severity: 'error', rule: 'asset-changed', file: LIBRARY_FILE, at: at(i), message: `linked asset '${a.id}': ${p} has another size than in the library`, fix: `pve assets refresh ${a.id} -p ${ref.id} when the change is meant, else pve assets relink` });
      }
      return;
    }
    if (!existsSync(path.join(ref.dir, ASSETS_DIR, a.file))) {
      problems.push({ severity: 'error', rule: 'asset-missing', file: LIBRARY_FILE, at: at(i), message: `asset '${a.id}': no file ${ASSETS_DIR}/${a.file}`, fix: 'pve assets fetch, or put the file back, or pve assets rm' });
      return;
    }
    const sha = assetHash(ref.dir, a.file, a.kind === 'set');
    if (sha !== a.sha256) {
      problems.push({ severity: 'error', rule: 'asset-changed', file: LIBRARY_FILE, at: at(i), message: `asset '${a.id}': ${ASSETS_DIR}/${a.file} differs from its SHA-256 in the library`, fix: `pve assets refresh ${a.id} -p ${ref.id} when the change is meant` });
    }
  });
  const staleBy = staleSources(ref, lib);
  lib.assets.forEach((a, i) => {
    if (!a.derived) return;
    const stale = staleBy[a.id] ?? [];
    if (stale.length) problems.push({ severity: 'warning', rule: 'asset-stale', file: LIBRARY_FILE, at: at(i), message: `asset '${a.id}' was made from ${stale.join(', ')}, which changed since`, fix: `pve assets rebake ${a.id} -p ${ref.id}` });
    const carried = carriedUse(lib, a);
    const use = a.rights?.use ?? 'unknown';
    if (carried && USE_RANK[use] < USE_RANK[carried.use]) {
      problems.push({ severity: 'warning', rule: 'asset-licence', file: LIBRARY_FILE, at: at(i), message: `derived asset '${a.id}' has use ${use}, but ${carried.by.join(', ')} allow${carried.by.length === 1 ? 's' : ''} only ${carried.use}`, fix: `pve assets set ${a.id} --use ${carried.use} -p ${ref.id}` });
    }
  });
  const usage = assetUsage(ref, lib);
  for (const u of usage.unknown) {
    problems.push({ severity: 'error', rule: 'asset-unknown', file: u.file, at: `line ${u.line}`, message: `asks for asset '${u.id}', which ${LIBRARY_FILE} does not have`, fix: `pve assets list -p ${ref.id}, or pve assets add` });
  }
  const loose = unregistered(ref, lib);
  if (loose.length) {
    problems.push({ severity: 'warning', rule: 'asset-unregistered', file: ASSETS_DIR, message: `${loose.length} file${loose.length === 1 ? ' has' : 's have'} no asset: ${loose.slice(0, 5).join(', ')}${loose.length > 5 ? ', ...' : ''}`, fix: `pve assets adopt -p ${ref.id}` });
  }
  const unused = lib.assets.filter((a) => !isUsed(usage.byId.get(a.id))).map((a) => a.id);
  return { problems, summary: { assets: lib.assets.length, used: lib.assets.length - unused.length, unused } };
}

/** The assets that match a search (`searchAssets`), with `used:` from the usage scan. */
export function findAssets(ref: ProjectRef, query: string): { lib: Library; usage: UsageReport; hits: Asset[] } {
  const lib = loadLibrary(ref);
  const usage = assetUsage(ref, lib);
  const used = new Set([...usage.byId].filter(([, u]) => isUsed(u)).map(([id]) => id));
  try {
    return { lib, usage, hits: searchAssets(lib, query, { used }) };
  } catch (e) {
    throw new CliError({ rule: 'library', message: (e as Error).message });
  }
}
