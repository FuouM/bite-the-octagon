import { describe, expect, it } from 'bun:test';
import * as THREE from 'three';
import { bake, type BakeSpec, type SoftSpec } from '../src/physics.ts';

const spec = (): BakeSpec => ({
  t0: 0,
  t1: 1,
  hz: 64,
  bodies: [
    { shape: { kind: 'box', half: [10, 0.5, 10] }, pose: { p: [0, -0.5, 0], q: [0, 0, 0, 1] }, type: 'fixed' },
    { shape: { kind: 'box', half: [0.5, 0.5, 0.5] }, pose: { p: [0, 3, 0], q: [0, 0, 0, 1] }, spin: [1, 2, 3], vel: [1, 0, 0] },
    { shape: { kind: 'ball', r: 0.5 }, pose: { p: [3, 2, 0], q: [0, 0, 0, 1] }, wakeAt: 0.5 },
  ],
});

describe('physics bake', () => {
  it('is bitwise deterministic', async () => {
    const a = await bake(spec()), b = await bake(spec());
    expect(Buffer.from(a.data.buffer).equals(Buffer.from(b.data.buffer))).toBe(true);
    expect(a.hit(1)).toBe(b.hit(1));
  });

  it('returns stored steps exactly, interpolates between them and clamps outside', async () => {
    const a = await bake(spec());
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), p2 = new THREE.Vector3(), q2 = new THREE.Quaternion();
    const o = 7 * 10; // step 10 of body 1 (the fixed body stores one pose, so body 1 starts at 7)
    a.pose(1, 10 / 64, p, q);
    expect([p.x, p.y, p.z]).toEqual([a.data[7 + o], a.data[7 + o + 1], a.data[7 + o + 2]]);
    expect(q.w).toBe(a.data[7 + o + 6]);
    a.pose(1, 10.5 / 64, p2, q2);
    a.pose(1, 11 / 64, p, q);
    expect(p2.y).toBeCloseTo((a.data[7 + o + 1] + p.y) / 2, 6);
    expect(Math.hypot(q2.x, q2.y, q2.z, q2.w)).toBeCloseTo(1, 6);
    a.pose(1, -5, p, q);
    expect([p.x, p.y]).toEqual([0, 3]);
    a.pose(1, 99, p, q);
    a.pose(1, 1, p2, q2);
    expect(p.equals(p2)).toBe(true);
  });

  it('holds a body until wakeAt and reports the first contact', async () => {
    const a = await bake(spec());
    const p = new THREE.Vector3(), q = new THREE.Quaternion();
    a.pose(2, 0.49, p, q);
    expect(p.y).toBe(2);
    a.pose(2, 1, p, q);
    expect(p.y).toBeLessThan(2);
    expect(a.hit(1)).toBeGreaterThan(0.5);
    expect(a.hit(1)).toBeLessThan(1);
  });
});

const ID: [number, number, number, number] = [0, 0, 0, 1];
const quat = (x: number, y: number, z: number) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z)).toArray() as [number, number, number, number];

describe('physics joints', () => {
  it('holds a chain of ball joints together', async () => {
    const n = 6, a = await bake({
      t0: 0, t1: 2,
      bodies: Array.from({ length: n }, (_, i) => ({ shape: { kind: 'capsule' as const, halfHeight: 0.1, r: 0.05 }, pose: { p: [i * 0.4, 0, 0] as [number, number, number], q: ID }, type: i ? 'dynamic' as const : 'fixed' as const })),
      joints: Array.from({ length: n - 1 }, (_, i) => ({ kind: 'ball' as const, a: i, b: i + 1, at: [i * 0.4 + 0.2, 0, 0] as [number, number, number] })),
    });
    const m = new THREE.Matrix4(), end = (i: number, x: number, t: number) => new THREE.Vector3(x, 0, 0).applyMatrix4(a.matrix(i, t, m));
    for (const t of [0.3, 1, 2]) for (let i = 0; i < n - 1; i++) expect(end(i, 0.2, t).distanceTo(end(i + 1, -0.2, t))).toBeLessThan(0.01);
    expect(end(n - 1, 0, 1).y).toBeLessThan(-0.5);
  });

  it('measures the limits of a hinge from the pose at t0, also between turned bodies', async () => {
    const q0 = quat(0.7, 0.3, 0.7), q1 = quat(-0.6, -1.2, -1.2);
    for (const dir of [1, -1]) {
      const a = await bake({
        t0: 0, t1: 1.5, gravity: [0, 0, 0],
        bodies: [
          { shape: { kind: 'ball', r: 0.1 }, pose: { p: [0, 0, 0], q: q0 }, type: 'fixed' },
          { shape: { kind: 'box', half: [0.1, 0.2, 0.3] }, pose: { p: [0, 0, 0], q: q1 }, spin: [0, 0, dir] },
        ],
        joints: [{ kind: 'hinge', a: 0, b: 1, at: [0, 0, 0], axis: [0, 0, 1], limits: [-0.3, 0.5] }],
      });
      const p = new THREE.Vector3(), q = new THREE.Quaternion();
      a.pose(1, 1.5, p, q);
      const d = q.multiply(new THREE.Quaternion(...q1).invert());
      expect(2 * Math.atan2(d.z, d.w)).toBeCloseTo(dir > 0 ? 0.5 : -0.3, 1);
      expect(Math.hypot(d.x, d.y)).toBeLessThan(0.01);
    }
  });

  it('fixes and ropes bodies', async () => {
    const box = { kind: 'box' as const, half: [0.1, 0.1, 0.1] as [number, number, number] };
    const a = await bake({
      t0: 0, t1: 2,
      bodies: [
        { shape: box, pose: { p: [0, 0, 0], q: quat(0.4, 0, 1) }, type: 'fixed' },
        { shape: box, pose: { p: [0.5, 0, 0], q: quat(0, 1, 0) } },
        { shape: box, pose: { p: [0, -0.5, 3], q: ID } },
      ],
      joints: [{ kind: 'fixed', a: 0, b: 1, at: [0.25, 0, 0] }, { kind: 'rope', a: 0, b: 2, at: [0, 0, 0], atB: [0, -0.5, 3], length: 4 }],
    });
    const p = new THREE.Vector3(), q = new THREE.Quaternion();
    a.pose(1, 2, p, q);
    expect(p.distanceTo(new THREE.Vector3(0.5, 0, 0))).toBeLessThan(0.01);
    expect(q.angleTo(new THREE.Quaternion(...quat(0, 1, 0)))).toBeLessThan(0.02);
    let far = 0;
    for (let t = 0; t <= 2; t += 0.05) { a.pose(2, t, p, q); far = Math.max(far, p.length()); }
    expect(far).toBeGreaterThan(3.9);
    expect(far).toBeLessThan(4.05);
  });
});

const COLS = 14, ROWS = 10, DX = 0.1;
const flag = (o: Partial<SoftSpec> = {}): BakeSpec => ({
  t0: 1, t1: 3, bodies: [],
  soft: [{ kind: 'cloth', at: [0, 2, 0], du: [DX, 0, 0], dv: [0, -DX, 0], cols: COLS, rows: ROWS, pins: Array.from({ length: ROWS }, (_, j) => j * COLS), wind: () => [5, 0, 1], ...o } as SoftSpec],
});
const bytes = (a: Float32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

describe('physics soft bodies', () => {
  it('stores the particles row by row, bitwise the same each time', async () => {
    const a = (await bake(flag())).soft[0]!, b = (await bake(flag())).soft[0]!;
    expect(bytes(a.data).equals(bytes(b.data))).toBe(true);
    const p = a.positions(1);
    for (const [i, j] of [[0, 0], [3, 0], [0, 4], [13, 9]] as const) {
      const o = (i + j * COLS) * 3;
      expect(p[o]!).toBeCloseTo(i * DX, 5);
      expect(p[o + 1]!).toBeCloseTo(2 - j * DX, 5);
    }
    const mid = a.positions(1 + 10.5 / 120), p0 = a.positions(1 + 10 / 120), p1 = a.positions(1 + 11 / 120), k = 5 * COLS * 3 - 1;
    expect(mid[k]!).toBeCloseTo((p0[k]! + p1[k]!) / 2, 5);
    expect(bytes(a.positions(99)).equals(bytes(a.positions(3)))).toBe(true);
  });

  it('keeps the pins and the lengths, and moves in the wind', async () => {
    const a = (await bake(flag())).soft[0]!;
    const stretch: number[] = [];
    let off = 0, z = 0;
    for (let t = 1; t <= 3; t += 0.05) {
      const p = a.positions(t);
      for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
        const o = (i + j * COLS) * 3;
        if (i === 0) off = Math.max(off, Math.hypot(p[o]!, p[o + 1]! - (2 - j * DX), p[o + 2]!));
        else stretch.push(Math.hypot(p[o]! - p[o - 3]!, p[o + 1]! - p[o - 2]!, p[o + 2]! - p[o - 1]!) / DX);
        z = Math.max(z, Math.abs(p[o + 2]!));
      }
    }
    expect(off).toBeLessThan(1e-5);
    // the corner that carries the whole sheet stretches the most
    stretch.sort((x, y) => x - y);
    expect(stretch[Math.floor(stretch.length * 0.99)]!).toBeLessThan(1.04);
    expect(stretch.at(-1)!).toBeLessThan(1.1);
    expect(z).toBeGreaterThan(0.1);
  });

  it('carries the pins on the drive and lets go at release', async () => {
    const a = (await bake(flag({ wind: undefined, release: 2, drive: (t) => ({ p: [t - 1, 0, 0], q: ID }) }))).soft[0]!;
    expect(a.positions(1.5)[0]!).toBeCloseTo(0.5, 2);
    expect(a.positions(1.5)[1]!).toBeCloseTo(2, 3);
    expect(a.positions(3)[1]!).toBeLessThan(0);
  });

  it('stays out of a body, and pulls the body that it is tied to', async () => {
    const n = 16, s = 0.1;
    const a = await bake({
      t0: 0, t1: 1.5,
      bodies: [
        { shape: { kind: 'ball', r: 0.4 }, pose: { p: [0, 0, 0], q: ID }, type: 'fixed' },
        { shape: { kind: 'ball', r: 0.1 }, pose: { p: [5.9, 0, 0], q: ID } },
      ],
      soft: [
        { kind: 'cloth', at: [-0.75, 0.6, -0.75], du: [s, 0, 0], dv: [0, 0, s], cols: n, rows: n },
        { kind: 'rope', from: [5, 0, 0], to: [5.8, 0, 0], n: 9, pins: [0], attach: [{ i: 8, body: 1 }] },
      ],
    });
    const p = a.soft[0]!.positions(1.5);
    let near = 9;
    for (let i = 0; i < p.length; i += 3) near = Math.min(near, Math.hypot(p[i]!, p[i + 1]!, p[i + 2]!));
    expect(near).toBeGreaterThan(0.39);
    expect(near).toBeLessThan(0.5);
    const c = new THREE.Vector3(), q = new THREE.Quaternion();
    let far = 0;
    for (let t = 0; t <= 1.5; t += 0.05) { a.pose(1, t, c, q); far = Math.max(far, c.distanceTo(new THREE.Vector3(5, 0, 0))); }
    expect(far).toBeLessThan(0.95);
    expect(c.y).toBeLessThan(0);
  });

  it('gives a geometry that faces along du x -dv, and fails on a wrong index', async () => {
    const a = (await bake(flag())).soft[0]!, g = a.geometry();
    expect(g.getAttribute('normal').getZ(COLS * 5 + 5)).toBeCloseTo(1, 5);
    expect(g.getIndex()!.count).toBe((COLS - 1) * (ROWS - 1) * 6);
    a.update(g, 2);
    expect(g.getAttribute('position').getX(COLS - 1)).toBeCloseTo(a.positions(2)[(COLS - 1) * 3]!, 6);
    expect(bake(flag({ pins: [COLS * ROWS] }))).rejects.toThrow('a pin of soft[0] is 140');
    expect(bake({ t0: 0, t1: 1, bodies: [], joints: [{ kind: 'ball', a: 0, b: 1, at: [0, 0, 0] }] })).rejects.toThrow('joints[0].a');
  });
});
