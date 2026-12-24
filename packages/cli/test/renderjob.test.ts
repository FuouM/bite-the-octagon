// The job of `pve render` (renderjob.ts) and the files that render.ts keeps: a resumed job keeps its exact frames and
// settings, a failed start keeps the earlier job, and a failed encode keeps the earlier MP4. No browser: the render
// stage is called only where nothing renders or where the start fails.
import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { probeVideo } from '../src/first-frame';
import { chunkFrames, encodeVideo, nextChunk, probeEncoder, renderFrames, runs, type RenderManifest } from '../src/render';
import { jobSettings, type JobRequest } from '../src/renderjob';

const root = mkdtempSync(path.join(tmpdir(), 'pve-renderjob-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const hash = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');

function ffmpeg(...args: string[]) {
  const r = Bun.spawnSync(['ffmpeg', '-nostdin', '-v', 'error', '-y', ...args]);
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
}
function frameCount(file: string): number {
  const r = Bun.spawnSync(['ffprobe', '-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file]);
  return Number(r.stdout.toString().trim());
}
/** A lossless segment of `n` small frames. */
const segment = (file: string, n: number, color = 'black') =>
  ffmpeg('-f', 'lavfi', '-i', `color=${color}:size=128x72:rate=30`, '-frames:v', String(n), '-c:v', 'libx264', '-crf', '0', '-preset', 'ultrafast', '-f', 'matroska', file);

// a six-frame edit at 30 fps; the job `mini` renders frames [1, 4)
const mini: RenderManifest = { project: 'song', name: 'mini', fps: 30, scale: 1, samples: 1, shutter: 0.5, from: 1 / 30, to: 4 / 30, clips: [{ f0: 1, f1: 4, clip: 'intro' }] };
const ask = (o: Partial<JobRequest> = {}): JobRequest => ({
  project: 'song', mode: 'resume', name: 'mini', duration: 0.2, from: 0, to: 0.2, fps: 30, scale: 1, samples: 1, shutter: 0.5, webcodecs: false, given: {}, ...o,
});

describe('jobSettings (R6)', () => {
  test('--resume restores the exact frames and settings of the job, not the defaults of the project', () => {
    const job = jobSettings(ask({ samples: 4, shutter: 0.8 }), { ...mini, samples: 12, shutter: 0.25 });
    expect(job).toEqual({ from: 1 / 30, to: 4 / 30, fps: 30, scale: 1, samples: 12, shutter: 0.25, webcodecs: false });
  });

  test('--resume refuses a setting that differs, a range, and a job that does not exist', () => {
    expect(() => jobSettings(ask({ samples: 12, given: { samples: true } }), mini)).toThrow(/has samples 1, not 12/);
    expect(() => jobSettings(ask({ fps: 60, given: { fps: true } }), mini)).toThrow(/has fps 30, not 60/);
    expect(() => jobSettings(ask({ webcodecs: true, given: { webcodecs: true } }), mini)).toThrow(/webcodecs/);
    expect(() => jobSettings(ask({ given: { range: true } }), mini)).toThrow(/not --from\/--to/);
    expect(() => jobSettings(ask(), null)).toThrow(/no render 'mini' to resume/);
    // the same value, given again, is no conflict
    expect(jobSettings(ask({ samples: 1, given: { samples: true } }), mini).to).toBe(4 / 30);
  });

  test('--clips keeps the range of a ranged job, and a master job follows the whole edit', () => {
    expect(jobSettings(ask({ mode: 'clips', samples: 12, given: { samples: true } }), mini)).toMatchObject({ from: 1 / 30, to: 4 / 30, samples: 12 });
    const full = { ...mini, name: 'full', from: 0, to: 0.1 };
    expect(jobSettings(ask({ mode: 'clips', name: 'full', fps: 60 }), full)).toMatchObject({ from: 0, to: 0.2, fps: 60 });
    // a resume of that master job does not widen it: the edit changed, so it is a new render
    expect(() => jobSettings(ask({ name: 'full' }), full)).toThrow(/edit changed/);
  });

  test('a master folder name takes only the whole edit at its own scale (R1)', () => {
    const fresh = (o: Partial<JobRequest>) => jobSettings(ask({ mode: 'new', ...o }), null);
    expect(fresh({ name: 'full' }).to).toBe(0.2);
    expect(() => fresh({ name: 'full', from: 1 / 30, to: 4 / 30, given: { range: true } })).toThrow(/master folder.*whole edit/);
    expect(() => fresh({ name: '4k' })).toThrow(/another scale/);
    expect(fresh({ name: '4k', scale: 2 }).scale).toBe(2);
    expect(fresh({ name: 'mini', from: 1 / 30, to: 4 / 30 })).toMatchObject({ from: 1 / 30, to: 4 / 30 });
  });
});

describe('the chunks of the workers', () => {
  test('go over a cut of the edit, but not in a WebCodecs render: each segment file starts with a key frame', () => {
    const segs = [{ f0: 0, f1: 60, clip: 'a' }, { f0: 60, f1: 98, clip: 'b' }, { f0: 120, f1: 130, clip: 'c' }];
    expect(runs(segs)).toEqual([[0, 98], [120, 130]]);
    expect(runs(segs, true)).toEqual([[0, 60], [60, 98], [120, 130]]);
  });

  test('are as long as the reorder buffer allows, from 8 to 32 frames', () => {
    expect(chunkFrames(2, 160)).toBe(32);
    expect(chunkFrames(4, 40)).toBe(10); // 4K with 1 GB
    expect(chunkFrames(4, 4)).toBe(8);
  });
  test('get shorter at the end and cover every frame', () => {
    const sizes: number[] = [];
    for (let left = 240; left > 0; left -= sizes.at(-1)!) sizes.push(Math.min(left, nextChunk(32, left, 2)));
    expect(sizes.reduce((a, b) => a + b)).toBe(240);
    expect(sizes[0]).toBe(32);
    expect(sizes.slice(-2).every((n) => n <= 8)).toBe(true);
  });
});

describe('renderFrames keeps the earlier job', () => {
  /** A job folder with a manifest, a segment and a master MP4. */
  function seed(name: string) {
    const dir = path.join(root, name), frames = path.join(dir, 'frames');
    mkdirSync(frames, { recursive: true });
    writeFileSync(path.join(dir, 'render.json'), JSON.stringify(mini, null, 2) + '\n');
    segment(path.join(frames, '000001-000004.mkv'), 3);
    writeFileSync(path.join(dir, 'song-mini.mp4'), 'the earlier MP4');
    return { dir, frames, before: { manifest: hash(path.join(dir, 'render.json')), seg: hash(path.join(frames, '000001-000004.mkv')), mp4: hash(path.join(dir, 'song-mini.mp4')) } };
  }
  const opts = (dir: string, frames: string, mode: 'new' | 'resume' | 'clips') => ({
    project: 'song', dir, name: 'mini', framesDir: frames, fps: 30, scale: 1, samples: 1, shutter: 0.5, from: 1 / 30, to: 4 / 30,
    clips: [{ id: 'intro', start: 0 }], mode, workers: 1, chunk: 8, memGb: 0.1,
    // no dev server answers here: the render stage fails at its start, before a page opens
    url: 'http://127.0.0.1:1',
  });

  test('a resume with every segment complete renders nothing and keeps the frames [1, 4)', async () => {
    const { dir, frames, before } = seed('complete');
    const r = await renderFrames(opts(dir, frames, 'resume'));
    expect(r.page).toBeNull();
    expect(r.manifest).toMatchObject({ from: 1 / 30, to: 4 / 30, clips: [{ f0: 1, f1: 4, clip: 'intro' }] });
    expect(hash(path.join(frames, '000001-000004.mkv'))).toBe(before.seg);
  });

  for (const mode of ['new', 'resume'] as const) {
    test(`a failed start of a ${mode} job keeps the manifest, the segments and the MP4`, async () => {
      const { dir, frames, before } = seed(`fail-${mode}`);
      if (mode === 'resume') rmSync(path.join(frames, '000001-000004.mkv'));
      const wider = { ...opts(dir, frames, mode), from: 0, to: 6 / 30 };
      await expect(renderFrames(wider)).rejects.toThrow(/no dev server/);
      expect(hash(path.join(dir, 'render.json'))).toBe(before.manifest);
      expect(hash(path.join(dir, 'song-mini.mp4'))).toBe(before.mp4);
      if (mode === 'new') expect(hash(path.join(frames, '000001-000004.mkv'))).toBe(before.seg);
    });
  }
});

describe('encodeVideo replaces the MP4 only after a good encode (R1)', () => {
  const dir = path.join(root, 'encode'), frames = path.join(dir, 'frames'), mix = path.join(root, 'mix.wav');
  mkdirSync(frames, { recursive: true });
  writeFileSync(path.join(dir, 'render.json'), JSON.stringify({ ...mini, from: 0, to: 6 / 30, clips: [{ f0: 0, f1: 6, clip: 'intro' }] }));
  segment(path.join(frames, '000000-000006.mkv'), 6);
  ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=440:duration=1:sample_rate=44100', '-ac', '2', mix);
  const master = path.join(dir, 'song-mini.mp4');
  const enc = (o: Partial<Parameters<typeof encodeVideo>[2]> = {}) => encodeVideo(dir, frames, { mix, encoder: 'x264', quality: '30', preset: 'ultrafast', x264: 'aq-mode=3', ...o });
  const leftovers = () => readdirSync(dir).filter((f) => f.includes('.tmp-'));

  test('a good encode writes the MP4 through a temporary sibling', () => {
    expect(enc().out).toBe(master);
    expect(frameCount(master)).toBe(6);
    expect(leftovers()).toEqual([]);
  });

  test('an encoder failure, a failed finish step and a bad file leave the MP4 byte for byte', () => {
    const before = hash(master);
    expect(() => enc({ quality: 'not-a-number' })).toThrow(/stays as it was/);
    expect(() => enc({ finish: () => { throw new Error('thumbnail failed'); } })).toThrow(/thumbnail failed/);
    expect(() => enc({ finish: (f) => writeFileSync(f, 'broken') })).toThrow(/stays as it was/);
    expect(hash(master)).toBe(before);
    expect(leftovers()).toEqual([]);
    expect(existsSync(master)).toBe(true);
  });

  for (const encoder of ['av1', 'vp9'] as const) {
    test.skipIf(!probeEncoder({ encoder }).ok)(`${encoder} writes a WebM with Opus next to the MP4, from the same segments`, () => {
      const before = hash(master);
      const webm = path.join(dir, 'song-mini.webm');
      expect(encodeVideo(dir, frames, { mix, encoder }).out).toBe(webm);
      expect(frameCount(webm)).toBe(6);
      expect(probeVideo(webm)).toMatchObject({ video: encoder, audio: 'opus' });
      expect(hash(master)).toBe(before);
      expect(leftovers()).toEqual([]);
    });
  }

  test('H.264 segments of the page do not go into a WebM', () => {
    const page = path.join(root, 'encode-page');
    mkdirSync(path.join(page, 'frames'), { recursive: true });
    writeFileSync(path.join(page, 'render.json'), JSON.stringify({ ...mini, from: 0, to: 6 / 30, clips: [{ f0: 0, f1: 6, clip: 'intro' }], webcodecs: true }));
    segment(path.join(page, 'frames', '000000-000006.mkv'), 6);
    expect(() => encodeVideo(page, path.join(page, 'frames'), { mix: null, encoder: 'av1' })).toThrow(/WebM cannot hold/);
    expect(readdirSync(page).sort()).toEqual(['frames', 'render.json']);
  });
});

describe('a segment is reused only when the inputs that made it are the inputs of the job (R4)', () => {
  const SEG = '000001-000004';
  const record = (o: Record<string, unknown> = {}) => ({ f0: 1, f1: 4, clip: 'intro', fps: 30, scale: 1, samples: 1, shutter: 0.5, codec: 'ffv1', signature: 'sig-a', ...o });
  /** A job folder with a manifest (with or without records), a segment and, unless `rec` is null, its record. */
  function seed(name: string, manifest: RenderManifest, rec: Record<string, unknown> | null) {
    const dir = path.join(root, name), frames = path.join(dir, 'frames');
    mkdirSync(frames, { recursive: true });
    writeFileSync(path.join(dir, 'render.json'), JSON.stringify(manifest, null, 2) + '\n');
    segment(path.join(frames, `${SEG}.mkv`), 3);
    if (rec) writeFileSync(path.join(frames, `${SEG}.json`), JSON.stringify(rec) + '\n');
    const files = () => readdirSync(frames).sort().map((f) => `${f}:${hash(path.join(frames, f))}`).concat(hash(path.join(dir, 'render.json')));
    return { dir, frames, files, before: files() };
  }
  const job = (dir: string, frames: string, o: Record<string, unknown> = {}) => ({
    project: 'song', dir, name: 'mini', framesDir: frames, fps: 30, scale: 1, samples: 1, shutter: 0.5, from: 1 / 30, to: 4 / 30,
    clips: [{ id: 'intro', start: 0 }], mode: 'resume' as const, workers: 1, chunk: 8, memGb: 0.1,
    // no dev server answers here: a render that must rebuild fails at its start and changes nothing
    url: 'http://127.0.0.1:1', ...o,
  });
  const recorded = { ...mini, records: true };

  test('a legacy job (no records) resumed at other samples rebuilds, and the failed start keeps every file', async () => {
    const { dir, frames, files, before } = seed('legacy-samples', mini, null);
    await expect(renderFrames(job(dir, frames, { samples: 12 }))).rejects.toThrow(/no dev server/);
    expect(files()).toEqual(before);
  });

  test('a matching record (and signature) is reused: nothing renders', async () => {
    const { dir, frames } = seed('match', recorded, record());
    const r = await renderFrames(job(dir, frames, { signatures: () => ['sig-a'] }));
    expect(r.page).toBeNull();
    expect(r.manifest.records).toBe(true);
  });

  test('a record of other samples, another shutter or another segment codec rebuilds', async () => {
    for (const [name, rec] of [['samples', { samples: 4 }], ['shutter', { shutter: 0.25 }], ['codec', { codec: 'x264' }]] as const) {
      const { dir, frames, files, before } = seed(`mismatch-${name}`, recorded, record(rec));
      await expect(renderFrames(job(dir, frames))).rejects.toThrow(/no dev server/);
      expect(files()).toEqual(before);
    }
  });

  test('another signature, or no signature (an unknown scene), rebuilds', async () => {
    for (const sig of ['sig-b', null]) {
      const { dir, frames } = seed(`signature-${sig}`, recorded, record());
      await expect(renderFrames(job(dir, frames, { signatures: () => [sig] }))).rejects.toThrow(/no dev server/);
    }
  });

  test('a segment without its record in a job with records is not complete: resume rebuilds it, the encode refuses it', async () => {
    const { dir, frames } = seed('no-record', recorded, null);
    await expect(renderFrames(job(dir, frames))).rejects.toThrow(/no dev server/);
    const mix = path.join(root, 'mix.wav');
    expect(() => encodeVideo(dir, frames, { mix, encoder: 'x264', quality: '30', preset: 'ultrafast', x264: '' })).toThrow(/not complete/);
  });

  test('a change of the encode quality alone keeps the lossless segments: two encodes, then a resume renders nothing', async () => {
    const { dir, frames, files, before } = seed('quality', recorded, record());
    const mix = path.join(root, 'mix.wav');
    const enc = (quality: string) => encodeVideo(dir, frames, { mix, encoder: 'x264', quality, preset: 'ultrafast', x264: '' });
    expect(frameCount(enc('30').out)).toBe(3);
    expect(frameCount(enc('18').out)).toBe(3);
    const segs = () => files().filter((f) => f.startsWith(SEG));
    expect(segs()).toEqual(before.filter((f) => f.startsWith(SEG)));
    expect((await renderFrames(job(dir, frames, { signatures: () => ['sig-a'] }))).page).toBeNull();
    expect(segs()).toEqual(before.filter((f) => f.startsWith(SEG)));
  });
});
