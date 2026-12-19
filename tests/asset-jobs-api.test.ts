// The linked-asset route of the dev server (app/scripts/api-assetjobs.ts): a file outside the project is served by id,
// with byte ranges, so a video element can seek in it.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeLinks } from '../packages/core/src/links';
import { assetJobsApi, linkedUrl } from '../app/scripts/api-assetjobs';
import { renderGate } from '../app/scripts/api-render';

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

describe('asset jobs', () => {
  /** A CLI that prints its arguments as one PROGRESS line and exits. */
  const CLI = ['bun', '-e', 'console.log("PROGRESS: " + JSON.stringify({ status: "running", argv: process.argv.slice(process.argv.indexOf("assets")) }))'];

  test('a job waits while a render runs and starts when it ends; each event goes to the page, the last is done', async () => {
    const events: Record<string, unknown>[] = [];
    const ended: string[] = [];
    const { promise: finished, resolve } = Promise.withResolvers<void>();
    const ws = { send: (m: { data: Record<string, unknown> }) => { events.push(m.data); if (m.data.status === 'done' || m.data.status === 'error') resolve(); } };
    const jobs = assetJobsApi({ ws } as never, { dirOf: () => dir, cli: CLI, onEnd: (project, kind) => ended.push(`${project}:${kind}`) });
    renderGate.begin();
    try {
      // (start sends queued and waiting before it awaits the render)
      expect(jobs.start('song', 'relink', { search: ['a', 'b'] })).toBeUndefined();
      expect(events.map((e) => e.status)).toEqual(['queued', 'waiting']);
      expect(ended).toEqual([]);
    } finally {
      renderGate.end();
    }
    await finished;
    expect(events.map((e) => e.status)).toEqual(['queued', 'waiting', 'running', 'running', 'done']);
    expect(events[3]!.argv).toEqual(['assets', 'relink', '-p', 'song', '--progress-json', '--search', 'a,b']);
    expect(ended).toEqual(['song:relink']);
  });

  test('a render that begins pauses the job that runs, with no progress until the render ends', async () => {
    // A CLI that prints its low-priority flag, then a numbered PROGRESS line every 30 ms, 12 lines in all.
    const counter = ['bun', '-e', 'let i = 0; const t = setInterval(() => { console.log("PROGRESS: " + JSON.stringify({ i, low: process.env.PVE_LOW_PRIORITY })); if (++i === 12) clearInterval(t); }, 30)'];
    const events: Record<string, unknown>[] = [];
    const { promise: started, resolve: onStart } = Promise.withResolvers<void>();
    const { promise: finished, resolve: onDone } = Promise.withResolvers<void>();
    const ws = { send: (m: { data: Record<string, unknown> }) => {
      events.push(m.data);
      if (m.data.i === 2) onStart();
      if (m.data.status === 'done' || m.data.status === 'error') onDone();
    } };
    const jobs = assetJobsApi({ ws } as never, { dirOf: () => dir, cli: counter });
    expect(jobs.start('song', 'cache', {})).toBeUndefined();
    await started;
    renderGate.begin();
    let during: Record<string, unknown>[];
    try {
      // The job is a real process that a real suspend stops: no fake clock reaches it. 400 ms is time for the
      // rest of its lines if it still ran.
      await Bun.sleep(400);
      during = events.slice(events.findIndex((e) => e.status === 'paused'));
    } finally {
      renderGate.end();
    }
    await finished;
    expect(during.map((e) => e.status)).toEqual(['paused']);
    // (the resume sends the last progress again, so the page shows it in place of `paused`)
    const counts = events.filter((e) => typeof e.i === 'number').map((e) => e.i);
    expect([...new Set(counts)]).toEqual([...Array(12).keys()]);
    expect(counts.length).toBe(13);
    expect(events[events.length - 1]!.status).toBe('done');
    expect(events.find((e) => e.i === 0)!.low).toBe('1');
  });

  test('a job with no data it needs is refused before it is queued', () => {
    const jobs = assetJobsApi({ ws: { send() {} } } as never, { dirOf: () => dir, cli: CLI });
    expect(jobs.start('song', 'relink', { search: [] })).toContain('relink needs');
    expect(jobs.start('song', 'intra', {})).toContain('intra needs');
    expect(jobs.start('song', 'rebake', {})).toContain('rebake needs');
  });
});
