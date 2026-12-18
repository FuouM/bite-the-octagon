// The destination of a render output (rendername.ts): a preview never gets the path of a master.
import { describe, expect, test } from 'bun:test';
import { isMasterName, isMasterScale, newRunId, parseRate, rationalRate, renderOutput, tempOutput } from '../src/rendername';

const base = { project: 'song', f0: 0, f1: 60, frames: 60 };

describe('renderOutput', () => {
  test('a final output of the whole edit is the master MP4 of its scale', () => {
    expect(renderOutput({ ...base, purpose: 'final', scale: 1 })).toMatchObject({ job: 'full', file: 'out/render/full/song-full.mp4', width: 1920, height: 1080 });
    expect(renderOutput({ ...base, purpose: 'final', scale: 2 }).file).toBe('out/render/4k/song-4k.mp4');
  });

  test('a final output refuses a range and a scale under 1', () => {
    expect(() => renderOutput({ ...base, purpose: 'final', scale: 1, f0: 30 })).toThrow(/whole edit/);
    expect(() => renderOutput({ ...base, purpose: 'final', scale: 1, f1: 30 })).toThrow(/whole edit/);
    expect(() => renderOutput({ ...base, purpose: 'final', scale: 0.5 })).toThrow(/whole scale/);
  });

  test('previews at 0.5x and 1x, of any range, never get a master path', () => {
    const masters = new Set([1, 2].map((scale) => renderOutput({ ...base, purpose: 'final', scale }).file));
    const files = new Set<string>();
    for (const scale of [0.5, 1, 2]) {
      for (const [f0, f1] of [[0, 60], [0, 30], [1, 31]]) {
        for (const runId of ['a1', 'b2']) {
          const out = renderOutput({ ...base, purpose: 'preview', scale, f0: f0!, f1: f1!, runId });
          expect(masters.has(out.file)).toBe(false);
          expect(out.file.startsWith('out/render/preview/')).toBe(true);
          files.add(out.file);
        }
      }
    }
    // the size, the frames and the run id are each in the name
    expect(files.size).toBe(3 * 3 * 2);
    expect(renderOutput({ ...base, purpose: 'preview', scale: 0.5, f0: 1, f1: 31, runId: 'r1' }).file).toBe('out/render/preview/song-960x540-f1-31-r1.mp4');
  });

  test('a preview needs a safe run id', () => {
    expect(() => renderOutput({ ...base, purpose: 'preview', scale: 1 })).toThrow(/run id/);
    expect(() => renderOutput({ ...base, purpose: 'preview', scale: 1, runId: '../x' })).toThrow(/run id/);
  });

  test('bad frame ranges', () => {
    expect(() => renderOutput({ ...base, purpose: 'preview', scale: 1, f0: 10, f1: 10, runId: 'a' })).toThrow(/frame range/);
    expect(() => renderOutput({ ...base, purpose: 'preview', scale: 1, f0: 0.5, f1: 10, runId: 'a' })).toThrow(/frame range/);
  });
});

test('tempOutput keeps the folder and the extension', () => {
  expect(tempOutput('out/render/full/song-full.mp4', 'r1')).toBe('out/render/full/song-full.tmp-r1.mp4');
  expect(tempOutput('a.b/c', 'r1')).toBe('a.b/c.tmp-r1');
  expect(() => tempOutput('x.mp4', 'a/b')).toThrow();
});

test('master scales and names', () => {
  expect([0.5, 1, 1.5, 2, 3].map(isMasterScale)).toEqual([false, true, false, true, true]);
  expect(['full', '4k', '3240p', 'preview-1920x1080-0-30', '0_1', 'fullx'].map(isMasterName)).toEqual([true, true, true, false, false, false]);
});

test('rationalRate and parseRate give the rate as num/den in lowest terms (R8)', () => {
  expect(rationalRate(30)).toEqual([30, 1]);
  expect(rationalRate(29.97)).toEqual([2997, 100]);
  expect(rationalRate(23.976)).toEqual([2997, 125]);
  expect(rationalRate(12.5)).toEqual([25, 2]);
  expect(parseRate('30000/1001')).toEqual([30000, 1001]);
  expect(parseRate('60/2')).toEqual([30, 1]);
  expect(parseRate('29.97')).toEqual([2997, 100]);
  expect(parseRate(null)).toBeNull();
  expect(parseRate('0/1')).toBeNull();
  expect(parseRate('1.5/2')).toBeNull();
});

describe('newRunId', () => {
  test('a run id is safe in a file name, and two ids are different', () => {
    const a = newRunId();
    const b = newRunId();
    expect(a).toMatch(/^[a-z0-9]+-[0-9a-f]{8}$/);
    expect(a).not.toBe(b);
    expect(() => renderOutput({ ...base, purpose: 'preview', scale: 1, runId: a })).not.toThrow();
  });
});
