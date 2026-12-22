import { expect, test } from 'bun:test';
import { PaeCutPicker, paeCutTime, parsePaeCuts, type PaeCut } from '../src/pae/cuts';

const cut = (o: Partial<PaeCut> = {}): PaeCut => ({ event: 'a', track: 'lead', label: '', movie: 0, start: 0, end: 1000, runs: [[o.start ?? 0, 2, 1]], ...o });
const doc = (cuts: PaeCut[]) => ({ schema: 'pae.cuts/1', session: 'a'.repeat(64), revision: 1, sampleRate: 1000, frames: 5000, movies: [{ path: 'user_input/a.webm' }], cuts });

test('the first cut in the list that covers the time shows', () => {
  const list = parsePaeCuts(doc([cut({ event: 'top', start: 500, end: 800 }), cut({ event: 'bed', track: 'bed', end: 2500 })]));
  const p = new PaeCutPicker(list);
  expect([0, 0.499, 0.5, 0.799, 0.8, 2.499, 2.5].map((t) => p.at(t)?.cut.event ?? null)).toEqual(['bed', 'bed', 'top', 'top', 'bed', 'bed', null]);
  expect(p.at(0.6)!.seconds).toBeCloseTo(2.1, 9);
  expect(new PaeCutPicker(list, ['bed']).at(0.6)!.cut.event).toBe('bed');
  expect(new PaeCutPicker(list, []).at(0.6)).toBeNull();
});

test('a cut shorter than a frame shows in that frame', () => {
  const p = new PaeCutPicker(parsePaeCuts(doc([cut({ start: 1005, end: 1010 })])));
  expect(p.at(1)).toBeNull();
  expect(p.at(1, 1 / 30)!.seconds).toBe(2);
  // across the border of two seconds, the top cut wins although it starts in the later one
  const q = new PaeCutPicker(parsePaeCuts(doc([cut({ event: 'top', start: 1005, end: 1010 }), cut({ event: 'bed', end: 1003 })])));
  expect(q.at(0.99, 1 / 30)!.cut.event).toBe('top');
});

test('runs give reversed, slow and jumping movie times', () => {
  const c = cut({ runs: [[0, 1, -1], [500, 3, 0.5], [900, 0, 1]] });
  expect([0, 250, 500, 700, 900, 999].map((s) => paeCutTime(c, s, 1000))).toEqual([1, 0.75, 3, 3.1, 0, 0.099]);
});

test('a cut past the end of its movie shows the cut below', () => {
  const p = new PaeCutPicker(parsePaeCuts(doc([cut({ event: 'top' }), cut({ event: 'bed', runs: [[0, 0, 1]] })])));
  expect(p.at(0.7, 0, new Map([[0, 2.5]]))!.cut.event).toBe('bed');
});

test('a damaged file or a path out of the folder is refused', () => {
  const bad = (edit: (d: ReturnType<typeof doc>) => void) => {
    const d = doc([cut()]);
    edit(d);
    return () => parsePaeCuts(d);
  };
  expect(bad((d) => { d.schema = 'pae.cuts/2'; })).toThrow('version');
  for (const p of ['../a.webm', '/a.webm', 'a/../b.webm', 'C:/a.webm', 'http://x/a.webm', 'a\\b.webm', '']) expect(bad((d) => { d.movies[0]!.path = p; })).toThrow('path');
  expect(bad((d) => { d.cuts[0]!.movie = 1; })).toThrow('movie');
  expect(bad((d) => { d.cuts[0]!.end = 0; })).toThrow('length');
  expect(bad((d) => { d.cuts[0]!.runs = []; })).toThrow('run');
  expect(() => parsePaeCuts(null)).toThrow('version');
});
