// Benchmark of the strand solver (strands.ts): the hair of one figure, 24 locks of 9 points on a head that turns and nods in a
// gusty wind, over a skull and a shoulder. CPU only. Engine modules load with import() in setup (bun test imports this file).
import { defineBench } from './bench/kit';
import type { EffectBench } from './bench/types';

export const bench: EffectBench[] = [
  defineBench({
    id: 'strands.hair',
    kind: 'helper',
    async setup() {
      const [pp, dr, st] = await Promise.all([import('./puppet'), import('./drape'), import('./strands')]);
      const head = new pp.Lathe([{ y: -90, a: 20, b: 20 }, { y: -60, a: 58, b: 62 }, { y: 0, a: 72, b: 78 }, { y: 60, a: 58, b: 62 }]);
      const locks = Array.from({ length: 24 }, (_, k) => {
        const phi = 1.2 + (k / 23) * (2 * Math.PI - 2.4);
        return { rest: Array.from({ length: 9 }, (_, i) => head.local(phi, -40 + 18 * i, 2 + (14 * i * i) / 64)) };
      });
      return { pp, st, locks, skull: dr.latheBody(head), t: 0, sink: 0 };
    },
    run(_ctx, s) {
      s.t += 1 / 60;
      const { Xf, euler } = s.pp;
      const at = (t: number) => ({
        root: new Xf(euler(0.8 * Math.sin(2.1 * t), 0.2 * Math.sin(3 * t), 0), [60 * Math.sin(1.7 * t), 0, 0]),
        wind: [900 * Math.sin(0.6 * t), 0, 200] as [number, number, number],
        bodies: [{ a: [-60, 130, 0] as [number, number, number], b: [60, 130, 0] as [number, number, number], r: 26 }],
      });
      s.sink += s.st.solveStrands(s.locks, at, s.t, { skull: s.skull })[0]![8]![0];
    },
  }),
];
