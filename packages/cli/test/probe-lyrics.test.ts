import { expect, test } from 'bun:test';
import { judgeSyllable, lyricTargets, sungSyllables } from '../src/probe';
import { phrase, timingView } from './timing-view';

test('a sync-only syllable such as (o) is not looked for on screen, but is counted', () => {
  const v = timingView([phrase('(o)', 1, 1.2)]);
  expect(sungSyllables(v, 1, 2)).toEqual([]);
  expect(lyricTargets(v, 1, 2)).toMatchObject({ sung: [], ghost: 1, noFrame: 0 });
  // the ghost stays in the timing
  expect(v.timing.syllables.map((s) => s.text)).toEqual(['(o)']);
});

test('a sung syllable with no mark on screen still fails the check', () => {
  const v = timingView([phrase('x', 1, 1.2, [['(o)', 1, 1.05], ['x', 1.05, 1.2]])]);
  const got = sungSyllables(v, 1, 2);
  expect(got).toEqual([{ t: 1.125, syl: 'x', word: 'x' }]);
  expect(judgeSyllable([], got[0]!.syl, got[0]!.word)).toBe('missing');
  expect(judgeSyllable([{ name: 'syl:x', clip: 'c', x: 10, y: 10, w: 20, h: 20 }], 'x', 'x')).toBe('shown');
});

test('a syllable is checked a little after its start, as before', () => {
  expect(sungSyllables(timingView([phrase('x', 1, 1.5)]), 1, 2)).toEqual([{ t: 1.08, syl: 'x', word: 'x' }]);
});

test('near the end of the range the check stays inside [start, to), on a frame of the range, or is not made', () => {
  const at = (start: number) => lyricTargets(timingView([phrase('x', start, 2.3)]), 1, 2);
  // 0.4 ms before the end: no 30 fps frame of [1, 2) shows it
  expect(at(1.9996)).toMatchObject({ sung: [], noFrame: 1 });
  // on the end: the syllable is in the next range
  expect(at(2)).toMatchObject({ sung: [], noFrame: 0 });
  expect(lyricTargets(timingView([phrase('x', 2, 2.3)]), 2, 3).sung).toEqual([{ t: 2.08, syl: 'x', word: 'x' }]);
  // one frame before the end: checked on that frame
  const last = at(2 - 1 / 30).sung;
  expect(last).toHaveLength(1);
  expect(last[0]!.t).toBeGreaterThanOrEqual(2 - 1 / 30);
  expect(last[0]!.t).toBeLessThan(2);
  // the check would fall past the end: the last frame of the range takes it
  expect(at(1.95).sung[0]!.t).toBeCloseTo(59 / 30, 9);
});
