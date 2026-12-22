// Text that a person types: `typing` gives each key its time, and the text at any time as a pure function of it. The gaps
// between the keys are uneven: a pause before a word and after a mark, a fast second key of a pair. With `mistakes`, a
// finger hits the key next to the right one, and the hand goes back with Backspace. Use it for a prompt, a search box or a
// chat. For words that appear as they are sung, use `streamed` of lyricline.ts.
import { rnd } from './util';

export interface TypingOpts {
  /** The time of the first key (s). */
  at: number;
  /** The time of the last key (s). Without it the text takes the time that `speed` gives. */
  end?: number;
  /** Keys per second (default 8). A fast typist reaches 12. */
  speed?: number;
  /** How many wrong keys (default 0). */
  mistakes?: number;
  seed?: number;
}

export interface Key {
  /** When it goes down (s). */
  t: number;
  /** The character, or `Backspace`. */
  key: string;
  /** The text after it. */
  text: string;
}

export interface TypedState {
  text: string;
  /** How many keys went down. The key that is down now is `keys[n - 1]` while `since` is short. */
  n: number;
  /** Seconds since the last key (negative before the first one). */
  since: number;
  /** The caret shows: it stays on while keys go down and blinks at rest. */
  caret: boolean;
  done: boolean;
}

const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
/** The key next to `ch` on a QWERTY board, in the same case, or null for a character that is not a letter. */
function slip(ch: string, r: () => number): string | null {
  const low = ch.toLowerCase(), row = ROWS.find((x) => x.includes(low));
  if (!row) return null;
  const i = row.indexOf(low), j = i === 0 ? 1 : i === row.length - 1 ? i - 1 : i + (r() < 0.5 ? -1 : 1);
  return ch === low ? row[j]! : row[j]!.toUpperCase();
}

export class Typing {
  readonly keys: Key[] = [];

  constructor(readonly text: string, private o: TypingOpts) {
    const r = rnd(o.seed ?? 1), chars = [...text], gap = 1 / (o.speed ?? 8);
    // the places of the mistakes: letters, not the last three, so each one can be seen and put right
    const letters = chars.flatMap((ch, i) => (i < chars.length - 3 && slip(ch, () => 0) ? [i] : []));
    const wrong = new Set<number>();
    for (let k = Math.min(o.mistakes ?? 0, letters.length); k > 0; k--) wrong.add(letters.splice(Math.floor(r() * letters.length), 1)[0]!);
    let t = 0, cur: string[] = [];
    const press = (key: string, wait: number) => {
      if (this.keys.length) t += wait;
      cur = key === 'Backspace' ? cur.slice(0, -1) : [...cur, key];
      this.keys.push({ t, key, text: cur.join('') });
    };
    const wait = (i: number) => {
      const ch = chars[i]!, prev = chars[i - 1] ?? '';
      const k = /[.,!?;:\u3001\u3002]/.test(prev) ? 2.2 : prev === ' ' || prev === '\n' ? 1.35 : ch === prev ? 0.75 : /[A-Z]/.test(ch) ? 1.3 : 0.9;
      return gap * k * Math.exp((r() - 0.5) * 0.8);
    };
    for (let i = 0; i < chars.length; i++) {
      if (wrong.has(i)) {
        press(slip(chars[i]!, r)!, wait(i));
        // the eye is a key or two behind the hand
        const more = Math.min(Math.floor(r() * 3), chars.length - i - 1);
        for (let k = 1; k <= more; k++) press(chars[i + k]!, wait(i + k));
        for (let k = 0; k <= more; k++) press('Backspace', k ? gap * 0.8 : gap * 2.6);
        press(chars[i]!, gap * 1.8);
      } else press(chars[i]!, wait(i));
    }
    const last = this.keys.at(-1)?.t ?? 0, k = o.end !== undefined && last > 0 ? (o.end - o.at) / last : 1;
    if (k <= 0) throw new Error(`typing: the end ${o.end} s is not after the start ${o.at} s`);
    for (const key of this.keys) key.t = o.at + key.t * k;
  }

  /** The time of the last key (s). */
  get end() { return this.keys.at(-1)?.t ?? this.o.at; }

  /** The text at `t` (s). */
  at(t: number): TypedState {
    let n = 0;
    while (n < this.keys.length && this.keys[n]!.t <= t) n++;
    const since = t - (n ? this.keys[n - 1]!.t : this.o.at);
    // on for the first half second after a key, then half a second off and half a second on
    const caret = ((since % 1) + 1) % 1 < 0.5;
    return { text: n ? this.keys[n - 1]!.text : '', n, since, caret, done: n === this.keys.length };
  }
}

/** The keys of `text`. Make it once in `init`, then ask it for each frame. */
export const typing = (text: string, o: TypingOpts) => new Typing(text, o);
