// The Library pane routes of the dev server (app/scripts/api-assets.ts) on a project in a temporary folder: every write
// is refused (409) when library.json changed since the client read it, and an upload with the content of an asset
// keeps no second file. Also the search time of the pane over 5,000 assets.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { searchAssets, type Asset, type Library } from '../packages/core/src/library';
import { adoptAssets, deriveAsset } from '../packages/cli/src/library';
import { assetsApi } from '../app/scripts/api-assets';

const ID = 'lib';
const root = mkdtempSync(path.join(tmpdir(), 'pve-assets-api-'));
const dir = path.join(root, ID);
const libFile = path.join(dir, 'video/library.json');
const sha = (b: string | Uint8Array) => createHash('sha256').update(b).digest('hex');
/** The asset ids that an import gave to the cache job. */
const cacheJobs: string[] = [];
const api = assetsApi({ dirOf: () => dir, onImported: (_project, id) => cacheJobs.push(id) });

/** The JSON of a reply: the state, or an error. */
interface Body {
  rev: string;
  library: Library;
  unregistered: string[];
  imported?: { id: string; duplicate: boolean };
  error?: string;
}
type Reply = { status: number; body: Body };

/** A request of the dev server: the body as a stream (the route only reads method, url and the stream). */
function request(method: string, url: string, body?: string): IncomingMessage {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
  return Object.assign(req, { method, url }) as unknown as IncomingMessage;
}

/** Calls the route handler as the dev server does. */
async function call(method: string, sub: string, body?: string): Promise<Reply> {
  const url = `/api/project/${ID}/assets${sub ? `/${sub}` : ''}`;
  const { promise, resolve } = Promise.withResolvers<Reply>();
  const res = { statusCode: 200, setHeader() {}, end(s: string) { resolve({ status: res.statusCode, body: JSON.parse(s) as Body }); } };
  // (the route sets statusCode, setHeader and end only)
  if (!(await api(request(method, url, body), res as unknown as ServerResponse, url))) throw new Error(`no route for ${url}`);
  return promise;
}
const patch = (id: string, rev: string, set: Record<string, unknown>) => call('PATCH', `item/${id}`, JSON.stringify({ rev, set }));
const upload = (name: string, rev: string, data: string, extra = '') => call('POST', `import?name=${encodeURIComponent(name)}&rev=${rev}${extra}`, data);
const imports = () => (existsSync(path.join(dir, 'out/cache/import')) ? readdirSync(path.join(dir, 'out/cache/import')) : []);

beforeAll(() => {
  mkdirSync(path.join(dir, 'video/assets'), { recursive: true });
  writeFileSync(path.join(dir, 'video/assets/calls.json'), '{"calls":[1,2,3]}\n');
  writeFileSync(path.join(dir, 'video/assets/lyrics.txt'), 'line one\n');
  adoptAssets({ id: ID, dir }, []);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('write guard', () => {
  test('GET answers the rev: the SHA-256 of the library.json text', async () => {
    const r = await call('GET', '');
    expect(r.status).toBe(200);
    expect(r.body.rev).toBe(sha(readFileSync(libFile)));
    expect(r.body.library.assets.map((a) => a.id)).toEqual(['calls', 'lyrics']);
  });

  test('a write with the current rev changes the library; the old rev is then refused with 409', async () => {
    const rev = (await call('GET', '')).body.rev;
    const ok = await patch('calls', rev, { name: 'Calls of the chorus', rating: 4 });
    expect(ok.body.error).toBeUndefined();
    expect(ok.status).toBe(200);
    expect(ok.body.rev).toBe(sha(readFileSync(libFile)));
    expect(ok.body.library.assets.find((a) => a.id === 'calls')).toMatchObject({ name: 'Calls of the chorus', rating: 4 });
    const text = readFileSync(libFile, 'utf8');
    const stale = await patch('calls', rev, { name: 'Other' });
    expect(stale.status).toBe(409);
    expect(stale.body.rev).toBe(ok.body.rev);
    expect(readFileSync(libFile, 'utf8')).toBe(text);
  });

  test('an edit of library.json by an agent makes every write of the client refuse (409), the file stays as the agent wrote it', async () => {
    const rev = (await call('GET', '')).body.rev;
    const agent = readFileSync(libFile, 'utf8').replace('"lyrics.txt"', '"lyrics.txt","notes":"agent"');
    writeFileSync(libFile, agent);
    for (const r of [
      await patch('lyrics', rev, { notes: 'pane' }),
      await call('PATCH', 'item/lyrics', JSON.stringify({ rev, tags: ['+x'] })),
      await call('POST', 'item/lyrics/remove', JSON.stringify({ rev })),
      await call('POST', 'smart', JSON.stringify({ rev, name: 'Data', query: 'kind:data' })),
      await call('POST', 'bins', JSON.stringify({ rev, path: 'Data' })),
      await upload('new.txt', rev, 'new'),
    ]) expect(r.status).toBe(409);
    expect(readFileSync(libFile, 'utf8')).toBe(agent);
    expect(existsSync(path.join(dir, 'video/assets/new.txt'))).toBe(false);
  });

  test('no route for the cache files: they belong to another handler', async () => {
    const url = `/api/project/${ID}/assets/cache/${'0'.repeat(64)}/poster.webp`;
    expect(await api(request('GET', url), {} as ServerResponse, url)).toBe(false);
  });
});

describe('import', () => {
  test('an upload is hashed while written, moved to video/assets/<id>.<ext> and registered', async () => {
    const rev = (await call('GET', '')).body.rev;
    const data = 'kick,snare\n1,0\n';
    const r = await upload('Drum Map.CSV', rev, data, '&tags=drums');
    expect(r.status).toBe(200);
    expect(r.body.imported).toEqual({ id: 'drum-map', duplicate: false });
    const a = r.body.library.assets.find((x) => x.id === 'drum-map');
    expect(a).toMatchObject({ file: 'drum-map.csv', kind: 'data', sha256: sha(data), size: data.length, original: 'Drum Map.CSV', tags: ['drums'] });
    expect(readFileSync(path.join(dir, 'video/assets/drum-map.csv'), 'utf8')).toBe(data);
    expect(imports()).toEqual([]);
    expect(cacheJobs).toEqual(['drum-map']);
  });

  test('an upload with the content of an asset keeps no file: the asset gets the tags and bin', async () => {
    const rev = (await call('GET', '')).body.rev;
    const before = readdirSync(path.join(dir, 'video/assets')).sort();
    const r = await upload('copy of calls.json', rev, '{"calls":[1,2,3]}\n', '&tags=calls,chorus&bin=Data/Timing');
    expect(r.status).toBe(200);
    expect(r.body.imported).toEqual({ id: 'calls', duplicate: true });
    const lib = r.body.library;
    const calls = lib.assets.find((x) => x.id === 'calls')!;
    expect(calls.tags).toEqual(['calls', 'chorus']);
    expect(lib.bins.find((b) => b.id === calls.bin)?.path).toBe('Data/Timing');
    expect(readdirSync(path.join(dir, 'video/assets')).sort()).toEqual(before);
    expect(imports()).toEqual([]);
    // a duplicate makes no new asset: no cache job
    expect(cacheJobs).toEqual(['drum-map']);
  });

  test('a file of the folder with the name of the new id keeps its name: the import takes the next id', async () => {
    writeFileSync(path.join(dir, 'video/assets/beat.txt'), 'loose file, no asset\n');
    const rev = (await call('GET', '')).body.rev;
    const r = await upload('beat.txt', rev, 'imported beat\n');
    expect(r.body.imported).toEqual({ id: 'beat-2', duplicate: false });
    expect(readFileSync(path.join(dir, 'video/assets/beat.txt'), 'utf8')).toBe('loose file, no asset\n');
    expect(r.body.unregistered).toEqual(['beat.txt']);
  });
});

describe('state', () => {
  test('a derived asset whose source changed is stale; it is fresh again when the recipe has the new SHA-256', async () => {
    const ref = { id: ID, dir };
    deriveAsset(ref, 'lyrics', { from: ['calls'], tool: 'cat', version: '1', command: ['cat'] });
    expect((await call('GET', '')).body).toMatchObject({ stale: {} });
    writeFileSync(path.join(dir, 'video/assets/calls.json'), '{"calls":[9]}\n');
    expect((await call('GET', '')).body).toMatchObject({ stale: { lyrics: ['calls'] }, missing: [] });
    deriveAsset(ref, 'lyrics', { from: ['calls'], tool: 'cat', version: '1', command: ['cat'] });
    expect((await call('GET', '')).body).toMatchObject({ stale: {} });
  });
});

describe('search', () => {
  test('searchAssets over 5,000 assets takes under 5 ms', () => {
    const kinds = ['footage', 'image', 'audio', 'data'] as const;
    const lib: Library = { v: 1, bins: [{ id: 'b1', path: 'Footage/Dance' }, { id: 'b2', path: 'Audio' }], smart: [], assets: [] };
    for (let i = 0; i < 5000; i++) {
      const kind = kinds[i % kinds.length]!;
      lib.assets.push({
        id: `asset-${i}`, kind, file: `asset-${i}.bin`, sha256: sha(String(i)), size: 1000 + i, added: '2026-12-01',
        name: `Take ${i} ${kind}`, tags: [`t${i % 37}`, i % 2 ? 'dance' : 'still'], notes: i % 11 ? undefined : 'chorus pick',
        bin: i % 3 ? 'b1' : 'b2', ...(i % 5 ? {} : { flag: 'reject' as const }),
        ...(kind === 'footage' ? { media: { duration: i % 60, width: 1920, height: 1080, fps: [60, 1] as [number, number] } } : {}),
      });
    }
    const used = new Set(lib.assets.filter((_, i) => i % 4 === 0).map((a) => a.id));
    const queries = ['take 4', 'kind:footage dance -flag:reject', 'tag:t3 bin:Footage', 'dur:>10s w:>=1920 used:no', 'chorus'];
    for (const q of queries) searchAssets(lib, q, { used }); // warm the JIT
    for (const q of queries) {
      let best = Infinity;
      for (let k = 0; k < 5; k++) {
        const t0 = performance.now();
        searchAssets(lib, q, { used });
        best = Math.min(best, performance.now() - t0);
      }
      expect(best).toBeLessThan(5);
    }
    // footage is every 4th asset (tag 'still'), 56 s long at i = 56 mod 60; a reject is every 5th
    const hits = searchAssets(lib, 'kind:footage still -flag:reject dur:>=56s', { used }).map((a) => Number(a.id.slice(6)));
    expect(hits.length).toBe(83);
    expect(hits.every((i) => i % 60 === 56)).toBe(true);
  });
});
