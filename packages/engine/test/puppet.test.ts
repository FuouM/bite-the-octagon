import { describe, expect, test } from 'bun:test';
import { Lathe, Skeleton, Xf, euler, ik2, len3, springs, sub3 } from '../src/puppet';

const area = (pts: readonly (readonly number[])[]) => {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
    s += a[0]! * b[1]! - b[0]! * a[1]!;
  }
  return Math.abs(s / 2);
};

describe('puppet', () => {
  test('ik2 keeps the bone lengths and reaches a target in reach', () => {
    const r = ik2({ root: [0, 0, 0], target: [60, 200, 80], l1: 150, l2: 130, pole: [0, 100, 300] });
    expect(len3(sub3(r.mid, [0, 0, 0]))).toBeCloseTo(150, 6);
    expect(len3(sub3(r.end, r.mid))).toBeCloseTo(130, 6);
    expect(len3(sub3(r.end, [60, 200, 80]))).toBeLessThan(1e-6);
    // the knee goes toward the pole
    expect(r.mid[2]).toBeGreaterThan(0);
  });

  test('ik2 stops short of a target out of reach without passing full stretch', () => {
    const r = ik2({ root: [0, 0, 0], target: [0, 1000, 0], l1: 150, l2: 130, pole: [0, 0, 100] });
    expect(r.end[1]).toBeLessThan(280);
    expect(r.end[1]).toBeGreaterThan(270);
  });

  test('ik2 with a hinge bends to one side for every target, where a pole flips', () => {
    // a leg: root at the hip, y down, z forward. The foot sweeps from behind to in front at hip height.
    const side = (r: { mid: number[]; end: number[] }) => {
      // the bend about +x: the sign of ((mid - root) × (end - root)).x
      const [m, e] = [r.mid, r.end];
      return Math.sign(m[1]! * e[2]! - m[2]! * e[1]!);
    };
    const hinged = new Set<number>(), poled = new Set<number>();
    for (let z = -250; z <= 250; z += 25) {
      const target: [number, number, number] = [0, -20, z];
      hinged.add(side(ik2({ root: [0, 0, 0], target, l1: 201, l2: 124, hinge: [1, 0, 0] })));
      poled.add(side(ik2({ root: [0, 0, 0], target, l1: 201, l2: 124, pole: [0, 170, 260] })));
    }
    expect(hinged.size).toBe(1);
    expect(poled.size).toBe(2);
  });

  test('springs: a still signal gives no lag; after a stop the follower overshoots, then settles', () => {
    const still = springs(() => [5], 12.34, { hz: 2, zeta: 0.3 });
    expect(still[0]).toBeCloseTo(5, 9);
    const sig = (u: number) => [100 * Math.min(u, 10)];
    const lagAt = (t: number) => springs(sig, t, { hz: 2, zeta: 0.3 })[0]! - sig(t)[0]!;
    expect(lagAt(9.99)).toBeLessThan(-1); // behind while it moves
    expect(lagAt(10.15)).toBeGreaterThan(1); // swings past after the stop
    expect(Math.abs(lagAt(14))).toBeLessThan(0.05);
    // the value depends on t only
    expect(lagAt(10.15)).toBe(lagAt(10.15));
  });

  test('a lathe patch round the whole body covers its silhouette from the front and from the back', () => {
    const L = new Lathe([{ y: 0, a: 50, b: 30 }, { y: 100, a: 50, b: 30 }]);
    const ring: [number, number][] = [[-Math.PI, 0], [Math.PI, 0], [Math.PI, 100], [-Math.PI, 100]];
    for (const yaw of [0, 0.7, Math.PI / 2, Math.PI]) {
      const xf = new Xf(euler(yaw));
      const ps = L.patch(xf, ring);
      const w = 2 * Math.sqrt((50 * Math.cos(yaw)) ** 2 + (30 * Math.sin(yaw)) ** 2);
      const total = ps.reduce((s, p) => s + area(p), 0);
      expect(total / (w * 100)).toBeGreaterThan(0.97);
      expect(total / (w * 100)).toBeLessThan(1.01);
    }
  });

  test('skeleton: a child bone follows its parent and turns about its own pivot', () => {
    const sk = new Skeleton([{ name: 'a', at: [0, 0, 0] }, { name: 'b', parent: 'a', at: [0, -100, 0] }]);
    const w = sk.solve({ a: { move: [10, 0, 0] }, b: { rot: [0, 0, Math.PI / 2] } });
    const p = w.b!.apply([0, -150, 0]);
    expect(p[0]).toBeCloseTo(60, 6);
    expect(p[1]).toBeCloseTo(-100, 6);
    expect(() => new Skeleton([{ name: 'x', parent: 'y', at: [0, 0, 0] }])).toThrow();
  });
});
