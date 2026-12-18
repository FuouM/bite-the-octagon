// `/api/project/<id>/assets[/...]` (no id: PVE_PROJECT): the Library pane of the studio (src/ui/library.ts) on the asset
// registry video/library.json. The routes call the functions of `pve assets` (packages/cli/src/library.ts).
//   GET                          the state: library, usage per asset, files with no asset, assets with no file, rev
//   PATCH item/<asset>           `{ rev, set?: SetFields, tags?: ['+a', '-b'] }`: marks, bin, display name, rights
//   POST  item/<asset>/remove    `{ rev, force? }`: removes the asset from the library (the file stays)
//   POST  smart                  `{ rev, name, query }`: saves a search
//   DELETE smart/<smart>?rev=    removes a saved search
//   POST  bins                   `{ rev, path }`: makes an empty bin
//   POST  import?name=&rev=[&bin=][&tags=a,b]   the body is the file: see importUpload. A new asset gets its cache job
//                                (probe and poster: AssetsApiDeps.onImported).
// `rev` is the SHA-256 of the library.json text that the client read. A write is refused with 409 when the file
// changed since (an agent can edit it at any time). Every write answers the new state. The cache files of
// `assets/cache/...` belong to api-assetcache.ts.
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import { LIBRARY_FILE, searchAssets, emptyLibrary, type Library } from '@pve/core/library';
import { assetPath, readLinks } from '@pve/core/links';
import type { AssetMap } from '@pve/engine/assets';
import { projectDir } from '@pve/core/projects';
import { assetCacheDir, cacheItems, readRecipe, RECIPES } from '../../packages/cli/src/assetcache';
import { intraCurrent } from '../../packages/cli/src/intra';
import { assetUsage, importFile, loadLibrary, removeAsset, saveLibrary, setAsset, staleSources, tagAsset, unregistered, type AssetUsage, type SetFields } from '../../packages/cli/src/library';
import type { ProjectRef } from '../../packages/cli/src/project';
import { errorText, json, readBody, routeProject, type ApiHandler } from './api';
import { linkedUrl } from './api-assetjobs';
import { pageLibrary, type InputUrls } from './inputs';

/** The URL of `file` of the cache folder of the asset with SHA-256 `sha` (api-assetcache.ts). */
export const cacheUrl = (id: string, sha: string, file: string) => `/api/project/${encodeURIComponent(id)}/assets/cache/${sha}/${file}`;

/** The URLs of pageLibrary for project `id` on this server: linked files and cache files. */
export const pageUrls = (id: string): Pick<InputUrls, 'linked' | 'cache'> => ({
  linked: (asset) => linkedUrl(id, asset),
  cache: (sha, file) => cacheUrl(id, sha, file),
});

const ASSETS_ROUTE = /^\/api\/project(?:\/([^/?#]*))?\/assets(?:\/([^?#]*))?(?:\?([^#]*))?(?:#.*)?$/;
/** A release asset of GitHub is at most 2 GiB. */
export const IMPORT_LIMIT = 2 * 1024 ** 3;

/** The answer of every route: what the pane shows. */
export interface LibraryState {
  /** SHA-256 of the library.json text ('' text when the project has none). */
  rev: string;
  library: Library;
  usage: Record<string, AssetUsage>;
  /** Paths under video/assets/ with no asset. */
  unregistered: string[];
  /** Ids whose file or folder is not there (a linked asset: no path on this machine, or no file at it). */
  missing: string[];
  /** Linked asset id -> its path on this machine (out/cache/links.json, never in git). */
  links: Record<string, string>;
  /** Derived asset id -> its sources that changed since it was made (the rule asset-stale of pve check). */
  stale: Record<string, string[]>;
  /** Asset id -> the URLs of its current poster.webp and strip.webp (the recipe version in the query). */
  previews: Record<string, { poster?: string; strip?: string }>;
  /** Footage ids with a current intra pack. */
  intra: string[];
}

/** SHA-256 of the text of library.json (of '' when there is none). */
export function libraryRev(dir: string): string {
  const file = path.join(dir, LIBRARY_FILE);
  return createHash('sha256').update(existsSync(file) ? readFileSync(file) : '').digest('hex');
}

function libraryState(ref: ProjectRef): LibraryState {
  const rev = libraryRev(ref.dir);
  const library = loadLibrary(ref);
  const links = readLinks(ref.dir);
  const missing: string[] = [], linked: Record<string, string> = {}, previews: LibraryState['previews'] = {}, intra: string[] = [];
  for (const a of library.assets) {
    const p = assetPath(ref.dir, a, links);
    if (!p || !existsSync(p)) missing.push(a.id);
    else if (a.linked) linked[a.id] = p;
    const items = cacheItems(a);
    if (items.includes('poster.webp') || items.includes('strip.webp')) {
      const dir = assetCacheDir(ref, a.sha256);
      const recipe = readRecipe(dir);
      const v: { poster?: string; strip?: string } = {};
      for (const [key, file] of [['poster', 'poster.webp'], ['strip', 'strip.webp']] as const) {
        if (recipe[file] === RECIPES[file] && existsSync(path.join(dir, file))) v[key] = `${cacheUrl(ref.id, a.sha256, file)}?v=${RECIPES[file]}`;
      }
      if (v.poster || v.strip) previews[a.id] = v;
    }
    if (a.kind === 'footage' && intraCurrent(ref.dir, a.sha256)) intra.push(a.id);
  }
  return {
    rev,
    library,
    usage: Object.fromEntries(assetUsage(ref, library).byId),
    unregistered: unregistered(ref, library),
    missing,
    links: linked,
    stale: staleSources(ref, library),
    previews,
    intra,
  };
}

type Reply = { status: number; body: unknown };

const conflict = (rev: string): Reply => ({ status: 409, body: { error: `${LIBRARY_FILE} changed since the pane read it: the pane reads it again`, rev } });

/**
 * Runs `write` only when library.json still has the text with SHA-256 `rev`, else answers 409. Every write of the routes
 * goes through here. The answer is the new state plus what `write` returns.
 */
export function guardedWrite(ref: ProjectRef, rev: unknown, write: () => Record<string, unknown> | void): Reply {
  const now = libraryRev(ref.dir);
  if (rev !== now) return conflict(now);
  try {
    const extra = write() ?? {};
    return { status: 200, body: { ...libraryState(ref), ...extra } };
  } catch (e) {
    return { status: 400, body: { error: errorText(e) } };
  }
}

interface Imported { id: string; duplicate: boolean }

/**
 * The body of `req` into a file of out/cache/import/, hashed while it is written, then registered (importFile): moved to
 * video/assets/<id>.<ext>. A file with the SHA-256 of an asset is not kept: that asset gets the tags and bin, and the
 * answer has `duplicate: true`.
 */
async function importUpload(ref: ProjectRef, req: IncomingMessage, q: URLSearchParams): Promise<Reply & { imported?: Imported }> {
  const name = q.get('name') ?? '';
  if (!name) return { status: 400, body: { error: 'import needs ?name=<file name>' } };
  // (a refusal before the body: the client does not send a large file in vain)
  const before = libraryRev(ref.dir);
  if (q.get('rev') !== before) {
    req.resume();
    return conflict(before);
  }
  const dir = path.join(ref.dir, 'out/cache/import');
  mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `${randomUUID()}.part`);
  const hash = createHash('sha256');
  const out = createWriteStream(tmp);
  let size = 0;
  try {
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > IMPORT_LIMIT) {
        out.destroy();
        rmSync(tmp, { force: true });
        return { status: 413, body: { error: `${name} is over 2 GiB: it cannot be a release asset (link it with the CLI)` } };
      }
      hash.update(chunk);
      if (!out.write(chunk)) await once(out, 'drain');
    }
    out.end();
    await once(out, 'close');
  } catch (e) {
    out.destroy();
    rmSync(tmp, { force: true });
    return { status: 500, body: { error: errorText(e) } };
  }
  const sha = hash.digest('hex');
  const tags = (q.get('tags') ?? '').split(',').map((t) => t.trim()).filter(Boolean);
  const bin = q.get('bin') ?? '';
  let imported: Imported | undefined;
  const reply = guardedWrite(ref, q.get('rev'), () => {
    const r = importFile(ref, tmp, name, sha, { ...(bin ? { bin } : {}), ...(tags.length ? { tags } : {}) });
    imported = { id: r.asset.id, duplicate: r.duplicate };
    return { imported };
  });
  rmSync(tmp, { force: true });
  return { ...reply, ...(imported ? { imported } : {}) };
}

async function jsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const v: unknown = JSON.parse((await readBody(req)) || '{}');
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('the body must be a JSON object');
  return v as Record<string, unknown>;
}

const SET_KEYS: Record<string, true> = { name: true, notes: true, bin: true, rating: true, flag: true, use: true, private: true, source: true, author: true, licence: true, people: true };

export interface AssetsApiDeps {
  /** The folder of project `id` (default projectDir). */
  dirOf?: (id: string) => string;
  /** After an import made a new asset: start its cache job (probe and poster), as `pve assets add` does. */
  onImported?: (project: string, asset: string) => void;
}

/** Sub-routes of assets/ that other handlers answer (api-assetcache.ts, api-assetjobs.ts). */
const OTHER_ROUTES: Record<string, true> = { cache: true, jobs: true, linked: true };

/** The route handler of the Library pane. */
export function assetsApi(deps: AssetsApiDeps = {}): ApiHandler {
  const dirOf = deps.dirOf ?? projectDir;
  return async (req, res, url) => {
    const m = ASSETS_ROUTE.exec(url);
    if (!m) return false;
    const sub = m[2] ?? '';
    if (Object.hasOwn(OTHER_ROUTES, sub.split('/')[0]!)) return false;
    const id = routeProject(m[1]);
    if (!id) {
      json(res, { error: 'no project id' }, 400);
      return true;
    }
    const ref: ProjectRef = { id, dir: dirOf(id) };
    const q = new URLSearchParams(m[3] ?? '');
    const parts = sub.split('/').filter(Boolean).map(decodeURIComponent);
    const send = (r: Reply) => json(res, r.body, r.status);
    try {
      if (req.method === 'GET' && parts.length === 0) {
        json(res, libraryState(ref));
        return true;
      }
      if (req.method === 'POST' && parts[0] === 'import' && parts.length === 1) {
        const r = await importUpload(ref, req, q);
        send(r);
        if (r.imported && !r.imported.duplicate) deps.onImported?.(id, r.imported.id);
        return true;
      }
      if (parts[0] === 'item' && parts[1] && (parts.length === 2 || parts.length === 3)) {
        const asset = parts[1];
        const body = await jsonBody(req);
        if (req.method === 'PATCH' && parts.length === 2) {
          const set = (body.set ?? {}) as Record<string, unknown>;
          const bad = Object.keys(set).filter((k) => !Object.hasOwn(SET_KEYS, k));
          const tags = Array.isArray(body.tags) ? body.tags.filter((t): t is string => typeof t === 'string') : [];
          send(bad.length ? { status: 400, body: { error: `unknown fields: ${bad.join(', ')}` } } : guardedWrite(ref, body.rev, () => {
            if (Object.keys(set).length) setAsset(ref, asset, set as SetFields);
            if (tags.length) tagAsset(ref, asset, tags);
          }));
          return true;
        }
        if (req.method === 'POST' && parts[2] === 'remove') {
          send(guardedWrite(ref, body.rev, () => void removeAsset(ref, asset, { force: body.force === true })));
          return true;
        }
      }
      if (parts[0] === 'smart') {
        if (req.method === 'POST' && parts.length === 1) {
          const body = await jsonBody(req);
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          const query = typeof body.query === 'string' ? body.query.trim() : '';
          send(guardedWrite(ref, body.rev, () => {
            if (!name || !query) throw new Error('a saved search needs a name and a query');
            searchAssets(emptyLibrary(), query); // throws on an unknown filter
            const lib = loadLibrary(ref);
            const s = { id: randomUUID(), name, query };
            lib.smart.push(s);
            saveLibrary(ref, lib);
            return { smartId: s.id };
          }));
          return true;
        }
        if (req.method === 'DELETE' && parts[1] && parts.length === 2) {
          send(guardedWrite(ref, q.get('rev'), () => {
            const lib = loadLibrary(ref);
            if (!lib.smart.some((s) => s.id === parts[1])) throw new Error(`no saved search '${parts[1]}'`);
            lib.smart = lib.smart.filter((s) => s.id !== parts[1]);
            saveLibrary(ref, lib);
          }));
          return true;
        }
      }
      if (parts[0] === 'bins' && parts.length === 1 && req.method === 'POST') {
        const body = await jsonBody(req);
        const p = typeof body.path === 'string' ? body.path.split('/').map((s) => s.trim()).filter(Boolean).join('/') : '';
        send(guardedWrite(ref, body.rev, () => {
          if (!p) throw new Error('a bin needs a path such as Footage/Dance');
          const lib = loadLibrary(ref);
          if (!lib.bins.some((b) => b.path === p)) lib.bins.push({ id: randomUUID(), path: p });
          saveLibrary(ref, lib);
        }));
        return true;
      }
      json(res, { error: `no route ${req.method} assets/${sub}` }, 404);
    } catch (e) {
      json(res, { error: errorText(e) }, 400);
    }
    return true;
  };
}

/** Project id -> the asset map (pageLibrary) that the page read last, as JSON per id. */
const pageMaps = new Map<string, Map<string, string>>();

/** Keeps the asset map that a page read (GET /api/project/<id>): libraryChange compares with it. */
export function rememberLibrary(id: string, map: AssetMap): void {
  pageMaps.set(id, new Map(Object.entries(map).map(([k, v]) => [k, JSON.stringify(v)])));
}

/**
 * What a change of video/library.json means for the open pages. `reload`: an asset that a page knows changed its file,
 * kind or media, or went away, so the scenes need a new page. Else `added` holds the new assets (the page adds them to
 * its map) and the pane reads the state again. Undefined while the file does not parse (an agent writes it).
 */
export function libraryChange(id: string, dir: string): { reload: boolean; added: AssetMap; rev: string } | undefined {
  let map: AssetMap;
  try {
    // the same URLs as the inputs of the page: a linked asset gets its `url`, footage with a pack its `intra`
    map = pageLibrary(dir, pageUrls(id));
  } catch {
    return undefined;
  }
  const known = pageMaps.get(id);
  const added: AssetMap = {};
  let reload = false;
  if (known) {
    for (const [k, v] of known) if (!Object.hasOwn(map, k) || JSON.stringify(map[k]) !== v) reload = true;
    for (const [k, v] of Object.entries(map)) if (!known.has(k)) added[k] = v;
  }
  if (!reload) rememberLibrary(id, map);
  return { reload, added, rev: libraryRev(dir) };
}
