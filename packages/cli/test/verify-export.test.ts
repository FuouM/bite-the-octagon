// pve verify-export on small MP4 files that ffmpeg makes in a temp folder. Skips when ffmpeg, ffprobe, libx264 or AAC is missing.
import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { exportChecks, spanCheck, streamSpan, verifyExport, type Check, type ExportTarget } from '../src/verify-export';

function haveFfmpeg(): boolean {
  if (!Bun.which('ffmpeg') || !Bun.which('ffprobe')) return false;
  const r = Bun.spawnSync(['ffmpeg', '-hide_banner', '-encoders'], { stdout: 'pipe', stderr: 'ignore' });
  const list = r.stdout.toString();
  return r.exitCode === 0 && /\blibx264\b/.test(list) && /\baac\b/.test(list);
}
const FF = haveFfmpeg();
function haveWebm(): boolean {
  if (!FF) return false;
  const list = Bun.spawnSync(['ffmpeg', '-hide_banner', '-encoders'], { stdout: 'pipe', stderr: 'ignore' }).stdout.toString();
  return /\blibvpx-vp9\b/.test(list) && /\blibopus\b/.test(list);
}

const SIZE: [number, number] = [320, 240];
let dir = '';
let mix = '';

function ff(...args: string[]): void {
  const r = Bun.spawnSync(['ffmpeg', '-nostdin', '-y', '-v', 'error', ...args], { stdout: 'ignore', stderr: 'pipe' });
  if (r.exitCode !== 0) throw new Error(`ffmpeg ${args.join(' ')}: ${r.stderr.toString()}`);
}

/** An MP4 with `video` seconds of black at `rate` and the mix from `audioAt` for `audio` seconds (no audio when 0). */
function mp4(name: string, o: { video?: number; rate?: string; audio?: number; audioAt?: number } = {}): string {
  const file = path.join(dir, `${name}.mp4`);
  const v = ['-f', 'lavfi', '-i', `color=black:size=${SIZE.join('x')}:duration=${o.video ?? 2}:rate=${o.rate ?? '30'}`];
  const audio = o.audio ?? 2;
  const a = audio === 0 ? [] : [...(o.audioAt ? ['-itsoffset', String(o.audioAt)] : []), '-t', String(audio), '-i', mix];
  ff(...v, ...a, '-c:v', 'libx264', '-preset', 'ultrafast', ...(audio === 0 ? [] : ['-c:a', 'aac']), '-t', '2', file);
  return file;
}

const target = (fps = 30): ExportTarget => ({ id: 'fixture', dir, song: { prompt: { mixPath: mix } }, resolved: { duration: 2, size: SIZE, fps } });
const byName = (checks: Check[]) => Object.fromEntries(checks.map((c) => [c.name, c]));
const failed = (checks: Check[]) => checks.filter((c) => c.status !== 'pass').map((c) => c.name);

describe.skipIf(!FF)('verify-export on ffmpeg files', () => {
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'pve-verify-'));
    mix = path.join(dir, 'mix.wav');
    ff('-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=44100', '-ac', '2', mix);
  });
  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('passes the 2 s control', () => {
    const log = spyOn(console, 'log').mockImplementation(() => {});
    try {
      const file = mp4('control');
      expect(failed(exportChecks(target(), file))).toEqual([]);
      expect(verifyExport(target(), file)).toBe(true);
    } finally {
      log.mockRestore();
    }
  });

  it.skipIf(!haveWebm())('passes a WebM of VP9 and Opus, and fails H.264 and AAC in a file named .webm', () => {
    const webm = path.join(dir, 'control.webm');
    ff('-i', mp4('webm-source'), '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-c:a', 'libopus', '-t', '2', webm);
    expect(failed(exportChecks(target(), webm))).toEqual([]);
    const wrong = path.join(dir, 'wrong.webm');
    copyFileSync(mp4('webm-wrong'), wrong);
    expect(failed(exportChecks(target(), wrong))).toEqual(['video', 'audio']);
  });

  it('fails 0.55 s of audio in a 2 s video, with the shortfall in the audio timing check only', () => {
    const log = spyOn(console, 'log').mockImplementation(() => {});
    try {
      const file = mp4('short-audio', { audio: 0.55 });
      const checks = exportChecks(target(), file);
      expect(failed(checks)).toEqual(['audio timing']);
      expect(byName(checks)['audio timing']!.detail).toStartWith('ends 1.450 s short');
      expect(byName(checks).decode!.detail).toBe('no stream errors');
      expect(verifyExport(target(), file)).toBe(false);
    } finally {
      log.mockRestore();
    }
  });

  it('fails audio that starts 0.5 s late', () => {
    const checks = exportChecks(target(), mp4('late-audio', { audioAt: 0.5 }));
    expect(failed(checks)).toEqual(['audio timing']);
    expect(byName(checks)['audio timing']!.detail).toMatch(/^starts 0\.[45]\d\d s late/);
  });

  it('fails a video stream that ends 0.8 s short while the audio keeps the container at 2 s', () => {
    const checks = exportChecks(target(), mp4('short-video', { video: 1.2 }));
    expect(byName(checks).duration!.status).toBe('pass');
    expect(failed(checks)).toEqual(['video timing']);
    expect(byName(checks)['video timing']!.detail).toStartWith('ends 0.800 s short');
  });

  it('fails a file with no audio stream', () => {
    const checks = exportChecks(target(), mp4('no-audio', { audio: 0 }));
    expect(failed(checks)).toEqual(['audio', 'audio timing']);
  });

  it('compares the frame rate as a number: 2997/100 and 30000/1001 are 29.97 fps, 30 is not', () => {
    const decimal = mp4('decimal-fps', { rate: '29.97' });
    const ntsc = mp4('ntsc-fps', { rate: '30000/1001' });
    expect(failed(exportChecks(target(29.97), decimal))).toEqual([]);
    expect(failed(exportChecks(target(30000 / 1001), decimal))).toEqual([]);
    expect(failed(exportChecks(target(29.97), ntsc))).toEqual([]);
    expect(failed(exportChecks(target(30), decimal))).toEqual(['video']);
    expect(failed(exportChecks(target(30), ntsc))).toEqual(['video']);
    expect(failed(exportChecks(target(29.97), mp4('fps-30')))).toEqual(['video']);
  });
});

describe('stream timing from packets', () => {
  const audio = { index: 1, codec_type: 'audio', sample_rate: '44100', start_time: '0.000000', duration: '2.000000' };

  it('leaves out discarded packets and applies skip samples', () => {
    const span = streamSpan(audio, [
      { stream_index: 1, pts_time: '-0.023220', duration_time: '0.023220', flags: 'KD_', side_data_list: [{ skip_samples: 1024 }] },
      { stream_index: 1, pts_time: '0.000000', duration_time: '0.023220', flags: 'K__', side_data_list: [{ skip_samples: 441 }] },
      { stream_index: 0, pts_time: '5.000000', duration_time: '0.033333', flags: 'K__' },
      { stream_index: 1, pts_time: '1.976780', duration_time: '0.023220', flags: 'K__', side_data_list: [{ discard_padding: 882 }] },
    ]);
    expect(span?.source).toBe('packets');
    expect(span!.start).toBeCloseTo(0.01, 6);
    expect(span!.end).toBeCloseTo(1.98, 6);
  });

  it('uses the stream header when a packet has no time, and is indeterminate when the header has no times too', () => {
    const noTime = [{ stream_index: 1, pts_time: 'N/A', duration_time: '0.023220', flags: 'K__' }];
    expect(streamSpan(audio, noTime)).toEqual({ start: 0, end: 2, source: 'stream header' });
    const bare = { index: 1, codec_type: 'audio', sample_rate: '44100' };
    expect(streamSpan(bare, noTime)).toBeUndefined();
    expect(streamSpan(bare, [])).toBeUndefined();
    expect(spanCheck('audio timing', undefined, 2, true).status).toBe('indeterminate');
  });

  it('passes within 0.05 s and fails beyond it, at the start and at the end', () => {
    expect(spanCheck('audio timing', { start: 0.04, end: 1.96, source: 'packets' }, 2, true).status).toBe('pass');
    expect(spanCheck('audio timing', { start: -0.023, end: 2.02, source: 'packets' }, 2, true).status).toBe('pass');
    expect(spanCheck('audio timing', { start: 0.06, end: 2, source: 'packets' }, 2, true).detail).toStartWith('starts 0.060 s late');
    expect(spanCheck('audio timing', { start: 0, end: 1.94, source: 'packets' }, 2, true).detail).toStartWith('ends 0.060 s short');
    expect(spanCheck('audio timing', { start: 0, end: 2.06, source: 'packets' }, 2, true).detail).toStartWith('ends 0.060 s late');
    expect(spanCheck('audio timing', undefined, 2, false)).toEqual({ name: 'audio timing', status: 'fail', detail: 'no stream' });
  });
});
