import { expect, test } from 'bun:test';
import { at } from '../src/locate';
import { phrase, timingView } from './timing-view';

const O = { syl: true, frames: false, max: 10 };
const one = (v: ReturnType<typeof timingView>, q: string) => {
  const [r] = at(v, q, O);
  const line = r!.line as { i: number } | undefined, syl = r!.syl as { k: number; w: string } | undefined;
  return { t: r!.t, line: line?.i, k: syl?.k, w: syl?.w, gap: r!.gap };
};

test('line n and syl n.k give that line while the line before it still sounds (40 ms overlap)', () => {
  const v = timingView([phrase('A', 1, 2), phrase('B', 1.96, 3)]);
  expect(one(v, 'line 1')).toMatchObject({ t: 1.96, line: 1, k: 0, w: 'B' });
  expect(one(v, 'syl 1.0')).toMatchObject({ t: 1.96, line: 1, k: 0, w: 'B' });
  // a bare time keeps the first line that sounds, as before
  expect(one(v, '1.96')).toMatchObject({ t: 1.96, line: 0, w: 'A' });
});

test('two lines that start at the same time: each query gives its own line', () => {
  const v = timingView([phrase('A', 1, 2), phrase('B', 1, 3)]);
  expect(one(v, 'line 0')).toMatchObject({ t: 1, line: 0, w: 'A' });
  expect(one(v, 'line 1')).toMatchObject({ t: 1, line: 1, w: 'B' });
  expect(one(v, 'syl 1.0')).toMatchObject({ t: 1, line: 1, w: 'B' });
  expect(one(v, '1')).toMatchObject({ line: 0 });
});

test('a line that starts on the end of the line before it', () => {
  const v = timingView([phrase('A', 1, 2), phrase('B', 2, 3)]);
  expect(one(v, 'line 1')).toMatchObject({ t: 2, line: 1, w: 'B' });
  expect(one(v, '2')).toMatchObject({ t: 2, line: 1, w: 'B' });
  expect(one(v, 'line 0')).toMatchObject({ t: 1, line: 0, w: 'A' });
});

test('syl n.k gives that syllable, also when the syllable after it starts at the same time', () => {
  const v = timingView([phrase('A', 1, 2), phrase('B', 1.96, 3, [['b0', 1.96, 1.96], ['b1', 1.96, 2.5], ['b2', 2.5, 3]])]);
  expect(one(v, 'syl 1.0')).toMatchObject({ t: 1.96, line: 1, k: 0 });
  expect(one(v, 'syl 1.1')).toMatchObject({ t: 1.96, line: 1, k: 1 });
  expect(one(v, 'syl 1.2')).toMatchObject({ t: 2.5, line: 1, k: 2 });
});

test('line n names a line that sounds where no other line does: no gap record', () => {
  const v = timingView([phrase('A', 1, 2), phrase('B', 2.5, 3)]);
  const [r] = at(v, 'line 1', O);
  expect(r!.gap).toBeUndefined();
  expect(JSON.parse(JSON.stringify(r))).not.toHaveProperty('gap');
});
