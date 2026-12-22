import { describe, expect, test } from 'bun:test';
import { capsuleDist, DrapedLathe, hangStrap, latheBody, taper, type Capsule } from '../src/drape';
import { euler, Lathe, Xf, type V3 } from '../src/puppet';

// a short flared skirt: waist at y -536, hem at y -426 (y down)
const skirt = () => new Lathe([{ y: -536, a: 65, b: 43 }, { y: -482, a: 96, b: 68 }, { y: -426, a: 122, b: 88 }]);
// the pelvis turned and moved, so the drape must carry the colliders into bone space
const pelvis = new Xf(euler(0.4, 0.1, 0.05), [12, -30, 4]);
/** A squat: both thighs go out to the sides and down from the hips, the knees well outside the rest skirt. */
const squatThighs = (): Capsule[] => ([-1, 1] as const).flatMap((s) => {
  const hip = pelvis.apply([s * 58, -505, 0]), knee = pelvis.apply([s * 250, -430, 60]);
  return taper(hip, knee, 26, 18.5, 3, s < 0 ? 'thighR' : 'thighL');
});
/** The same thighs standing at rest (bone space): down from the hips, inside the skirt. */
const restThighs = (): Capsule[] => ([-1, 1] as const).flatMap((s) => taper([s * 58, -505, 0], [s * 62, -300, 0], 26, 18.5, 3));

const meridianLength = (pts: readonly V3[]) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i]![0], p[1] - pts[i]![1], p[2] - pts[i]![2]), 0);

describe('drape', () => {
  test('a thigh that lifts forward under the skirt carries the cloth on top of it', () => {
    // bone space: the thigh hangs at rest inside the skirt, and in the pose it points forward (+z), level
    const L = skirt(), hip: V3 = [-40, -505, 0];
    const rest = taper(hip, [-40, -300, 0], 24.5, 18.5, 3, 'thigh');
    const lifted = taper(hip, [-40, -480, 215], 24.5, 18.5, 3, 'thigh');
    const caps = lifted.map((c): Capsule => ({ a: pelvis.apply(c.a), b: pelvis.apply(c.b), r: c.r }));
    const D = new DrapedLathe(L, pelvis, caps, { margin: 9, from: rest });
    const again = new DrapedLathe(L, pelvis, caps, { margin: 9, from: rest });
    expect(D.rest).toBe(false);
    expect(again.grid).toEqual(D.grid);
    // no point and no cell middle in the thigh
    const K = D.cols;
    let worst = Infinity;
    for (let j = 0; j < D.rows; j++) {
      for (let k = 0; k < K; k++) {
        const p = D.grid[j * K + k]!;
        worst = Math.min(worst, ...lifted.map((c) => capsuleDist(p, c)));
        if (j + 1 < D.rows) {
          const q = D.grid[(j + 1) * K + ((k + 1) % K)]!, m: V3 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
          worst = Math.min(worst, ...lifted.map((c) => capsuleDist(m, c)));
        }
      }
    }
    expect(worst).toBeGreaterThan(-3);
    // the cloth in front of the thigh lies on top of it (above its axis), not under it
    let front = 0;
    for (let k = 0; k < K; k++) {
      const r = L.local((k * Math.PI * 2) / K - Math.PI, -480), b = L.local((front * Math.PI * 2) / K - Math.PI, -480);
      if (r[2] > 0 && Math.abs(r[0] + 40) < Math.abs(b[0] + 40)) front = k;
    }
    for (let j = Math.floor(D.rows / 2); j < D.rows; j++) {
      const p = D.grid[j * K + front]!;
      if (p[2] < 40 || p[2] > 200) continue;
      expect(p[1]).toBeLessThan(-505 + ((-480 + 505) * p[2]) / 215);
    }
  });

  test('without a collider at the height of the cloth the drape is the rest lathe', () => {
    const L = skirt(), far: Capsule = { a: pelvis.apply([-200, -300, 0]), b: pelvis.apply([200, -300, 0]), r: 20 };
    const D = new DrapedLathe(L, pelvis, [far]);
    expect(D.rest).toBe(true);
    for (const phi of [-3, -1.2, 0, 0.7, 2.9]) for (const y of [-530, -480, -430]) expect(D.local(phi, y)).toEqual(L.local(phi, y));
  });

  test('a squat: the cloth clears the thighs, keeps the length of its meridians and rides up', () => {
    const L = skirt(), caps = squatThighs(), margin = 6;
    const D = new DrapedLathe(L, pelvis, caps, { margin, from: restThighs() });
    expect(D.rest).toBe(false);
    // the rest skirt is cut by the thighs
    const restDepth = Math.min(...Array.from({ length: 48 }, (_, k) => k).flatMap((k) =>
      [-500, -470, -440].map((y) => Math.min(...caps.map((c) => capsuleDist(pelvis.apply(L.local((k * Math.PI * 2) / 48 - Math.PI, y)), c))))));
    expect(restDepth).toBeLessThan(-15);
    // the draped cloth (grid points and the middles of its cells) stays outside them
    const pts = D.points(), K = D.cols;
    let worst = Infinity;
    for (let j = 0; j < D.rows; j++) {
      for (let k = 0; k < K; k++) {
        const p = pts[j * K + k]!;
        worst = Math.min(worst, ...caps.map((c) => capsuleDist(p, c)));
        if (j + 1 < D.rows) {
          const q = pts[(j + 1) * K + ((k + 1) % K)]!, m: V3 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
          worst = Math.min(worst, ...caps.map((c) => capsuleDist(m, c)));
        }
      }
    }
    expect(worst).toBeGreaterThan(-3);
    // each meridian keeps its rest length (the contact, last in each round, may stretch it a little) and the hem over
    // the thighs rises
    for (let k = 0; k < K; k += 6) {
      const col = (pick: (j: number) => V3) => Array.from({ length: D.rows }, (_, j) => pick(j));
      const rest = meridianLength(col((j) => L.local((k * Math.PI * 2) / K - Math.PI, D.y0 + ((D.y1 - D.y0) * j) / (D.rows - 1))));
      const dr = meridianLength(col((j) => D.grid[j * K + k]!));
      expect(Math.abs(dr - rest) / rest).toBeLessThan(0.04);
    }
    // the side over a thigh (phi = +-pi/2 in bone space): the hem point comes up
    const side = D.grid[(D.rows - 1) * K + K * 3 / 4]!, restSide = L.local(Math.PI / 2, D.y1);
    expect(side[1]).toBeLessThan(restSide[1] - 10);
  });

  test('the pinned waist row does not move', () => {
    const L = skirt(), D = new DrapedLathe(L, pelvis, squatThighs(), { from: restThighs() });
    for (const phi of [-2, 0, 1.5, 3]) {
      const a = D.local(phi, -536), b = L.local(phi, -536);
      for (let i = 0; i < 3; i++) expect(a[i]!).toBeCloseTo(b[i]!, 0);
    }
  });

  test('a strap: free, it hangs straight along down; over a thigh, it lies outside it and keeps its length', () => {
    const len = (ps: readonly V3[]) => meridianLength(ps);
    const free = hangStrap({ a: [0, 0, 0], length: 150, n: 11, down: [0, 1, 0] });
    expect(free[10]![1]).toBeCloseTo(150, 6);
    expect(Math.abs(free[10]![0]) + Math.abs(free[10]![2])).toBeLessThan(1e-9);
    // a thigh right under the pin from the start: the strap slides off it to the side it is on, so it needs more
    // rounds than the default to settle. It goes over the thigh, not through it (points and pieces)
    const thigh: Capsule = { a: [0, 40, 10], b: [0, 60, 120], r: 25 };
    const over = hangStrap({ a: [0, 0, 20], length: 200, n: 21, limbs: [thigh], lift: 2, iters: 48 });
    const mids = over.slice(1).map((p, i): V3 => [(p[0] + over[i]![0]) / 2, (p[1] + over[i]![1]) / 2, (p[2] + over[i]![2]) / 2]);
    expect(Math.min(...[...over, ...mids].map((p) => capsuleDist(p, thigh)))).toBeGreaterThan(1);
    expect(Math.abs(len(over) - 200)).toBeLessThan(4);
    expect(over[0]).toEqual([0, 0, 20]);
  });

  test('a thigh that lifts under a hanging strap carries it on top', () => {
    const rest: Capsule = { a: [0, 40, -50], b: [0, 260, -50], r: 25 }, pose: Capsule = { a: [0, 40, -50], b: [0, 70, 170], r: 25 };
    const s = hangStrap({ a: [0, 0, 20], length: 220, n: 23, limbs: [pose], from: [rest], lift: 2 });
    expect(Math.min(...s.map((p) => capsuleDist(p, pose)))).toBeGreaterThan(1);
    // where the strap is over the thigh (z within it), it lies above the axis (y down)
    for (const p of s) if (p[2] > 0 && p[2] < 150) expect(p[1]).toBeLessThan(40 + (30 * (p[2] + 50)) / 220);
  });

  test('a loop keeps both pins and lies outside a skirt', () => {
    const L = skirt(), a: V3 = [40, -536, 30], b: V3 = [40, -536, -30];
    const loop = hangStrap({ a, b, length: 300, n: 25, bodies: [latheBody(L, 3)] });
    expect(loop[0]).toEqual(a);
    expect(loop[24]).toEqual(b);
    for (const p of loop.slice(1, -1)) {
      if (p[1] < -536 || p[1] > -426) continue;
      const r = L.ring(p[1]), e = Math.hypot((p[0] - r.x) / r.a, (p[2] - r.z) / r.b);
      expect(e).toBeGreaterThan(0.999);
    }
  });
});
