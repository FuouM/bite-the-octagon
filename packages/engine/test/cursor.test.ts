import { describe, expect, it } from 'bun:test';
import { cursorTrack, travelTime, type CursorAct } from '../src/cursor.ts';
import { typing } from '../src/typing.ts';

const ACTS: CursorAct[] = [
  { at: 1, to: [900, 300], click: 'left' },
  { at: 2, to: [300, 800], click: 'double' },
  { at: 3, to: [900, 800], drag: 0.6, via: [[300, 500], [900, 500]] },
  { at: 5, to: [1500, 200] },
];
const track = () => cursorTrack(ACTS, { start: [200, 200], seed: 4 });

describe('cursorTrack', () => {
  it('is at its target, still, when it clicks', () => {
    const c = track();
    for (const t of [1 - 1 / 30, 1, 1.05]) expect([c.at(t).x, c.at(t).y]).toEqual([900, 300]);
    expect(c.at(0.999).down).toBe(false);
    expect(c.at(1)).toMatchObject({ down: true, press: 0, act: 0 });
    expect(c.at(1.1).down).toBe(false);
  });
  it('presses twice for a double click', () => {
    const c = track(), downs = Array.from({ length: 60 }, (_, i) => c.at(2 + i / 200).down);
    expect(downs.filter((d, i) => d && !downs[i - 1])).toHaveLength(2);
  });
  it('drags through its corners and lets go at the end', () => {
    const c = track();
    expect(c.at(3.3)).toMatchObject({ down: true, act: 2 });
    let near = Infinity;
    for (let t = 3; t < 3.6; t += 0.002) near = Math.min(near, Math.hypot(c.at(t).x - 300, c.at(t).y - 500));
    expect(near).toBeLessThan(5);
    expect(c.at(3.6)).toMatchObject({ x: 900, y: 800, down: false });
  });
  it('never jumps, and gives the same place in any order', () => {
    const c = track(), a = [], b = [];
    for (let i = 0; i < 3000; i++) a.push(c.at(i / 500));
    for (let i = 2999; i >= 0; i--) b.unshift(track().at(i / 500));
    expect(a).toEqual(b);
    // the ease starts at about four times the mean speed, so 1/500 s is at most some 40 px
    for (let i = 1; i < a.length; i++) expect(Math.hypot(a[i]!.x - a[i - 1]!.x, a[i]!.y - a[i - 1]!.y)).toBeLessThan(40);
  });
  it('drifts by about a pixel at rest', () => {
    const c = track(), xs = Array.from({ length: 100 }, (_, i) => c.at(6 + i / 20));
    expect(Math.max(...xs.map((p) => Math.hypot(p.x - 1500, p.y - 200)))).toBeLessThan(2);
    expect(new Set(xs.map((p) => p.x)).size).toBeGreaterThan(50);
  });
  it('takes longer for a longer move, and leaves earlier than a flick', () => {
    expect(travelTime(1500)).toBeGreaterThan(travelTime(200));
    const c = cursorTrack([{ at: 1, to: [1900, 200], click: 'left', dur: 0.01 }], { start: [0, 200] });
    expect(c.at(0.7).x).toBeGreaterThan(0);
  });
  it('refuses what a hand cannot do', () => {
    const run = (...acts: CursorAct[]) => () => cursorTrack(acts, { start: [0, 0] });
    expect(run({ at: 1, click: 'left' }, { at: 1.2, to: [1800, 900], click: 'left' })).toThrow('A hand needs 0.469 s');
    expect(run({ at: 1, to: [1800, 900], drag: 0.2 })).toThrow('drags 2012 px');
    expect(run({ at: 1, to: [90, 0], drag: 1 }, { at: 1.5, click: 'left' })).toThrow('still runs');
    expect(run({ at: 2, click: 'left' }, { at: 1, click: 'left' })).toThrow('sort the acts');
  });
});

describe('typing', () => {
  it('ends with the text, at the asked time', () => {
    const k = typing('Hello, world.', { at: 2, end: 4, mistakes: 2, seed: 7 });
    expect(k.at(1.99).text).toBe('');
    expect(k.at(2).n).toBe(1);
    expect(k.end).toBeCloseTo(4, 9);
    expect(k.at(4.001)).toMatchObject({ text: 'Hello, world.', done: true });
  });
  it('makes the asked number of mistakes and puts them right', () => {
    for (let seed = 0; seed < 40; seed++) {
      const k = typing('the quick brown fox', { at: 0, mistakes: 2, seed });
      expect(k.at(99).text).toBe('the quick brown fox');
      expect(k.keys.some((x) => x.key === 'Backspace')).toBe(true);
      // each slip leaves a text that is not a start of the right one
      const bad = k.keys.filter((x, i) => !'the quick brown fox'.startsWith(x.text) && 'the quick brown fox'.startsWith(k.keys[i - 1]?.text ?? ''));
      expect(bad).toHaveLength(2);
      for (let i = 1; i < k.keys.length; i++) expect(k.keys[i]!.t).toBeGreaterThan(k.keys[i - 1]!.t);
    }
  });
  it('types at about the asked speed', () => {
    const text = 'every copy of a copy is a little less than the one before it', k = typing(text, { at: 0, speed: 8 });
    expect(k.keys.length / k.end).toBeGreaterThan(6.5);
    expect(k.keys.length / k.end).toBeLessThan(9.5);
  });
  it('keeps the caret on between keys and blinks it at rest', () => {
    const k = typing('ab', { at: 1 });
    expect(k.at(1.01).caret).toBe(true);
    expect([0.1, 0.6, 1.1].map((d) => k.at(k.end + d).caret)).toEqual([true, false, true]);
  });
  it('takes an empty text and Japanese', () => {
    expect(typing('', { at: 1 }).at(2)).toMatchObject({ text: '', done: true });
    expect(typing('神っぽい', { at: 0, mistakes: 1 }).at(9).text).toBe('神っぽい');
  });
});
