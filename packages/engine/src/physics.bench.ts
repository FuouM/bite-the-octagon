// Benchmarks of baked physics (physics.ts): 1500 small boxes on a ground, hit by a kinematic box that sweeps
// through them for 4 s at 120 Hz. `physics.bake` is the init() cost. `physics.sample` is the per-frame cost
// of writing 1500 instance matrices. `physics.cloth.bake` is the init() cost of a cloth of 24 x 16 particles in the wind
// for 4 s, `physics.cloth.sample` the per-frame cost of its mesh (positions and normals). All run on the CPU. Engine modules load with import() in setup.
import { defineBench } from './bench/kit';
import { mulberry32 } from './util';
import type * as THREE from 'three';
import type { EffectBench } from './bench/types';
import type { BakeSpec, Baked } from './physics';

function spec(): BakeSpec {
  const r = mulberry32(1500);
  const bodies: BakeSpec['bodies'] = [
    { shape: { kind: 'box', half: [40, 0.5, 40] }, pose: { p: [0, -0.5, 0], q: [0, 0, 0, 1] }, type: 'fixed' },
    {
      shape: { kind: 'box', half: [1, 1, 8] },
      pose: { p: [-30, 1, 0], q: [0, 0, 0, 1] },
      type: 'kinematic',
      drive: (t) => ({ p: [-30 + 15 * Math.min(Math.max(t, 0), 4), 1, 0], q: [0, 0, 0, 1] }),
    },
  ];
  for (let i = 0; i < 1500; i++) {
    const x = (i % 50) * 0.8 - 20, z = (Math.floor(i / 50) % 30) * 0.5 - 7.5, y = 0.2 + Math.floor(i / 1500) * 0.4;
    bodies.push({
      shape: { kind: 'box', half: [0.15 + r() * 0.05, 0.15, 0.15] },
      pose: { p: [x, y, z], q: [0, 0, 0, 1] },
      friction: 0.6,
      restitution: 0.2,
    });
  }
  return { t0: 0, t1: 4, hz: 120, bodies };
}

/** A flag of 24 x 16 particles, pinned at its left edge. */
function flag(): BakeSpec {
  const cols = 24, rows = 16, s = 1.6 / (cols - 1);
  return {
    t0: 0, t1: 4, hz: 120, bodies: [],
    soft: [{ kind: 'cloth', at: [0, 2, 0], du: [s, 0, 0], dv: [0, -s, 0], cols, rows, pins: Array.from({ length: rows }, (_, j) => j * cols), wind: () => [5, 0, 1] }],
  };
}

export const bench: EffectBench[] = [
  defineBench<BakeSpec>({
    id: 'physics.bake',
    kind: 'helper',
    // a bake takes seconds and runs once at init: 3 measured runs after the first one
    n: 3,
    warmup: 0,
    setup: () => spec(),
    async run(_, s) {
      const { bake } = await import('./physics');
      await bake(s);
    },
  }),
  defineBench<{ baked: Baked; mesh: THREE.InstancedMesh; ts: number }>({
    id: 'physics.sample',
    kind: 'helper',
    async setup() {
      const [{ bake }, three] = await Promise.all([import('./physics'), import('three')]);
      const baked = await bake(spec());
      const mesh = new three.InstancedMesh(new three.BoxGeometry(), new three.MeshBasicMaterial(), 1500);
      return { baked, mesh, ts: 0 };
    },
    run(_, s) {
      s.ts = (s.ts + 0.0173) % 4;
      s.baked.instances(s.mesh, s.ts, 2);
    },
    dispose(_, s) {
      s.mesh.geometry.dispose();
      (s.mesh.material as THREE.Material).dispose();
      s.mesh.dispose();
    },
  }),
  defineBench<BakeSpec>({
    id: 'physics.cloth.bake',
    kind: 'helper',
    n: 3,
    warmup: 0,
    setup: () => flag(),
    async run(_, s) {
      const { bake } = await import('./physics');
      await bake(s);
    },
  }),
  defineBench<{ baked: Baked; geo: THREE.BufferGeometry; ts: number }>({
    id: 'physics.cloth.sample',
    kind: 'helper',
    async setup() {
      const { bake } = await import('./physics');
      const baked = await bake(flag());
      return { baked, geo: baked.soft[0]!.geometry(), ts: 0 };
    },
    run(_, s) {
      s.ts = (s.ts + 0.0173) % 4;
      s.baked.soft[0]!.update(s.geo, s.ts);
    },
    dispose(_, s) {
      s.geo.dispose();
    },
  }),
];
