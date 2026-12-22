// The render routes on projects in a temporary folder, with real ffmpeg and no browser. A segment is stale when its scene,
// a file that the scene imports or the project data changes, and the other segments stay done (R3). A WebCodecs upload of
// frames [f0, f1) at a rational rate gets the audio of the same frames (R8).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { REPO } from '../packages/core/src/projects';
import { resolveVideo, segmentName, segmentRecordName, TimingData, type VideoJson } from '../packages/core/src/index';
import { loadSong } from '../packages/core/src/load';
import { segmentSignatures } from '../packages/core/src/versions';
import { renderApi } from '../app/scripts/api-render';

const SONG = path.join(import.meta.dir, '../packages/core/test/fixtures/song');
const root = mkdtempSync(path.join(tmpdir(), 'pve-render-status-'));

function ffmpeg(...args: string[]) {
  const r = Bun.spawnSync(['ffmpeg', '-nostdin', '-v', 'error', '-y', ...args], { cwd: root });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout;
}

const handlers = new Map<string, ReturnType<typeof renderApi>>();
/** Calls the route handler of the project in `dir` (one handler a project, as one dev server) as the dev server does. */
function call(dir: string, sub: string, body?: string | Uint8Array): Promise<{ status: number; body: any }> {
  if (!handlers.has(dir)) handlers.set(dir, renderApi({ ws: { send() {} } } as never, { dirOf: () => dir }));
  const handler = handlers.get(dir)!;
  const url = `/api/project/x/render${sub ? `/${sub}` : ''}`;
  const req: any = Readable.from(body === undefined ? [] : [body]);
  req.method = body === undefined ? 'GET' : 'POST';
  req.url = url;
  return new Promise((resolve, reject) => {
    const res: any = { statusCode: 200, setHeader() {}, end(s: string) { resolve({ status: res.statusCode, body: JSON.parse(s) }); } };
    handler(req, res, url).then((handled) => { if (!handled) reject(new Error(`no route for ${url}`)); }, reject);
  });
}

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('segment status follows the scene and its imports (R3)', () => {
  const dir = path.join(root, 'status');
  const frames = path.join(dir, 'out/render/full/frames');
  const video: VideoJson = {
    v: 2, title: 'fixture', fps: 30, size: [64, 36], markers: {},
    clips: [{ id: 'a', scene: 'one', at: 0, to: 1 }, { id: 'b', scene: 'two', at: 1, to: 2 }, { id: 'c', scene: 'three', at: 2, to: 3 }],
  } as never;

  /** Writes a segment file and its record with the current signature, as the CLI does after a render. */
  async function renderAll() {
    const song = await loadSong(dir);
    const resolved = resolveVideo(video, new TimingData(song.timing));
    const refs = resolved.clips.map((c) => ({ clip: c.id, f0: Math.round(c.start * 30), f1: Math.round(c.end * 30) }));
    const sigs = segmentSignatures(dir, resolved, song, refs);
    refs.forEach((r, i) => {
      writeFileSync(path.join(frames, segmentName(r.f0, r.f1)), 'frames');
      writeFileSync(path.join(frames, segmentRecordName(r.f0, r.f1)), JSON.stringify({ ...r, fps: 30, scale: 1, samples: 1, shutter: 0.5, codec: 'ffv1', signature: sigs[i] }));
    });
  }
  const states = async () => Object.fromEntries((await call(dir, 'status?scale=1')).body.clips.map((c: any) => [c.id, c.status]));

  beforeAll(() => {
    cpSync(SONG, dir, { recursive: true });
    mkdirSync(path.join(dir, 'video/scenes/lib'), { recursive: true });
    mkdirSync(frames, { recursive: true });
    writeFileSync(path.join(dir, 'video/video.json'), JSON.stringify(video));
    writeFileSync(path.join(dir, 'video/scenes/lib/helper.ts'), 'export const color = 1;\n');
    for (const s of ['one', 'two']) writeFileSync(path.join(dir, `video/scenes/${s}.ts`), `import { color } from './lib/helper';\nexport default class { c = color; }\n`);
    writeFileSync(path.join(dir, 'video/scenes/three.ts'), 'export default class {}\n');
  });

  test('a change to a shared helper makes the two clips that import it stale, the third stays done', async () => {
    await renderAll();
    expect(await states()).toEqual({ a: 'done', b: 'done', c: 'done' });
    expect((await call(dir, 'status?scale=1')).body.allRendered).toBe(true);
    writeFileSync(path.join(dir, 'video/scenes/lib/helper.ts'), 'export const color = 22;\n');
    expect(await states()).toEqual({ a: 'stale', b: 'stale', c: 'done' });
    const st = (await call(dir, 'status?scale=1')).body;
    expect(st.allRendered).toBe(false);
    expect(st.clips[0].reason).toContain('changed');
  });

  test('a change to an asset file makes stale the segments whose scene code names the asset, and no others', async () => {
    await renderAll();
    mkdirSync(path.join(dir, 'video/assets'), { recursive: true });
    writeFileSync(path.join(dir, 'video/assets/logo.txt'), 'one');
    writeFileSync(path.join(dir, 'video/library.json'), JSON.stringify({ v: 1, bins: [], smart: [], assets: [{ id: 'logo', kind: 'text', file: 'logo.txt', sha256: '0'.repeat(64), size: 3, added: '2026-12-18' }] }));
    // scenes one and two import the helper, which names the asset
    writeFileSync(path.join(dir, 'video/scenes/lib/helper.ts'), "export const color = 1;\nexport const LOGO = 'logo';\n");
    await renderAll();
    expect(await states()).toEqual({ a: 'done', b: 'done', c: 'done' });
    writeFileSync(path.join(dir, 'video/assets/logo.txt'), 'two');
    expect(await states()).toEqual({ a: 'stale', b: 'stale', c: 'done' });
    writeFileSync(path.join(dir, 'video/scenes/lib/helper.ts'), 'export const color = 1;\n');
    rmSync(path.join(dir, 'video/library.json'));
  });

  test('a segment without a record, or a scene with a missing import, is unknown, and the final encode is refused', async () => {
    await renderAll();
    rmSync(path.join(frames, segmentRecordName(0, 30)));
    expect(await states()).toEqual({ a: 'unknown', b: 'done', c: 'done' });
    await renderAll();
    writeFileSync(path.join(dir, 'video/scenes/three.ts'), `import './lib/gone';\nexport default class {}\n`);
    const st = (await call(dir, 'status?scale=1')).body;
    expect(st.clips.map((c: any) => c.status)).toEqual(['done', 'done', 'unknown']);
    expect(st.clips[2].reason).toContain('cannot be read');
    const r = await call(dir, '', JSON.stringify({ encodeOnly: true, scale: 1 }));
    expect(r.status).toBe(409);
    writeFileSync(path.join(dir, 'video/scenes/three.ts'), 'export default class {}\n');
  });
});

describe('WebCodecs audio comes from the frames and the rate (R8)', () => {
  const dir = path.join(root, 'audio');
  const SR = 44100;

  beforeAll(() => {
    cpSync(SONG, dir, { recursive: true });
    mkdirSync(path.join(dir, 'video/scenes'), { recursive: true });
    writeFileSync(path.join(dir, 'video/video.json'), JSON.stringify({ v: 2, title: 'fixture', fps: 30, size: [64, 36], markers: {}, clips: [{ id: 'a', scene: 'a', at: 0, to: 2 }] }));
    // one-sample pulses at 0.1 s (frame 3 at 30 fps, the loud one) and at 0.5 s
    ffmpeg('-f', 'lavfi', '-i', `aevalsrc='0.9*eq(n\\,4410)+0.5*eq(n\\,22050)':s=${SR}:d=2`, '-c:a', 'pcm_s16le', path.join(dir, 'user_input/mix.wav'));
    ffmpeg('-f', 'lavfi', '-i', 'color=black:size=64x36:rate=30', '-frames:v', '30', '-c:v', 'libx264', '-preset', 'ultrafast', '-f', 'h264', 'v.h264');
  });

  /** Uploads 30 frames with the start query and answers the sample of the loudest point of the preview's audio. */
  async function peak(query: string): Promise<number> {
    const start = await call(dir, `webcodecs/start?scale=1&${query}`, '');
    expect(start.status).toBe(200);
    const id = start.body.sessionId;
    await call(dir, `webcodecs/chunk?session=${id}`, await Bun.file(path.join(root, 'v.h264')).bytes());
    const done = await call(dir, `webcodecs/finish?session=${id}`, '');
    expect(done.status).toBe(200);
    const pcm = ffmpeg('-i', path.resolve(REPO, done.body.outputFile), '-map', '0:a', '-ac', '1', '-ar', String(SR), '-f', 's16le', '-');
    const s = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
    let at = 0;
    for (let i = 1; i < s.length; i++) if (Math.abs(s[i]!) > Math.abs(s[at]!)) at = i;
    return at;
  }

  test('frames [0, 30) at 30/1: the pulse stays at sample 4410 (control without an offset)', async () => {
    expect(Math.abs((await peak('f0=0&f1=30&rate=30/1')) - 4410)).toBeLessThanOrEqual(2);
  });

  test('seconds that round to the same frame give the same audio: 0.016 s is frame 0', async () => {
    expect(Math.abs((await peak('fps=30&from=0.016&to=1.016')) - 4410)).toBeLessThanOrEqual(2);
  });

  test('seconds past the rounding point move picture and sound by one frame: 0.017 s is frame 1', async () => {
    expect(Math.abs((await peak('fps=30&from=0.017&to=1.017')) - 2940)).toBeLessThanOrEqual(2);
    expect(Math.abs((await peak('f0=1&f1=31&rate=30/1')) - 2940)).toBeLessThanOrEqual(2);
  });

  test('a rational rate: frame 3 at 2997/100 starts at sample 4414', async () => {
    expect(Math.abs((await peak('f0=3&f1=33&rate=2997/100')) - (22050 - 4414))).toBeLessThanOrEqual(2);
  });

  test('a range without frames is refused', async () => {
    expect((await call(dir, 'webcodecs/start?scale=1&f0=5&f1=5&rate=30/1', '')).status).not.toBe(200);
    expect((await call(dir, 'webcodecs/start?scale=1&f0=1.5&f1=5&rate=30/1', '')).status).not.toBe(200);
  });
});
