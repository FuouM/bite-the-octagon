// The render routes of the dev server (app/scripts/api-render.ts, api-webcodecs.ts) on a project in a temporary folder:
// previews never replace the master (R1), and a segment clear removes segment files only (R2). Real ffmpeg, no browser.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { REPO } from '../packages/core/src/projects';
import { renderApi, type RenderApiDeps } from '../app/scripts/api-render';

const SONG = path.join(import.meta.dir, '../packages/core/test/fixtures/song');
const ID = 'song';
const root = mkdtempSync(path.join(tmpdir(), 'pve-render-api-'));
const dir = path.join(root, ID);
const full = path.join(dir, 'out/render/full');
const master = path.join(full, `${ID}-full.mp4`);
const seg = path.join(full, 'frames/000000-000060.mkv');
const notes = [path.join(full, 'notes.txt'), path.join(full, 'frames/notes.txt')];
const hash = (f: string) => (existsSync(f) ? createHash('sha256').update(readFileSync(f)).digest('hex') : 'absent');

function ffmpeg(...args: string[]) {
  const r = Bun.spawnSync(['ffmpeg', '-nostdin', '-v', 'error', '-y', ...args], { cwd: root });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
}

type Reply = { status: number; body: any };
/** Calls the route handler as the dev server does. */
function call(handler: ReturnType<typeof renderApi>, sub: string, body?: string | Uint8Array): Promise<Reply> {
  const url = `/api/project/${ID}/render${sub ? `/${sub}` : ''}`;
  const req: any = Readable.from(body === undefined ? [] : [body]);
  req.method = body === undefined ? 'GET' : 'POST';
  req.url = url;
  return new Promise((resolve, reject) => {
    const res: any = { statusCode: 200, setHeader() {}, end(s: string) { resolve({ status: res.statusCode, body: JSON.parse(s) }); } };
    handler(req, res, url).then((handled) => { if (!handled) reject(new Error(`no route for ${url}`)); }, reject);
  });
}
const api = (deps: RenderApiDeps = {}) => renderApi({ ws: { send() {} } } as never, { dirOf: () => dir, ...deps });

beforeAll(() => {
  cpSync(SONG, dir, { recursive: true });
  mkdirSync(path.join(dir, 'video/scenes'), { recursive: true });
  writeFileSync(path.join(dir, 'video/video.json'), JSON.stringify({ v: 2, title: 'fixture', fps: 30, size: [1920, 1080], markers: {}, clips: [{ id: 'intro', scene: 'intro', at: 0, to: 2 }] }));
  writeFileSync(path.join(dir, 'video/scenes/intro.ts'), 'export default class {}\n');
  mkdirSync(path.join(full, 'frames'), { recursive: true });
  ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=44100', '-ac', '2', path.join(dir, 'user_input/mix.wav'));
  ffmpeg('-f', 'lavfi', '-i', 'color=black:duration=2:size=64x36:rate=30', '-c:v', 'libx264', '-preset', 'ultrafast', master);
  ffmpeg('-f', 'lavfi', '-i', 'color=black:duration=2:size=64x36:rate=30', '-c:v', 'libx264', '-crf', '0', '-preset', 'ultrafast', '-f', 'matroska', seg);
  ffmpeg('-f', 'lavfi', '-i', 'color=blue:duration=1:size=960x540:rate=30', '-c:v', 'libx264', '-preset', 'ultrafast', '-f', 'h264', 'half.h264');
  ffmpeg('-f', 'lavfi', '-i', 'color=red:duration=1:size=1920x1080:rate=30', '-c:v', 'libx264', '-preset', 'ultrafast', '-f', 'h264', 'full.h264');
  for (const f of notes) writeFileSync(f, 'keep me');
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const temps = () => (existsSync(path.join(dir, 'out/render/preview')) ? readdirSync(path.join(dir, 'out/render/preview')).filter((f) => f.includes('.tmp-')) : []);
const stream = (name: string) => readFileSync(path.join(root, name));

describe('WebCodecs uploads are previews (R1)', () => {
  const h = api();
  async function upload(query: string, data: Uint8Array): Promise<Reply> {
    const { body } = await call(h, `webcodecs/start?${query}`, '');
    expect(body.sessionId).toBeString();
    await call(h, `webcodecs/chunk?session=${body.sessionId}`, data);
    return call(h, `webcodecs/finish?session=${body.sessionId}`, '');
  }

  test('a 0.5x and a 1x range each get their own preview file, and the master stays', async () => {
    const before = hash(master);
    const half = await upload('scale=0.5&fps=30&from=0&to=1', stream('half.h264'));
    const one = await upload('scale=1&fps=30&from=0&to=1', stream('full.h264'));
    for (const [r, size] of [[half, '960x540'], [one, '1920x1080']] as const) {
      expect(r.status).toBe(200);
      expect(r.body.outputFile).toContain(`/out/render/preview/${ID}-${size}-f0-30-`);
      expect(existsSync(path.resolve(REPO, r.body.outputFile))).toBe(true);
    }
    expect(hash(master)).toBe(before);
    expect(temps()).toEqual([]);
  });

  test('two previews of the same range at the same time keep both files', async () => {
    const before = hash(master);
    const a = (await call(h, 'webcodecs/start?scale=1&fps=30&from=0&to=1', '')).body.sessionId;
    const b = (await call(h, 'webcodecs/start?scale=1&fps=30&from=0&to=1', '')).body.sessionId;
    await call(h, `webcodecs/chunk?session=${a}`, stream('full.h264'));
    await call(h, `webcodecs/chunk?session=${b}`, stream('full.h264'));
    const ra = await call(h, `webcodecs/finish?session=${a}`, '');
    const rb = await call(h, `webcodecs/finish?session=${b}`, '');
    expect(ra.body.outputFile).not.toBe(rb.body.outputFile);
    expect(existsSync(path.resolve(REPO, ra.body.outputFile)) && existsSync(path.resolve(REPO, rb.body.outputFile))).toBe(true);
    expect(hash(master)).toBe(before);
  });

  test('an encoder failure and a cancel leave no file and the master stays', async () => {
    const before = hash(master);
    const files = readdirSync(path.join(dir, 'out/render/preview')).length;
    const bad = await upload('scale=1&fps=30&from=0&to=1', new TextEncoder().encode('this is not H.264'));
    expect(bad.status).toBe(500);
    const s = (await call(h, 'webcodecs/start?scale=1&fps=30&from=0&to=1', '')).body.sessionId;
    await call(h, `webcodecs/chunk?session=${s}`, stream('full.h264').subarray(0, 2000));
    expect((await call(h, `webcodecs/cancel?session=${s}`, '')).body.cancelled).toBe(true);
    expect(readdirSync(path.join(dir, 'out/render/preview')).length).toBe(files);
    expect(temps()).toEqual([]);
    expect(hash(master)).toBe(before);
  });
});

describe('the render route', () => {
  /** A CLI that writes its arguments to `file` and waits `ms`. */
  const fakeCli = (file: string, ms = 0) => ['bun', '-e', `await Bun.write(${JSON.stringify(file)}, JSON.stringify(process.argv)); await Bun.sleep(${ms});`];
  async function idle(h: ReturnType<typeof renderApi>) {
    for (let i = 0; i < 100 && (await call(h, 'status?scale=1')).body.active; i++) await Bun.sleep(50);
  }
  async function argsOf(body: unknown): Promise<string[]> {
    const file = path.join(root, `args-${Math.random().toString(36).slice(2)}.json`);
    const h = api({ cli: fakeCli(file) });
    const r = await call(h, '', JSON.stringify(body));
    expect(r.body.started).toBe(true);
    await idle(h);
    const argv = JSON.parse(readFileSync(file, 'utf8')) as string[];
    return argv.slice(argv.indexOf('render'));
  }

  test('a loop range renders a preview job with its own MP4, the whole edit the master', async () => {
    const loop = await argsOf({ from: 0, to: 1, samples: '1', scale: 1 });
    expect(loop).toContain('--out');
    expect(loop[loop.indexOf('--name') + 1]).toBe('preview-1920x1080-0-30');
    expect(loop[loop.indexOf('--out') + 1]).toContain(path.join('out/render/preview', `${ID}-1920x1080-f0-30-`));
    const whole = await argsOf({ samples: '1', scale: 1 });
    expect(whole[whole.indexOf('--name') + 1]).toBe('full');
    expect(whole).not.toContain('--out');
    const clips = await argsOf({ clips: ['intro'], samples: '1', scale: 2 });
    expect(clips.join(' ')).toContain('--scale 2 --name 4k --clips intro --no-encode');
  });

  test('an empty clip list and a scale under 1 are refused before a render starts', async () => {
    const h = api({ cli: ['false'] });
    expect(await call(h, '', JSON.stringify({ clips: [], samples: '1', scale: 1 }))).toMatchObject({ status: 400, body: { error: expect.stringContaining('no clips') } });
    expect(await call(h, '', JSON.stringify({ samples: '1', scale: 0.5 }))).toMatchObject({ status: 400, body: { error: expect.stringContaining('whole scales') } });
  });
});

describe('Clear Segments (R2)', () => {
  test('is refused while a render runs', async () => {
    const h = api({ cli: ['bun', '-e', 'await Bun.sleep(5000)'] });
    expect((await call(h, '', JSON.stringify({ samples: '1', scale: 1 }))).body.started).toBe(true);
    expect(await call(h, 'delete', JSON.stringify({ all: true, scale: 1 }))).toMatchObject({ status: 409 });
    expect(existsSync(seg)).toBe(true);
    await call(h, 'cancel', '');
  });

  test('a scale under 1 has no segments: refused, the master stays', async () => {
    const before = hash(master);
    expect(await call(api(), 'delete', JSON.stringify({ all: true, scale: 0.5 }))).toMatchObject({ status: 400 });
    expect(hash(master)).toBe(before);
    expect(existsSync(seg)).toBe(true);
  });

  test('removes the segments only: the MP4 and other files stay byte for byte', async () => {
    const before = [master, ...notes].map(hash);
    const r = await call(api(), 'delete', JSON.stringify({ all: true, scale: 1 }));
    expect(r.body.removed).toEqual(['000000-000060.mkv']);
    expect(existsSync(seg)).toBe(false);
    expect([master, ...notes].map(hash)).toEqual(before);
    expect(r.body.finalMp4.path).toContain(`${ID}-full.mp4`);
  });
});
