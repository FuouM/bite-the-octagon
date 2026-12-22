import { describe, expect, it } from 'bun:test';
import { atoms, breakLines, drawBlock, textBlock, type TimedText } from '../src/textblock.ts';

/** 10 px for a Latin character, 20 px for a Japanese one. */
const w = (s: string) => [...s].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2fff ? 20 : 10), 0);
const parts = (s: string) => atoms(s).map((a) => s.slice(a.from, a.to));

describe('atoms', () => {
  it('splits Latin at spaces and after dashes', () => {
    expect(parts('a well-known fact \u2014 so')).toEqual(['a', 'well-', 'known', 'fact', '\u2014', 'so']);
    expect(parts('at -12 px')).toEqual(['at', '-12', 'px']);
  });
  it('keeps the marks of Japanese with their characters', () => {
    expect(parts('「神っぽい」ね、ちょー')).toEqual(['「神っ', 'ぽ', 'い」', 'ね、', 'ちょー']);
  });
  it('does not split a Latin word in Japanese text', () => {
    expect(parts('君のLove song')).toEqual(['君', 'の', 'Love', 'song']);
  });
});

describe('breakLines', () => {
  const T = 'they said that it would never come back again';
  it('greedy fills each line', () => {
    expect(breakLines(T, w, 400, { mode: 'greedy' })).toEqual(['they said that it would never come back', 'again']);
  });
  it('balance gives lines of near-equal width, in the same number of lines', () => {
    const l = breakLines(T, w, 400);
    expect(l).toHaveLength(2);
    expect(Math.abs(w(l[0]!) - w(l[1]!))).toBeLessThanOrEqual(60);
    expect(l.join(' ')).toBe(T);
  });
  it('rag leaves no short last line', () => {
    const l = breakLines(T, w, 400, { mode: 'rag' });
    expect(w(l[1]!)).toBeGreaterThanOrEqual(120);
  });
  it('keeps an article and a number with the next word', () => {
    expect(breakLines('we all went to a party', w, 160)).toEqual(['we all went', 'to a party']);
    for (const l of breakLines('a line of 12 px and a line of 14 px here', w, 170)) expect(l).not.toMatch(/(\ba|\d)$/);
  });
  it('takes a number of lines, a newline, a word wider than the block and an empty text', () => {
    expect(breakLines('one two three four', w, 999, { lines: 2 })).toEqual(['one two', 'three four']);
    expect(breakLines('one\ntwo', w, 999)).toEqual(['one', 'two']);
    expect(breakLines('an incomprehensibility here', w, 100)).toEqual(['an', 'incomprehensibility', 'here']);
    expect(breakLines('  ', w, 100)).toEqual([]);
  });
  it('never starts a Japanese line with a closing mark or a small kana', () => {
    const jp = '愛とか恋とか、全部くだらないって言っちゃったら「それっぽい」よね。';
    for (let max = 60; max <= 660; max += 20) {
      const l = breakLines(jp, w, max);
      expect(l.join('')).toBe(jp);
      for (const s of l) expect(s).not.toMatch(/^[、。」っゃ]|「$/);
      for (const s of l) if (atoms(s).length > 1) expect(w(s)).toBeLessThanOrEqual(max);
    }
  });
});

describe('Japanese words', () => {
  it('a balanced break does not split a run of kanji or katakana', () => {
    expect(breakLines('カオが→鈍器になっちゃうヨ', w, 240)).toEqual(['カオが→鈍器に', 'なっちゃうヨ']);
    expect(breakLines('足が→タガメになっちゃうヨ', w, 240)).toEqual(['足が→タガメに', 'なっちゃうヨ']);
  });
});

describe('textBlock', () => {
  const sung: TimedText[] = [{ text: 'they said', start: 1 }, { text: ' that it would', start: 2 }, { text: ' never come back', start: 3 }];
  it('gives each word its last place and its time', () => {
    const b = textBlock(sung, w, { max: 200, leading: 30, align: 'center' });
    expect(b.words.map((x) => x.start)).toEqual([1, 1, 2, 2, 2, 3, 3, 3]);
    expect(b.h).toBe(b.lines.length * 30);
    for (const l of b.lines) expect(l.x).toBe(-l.w / 2);
    for (const x of b.words) {
      const l = b.lines[x.line]!;
      expect(l.text.slice((x.x - l.x) / 10).startsWith(x.text)).toBe(true);
    }
  });
  it('splits a word at the time of its parts', () => {
    const b = textBlock([{ text: 'be', start: 1 }, { text: 'lieve', start: 2 }], w, { max: 200, leading: 30 });
    expect(b.words.map((x) => [x.text, x.x, x.start])).toEqual([['be', 0, 1], ['lieve', 20, 2]]);
  });
  it('draws the words that show at t, and no word moves later', () => {
    const b = textBlock(sung, w, { max: 200, leading: 30 });
    const at = (t: number) => {
      const seen: string[] = [];
      drawBlock({ fillText: (s: string, x: number, y: number) => seen.push(`${s}@${x},${y}`) } as unknown as CanvasRenderingContext2D, b, 5, 7, t);
      return seen;
    };
    expect(at(0)).toEqual([]);
    expect(at(1)).toHaveLength(2);
    expect(at(3).slice(0, 5)).toEqual(at(2));
  });
});
