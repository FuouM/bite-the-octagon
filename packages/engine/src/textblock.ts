// Text over several lines: where the lines break, and a block that shows its words on their times.
// A greedy wrap fills each line and leaves what is left: often one short word alone under a full line. `breakLines`
// looks at all the breaks of the text at once and takes the best set: lines of the same width (`balance`, for a lyric
// or a title) or full lines with no short last line (`rag`, for a paragraph). It keeps "a | party" and "12 | px"
// together, and Japanese breaks follow the line-start and line-end rules (kinsoku).
// `textBlock` lays the whole text out first. A word that shows later has its place from the start, so a line that is
// sung word by word never jumps to another row.
import type { Line } from './lyrics';

/** The width of a string (px), such as `(s) => c.measureText(s).width`. */
export type Measure = (s: string) => number;

/** `balance`: lines of near-equal width. `rag`: full lines, no short last line. `greedy`: fill each line in turn. */
export type BreakMode = 'balance' | 'rag' | 'greedy';

export interface BreakOpts {
  /** Default `balance`. */
  mode?: BreakMode;
  /** Break into this many lines, when the text allows it and they fit (default: the fewest that fit). */
  lines?: number;
}

/** A part of the text that no break splits: `text.slice(from, to)`. White space after it is not in it. */
export interface Atom { from: number; to: number }

/** Characters that must not start a line: closing marks, small kana, the long mark. */
const NO_START = '、。，．・：；？！゛゜ヽヾゝゞ々〻ー’”）〕］｝〉》」』】〙〗〟…‥〜～ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶ),.!?:;]}%％';
/** Characters that must not end a line: opening marks. */
const NO_END = '‘“（〔［｛〈《「『【〘〖〝([{#＃￥';
const CJK = /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const HIRAGANA = /[\u3041-\u309f]/;
const KATAKANA = /[\u30a1-\u30ff]/;
const KANJI = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3005]/;
/** Words that lean on the next one: a break after them reads as a stumble. */
const LEAN = new Set(['a', 'an', 'the', 'my', 'your', 'his', 'her', 'its', 'our', 'their', 'no', 'mr.', 'mrs.', 'ms.', 'dr.', 'st.']);
const PREP = new Set(['of', 'to', 'in', 'on', 'at', 'by', 'for', 'from', 'with', 'and', 'or', 'but', 'as', 'if', 'than', 'that', 'is', 'are', 'was', 'be', "i'm", "don't", 'not']);

/** The parts of `text` between its possible breaks: Latin words, and Japanese characters with the marks that must stay with them. */
export function atoms(text: string): Atom[] {
  const out: Atom[] = [];
  let from = -1;
  let prev = '';
  let i = 0;
  for (const ch of text) {
    const at = i;
    i += ch.length;
    if (/\s/.test(ch) && ch !== '\u00a0') {
      if (from >= 0) out.push({ from, to: at });
      from = -1;
      prev = '';
      continue;
    }
    if (from < 0) from = at;
    else {
      // between two characters with no space, a line can break next to a Japanese one, or after a dash
      const joint = CJK.test(prev) || CJK.test(ch) || prev === '\u2014' || prev === '\u2013' || prev === '-';
      const held = NO_START.includes(ch) || NO_END.includes(prev) || (ch === prev && '\u2026\u2014\u2015'.includes(ch)) || (prev === '-' && !/[A-Za-z]/.test(ch));
      if (joint && !held) {
        out.push({ from, to: at });
        from = at;
      }
    }
    prev = ch;
  }
  if (from >= 0) out.push({ from, to: text.length });
  return out;
}

/** What a break after atom `a` costs, on the scale of the squared width error of a line. */
function breakCost(text: string, a: Atom, next: Atom): number {
  const last = text[a.to - 1]!, first = text[next.from]!;
  if (/[.!?;:,\u2014\u3001\u3002\uff01\uff1f\u2026]/.test(last) && !LEAN.has(text.slice(a.from, a.to).toLowerCase())) return -0.02;
  if (CJK.test(last) || CJK.test(first)) {
    // Japanese reads in phrases that end in hiragana. A run of kanji or of katakana is a word, and a line that starts
    // with hiragana can split a word from its ending
    if (a.to !== next.from) return 0;
    if ((KANJI.test(last) && KANJI.test(first)) || (KATAKANA.test(last) && KATAKANA.test(first))) return 0.2;
    return HIRAGANA.test(first) ? (HIRAGANA.test(last) ? 0.05 : 0.1) : 0;
  }
  if (last === '-') return 0.03;
  const w = text.slice(a.from, a.to).toLowerCase().replace(/\u2019/g, "'");
  if (LEAN.has(w) || /^[a-z&]$/.test(w) || /^\d[\d.,]*$/.test(w)) return 0.12;
  return PREP.has(w) ? 0.02 : 0;
}

/** The lines of one paragraph as ranges of atoms, [from, to). */
function solve(text: string, at: readonly Atom[], width: Measure, max: number, o: BreakOpts): [number, number][] {
  const n = at.length;
  const w = (a: number, b: number) => width(text.slice(at[a]!.from, at[b - 1]!.to));
  // the greedy lines: they give the smallest number of lines
  const greedy: [number, number][] = [];
  for (let a = 0; a < n;) {
    let b = a + 1;
    while (b < n && w(a, b + 1) <= max) b++;
    greedy.push([a, b]);
    a = b;
  }
  const mode = o.mode ?? 'balance';
  const k = Math.min(n, Math.max(greedy.length, o.lines ?? 0));
  if (mode === 'greedy' || k < 2) return greedy;
  // best[l][b]: the cost of the first b atoms on l lines
  const goal = mode === 'balance' ? Math.min(max, w(0, n) / k) : max;
  let best = new Float64Array(n + 1).fill(Infinity);
  best[0] = 0;
  const back: Int32Array[] = [];
  for (let l = 1; l <= k; l++) {
    const next = new Float64Array(n + 1).fill(Infinity), from = new Int32Array(n + 1).fill(-1);
    for (let a = l - 1; a < n; a++) {
      if (best[a] === Infinity) continue;
      for (let b = a + 1; b <= n - (k - l); b++) {
        const lw = w(a, b);
        // an atom wider than the block stands alone
        if (lw > max && b > a + 1) break;
        if (l === k && b < n) continue;
        const e = (lw - goal) / max;
        let c = e * e;
        if (l === k) {
          if (mode === 'rag') c = lw < max * 0.3 ? 0.3 : 0;
          if (b - a === 1 && n > k && !CJK.test(text[at[a]!.from]!)) c += 0.08;
        } else c += breakCost(text, at[b - 1]!, at[b]!);
        if (best[a]! + c < next[b]!) {
          next[b] = best[a]! + c;
          from[b] = a;
        }
      }
    }
    best = next;
    back.push(from);
  }
  if (best[n] === Infinity) return greedy;
  const out: [number, number][] = [];
  for (let l = k, b = n; l > 0; l--) {
    const a = back[l - 1]![b]!;
    out.unshift([a, b]);
    b = a;
  }
  return out;
}

/** The atoms of each line of `text` in lines of at most `max` px. A newline always breaks. */
function lineAtoms(text: string, width: Measure, max: number, o: BreakOpts): Atom[][] {
  const out: Atom[][] = [];
  let off = 0;
  for (const par of text.split('\n')) {
    const at = atoms(par);
    if (at.length) for (const [a, b] of solve(par, at, width, max, o)) out.push(at.slice(a, b).map((x) => ({ from: x.from + off, to: x.to + off })));
    off += par.length + 1;
  }
  return out;
}

/** `text` in lines of at most `max` px (`width` measures a string). A word wider than `max` stands on a line of its own. */
export function breakLines(text: string, width: Measure, max: number, o: BreakOpts = {}): string[] {
  return lineAtoms(text, width, max, o).map((l) => text.slice(l[0]!.from, l[l.length - 1]!.to));
}

/** A part of a text and the time it shows (s). */
export interface TimedText { text: string; start: number }

/** The English of a line as timed parts, phrase by phrase. */
export const glossParts = (L: Line): TimedText[] => (L.written?.phrases ?? []).map((p, i) => ({ text: (i ? ' ' : '') + p.text, start: p.start }));
/** The line as written as timed parts, unit by unit. */
export const writtenParts = (L: Line): TimedText[] => (L.written?.units ?? []).map((u) => ({ text: u.glyph, start: u.start }));

/** One word (or one Japanese character with its marks) of a block, at its place. A word whose parts have different times is split at them. */
export interface BlockWord {
  text: string;
  line: number;
  /** Px from the origin of the block: the left edge, and the baseline. */
  x: number;
  y: number;
  w: number;
  /** When it shows (s), -Infinity for a text with no times. */
  start: number;
}

export interface TextBlock {
  lines: { text: string; x: number; y: number; w: number }[];
  words: BlockWord[];
  /** The width of the widest line, and the height from the first baseline to the last plus one leading. */
  w: number;
  h: number;
}

export interface BlockOpts extends BreakOpts {
  /** The widest a line can be (px). */
  max: number;
  /** Px from baseline to baseline. */
  leading: number;
  /** Where the origin is on each line (default left). */
  align?: 'left' | 'center' | 'right';
}

/**
 * Lays a text out with every word at its last place. `text` is a string, or timed parts (`glossParts(line)`), which are
 * joined as they are. Make it once (in init, or when the text changes) and draw it with `drawBlock`.
 */
export function textBlock(text: string | readonly TimedText[], width: Measure, o: BlockOpts): TextBlock {
  const parts = typeof text === 'string' ? [{ text, start: -Infinity }] : text;
  const all = parts.map((p) => p.text).join('');
  // the text offset where each part ends
  let end = 0;
  const ends = parts.map((p) => (end += p.text.length));
  const lines: TextBlock['lines'] = [], words: BlockWord[] = [];
  lineAtoms(all, width, o.max, o).forEach((at, i) => {
    const from = at[0]!.from, line = all.slice(from, at[at.length - 1]!.to), w = width(line), y = i * o.leading;
    const x = o.align === 'center' ? -w / 2 : o.align === 'right' ? -w : 0;
    lines.push({ text: line, x, y, w });
    for (const a of at) {
      for (let p = ends.findIndex((e) => e > a.from), s = a.from; s < a.to; p++) {
        const e = Math.min(a.to, ends[p]!);
        if (e <= s) continue;
        const word = all.slice(s, e), ww = width(word);
        // the end of the word in its line, less the word: the kerning before it stays
        words.push({ text: word, line: i, x: x + width(all.slice(from, e)) - ww, y, w: ww, start: parts[p]!.start });
        s = e;
      }
    }
  });
  return { lines, words, w: lines.reduce((m, l) => Math.max(m, l.w), 0), h: lines.length * o.leading };
}

/**
 * Draws the words of a block that show at `t` (default: all), with the origin at (x, y): the baseline of the first line.
 * The font, the fill and `letterSpacing` are those of the context, and must be those that the block was measured with.
 * `each(word, i)` runs before a word: change the style for it, or return false to leave it out.
 */
export function drawBlock(c: CanvasRenderingContext2D, b: TextBlock, x: number, y: number, t = Infinity, each?: (w: BlockWord, i: number) => boolean | void) {
  const { textAlign, textBaseline } = c;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  b.words.forEach((w, i) => {
    if (w.start > t || each?.(w, i) === false) return;
    c.fillText(w.text, x + w.x, y + w.y);
  });
  c.textAlign = textAlign;
  c.textBaseline = textBaseline;
}
