// The files of a render on disk (renderfiles.ts): a segment clear keeps other files, a failed output keeps the earlier file.
import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkOutput, clearSegments, promoteOutput } from '../src/renderfiles';

const root = mkdtempSync(path.join(tmpdir(), 'pve-renderfiles-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const hash = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');

function ffmpeg(...args: string[]) {
  const r = Bun.spawnSync(['ffmpeg', '-nostdin', '-v', 'error', '-y', ...args]);
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
}

describe('clearSegments', () => {
  test('removes segments, their records, unfinished segments and the concat list only', () => {
    const dir = path.join(root, 'clear');
    mkdirSync(dir, { recursive: true });
    for (const f of ['000000-000060.mkv', '000000-000060.json', '000060-000090.mkv.part', 'segments.txt', 'song-full.mp4', 'notes.txt', '00000-000060.mkv']) writeFileSync(path.join(dir, f), f);
    expect(clearSegments(dir)).toEqual(['000000-000060.json', '000000-000060.mkv', '000060-000090.mkv.part', 'segments.txt']);
    expect(readdirSync(dir).sort()).toEqual(['00000-000060.mkv', 'notes.txt', 'song-full.mp4']);
    expect(readFileSync(path.join(dir, 'song-full.mp4'), 'utf8')).toBe('song-full.mp4');
  });

  test('a missing folder is no error', () => {
    expect(clearSegments(path.join(root, 'none'))).toEqual([]);
  });
});

describe('promoteOutput', () => {
  const dest = path.join(root, 'promote', 'song-full.mp4');
  mkdirSync(path.dirname(dest), { recursive: true });
  ffmpeg('-f', 'lavfi', '-i', 'color=black:duration=0.2:size=64x36:rate=30', '-c:v', 'libx264', '-preset', 'ultrafast', dest);
  const before = hash(dest);

  test('a file that ffprobe rejects is removed and the destination stays', () => {
    const tmp = path.join(path.dirname(dest), 'song-full.tmp-a.mp4');
    writeFileSync(tmp, 'not a video');
    expect(checkOutput(tmp)).not.toBeNull();
    expect(() => promoteOutput(tmp, dest)).toThrow(/stays as it was/);
    expect(existsSync(tmp)).toBe(false);
    expect(hash(dest)).toBe(before);
  });

  test('a missing file is a failure', () => {
    expect(() => promoteOutput(path.join(root, 'promote', 'absent.mp4'), dest)).toThrow(/was not written/);
    expect(hash(dest)).toBe(before);
  });

  test('a good file replaces the destination', () => {
    const tmp = path.join(path.dirname(dest), 'song-full.tmp-b.mp4');
    ffmpeg('-f', 'lavfi', '-i', 'color=white:duration=0.2:size=64x36:rate=30', '-c:v', 'libx264', '-preset', 'ultrafast', tmp);
    const fresh = hash(tmp);
    promoteOutput(tmp, dest);
    expect(existsSync(tmp)).toBe(false);
    expect(hash(dest)).toBe(fresh);
  });
});
