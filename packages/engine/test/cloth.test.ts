import { describe, expect, test } from 'bun:test';
import { latheMesh, offsetCloth, ribbonMesh, solveCloth, solveLayers } from '../src/cloth';
import { capsuleDist, taper, type Capsule } from '../src/drape';
import { Lathe, type V3 } from '../src/puppet';

const SKIRT = new Lathe([
  { y: 0, a: 46, b: 36 },
  { y: 52, a: 65, b: 53 },
  { y: 104, a: 84, b: 70 },
]);
const HIPS: Capsule = { a: [-14, 24, 0], b: [14, 24, 0], r: 28 };
const ease = (u: number) => u * u * (3 - 2 * u);

function crouchMotion(u: number): Capsule[] {
  const lift = 1.35 * ease(u), spread = 0.35 * ease(u);
  const legs = ([-1, 1] as const).flatMap((s) => {
    const hip: V3 = [s * 26, 36, 0];
    const knee: V3 = [
      hip[0] + s * Math.sin(spread) * Math.cos(lift) * 118,
      hip[1] + Math.cos(spread) * Math.cos(lift) * 118,
      Math.sin(lift) * 118,
    ];
    return taper(hip, knee, 25, 18, 1);
  });
  return [HIPS, ...legs];
}

describe('cloth (XPBD)', () => {
  test('solveCloth is deterministic, preserves phi, and clears crouching thighs', () => {
    const rest = latheMesh(SKIRT, { cols: 24, rows: 7, pleatDepth: 3, hemRows: 2 });
    expect(rest.phi?.length).toBe(24);
    const a = solveCloth(rest, crouchMotion, { margin: 5 });
    const b = solveCloth(rest, crouchMotion, { margin: 5 });
    expect(a.pos).toEqual(b.pos);
    expect(a.phi).toBe(rest.phi);
    expect(a.hemRows).toBe(2);
    const caps = crouchMotion(1);
    let worstPen = 0;
    for (let i = 0; i < a.cols * a.rows; i++) {
      const p: V3 = [a.pos[i * 3]!, a.pos[i * 3 + 1]!, a.pos[i * 3 + 2]!];
      for (const c of caps) worstPen = Math.max(worstPen, -capsuleDist(p, c));
    }
    expect(worstPen).toBeLessThan(1);
    // Waist row stays pinned at y = 0
    for (let k = 0; k < a.cols; k++) expect(a.pos[k * 3 + 1]).toBe(0);
  });

  test('offsetCloth derives an inward underskirt with trimmed rows and preserved phi', () => {
    const rest = latheMesh(SKIRT, { cols: 24, rows: 7, pleatDepth: 3 });
    const sk = solveCloth(rest, crouchMotion, { margin: 6 });
    const under = offsetCloth(sk, -4, 1);
    expect(under.rows).toBe(6);
    expect(under.cols).toBe(24);
    expect(under.phi).toBe(sk.phi);
    // Every vertex moved by ~4 units from sk
    for (let i = 0; i < under.cols * under.rows; i++) {
      const d = Math.hypot(
        under.pos[i * 3]! - sk.pos[i * 3]!,
        under.pos[i * 3 + 1]! - sk.pos[i * 3 + 1]!,
        under.pos[i * 3 + 2]! - sk.pos[i * 3 + 2]!,
      );
      expect(d).toBeCloseTo(4, 2);
    }
  });

  test('two-pin hip loop keeps both ends pinned and clears skirt and thighs', () => {
    const skRest = latheMesh(SKIRT, { cols: 24, rows: 7, pleatDepth: 3 });
    // Loop from front-left belt pin around the outside of the hip to back-left belt pin
    const pts: V3[] = [];
    for (let i = 0; i < 14; i++) {
      const u = i / 13;
      const ph = 0.7 + u * 1.8;
      const sag = Math.sin(u * Math.PI) * 95;
      pts.push([Math.sin(ph) * (54 + sag * 0.35), sag, Math.cos(ph) * (42 + sag * 0.2)]);
    }
    const loopRest = ribbonMesh(pts, 6, true);
    const [sk, loop] = solveLayers([skRest, loopRest], crouchMotion, { margin: 5, layerGap: 4 });
    expect(sk).toBeDefined();
    expect(loop).toBeDefined();
    // Both row 0 and row J-1 stay pinned
    for (let k = 0; k < 2; k++) {
      expect(loop!.pos[k * 3]!).toBeCloseTo(loopRest.pos[k * 3]!, 4);
      expect(loop!.pos[k * 3 + 1]!).toBeCloseTo(loopRest.pos[k * 3 + 1]!, 4);
      const end = ((loop!.rows - 1) * 2 + k) * 3;
      expect(loop!.pos[end]!).toBeCloseTo(loopRest.pos[end]!, 4);
      expect(loop!.pos[end + 1]!).toBeCloseTo(loopRest.pos[end + 1]!, 4);
    }
    const caps = crouchMotion(1);
    let worstPen = 0;
    for (let i = 0; i < loop!.cols * loop!.rows; i++) {
      const p: V3 = [loop!.pos[i * 3]!, loop!.pos[i * 3 + 1]!, loop!.pos[i * 3 + 2]!];
      for (const c of caps) worstPen = Math.max(worstPen, -capsuleDist(p, c));
    }
    expect(worstPen).toBeLessThan(1);
  });
});
