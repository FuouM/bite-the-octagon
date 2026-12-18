// The linked-asset route of the dev server (app/scripts/api-assetjobs.ts): a file outside the project is served by id,
// with byte ranges, so a video element can seek in it.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeLinks } from '../packages/core/src/links';
import { assetJobsApi, linkedUrl } from '../app/scripts/api-assetjobs';

const root = mkdtempSync(path.join(tmpdir(), 'pve-asset-jobs-'));
const dir = path.join(root, 'song');
const file = path.join(root, 'drive/take.mp4');
let server: Server;
let base = '';

beforeAll(async () => {
  mkdirSync(path.join(dir, 'video'), { recursive: true });
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, '0123456789');
  const asset = { id: 'take', kind: 'footage', file: 'take.mp4', sha256: '0'.repeat(64), size: 10, linked: true, added: '2026-12-18' };
  writeFileSync(path.join(dir, 'video/library.json'), JSON.stringify({ v: 1, bins: [], smart: [], assets: [asset] }));
  writeLinks(dir, { take: file });
  const handler = assetJobsApi({ ws: { send() {} } } as never, { dirOf: () => dir });
  server = createServer((req, res) => {
    void handler(req, res, req.url ?? '').then((handled) => {
      if (!handled) { res.statusCode = 404; res.end(); }
    });
  });
  const { promise, resolve } = Promise.withResolvers<void>();
  server.listen(0, '127.0.0.1', resolve);
  await promise;
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});
afterAll(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

describe('linked asset route', () => {
  test('serves the whole file, a range and a suffix range; a range past the end is 416', async () => {
    const url = base + linkedUrl('song', 'take');
    const all = await fetch(url);
    expect([all.status, all.headers.get('content-type'), await all.text()]).toEqual([200, 'video/mp4', '0123456789']);
    const part = await fetch(url, { headers: { range: 'bytes=2-5' } });
    expect([part.status, part.headers.get('content-range'), await part.text()]).toEqual([206, 'bytes 2-5/10', '2345']);
    const tail = await fetch(url, { headers: { range: 'bytes=-3' } });
    expect([tail.status, await tail.text()]).toEqual([206, '789']);
    expect((await fetch(url, { headers: { range: 'bytes=20-' } })).status).toBe(416);
  });

  test('a linked asset with no file on this machine answers 404 with the relink fix', async () => {
    writeLinks(dir, {});
    const r = await fetch(base + linkedUrl('song', 'take'));
    expect(r.status).toBe(404);
    expect(await r.json()).toMatchObject({ error: expect.stringContaining('pve assets relink') });
    writeLinks(dir, { take: file });
  });
});
