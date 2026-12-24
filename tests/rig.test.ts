import { describe, expect, test } from 'bun:test';
import { motionIssues, poseIssues, type RigProbe, type RigV3 } from '@pve/engine/rig';

/** A standing two-bone leg from hip (0,-330) through knee to ankle; `dx` moves the whole figure. */
function leg(o: { dx?: number; ankleY?: number; target?: RigV3; knee?: RigV3; layer?: number } = {}): RigProbe {
  const dx = o.dx ?? 0;
  return {
    joints: { pelvis: [dx, -400, 0], hip: [dx, -330, 0], knee: o.knee ?? [dx, -165, 20], ankle: [dx, o.ankleY ?? 0, 0] },
    limbs: [{ name: 'leg', root: 'hip', mid: 'knee', end: 'ankle', l1: 166.2, l2: 166.2, ...(o.target ? { target: o.target } : {}) }],
    soles: ['ankle'],
    bodies: [{ name: 'trunk', a: [dx, -600, 0], b: [dx, -420, 0], r: 50 }],
    ends: [{ joint: 'knee' }],
    layers: { leg: o.layer ?? 1 },
  };
}

// a figure with two arms and two legs that drifts 1 unit per sample
const LIMBS = ['armR', 'armL', 'legR', 'legL'].map((name) => {
  const [a, b, c] = name.startsWith('arm') ? ['shoulder', 'elbow', 'wrist'] : ['hip', 'knee', 'ankle'];
  const s = name.slice(-1);
  return { name, root: `${a}${s}`, mid: `${b}${s}`, end: `${c}${s}`, l1: 100, l2: 100 };
});
const REST: Record<string, RigV3> = { pelvis: [0, -500, 0] };
LIMBS.forEach((l, k) => [l.root, l.mid, l.end].forEach((n, j) => { REST[n] = [k * 40 - 60, -800 + k * 100 + j * 90, 0]; }));

/** Sample i of the figure, with `move(name, i)` added to x of each joint but the pelvis. */
const figure = (n: number, move: (name: string, i: number) => number) => Array.from({ length: n }, (_, i) => {
  const joints: Record<string, RigV3> = {};
  for (const [k, j] of Object.entries(REST)) joints[k] = [j[0] + i + (k === 'pelvis' ? 0 : move(k, i)), j[1], j[2]];
  const pr: RigProbe = { joints, limbs: LIMBS };
  return { t: i, pr };
});

describe('rig checks', () => {
  test('a target beyond the reach and a bone of the wrong length are faults; a good pose has none', () => {
    expect(poseIssues(leg(), 0)).toEqual([]);
    const far = poseIssues(leg({ target: [0, 60, 0] }), 0);
    expect(far.map((i) => i.kind)).toEqual(['reach']);
    const long = poseIssues(leg({ knee: [0, -120, 20] }), 0).map((i) => `${i.kind}:${i.where}`);
    expect(long).toContain('length:leg.upper');
    expect(long).toContain('length:leg.lower');
  });

  test('a sole under the ground and an end joint inside a body are faults', () => {
    expect(poseIssues(leg({ ankleY: 20 }), 0).map((i) => i.kind)).toContain('sunk');
    const inside = poseIssues(leg({ knee: [0, -440, 0] }), 0).filter((i) => i.kind === 'inside');
    expect(inside.length).toBe(1);
  });

  test('a move of the whole figure is one jump of the root, a planted sole that moves slides', () => {
    const xs = [0, 1, 2, 3, 60, 61, 62, 63];
    const seq = xs.map((dx, i) => ({ t: i / 24, pr: leg({ dx }) }));
    const { issues } = motionIssues(seq);
    const jumps = issues.filter((i) => i.kind === 'jump');
    expect(jumps.map((i) => i.where)).toEqual(['pelvis']);
    expect(jumps[0]!.t).toBeCloseTo(4 / 24, 9);
    expect(issues.filter((i) => i.kind === 'slide').map((i) => i.t)).toEqual([4 / 24]);
  });

  test('a layer that flips for one sample flickers; a layer that changes for good does not', () => {
    const run = (ls: number[]) => motionIssues(ls.map((layer, i) => ({ t: i, pr: leg({ layer }) }))).issues.filter((i) => i.kind === 'flicker');
    expect(run([1, 1, 2, 1, 1]).length).toBe(1);
    expect(run([1, 1, 2, 2, 2, 2]).length).toBe(0);
  });

  test('a pose switch of the whole figure is a switch, one limb that pops is a jump', () => {
    // at sample 10 every limb takes a new pose; at sample 20 the right wrist pops out for one sample
    const seq = figure(30, (n, i) => (i >= 10 ? 50 : 0) + (n === 'wristR' && i === 20 ? 50 : 0));
    const { issues, switches } = motionIssues(seq);
    expect(switches.map((s) => [s.t, s.why])).toEqual([[10, 'pose']]);
    expect(issues.map((i) => [i.kind, i.where, i.t])).toEqual([['jump', 'wristR', 20], ['jump', 'wristR', 21]]);
  });

  test('a cut gives no jump, the same step without the cut is a jump of the figure', () => {
    // at sample 10 the figure stands 200 px further right on the picture
    const moved = figure(20, () => 0).map((s) => ({ ...s, pr: { ...s.pr, joints: Object.fromEntries(Object.entries(s.pr.joints).map(([k, j]): [string, RigV3] => [k, [j[0] + (s.t >= 10 ? 200 : 0), j[1], j[2]]])) } }));
    expect(motionIssues(moved).issues.map((i) => [i.where, i.t])).toEqual([['pelvis', 10]]);
    const { issues, switches } = motionIssues(moved.map((s) => ({ ...s, cut: s.t === 10 })));
    expect(switches.map((s) => [s.t, s.why])).toEqual([[10, 'cut']]);
    expect(issues).toEqual([]);
  });
});
