// Strands: hair (locks, tails, an ahoge), ribbons, tassels and cords that hang on a moving root. Each strand is a line of
// points with a rest curve in the space of its root (a head). It bends along its length, trails when the root moves,
// blows in the wind, falls to the side when the root tilts, and lies on the bodies under it.
//
// A solve has no state. It starts at rest a window before `t`, replays the motion on the absolute grid `k / RATE`, and
// gives the points at t. So a frame depends only on t, in any render order, as `springs` of `puppet`.
//
// One step of a strand. First its goal, the curve that it would have if it had time: from the root to the tip, each rest
// segment in the direction of the root (`loose` 0) or of the bent segment before it (`loose` 1), turned by the forces: the
// wind, the air that the root moves through, and gravity when the root tilts. Then each point swings to its place on that
// curve as a damped spring (closed form: stable at any stiffness), slower to the tip. Then the bodies push it out, its
// segment gets its rest length back, and a fold opens. The springs do not drive each other: a chain of springs shook its tip more at each point.
//
// A root that is still, upright and in still air gives the rest curve exactly: draw the rest curve as the hair hangs.
import type { Capsule } from './drape';
import { Xf, type V3 } from './puppet';
import { clamp, lerp, noise2 } from './util';

/** One strand. */
export interface Strand {
  /** The rest curve in the space of the root, from the root point to the tip (2 points or more). Point 0 is pinned. */
  rest: readonly V3[];
  /** How stiff it is: the frequency (Hz) of a point next to the root and of the tip (default [5, 1.4]). A low one is
   *  soft and slow. */
  hz?: readonly [root: number, tip: number];
  /** Damping ratio of the springs (default 0.35: it swings about twice. 1: it does not swing over). */
  zeta?: number;
  /** How much of a bend goes on to the points after it (0..1, default 0.6). 0: a spray of stiff hair. 1: a chain. */
  loose?: number;
  /** How fast the air takes the strand with it (1/s, default 5). Thin hair has more, a wet or thick lock less. */
  drag?: number;
  /** How much it feels gravity when the root tilts (default 1). */
  weight?: number;
  /** Half its thickness, for the bodies (units, default 0). */
  r?: number;
}

/** The root and what is round it at one time. */
export interface StrandFrame {
  /** The space of the root (a head) in the world. */
  root: Xf;
  /** The wind in the world (units/s), without its gusts. */
  wind?: V3;
  /** Bodies in the world that the strands lie on (shoulders, an arm): the same ones, in the same order, at each time. */
  bodies?: readonly Capsule[];
}

export interface StrandOpts {
  /** Gravity in the world (units/s^2, default [0, 2800, 0]: +y down). */
  gravity?: V3;
  /** Gravity in the space of the root in the pose of the rest curves (default: `gravity`, an upright root). */
  restGravity?: V3;
  /** The surface under the hair, in the space of the root: gives a point inside it back on it (`latheBody` of `drape`).
   *  It holds each point only as far out as its rest point is. */
  skull?: (p: V3) => V3;
  /** The gusts of the wind as a part of its speed (default 0.5). They run along the strands, so locks next to each other move
   *  one after the other. `size`: the length of a gust (units, default 160). */
  gust?: number;
  size?: number;
  /** Seed of the gusts (default 0). */
  seed?: number;
  /** Replay window (s). Default: the time in which the slowest strand forgets its start, at most 5. */
  window?: number;
  /** Samples of the motion per second (default 24): the replay goes in straight lines between them, so a figure that is
   *  posed at 24 fps does not shake its hair. */
  sample?: number;
  /** A root that moves faster than this (units/s, default 12000), or turns more than 60 degrees between two samples, has
   *  jumped (a cut, a loop that starts again): its strands jump with it. */
  cut?: number;
}

/** Steps per second of the replay. */
const RATE = 60;
const G: V3 = [0, 2800, 0];
/** The most that a strand bends from one segment to the next, over its rest bend (cosine of 0.45 rad): it does not fold when its
 *  root comes down on it. */
const FOLD = Math.cos(0.45), FOLD_S = Math.sin(0.45);
/** The part of a swing along the strand that stays at each step: a strand does not stretch, so a point swings across it. */
const ALONG = 0.8;
const STILL: V3 = [0, 0, 0];
/** The trace of a turn of 60 degrees: a turn between two samples with a smaller trace is a cut. */
const CUT_TRACE = 1 + 2 * Math.cos(Math.PI / 3);

const at3 = (a: Float64Array, o: number): V3 => [a[o]!, a[o + 1]!, a[o + 2]!];
const mix3 = (a: V3, b: V3, u: number): V3 => [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)];

/** Wind at a point: the gusts are noise that runs down the wind past the point, and a smaller part goes across it. */
function gustAt(w: V3, p: V3, t: number, o: { gust: number; size: number; seed: number }, strand: number): V3 {
  const l = Math.hypot(w[0], w[1], w[2]);
  if (l < 1e-6 || !o.gust) return w;
  const d: V3 = [w[0] / l, w[1] / l, w[2] / l];
  // the pattern runs at a fixed pace, not at the speed of the wind: with a wind that changes, `speed * t` would jump
  const along = (d[0] * p[0] + d[1] * p[1] + d[2] * p[2]) / o.size - 2.6 * t;
  const side = (d[1] * p[0] - d[0] * p[1] + p[2]) / o.size;
  const a = 1 + o.gust * (noise2(along, side, o.seed) + 0.5 * noise2(2.7 * along, 2 * side + 9, o.seed + 1));
  const b = l * o.gust * 0.6 * noise2(1.9 * along, side + 4 + 5.3 * strand, o.seed + 2), c = l * o.gust * 0.4 * noise2(1.6 * along, side - 7, o.seed + 3);
  return [w[0] * a - d[1] * b, w[1] * a + d[0] * b, w[2] * a + c];
}

/** Turns v in place by the shortest turn that takes direction `a` to direction `b`. All of any length but 0. */
function turnBy(a: V3, b: V3, v: V3) {
  const k = 1 / (Math.sqrt((a[0] * a[0] + a[1] * a[1] + a[2] * a[2]) * (b[0] * b[0] + b[1] * b[1] + b[2] * b[2])) || 1), [p, q, r] = v;
  const c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * k;
  if (c < -0.999) { v[0] = -p; v[1] = -q; v[2] = -r; return; }
  const x = (a[1] * b[2] - a[2] * b[1]) * k, y = (a[2] * b[0] - a[0] * b[2]) * k, z = (a[0] * b[1] - a[1] * b[0]) * k;
  const s = (x * p + y * q + z * r) / (1 + c);
  v[0] = p * c + y * r - z * q + x * s; v[1] = q * c + z * p - x * r + y * s; v[2] = r * c + x * q - y * p + z * s;
}

/** Puts X·v (with the translation of X, or without for a direction) into `out`. */
function put(X: Xf, v: V3, out: V3, dir: boolean) {
  const m = X.m, [x, y, z] = v, k = dir ? 0 : 1;
  out[0] = m[0]! * x + m[1]! * y + m[2]! * z + k * X.t[0]; out[1] = m[3]! * x + m[4]! * y + m[5]! * z + k * X.t[1]; out[2] = m[6]! * x + m[7]! * y + m[8]! * z + k * X.t[2];
}

/** Pushes the point at o of P out of the capsule c grown by r. Says whether it was inside. */
function pushOut(P: Float64Array, o: number, c: Capsule, r: number): boolean {
  const x = P[o]!, y = P[o + 1]!, z = P[o + 2]!;
  const ax = c.b[0] - c.a[0], ay = c.b[1] - c.a[1], az = c.b[2] - c.a[2], l = ax * ax + ay * ay + az * az;
  const u = l > 1e-12 ? clamp(((x - c.a[0]) * ax + (y - c.a[1]) * ay + (z - c.a[2]) * az) / l, 0, 1) : 0;
  const dx = x - c.a[0] - ax * u, dy = y - c.a[1] - ay * u, dz = z - c.a[2] - az * u;
  const d = Math.hypot(dx, dy, dz), R = lerp(c.r, c.rb ?? c.r, u) + r;
  if (d >= R || d < 1e-9) return false;
  const k = (R - d) / d;
  P[o] = x + dx * k; P[o + 1] = y + dy * k; P[o + 2] = z + dz * k;
  return true;
}

/** What does not change in a replay: the numbers of a strand for each of its points. */
interface Built {
  s: Strand; n: number; o: number; seed: number;
  /** The segment to each point (root space) and its length. */
  seg: V3[]; len: number[];
  /** The length of the rest curve from the root to each point. */
  lever: number[];
  /** The spring of each point: the square of its angular frequency, and its closed-form step. */
  w2: number[]; c: [number, number, number, number][];
  /** How far inside the skull each rest point is (0: outside). */
  sink: number[];
  loose: number; drag: number; weight: number; r: number;
}

/** One step h of x'' = -w^2 x - g x': [x from x, x from v, v from x, v from v]. */
function stepOf(w2: number, g: number, h: number): [number, number, number, number] {
  const a = g / 2, q = a * a - w2, e = Math.exp(-a * h);
  let c: number, s: number;
  if (q < -1e-9) { const w = Math.sqrt(-q); c = Math.cos(w * h); s = Math.sin(w * h) / w; }
  else if (q > 1e-9) { const w = Math.sqrt(q); c = Math.cosh(w * h); s = Math.sinh(w * h) / w; }
  else { c = 1; s = h; }
  return [e * (c + a * s), e * s, -e * w2 * s, e * (c - a * s)];
}

function build(strands: readonly Strand[], skull: StrandOpts['skull']): { list: Built[]; points: number; window: number } {
  let points = 0, slow = Infinity;
  const list = strands.map((s, k): Built => {
    const n = s.rest.length;
    if (n < 2) throw new Error(`strands: strand ${k} needs at least 2 rest points`);
    const [h0, h1] = s.hz ?? [5, 1.4], zeta = s.zeta ?? 0.35, drag = s.drag ?? 5;
    if (!(h0 > 0 && h1 > 0)) throw new Error(`strands: hz of strand ${k} must be above 0`);
    const b: Built = { s, n, o: points, seed: k, seg: [], len: [], lever: [], w2: [], c: [], sink: [], loose: clamp(s.loose ?? 0.6, 0, 1), drag, weight: s.weight ?? 1, r: s.r ?? 0 };
    for (let i = 0; i < n; i++) {
      const p = s.rest[i]!, q = s.rest[Math.max(0, i - 1)]!, seg: V3 = [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
      // the stiffness falls off fast after the root (a geometric mean between the ends)
      const w = 2 * Math.PI * h0 * (h1 / h0) ** (n > 2 ? clamp((i - 1) / (n - 2), 0, 1) : 1), g = 2 * zeta * w;
      b.seg.push(seg); b.len.push(Math.hypot(seg[0], seg[1], seg[2])); b.lever.push((b.lever[i - 1] ?? 0) + b.len[i]!); b.w2.push(w * w); b.c.push(stepOf(w * w, g + drag, 1 / RATE));
      if (i && !(b.len[i]! > 0)) throw new Error(`strands: rest points ${i - 1} and ${i} of strand ${k} are the same`);
      const out = skull?.([p[0], p[1], p[2]]);
      b.sink.push(out ? Math.hypot(out[0] - p[0], out[1] - p[1], out[2] - p[2]) : 0);
      // the slowest part of the motion decays at this rate (1/s). A chain adds up the lag of its points
      const a = (g + drag) / 2, rate = a * a > w * w ? a - Math.sqrt(a * a - w * w) : a;
      slow = Math.min(slow, rate / 1.5);
    }
    points += n;
    return b;
  });
  return { list, points, window: Math.min(5, Math.log(200) / slow) };
}

/**
 * The points of `strands` at time t, in the space of the root at t (put them in the world with the root that draws the
 * head: `root.apply(p)`). `at(u)` is the root, the wind and the bodies at any time near t (a pure function of u). It runs
 * `sample` times for each second of the window.
 */
export function solveStrands(strands: readonly Strand[], at: (t: number) => StrandFrame, t: number, o: StrandOpts = {}): V3[][] {
  const { list, points, window } = build(strands, o.skull);
  const g = o.gravity ?? G, g0 = o.restGravity ?? g, dt = 1 / RATE, fps = o.sample ?? 24;
  const gusts = { gust: o.gust ?? 0.5, size: o.size ?? 160, seed: o.seed ?? 0 };
  const k1 = Math.floor(t * RATE + 1e-6), k0 = k1 - Math.ceil((o.window ?? window) * RATE);

  // the motion between two samples: a straight line, or a jump at the second one
  const frames = new Map<number, StrandFrame>();
  const sampled = (j: number) => { let f = frames.get(j); if (!f) frames.set(j, (f = at(j / fps))); return f; };
  const jumps = (a: Xf, b: Xf) => {
    if (Math.hypot(b.t[0] - a.t[0], b.t[1] - a.t[1], b.t[2] - a.t[2]) * fps > (o.cut ?? 12000)) return true;
    let trace = 0, sa = 0;
    for (let i = 0; i < 9; i++) { trace += a.m[i]! * b.m[i]!; sa += a.m[i]! * a.m[i]!; }
    return (3 * trace) / (sa || 1) < CUT_TRACE;
  };
  const frameAt = (k: number): { f: StrandFrame; j: number } => {
    const u = (k / RATE) * fps, j = Math.floor(u + 1e-6), v = clamp(u - j, 0, 1), A = sampled(j);
    if (v < 1e-6) return { f: A, j };
    const B = sampled(j + 1);
    if (jumps(A.root, B.root)) return { f: A, j };
    const root = new Xf(A.root.m.map((x, i) => lerp(x, B.root.m[i]!, v)), mix3(A.root.t, B.root.t, v));
    const wind = A.wind || B.wind ? mix3(A.wind ?? [0, 0, 0], B.wind ?? [0, 0, 0], v) : undefined;
    const bodies = A.bodies?.map((c, i): Capsule => { const e = B.bodies?.[i] ?? c; return { a: mix3(c.a, e.a, v), b: mix3(c.b, e.b, v), r: lerp(c.r, e.r, v), rb: lerp(c.rb ?? c.r, e.rb ?? e.r, v) }; });
    return { f: { root, ...(wind ? { wind } : {}), ...(bodies ? { bodies } : {}) }, j };
  };

  const P = new Float64Array(points * 3), V = new Float64Array(points * 3), goal = new Float64Array(points * 3), ride = new Float64Array(points * 3);
  let { f, j } = frameAt(k0);
  for (const b of list) for (let i = 0; i < b.n; i++) { const p = f.root.apply(b.s.rest[i]!); P.set(p, (b.o + i) * 3); goal.set(p, (b.o + i) * 3); }

  // scratch of a step
  const d: V3 = [0, 0, 0], bent: V3 = [0, 0, 0], lean: V3 = [0, 0, 0], to: V3 = [0, 0, 0], here: V3 = [0, 0, 0], rate: V3 = [0, 0, 0], pre: V3 = [0, 0, 0];
  const step = (k: number) => {
    const next = frameAt(k), root = next.f.root, from = f.root;
    if (next.j !== j && jumps(sampled(j).root, sampled(next.j).root)) {
      const X = root.mul(from.inv());
      for (let q = 0; q < points * 3; q += 3) { P.set(X.apply(at3(P, q)), q); goal.set(X.apply(at3(goal, q)), q); ride.set(X.apply(at3(ride, q)), q); V.set(X.dir(at3(V, q)), q); }
    }
    f = next.f; j = next.j;
    const inv = o.skull ? root.inv() : null, pull = root.dir(g0), first = k === k0 + 1;
    let w = STILL; // two points in a row share a gust
    for (const b of list) for (let i = 0; i < b.n; i++) {
      const q = (b.o + i) * 3, p0 = q - 3;
      if (!i) { const p = root.apply(b.s.rest[0]!); P.set(p, q); goal.set(p, q); continue; }
      const len = b.len[i]!, c = b.c[i]!, lever = b.lever[i]! / len, m = b.weight / b.w2[i]!, air = b.drag / b.w2[i]!;
      put(root, b.seg[i]!, d, true);
      if (i > 1 && b.loose > 0) {
        for (let a = 0; a < 3; a++) { bent[a] = d[a]!; to[a] = goal[p0 + a]! - goal[p0 - 3 + a]!; }
        put(root, b.seg[i - 1]!, lean, true);
        turnBy(lean, to, bent);
        for (let a = 0; a < 3; a++) d[a] = lerp(d[a]!, bent[a]!, b.loose);
      }
      // the forces turn the goal as they turn a lever as long as the strand down to here. At rest gravity does not turn it:
      // the turn goes from the lever with the gravity of the rest pose to the one with the forces of now
      put(root, b.s.rest[i]!, bent, false);
      for (let a = 0; a < 3; a++) here[a] = P[q + a]!;
      if (i % 2) w = f.wind ? gustAt(f.wind, here, k / RATE, gusts, b.seed) : STILL;
      for (let a = 0; a < 3; a++) {
        const v = first ? 0 : (bent[a]! - ride[q + a]!) / dt;
        ride[q + a] = bent[a]!;
        lean[a] = d[a]! * lever + pull[a]! * m;
        to[a] = d[a]! * lever + g[a]! * m + (w[a]! - v) * air;
      }
      turnBy(lean, to, d);
      const dl = len / (Math.hypot(d[0], d[1], d[2]) || 1);
      for (let a = 0; a < 3; a++) {
        // the spring in the frame of its goal, which moves at an even speed in the step
        const e = goal[p0 + a]! + d[a]! * dl;
        rate[a] = (e - goal[q + a]!) / dt;
        const x = P[q + a]! - goal[q + a]!, v = first ? 0 : V[q + a]! - rate[a]!;
        goal[q + a] = e;
        lean[a] = c[0] * x + c[1] * v;
        bent[a] = c[2] * x + c[3] * v;
      }
      const cross = (1 - ALONG) * (dl / len) ** 2, xs = cross * (lean[0] * d[0] + lean[1] * d[1] + lean[2] * d[2]), vs = cross * (bent[0] * d[0] + bent[1] * d[1] + bent[2] * d[2]);
      for (let a = 0; a < 3; a++) {
        pre[a] = P[q + a] = goal[q + a]! + lean[a]! - xs * d[a]!;
        V[q + a] = rate[a]! + bent[a]! - vs * d[a]!;
      }
      // out of the bodies, then back to the length of the segment. Again after a push: the one undoes a little of the other
      for (let r = 0; r < 2; r++) {
        let hit = false;
        for (const body of f.bodies ?? []) if (pushOut(P, q, body, b.r)) hit = true;
        if (inv) {
          for (let a = 0; a < 3; a++) here[a] = P[q + a]!;
          const h = lean, out = (put(inv, here, h, false), o.skull!(h)), e = Math.hypot(out[0] - h[0], out[1] - h[1], out[2] - h[2]);
          if (e > b.sink[i]! + 1e-6) { P.set(root.apply(mix3(h, out, 1 - b.sink[i]! / e)), q); hit = true; }
        }
        const x = P[q]! - P[p0]!, y = P[q + 1]! - P[p0 + 1]!, z = P[q + 2]! - P[p0 + 2]!, s = len / (Math.hypot(x, y, z) || 1);
        P[q] = P[p0]! + x * s; P[q + 1] = P[p0 + 1]! + y * s; P[q + 2] = P[p0 + 2]! + z * s;
        if (!hit) break;
      }
      for (let a = 0; a < 3; a++) V[q + a] = V[q + a]! + (P[q + a]! - pre[a]!) / dt;
      if (i > 1) {
        // no fold: the segment stays in a cone round the one before it (with the bend of the rest curve). This gives no speed:
        // each point would pass more of it on to the next, and the strand would fly up
        put(root, b.seg[i]!, d, true);
        put(root, b.seg[i - 1]!, lean, true);
        for (let a = 0; a < 3; a++) to[a] = P[p0 + a]! - P[p0 - 3 + a]!;
        turnBy(lean, to, d);
        const n = 1 / (Math.hypot(d[0], d[1], d[2]) || 1);
        let dot = 0;
        for (let a = 0; a < 3; a++) { d[a] = d[a]! * n; bent[a] = (P[q + a]! - P[p0 + a]!) / len; dot += d[a]! * bent[a]!; }
        if (dot < FOLD) {
          for (let a = 0; a < 3; a++) bent[a] = bent[a]! - d[a]! * dot;
          const side = FOLD_S / (Math.hypot(bent[0], bent[1], bent[2]) || 1);
          for (let a = 0; a < 3; a++) P[q + a] = P[p0 + a]! + len * (FOLD * d[a]! + side * bent[a]!);
        }
      }
    }
  };

  for (let k = k0 + 1; k <= k1; k++) step(k);
  // between two steps the points go in a straight line in the space of the root, so they stay on it
  const local = () => { const X = f.root.inv(); return list.map((b) => Array.from({ length: b.n }, (_, i) => X.apply(at3(P, (b.o + i) * 3)))); };
  const a = local(), u = t * RATE - k1;
  if (u < 1e-6) return a;
  step(k1 + 1);
  return local().map((s, m) => s.map((p, i) => mix3(a[m]![i]!, p, u)));
}
