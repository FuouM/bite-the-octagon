// video/library.json: the asset registry of a project. Every file of video/assets/ that a scene, the engine or the
// player reads has a line here with a stable id (SceneCtx.asset), its kind, its SHA-256 and where it came from. A set
// is one asset for a folder of files of one family. The files stay in video/assets/: flat files are release assets
// (`pve assets pack`), folders stay in git. One asset per line, so a change is one line in a diff. No file access
// here: libfiles.ts reads, hashes and scans.
import type { AssetKind, MediaInfo } from '@pve/engine/assets';

export type { AssetKind, MediaInfo };

export const LIBRARY_FILE = 'video/library.json';
export const ASSET_KINDS: readonly AssetKind[] = ['footage', 'image', 'audio', 'font', 'model', 'data', 'text', 'code', 'set'];

/** A folder of the Library pane: an asset stores only the id, so moving a bin changes one line. */
export interface Bin { id: string; path: string }
/** A saved search (`kind:footage tag:dance -flag:reject`). */
export interface SmartCollection { id: string; name: string; query: string }

export type AssetUse = 'commercial-ok' | 'non-commercial' | 'unknown';

export interface Rights {
  use: AssetUse;
  source?: string;
  author?: string;
  licence?: string;
  /** Shows real people. */
  people?: boolean;
  /** Never a release asset: `pve assets pack` refuses it (the release of the repository is public). */
  private?: boolean;
}

/** How a derived asset was made, so that it can go stale and be made again. */
export interface Provenance {
  /** Asset ids of the sources. */
  from: string[];
  /** SHA-256 of each source when the asset was made. */
  sourceSha: Record<string, string>;
  tool: string;
  version: string;
  /** The exact command. */
  command: string[];
  params: Record<string, unknown>;
  /** `use`: what the model's licence allows, read by a person (a licence that is no SPDX id, such as the SAM
   *  License, says nothing to `licenceUse`). Without it the licence id decides. */
  models?: { id: string; sha256: string; licence: string; use?: AssetUse }[];
  made: string;
}

export interface Asset {
  /** Stable id, unique in the project: lower-case ASCII letters, digits and dashes. */
  id: string;
  kind: AssetKind;
  /** Path under video/assets/ with `/`: the file, or the folder of a set. */
  file: string;
  /** SHA-256 of the file. Of a set: of the lines `<path in the folder> <SHA-256>` of its files, sorted. */
  sha256: string;
  /** Bytes (of all files of a set). */
  size: number;
  /** Display name, free to change. */
  name?: string;
  /** File name at import, no folders. */
  original?: string;
  /** Bin id. */
  bin?: string;
  tags?: string[];
  rating?: 0 | 1 | 2 | 3 | 4 | 5;
  flag?: 'pick' | 'reject';
  notes?: string;
  media?: MediaInfo;
  rights?: Rights;
  derived?: Provenance;
  /**
   * Asset id of the asset that reads this one by its file (a channel binary of a track header). A part is used when
   * that asset is used, and a scene version that hashes the asset hashes its parts too.
   */
  partOf?: string;
  /**
   * The file lives outside the repository. `file` is then a name only (`<id>.<ext>`), no file under video/assets/: the
   * path on this machine is in out/cache/links.json (@pve/core/links). A set is never linked.
   */
  linked?: true;
  /** ISO date. */
  added: string;
}

export interface Library {
  v: 1;
  bins: Bin[];
  smart: SmartCollection[];
  assets: Asset[];
}

export interface LibraryProblem { at: string; message: string }

export const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The files that the engine and the page read by their place, for every scene: they need no id in a scene. */
export const ENGINE_FILES = ['palette.json', 'fonts'] as const;

const KIND_BY_EXT: Record<string, AssetKind> = {
  mp4: 'footage', mov: 'footage', webm: 'footage', mkv: 'footage', m4v: 'footage', avi: 'footage',
  png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', avif: 'image', gif: 'image', svg: 'image', bmp: 'image',
  wav: 'audio', flac: 'audio', mp3: 'audio', ogg: 'audio', opus: 'audio', m4a: 'audio', aac: 'audio',
  ttf: 'font', otf: 'font', woff: 'font', woff2: 'font',
  glb: 'model', gltf: 'model', obj: 'model', fbx: 'model',
  json: 'data', mid: 'data', midi: 'data', csv: 'data', bin: 'data', f32: 'data', f64: 'data', u8: 'data',
  txt: 'text', md: 'text',
  wasm: 'code', js: 'code',
};

/** The kind of a file by its extension. */
export function kindOf(file: string): AssetKind {
  const ext = file.slice(file.lastIndexOf('.') + 1).toLowerCase();
  return KIND_BY_EXT[ext] ?? 'data';
}

/** An id from a file name: `NotoSerifJP-wght.ttf` -> `noto-serif-jp-wght`. */
export function idFromName(file: string): string {
  const base = file.slice(file.lastIndexOf('/') + 1);
  const stem = base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base;
  const id = stem
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return id || 'asset';
}

/** `id`, or `id-2`, `id-3`... the first that `taken` does not have. */
export function freeId(id: string, taken: ReadonlySet<string>): string {
  if (!taken.has(id)) return id;
  let n = 2;
  while (taken.has(`${id}-${n}`)) n++;
  return `${id}-${n}`;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Checks the shape of a parsed library.json. The library is usable when no problem is returned. */
export function validateLibrary(doc: unknown): { library?: Library; problems: LibraryProblem[] } {
  const problems: LibraryProblem[] = [];
  const bad = (at: string, message: string) => problems.push({ at, message });
  if (!isRecord(doc) || doc.v !== 1 || !Array.isArray(doc.assets) || !Array.isArray(doc.bins) || !Array.isArray(doc.smart)) {
    bad('', 'must be { "v": 1, "bins": [], "smart": [], "assets": [] }');
    return { problems };
  }
  const bins = new Set<string>();
  doc.bins.forEach((b, i) => {
    if (!isRecord(b) || typeof b.id !== 'string' || typeof b.path !== 'string' || !b.path) bad(`bins[${i}]`, 'must be { id, path }');
    else if (bins.has(b.id)) bad(`bins[${i}].id`, `duplicate bin id '${b.id}'`);
    else bins.add(b.id);
  });
  doc.smart.forEach((s, i) => {
    if (!isRecord(s) || typeof s.id !== 'string' || typeof s.name !== 'string' || typeof s.query !== 'string') bad(`smart[${i}]`, 'must be { id, name, query }');
  });
  const ids = new Set<string>(), files = new Set<string>();
  doc.assets.forEach((a, i) => {
    const at = `assets[${i}]`;
    if (!isRecord(a)) return bad(at, 'must be an object');
    if (typeof a.id !== 'string' || !ID_RE.test(a.id)) bad(`${at}.id`, 'must be lower-case ASCII letters, digits and single dashes');
    else if (ids.has(a.id)) bad(`${at}.id`, `duplicate id '${a.id}'`);
    else ids.add(a.id);
    if (typeof a.kind !== 'string' || !(ASSET_KINDS as readonly string[]).includes(a.kind)) bad(`${at}.kind`, `must be one of ${ASSET_KINDS.join(', ')}`);
    if (typeof a.file !== 'string' || !a.file || a.file.startsWith('/') || a.file.includes('\\') || a.file.split('/').includes('..')) {
      bad(`${at}.file`, 'must be a path under video/assets/ with / and no ..');
    } else if (files.has(a.file)) bad(`${at}.file`, `two assets name the file '${a.file}'`);
    else files.add(a.file);
    if (typeof a.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(a.sha256)) bad(`${at}.sha256`, 'must be a SHA-256 in hex');
    if (typeof a.size !== 'number' || !Number.isInteger(a.size) || a.size < 0) bad(`${at}.size`, 'must be a whole number of bytes');
    if (typeof a.added !== 'string') bad(`${at}.added`, 'must be an ISO date');
    if (a.bin !== undefined && (typeof a.bin !== 'string' || !bins.has(a.bin))) bad(`${at}.bin`, 'names no bin of `bins`');
    if (a.tags !== undefined && (!Array.isArray(a.tags) || a.tags.some((t) => typeof t !== 'string'))) bad(`${at}.tags`, 'must be a list of strings');
    if (a.rating !== undefined && (typeof a.rating !== 'number' || !Number.isInteger(a.rating) || a.rating < 0 || a.rating > 5)) bad(`${at}.rating`, 'must be 0 to 5');
    if (a.flag !== undefined && a.flag !== 'pick' && a.flag !== 'reject') bad(`${at}.flag`, 'must be pick or reject');
    if (a.rights !== undefined && (!isRecord(a.rights) || !['commercial-ok', 'non-commercial', 'unknown'].includes(a.rights.use as string))) {
      bad(`${at}.rights.use`, 'must be commercial-ok, non-commercial or unknown');
    }
    if (a.derived !== undefined && (!isRecord(a.derived) || !Array.isArray(a.derived.from) || !isRecord(a.derived.sourceSha))) {
      bad(`${at}.derived`, 'must have from (ids) and sourceSha (id -> SHA-256)');
    }
    if (a.linked !== undefined && (a.linked !== true || a.kind === 'set')) bad(`${at}.linked`, 'must be true, and a set is never linked');
  });
  doc.assets.forEach((a, i) => {
    if (!isRecord(a) || a.partOf === undefined) return;
    if (typeof a.partOf !== 'string' || !ids.has(a.partOf) || a.partOf === a.id) bad(`assets[${i}].partOf`, 'names no other asset of the library');
  });
  // a file inside the folder of a set is part of the set, not an asset of its own
  for (const a of doc.assets as Asset[]) {
    if (a.kind !== 'set' || typeof a.file !== 'string') continue;
    for (const b of doc.assets as Asset[]) {
      if (b !== a && typeof b.file === 'string' && b.file.startsWith(`${a.file}/`)) bad(`assets[${doc.assets.indexOf(b)}].file`, `'${b.file}' is inside the set '${a.id}'`);
    }
  }
  return problems.length ? { problems } : { library: doc as unknown as Library, problems };
}

/** The text of library.json: one bin, search and asset per line. */
export function formatLibrary(lib: Library): string {
  const list = (items: unknown[]) => (items.length ? `[\n${items.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]` : '[]');
  const assets = [...lib.assets].sort((a, b) => a.id.localeCompare(b.id));
  return `{\n  "v": 1,\n  "bins": ${list(lib.bins)},\n  "smart": ${list(lib.smart)},\n  "assets": ${list(assets)}\n}\n`;
}

export const emptyLibrary = (): Library => ({ v: 1, bins: [], smart: [], assets: [] });

/**
 * How restrictive a use is. `unknown` is the most restrictive: nothing is cleared, so a derived asset of an unknown
 * source cannot claim even non-commercial use. Then `non-commercial`, then `commercial-ok`.
 */
export const USE_RANK: Record<AssetUse, number> = { 'commercial-ok': 0, 'non-commercial': 1, unknown: 2 };

/** Licence ids (SPDX, lower case) that allow commercial use. */
const COMMERCIAL_LICENCES: Record<string, true> = {
  mit: true, 'apache-2.0': true, 'bsd-2-clause': true, 'bsd-3-clause': true, isc: true, 'cc0-1.0': true, 'cc-by-4.0': true,
  'cc-by-sa-4.0': true, unlicense: true, 'mpl-2.0': true, 'ofl-1.1': true, zlib: true, 'gpl-3.0': true, 'agpl-3.0': true, 'lgpl-3.0': true,
};

/** The use that a licence text allows: an `nc` part or "non-commercial" is non-commercial, a known open licence is commercial-ok, else unknown. */
export function licenceUse(licence: string): AssetUse {
  const l = licence.trim().toLowerCase();
  if (/(^|[^a-z])nc([^a-z]|$)|non-?commercial/.test(l)) return 'non-commercial';
  return Object.hasOwn(COMMERCIAL_LICENCES, l) ? 'commercial-ok' : 'unknown';
}

/**
 * The use that a derived asset may have at most: the most restrictive (USE_RANK) of the uses of its sources and of
 * the uses of its models (their `use`, else their licence). A source with no rights counts as unknown. Undefined for
 * an asset that is not derived.
 */
export function carriedUse(lib: Library, a: Asset): { use: AssetUse; by: string[] } | undefined {
  if (!a.derived) return undefined;
  const uses: [string, AssetUse][] = [
    ...a.derived.from.map((id): [string, AssetUse] => [id, lib.assets.find((x) => x.id === id)?.rights?.use ?? 'unknown']),
    ...(a.derived.models ?? []).map((m): [string, AssetUse] => [`model ${m.id}`, m.use ?? licenceUse(m.licence)]),
  ];
  if (!uses.length) return undefined;
  const top = Math.max(...uses.map(([, u]) => USE_RANK[u]));
  const use = (Object.keys(USE_RANK) as AssetUse[]).find((u) => USE_RANK[u] === top)!;
  return { use, by: uses.filter(([, u]) => u === use).map(([id]) => id) };
}

/** What a search can know beyond the library: the ids that something uses. */
export interface SearchContext { used?: ReadonlySet<string> }

const NUMERIC: Record<string, (a: Asset) => number | undefined> = {
  dur: (a) => a.media?.duration,
  w: (a) => a.media?.width,
  h: (a) => a.media?.height,
  fps: (a) => (a.media?.fps ? a.media.fps[0] / a.media.fps[1] : undefined),
  size: (a) => a.size,
  rating: (a) => a.rating ?? 0,
};

/** True when `v` passes `>10`, `>=1920`, `<5`, `60` (equal within 0.01). A trailing `s` is allowed (`dur:>10s`). */
function compare(v: number | undefined, cond: string): boolean {
  const m = /^(>=|<=|>|<|=)?(\d+(?:\.\d+)?)s?$/.exec(cond);
  if (!m || v === undefined) return false;
  const x = Number(m[2]);
  switch (m[1]) {
    case '>': return v > x;
    case '>=': return v >= x;
    case '<': return v < x;
    case '<=': return v <= x;
    default: return Math.abs(v - x) < 0.01;
  }
}

/**
 * The assets that match `query`. Plain words match the id, name, file, tags and notes. Filters: `kind:`, `tag:`,
 * `bin:` (the bin path or a folder above it), `flag:`, `use:ok|nc|unknown`, `private:yes|no`, `used:yes|no`,
 * `stale:yes` (a derived asset whose source changed: needs `ctx.sha`), and `dur:`, `w:`, `h:`, `fps:`, `size:`,
 * `rating:` with `>`, `>=`, `<`, `<=` or a value. A leading `-` excludes.
 */
export function searchAssets(lib: Library, query: string, ctx: SearchContext = {}): Asset[] {
  const binPath = new Map(lib.bins.map((b) => [b.id, b.path]));
  // each term becomes a test once, so the loop over the assets parses nothing (the pane searches on every key)
  const compile = (term: string): ((a: Asset) => boolean) => {
    const colon = term.indexOf(':');
    if (colon < 0) {
      const q = term.toLowerCase();
      const has = (s: string | undefined) => s !== undefined && s.toLowerCase().includes(q);
      return (a) => has(a.id) || has(a.name) || has(a.file) || has(a.notes) || (a.tags?.some(has) ?? false);
    }
    const key = term.slice(0, colon), val = term.slice(colon + 1);
    if (Object.hasOwn(NUMERIC, key)) {
      const get = NUMERIC[key]!;
      return (a) => compare(get(a), val);
    }
    switch (key) {
      case 'kind': return (a) => a.kind === val;
      case 'tag': return (a) => a.tags?.includes(val) ?? false;
      case 'bin': return (a) => {
        const p = a.bin ? binPath.get(a.bin) : undefined;
        return p !== undefined && (p === val || p.startsWith(`${val}/`));
      };
      case 'flag': return (a) => a.flag === val;
      case 'use': {
        const use = { ok: 'commercial-ok', nc: 'non-commercial' }[val] ?? val;
        return (a) => (a.rights?.use ?? 'unknown') === use;
      }
      case 'private': return (a) => (a.rights?.private === true) === (val === 'yes');
      case 'used': return (a) => ctx.used !== undefined && ctx.used.has(a.id) === (val === 'yes');
      default: throw new Error(`search: unknown filter '${key}:' (kind, tag, bin, flag, use, private, used, ${Object.keys(NUMERIC).join(', ')})`);
    }
  };
  const tests = query.trim().split(/\s+/).filter(Boolean).map((t) => {
    if (!t.startsWith('-') || t.length === 1) return compile(t);
    const inner = compile(t.slice(1));
    return (a: Asset) => !inner(a);
  });
  return lib.assets.filter((a) => tests.every((t) => t(a)));
}
