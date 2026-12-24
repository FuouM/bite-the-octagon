import { describe, expect, test } from 'bun:test';
import { capsuleDist, latheBody, type Capsule } from '../src/drape';
import { Lathe, Xf, euler, type V3 } from '../src/puppet';
import { solveStrands, type Strand, type StrandFrame } from '../src/strands';

/** A tail of 10 points that hangs 180 units down from the side of a head. */
const TAIL: Strand = { rest: Array.from({ length: 10 }, (_, i): V3 => [40, 20 * i, 6 * Math.sin(i / 3)]) };
const still = (): StrandFrame => ({ root: Xf.I });
const far = (a: readonly V3[], b: readonly V3[]) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i]![0], p[1] - b[i]![1], p[2] - b[i]![2])));
/** A head that swings from side to side and rolls. */
const swing = (t: number): StrandFrame => {
  const r = 0.4 * Math.sin(5 * t), c = Math.cos(r), s = Math.sin(r);
  return { root: new Xf([c, -s, 0, s, c, 0, 0, 0, 1], [120 * Math.sin(4 * t), 0, 0]) };
};
const windy = (t: number): StrandFrame => ({ ...swing(t), wind: [900, 0, 200] });

describe('strands', () => {
  test('a still root in still air gives the rest curve', () => {
    expect(far(solveStrands([TAIL], still, 3.217)[0]!, TAIL.rest)).toBeLessThan(1e-6);
  });

  test('a root that goes at an even speed leaves the strand behind only by the air', () => {
    const go = (t: number): StrandFrame => ({ root: Xf.at([600 * t, 0, 0]) });
    expect(far(solveStrands([{ ...TAIL, drag: 0 }], go, 9)[0]!, TAIL.rest)).toBeLessThan(0.5);
    expect(solveStrands([TAIL], go, 9)[0]![9]![0]).toBeLessThan(20);
  });

  test('a frame depends only on its time, and goes on smoothly between the steps', () => {
    const a = solveStrands([TAIL], windy, 2.5);
    solveStrands([TAIL], windy, 7);
    expect(solveStrands([TAIL], windy, 2.5)).toEqual(a);
    let last = solveStrands([TAIL], windy, 2)[0]!;
    for (let k = 1; k <= 120; k++) {
      const p = solveStrands([TAIL], windy, 2 + k / 240)[0]!;
      expect(far(p, last)).toBeLessThan(8);
      last = p;
    }
  });

  test('the default window is long enough: a longer one gives the same strand', () => {
    for (const loose of [0, 0.6, 1]) for (const t of [2, 2.7, 3.1]) {
      const s = { ...TAIL, loose };
      expect(far(solveStrands([s], windy, t)[0]!, solveStrands([s], windy, t, { window: 12 })[0]!)).toBeLessThan(2);
    }
  });

  test('the segments keep their length', () => {
    const p = solveStrands([TAIL], windy, 1.35)[0]!;
    for (let i = 1; i < p.length; i++) {
      const l = (q: readonly V3[]) => Math.hypot(q[i]![0] - q[i - 1]![0], q[i]![1] - q[i - 1]![1], q[i]![2] - q[i - 1]![2]);
      expect(Math.abs(l(p) / l(TAIL.rest) - 1)).toBeLessThan(0.01);
    }
  });

  test('wind blows it down the wind, and locks next to each other do not move as one', () => {
    const at = (): StrandFrame => ({ root: Xf.I, wind: [900, 0, 0] });
    const two = [TAIL, { rest: TAIL.rest.map((p): V3 => [p[0] + 30, p[1], p[2]]) }];
    const dx = Array.from({ length: 20 }, (_, k) => solveStrands(two, at, k / 5).map((s, i) => s[9]![0] - two[i]!.rest[9]![0]));
    for (const d of dx) expect(d[0]).toBeGreaterThan(10);
    expect(Math.max(...dx.map((d) => Math.abs(d[0]! - d[1]!)))).toBeGreaterThan(3);
  });

  test('a tilted head lets the strand fall to the side, back to the vertical', () => {
    const tilt = new Xf(euler(0, 0, 0.6)), p = solveStrands([{ ...TAIL, hz: [2, 0.8] }], () => ({ root: tilt }), 4)[0]!.map((q) => tilt.apply(q));
    const r = TAIL.rest.map((q) => tilt.apply(q)), lean = (q: readonly V3[]) => Math.abs(q[9]![0] - q[0]![0]);
    expect(lean(p)).toBeLessThan(0.75 * lean(r));
  });

  test('it lies on a shoulder and on the skull', () => {
    const shoulder: Capsule = { a: [-80, 130, 0], b: [80, 130, 0], r: 25 };
    const p = solveStrands([{ ...TAIL, r: 4 }], (t) => ({ ...windy(t), bodies: [shoulder] }), 2.2)[0]!.map((q) => windy(2.2).root.apply(q));
    for (const q of p) expect(capsuleDist(q, shoulder)).toBeGreaterThan(4 - 1.5);
    const skull = new Lathe([{ y: -60, a: 30, b: 30 }, { y: 200, a: 30, b: 30 }]);
    const q = solveStrands([TAIL], () => ({ root: Xf.I, wind: [-2500, 0, 0] }), 2, { skull: latheBody(skull) })[0]!;
    for (const v of q) expect(Math.hypot(v[0], v[2])).toBeGreaterThan(28);
  });

  test('a head that goes down fast does not fold the strand', () => {
    const drop = (t: number): StrandFrame => ({ root: Xf.at([0, 160 * Math.max(0, Math.min(1, (t - 1) / 0.12)), 0]) });
    for (let t = 1; t < 1.8; t += 1 / 24) {
      const p = solveStrands([{ ...TAIL, hz: [4, 1], loose: 0.8 }], drop, t)[0]!;
      for (let i = 2; i < p.length; i++) {
        const a = p[i - 1]!.map((x, k) => x - p[i - 2]![k]!), b = p[i]!.map((x, k) => x - p[i - 1]![k]!);
        expect(a.reduce((x, y, k) => x + y * b[k]!, 0) / (Math.hypot(...a) * Math.hypot(...b))).toBeGreaterThan(0.75);
      }
      expect(p[9]![1]).toBeGreaterThan(100);
    }
  });

  test('a root that jumps takes its strands with it', () => {
    const cut = (t: number): StrandFrame => ({ root: Xf.at([t < 2 ? 0 : 3000, 0, 0]) });
    for (const t of [1.99, 2.0, 2.02, 2.1]) expect(far(solveStrands([TAIL], cut, t)[0]!, TAIL.rest)).toBeLessThan(1e-3);
  });

  test('a strand that can not be solved says so', () => {
    expect(() => solveStrands([{ rest: [[0, 0, 0]] }], still, 0)).toThrow('at least 2');
    expect(() => solveStrands([{ rest: [[0, 0, 0], [0, 0, 0]] }], still, 0)).toThrow('are the same');
  });
});
