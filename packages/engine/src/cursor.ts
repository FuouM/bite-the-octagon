// A mouse cursor that moves as a hand moves it. `cursorTrack` takes a list of acts (go there and click at this time, drag
// this for so long) and gives the cursor at any time, as a pure function of it. A move takes the time that a hand needs for
// its distance, bends a little, eases out, passes its goal by a few px and comes back, and arrives just before its click.
// A drag is a press that moves. An act that a hand has no time for throws, with the numbers: a cursor never teleports.
// Times are song seconds and places are logical px (1920x1080). The maths comes from the player of sardine and the
// interlude of igaku. Put the words in with typing.ts.
import { circle } from './draw2d';
import { clamp01, hash, lerp, smooth } from './util';

export type Vec2 = readonly [number, number];

export interface CursorAct {
  /** When it happens (s): the press of a click or a drag, or the arrival of a move. */
  at: number;
  /** Where. A move and a click go there first. A drag ends there. Without it the cursor stays where it is. */
  to?: Vec2;
  /** Presses at `at`. */
  click?: 'left' | 'right' | 'double';
  /** Holds the button from `at` for this long (s), and moves to `to` meanwhile. */
  drag?: number;
  /** The corners that a drag goes through on its way. */
  via?: readonly Vec2[];
  /** The time of the move before the act (s). Default: what a hand takes for the distance. */
  dur?: number;
}

export interface CursorOpts {
  /** Where the cursor is before the first act. */
  start: Vec2;
  /** Other paths for the same acts. */
  seed?: number;
  /** A move arrives this long before its click (s). Default 2 frames at 30 fps. */
  lead?: number;
  /** The fastest a hand moves (px/s), after a start of 0.05 s. Default 4800. */
  speed?: number;
}

export interface CursorState {
  x: number;
  y: number;
  /** The button is held. */
  down: boolean;
  button: 'left' | 'right';
  /** Seconds since the last press (Infinity before the first one). */
  press: number;
  /** The index of the act that holds the button or moves the cursor, or -1 when it rests. */
  act: number;
}

interface Seg { t0: number; t1: number; from: Vec2; to: Vec2; bend: number; act: number; path: readonly Vec2[] | null }
interface Press { t0: number; t1: number; button: 'left' | 'right'; act: number }

/** How long a click holds the button (s). */
const CLICK = 2 / 30;
/** From one press of a double click to the next (s). */
const DOUBLE = 0.13;
/** The part of a move that goes to a little past its goal. The rest comes back. */
const REACH = 0.78;

/** The time a hand takes for a move of `dist` px when nothing hurries it (s). */
export const travelTime = (dist: number) => (dist < 1 ? 0 : Math.max(0.16, Math.min(0.5, 0.16 + dist / 3300)));

const dist = (a: Vec2, b: Vec2) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const show = (p: Vec2) => `${Math.round(p[0])},${Math.round(p[1])}`;

/** A free move at u (0..1). */
function moveAt(s: Seg, u: number): Vec2 {
  const d = dist(s.from, s.to);
  if (d < 1) return s.to;
  const dx = (s.to[0] - s.from[0]) / d, dy = (s.to[1] - s.from[1]) / d, over = Math.min(18, 0.05 * d);
  const end: Vec2 = [s.to[0] + dx * over, s.to[1] + dy * over];
  if (u >= REACH) {
    const k = smooth((u - REACH) / (1 - REACH));
    return [lerp(end[0], s.to[0], k), lerp(end[1], s.to[1], k)];
  }
  const q = 1 - (1 - clamp01(u / REACH)) ** 3;
  const mx = (s.from[0] + end[0]) / 2 - dy * d * s.bend, my = (s.from[1] + end[1]) / 2 + dx * d * s.bend;
  const a = (1 - q) * (1 - q), b = 2 * (1 - q) * q, c = q * q;
  return [a * s.from[0] + b * mx + c * end[0], a * s.from[1] + b * my + c * end[1]];
}

/** A drag at u (0..1): no overshoot, because the hand holds something. */
function dragAt(path: readonly Vec2[], u: number): Vec2 {
  const x = clamp01(u), e = x * x * (3 - 2 * x) * 0.5 + x * 0.5;
  let left = e * length(path);
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!, d = dist(a, b);
    if (left <= d && d > 0) return [lerp(a[0], b[0], left / d), lerp(a[1], b[1], left / d)];
    left -= d;
  }
  return path[path.length - 1]!;
}
const length = (path: readonly Vec2[]) => path.reduce((n, p, i) => (i ? n + dist(path[i - 1]!, p) : 0), 0);

/** Smooth noise from -1 to 1. */
function drift(t: number, seed: number) {
  const i = Math.floor(t);
  return 2 * lerp(hash(i, seed), hash(i + 1, seed), smooth(t - i)) - 1;
}

export class CursorTrack {
  private segs: Seg[] = [];
  private presses: Press[] = [];

  constructor(acts: readonly CursorAct[], private o: CursorOpts) {
    const lead = o.lead ?? CLICK, speed = o.speed ?? 4800, seed = o.seed ?? 0;
    const need = (d: number) => (d < 9 ? 0 : 0.05 + d / speed);
    let pos = o.start, free = -Infinity;
    acts.forEach((a, act) => {
      const name = `cursorTrack: act ${act} at ${a.at.toFixed(3)} s`;
      if (act && a.at < acts[act - 1]!.at) throw new Error(`${name} is before act ${act - 1}: sort the acts by time`);
      const drag = a.drag !== undefined;
      if (a.to && !drag) {
        const d = dist(pos, a.to), t1 = a.at - (a.click ? lead : 0);
        if (d > 0) {
          const t0 = Math.max(free, t1 - Math.max(a.dur ?? travelTime(d), need(d)));
          if (t1 - t0 < need(d) - 1e-6 || t1 <= t0) {
            throw new Error(`${name} moves ${Math.round(d)} px (${show(pos)} to ${show(a.to)}) in ${Math.max(0, t1 - t0).toFixed(3)} s. A hand needs ${need(d).toFixed(3)} s`);
          }
          const bend = (hash(act, seed, 3) < 0.5 ? -1 : 1) * (0.07 + 0.1 * hash(act, seed, 5));
          this.segs.push({ t0, t1, from: pos, to: a.to, bend, act, path: null });
          pos = a.to;
          free = t1;
        }
      }
      if (!drag && !a.click) return;
      if (a.at < free - 1e-6) throw new Error(`${name} presses while the act before it still runs (until ${free.toFixed(3)} s)`);
      const button = a.click === 'right' ? 'right' : 'left';
      if (drag) {
        const path = [pos, ...(a.via ?? []), a.to ?? pos], d = length(path), dur = a.drag!;
        if (dur < need(d) - 1e-6) throw new Error(`${name} drags ${Math.round(d)} px in ${dur.toFixed(3)} s. A hand needs ${need(d).toFixed(3)} s`);
        this.segs.push({ t0: a.at, t1: a.at + dur, from: pos, to: path[path.length - 1]!, bend: 0, act, path });
        this.presses.push({ t0: a.at, t1: a.at + dur, button, act });
        pos = path[path.length - 1]!;
        free = a.at + dur;
      } else {
        this.presses.push({ t0: a.at, t1: a.at + CLICK, button, act });
        free = a.at + CLICK;
        if (a.click === 'double') {
          this.presses.push({ t0: a.at + DOUBLE, t1: a.at + DOUBLE + CLICK, button, act });
          free += DOUBLE;
        }
      }
    });
  }

  /** The cursor at `t` (s). */
  at(t: number): CursorState {
    const s = this.segs.findLast((x) => x.t0 <= t), p = this.presses.findLast((x) => x.t0 <= t);
    const down = !!p && t < p.t1, moving = !!s && t < s.t1;
    let [x, y] = s ? (s.path ? dragAt(s.path, (t - s.t0) / (s.t1 - s.t0)) : moveAt(s, (t - s.t0) / (s.t1 - s.t0))) : this.o.start;
    if (!moving && !down) {
      // a hand at rest drifts by a pixel. It is still again before the next act
      const from = Math.max(s?.t1 ?? -Infinity, p?.t1 ?? -Infinity);
      const to = Math.min(this.segs.find((n) => n.t0 > t)?.t0 ?? Infinity, this.presses.find((n) => n.t0 > t)?.t0 ?? Infinity);
      const k = 1.3 * smooth((t - from - 0.3) / 0.4) * smooth((to - t) / 0.2), seed = (this.o.seed ?? 0) * 2 + 101;
      x += k * drift(t * 1.7, seed);
      y += k * drift(t * 1.7, seed + 1);
    }
    return { x, y, down, button: p?.button ?? 'left', press: p ? t - p.t0 : Infinity, act: down ? p.act : moving ? s.act : -1 };
  }
}

/** The cursor of a list of acts, sorted by time. Make it once in `init`, then ask it for each frame. */
export const cursorTrack = (acts: readonly CursorAct[], o: CursorOpts) => new CursorTrack(acts, o);

export interface CursorLook {
  /** `arrow` (default), `hand` over a link or a button, `text` over a text field. */
  shape?: 'arrow' | 'hand' | 'text';
  /** The height in px (default 34). */
  size?: number;
  /** Default white with a black edge. */
  fill?: string;
  edge?: string;
  /** The colour of the ring that a press sends out (default none). */
  ring?: string;
}

const ARROW: readonly Vec2[] = [[0, 0], [0, 27], [6.2, 21.4], [10.4, 31], [15, 29], [10.9, 19.7], [19.2, 19.2]];
/** The fingers and the palm of the hand: x, y, w, h, radius. The tip of the first finger is at 0,0. */
const HAND: readonly (readonly [number, number, number, number, number])[] = [
  [-3, -1, 6, 22, 3], [3, 9, 5.6, 12, 2.8], [8.4, 10.4, 5.4, 12, 2.7], [13.4, 12.4, 5, 12, 2.5], [-3, 15, 21.4, 14, 5], [-9, 13.5, 8, 6.4, 3.2],
];

/** Draws the cursor `s` with its hot spot at its place. The arrow and the hand are a little smaller while the button is held. */
export function drawCursor(c: CanvasRenderingContext2D, s: CursorState, o: CursorLook = {}) {
  const k = (o.size ?? 34) / 32, fill = o.fill ?? '#ffffff', edge = o.edge ?? '#000000', shape = o.shape ?? 'arrow';
  c.save();
  c.translate(s.x, s.y);
  if (o.ring && s.press < 0.3) {
    const u = s.press / 0.3;
    circle(c, 0, 0, k * (8 + 30 * (1 - (1 - u) ** 2)));
    c.strokeStyle = o.ring;
    c.lineWidth = k * 5 * (1 - u);
    c.stroke();
  }
  c.scale(k, k);
  if (s.down && shape !== 'text') c.scale(0.88, 0.88);
  c.lineJoin = 'round';
  c.strokeStyle = edge;
  c.fillStyle = fill;
  c.beginPath();
  if (shape === 'arrow') {
    ARROW.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.closePath();
  } else if (shape === 'hand') for (const [x, y, w, h, r] of HAND) c.roundRect(x, y, w, h, r);
  else {
    c.rect(-1, -13, 2, 26);
    c.rect(-5, -14, 10, 2);
    c.rect(-5, 12, 10, 2);
  }
  // the edge under the fill, so the parts of the hand join
  c.lineWidth = 4;
  c.stroke();
  c.fill();
  if (shape === 'hand') {
    c.lineWidth = 1.4;
    c.beginPath();
    for (const x of [3, 8.5, 13.6]) { c.moveTo(x, 14); c.lineTo(x, 19); }
    c.stroke();
  }
  c.restore();
}
