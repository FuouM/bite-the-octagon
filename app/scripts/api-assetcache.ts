// `/api/project/<id>/assets/cache/<sha>/<file>` (no id: PVE_PROJECT): a file of the cache folder of an asset,
// projects/<id>/out/cache/assets/<sha[0:2]>/<sha>/<file> (intra.h264, intra.json, poster.webp, strip.webp, proxy.mp4).
// GET and HEAD, with one byte range (`range: bytes=a-b`, `a-` or `-n`): the footage decoder reads one frame of an intra
// stream at a time. The folder is keyed by the content of the asset, and the page adds the recipe version as a query, so
// the answer is immutable.
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { projectDir } from '@pve/core/projects';
import { json, routeProject, type ApiHandler } from './api';

const CACHE_ROUTE = /^\/api\/project(?:\/([^/?#]*))?\/assets\/cache\/([^/?#]+)\/([^/?#]+)(?:[?#].*)?$/;
const SHA = /^[0-9a-f]{64}$/;
const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const TYPES: Record<string, string> = { '.json': 'application/json', '.webp': 'image/webp', '.mp4': 'video/mp4', '.h264': 'video/h264' };

/** The byte range of a `range` header for a file of `size` bytes: null for no header, 'bad' for one that cannot be served. */
function byteRange(header: string | undefined, size: number): { start: number; end: number } | null | 'bad' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'bad';
  if (m[1] === '') {
    const n = Number(m[2]);
    if (n === 0) return 'bad';
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(m[1]), end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  return start > end || start >= size ? 'bad' : { start, end };
}

export const assetCacheApi: ApiHandler = async (req, res, url) => {
  const m = CACHE_ROUTE.exec(url);
  if (!m) return false;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    json(res, { error: 'GET or HEAD only' }, 405);
    return true;
  }
  const sha = decodeURIComponent(m[2]!), name = decodeURIComponent(m[3]!);
  if (!SHA.test(sha) || !FILE.test(name)) {
    json(res, { error: 'the route takes a SHA-256 (64 lowercase hex digits) and a file name without a path' }, 400);
    return true;
  }
  let file: string;
  try {
    file = path.join(projectDir(routeProject(m[1])), 'out/cache/assets', sha.slice(0, 2), sha, name);
  } catch (e) {
    json(res, { error: (e as Error).message }, 404);
    return true;
  }
  if (!existsSync(file)) {
    json(res, { error: `no cache file ${sha}/${name}` }, 404);
    return true;
  }
  const size = statSync(file).size;
  const range = byteRange(req.headers.range, size);
  res.setHeader('cache-control', 'public, max-age=31536000, immutable');
  res.setHeader('accept-ranges', 'bytes');
  res.setHeader('content-type', TYPES[path.extname(name)] ?? 'application/octet-stream');
  if (range === 'bad') {
    res.statusCode = 416;
    res.setHeader('content-range', `bytes */${size}`);
    res.end();
    return true;
  }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  res.statusCode = range ? 206 : 200;
  if (range) res.setHeader('content-range', `bytes ${start}-${end}/${size}`);
  res.setHeader('content-length', String(size ? end - start + 1 : 0));
  if (req.method === 'HEAD' || !size) {
    res.end();
    return true;
  }
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const s = createReadStream(file, { start, end });
  s.on('error', reject);
  res.on('finish', resolve);
  res.on('close', resolve);
  s.pipe(res);
  await promise;
  return true;
};
