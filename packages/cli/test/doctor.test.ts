// pve doctor checks what pve render uses: the encoder (a short encode), and the command that starts Vite.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { APP, VITE_CMD } from '../src/browser';
import { encoderFinding } from '../src/doctor';
import { probeEncoder } from '../src/render';

// A stand-in for an ffmpeg that lists h264_nvenc but has no NVIDIA driver: NVENC fails as on a host without a GPU,
// libx264 encodes. It runs with the Bun of the test, so it works on every platform.
const dir = mkdtempSync(path.join(tmpdir(), 'pve-doctor-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const fake = path.join(dir, 'ffmpeg.ts');
writeFileSync(fake, [
  'const args = process.argv.slice(2);',
  "if (args.includes('h264_nvenc')) {",
  "  console.error('[h264_nvenc @ 0x5581] Cannot load libcuda.so.1');",
  "  console.error('[vost#0:0/h264_nvenc @ 0x5582] Error while opening encoder - maybe incorrect parameters such as bit_rate, rate, width or height.');",
  '  process.exit(255);',
  '}',
  "process.exit(args.includes('libx264') && args.includes('null') ? 0 : 1);",
].join('\n'));
const NO_GPU = [process.execPath, fake];

describe('encoder check', () => {
  test('NVENC listed but not usable: the finding fails, names the cause and suggests --encoder x264', () => {
    const p = probeEncoder({ encoder: 'nvenc' }, NO_GPU);
    expect(p).toMatchObject({ encoder: 'nvenc', ok: false });
    expect(p.detail).toStartWith('h264_nvenc does not encode: Cannot load libcuda.so.1');
    const f = encoderFinding('nvenc', NO_GPU);
    expect(f.name).toBe('encoder nvenc');
    expect(f.ok).toBe(false);
    expect(f.detail).toContain('Cannot load libcuda.so.1');
    expect(f.detail).toContain('render with --encoder x264');
  });

  test('the requested encoder is the one that is checked', () => {
    expect(encoderFinding('x264', NO_GPU)).toEqual({ name: 'encoder x264', ok: true, detail: 'libx264 encodes (pve render --encoder x264)' });
  });

  test('a missing ffmpeg is a failed probe, not a crash', () => {
    const p = probeEncoder({ encoder: 'x264' }, [path.join(dir, 'no-ffmpeg-here')]);
    expect(p.ok).toBe(false);
  });

  test.skipIf(!Bun.which('ffmpeg'))('the real ffmpeg: the probe runs the arguments of the encode stage', () => {
    const enc = Bun.spawnSync(['ffmpeg', '-hide_banner', '-encoders'], { stdout: 'pipe' }).stdout.toString();
    if (/\slibx264\s/.test(enc)) expect(probeEncoder({ encoder: 'x264' })).toMatchObject({ ok: true });
    // NVENC depends on the GPU of the machine: the probe gives a verdict either way
    expect(typeof probeEncoder({ encoder: 'nvenc' }).ok).toBe('boolean');
  });
});

describe('Vite command', () => {
  test('Vite starts with the Bun that runs pve, not with a bunx on PATH', () => {
    expect(VITE_CMD).toEqual([process.execPath, 'x', '--bun', 'vite']);
    const src = readFileSync(path.join(import.meta.dir, '../src/browser.ts'), 'utf8');
    expect(src).toContain('Bun.spawn([...VITE_CMD,');
    expect(src).not.toMatch(/\['bunx'/);
  });

  test('the command runs in app/', () => {
    const r = Bun.spawnSync([...VITE_CMD, '--version'], { cwd: APP, stdout: 'pipe', stderr: 'pipe', timeout: 60_000 });
    expect(r.exitCode).toBe(0);
    expect(r.stdout.toString()).toStartWith('vite/');
  });
});
