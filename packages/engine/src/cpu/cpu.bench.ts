// Benchmarks of the effects for the CPU (cpu.ts, effects.c), without the copies from and to WebGL. `pve bench post.chain jpeg` measures them as the
// engine uses them, on a computer without a graphics card.
import { defineBench } from '../bench/kit';
import type { EffectBench } from '../bench/types';

const setup = async () => {
  const [{ cpuEffects, loadCpuEffects, filmNumbers }, { DEFAULT_POST }] = await Promise.all([import('./cpu'), import('../post')]);
  // (the effects of the engine, or their own on a computer with a graphics card)
  const own = cpuEffects('jpeg') ? null : await loadCpuEffects(), e = own ?? cpuEffects('jpeg')!;
  // (half floats from 0 to 2, with an edge every 64 px)
  for (let i = 0; i < e.input.length; i++) e.input[i] = (i >> 8) & 1 ? 0x3800 + (i % 2048) : 0x2000 + (i % 4096);
  return { e, own, film: filmNumbers(DEFAULT_POST, 1, false) };
};
const axis = (a: number) => ({ a, c: 12.5, d: 0 });
const wander = [0.028, 0.028, 0.21, 0.21].map((a, i) => ({ x: axis(a), y: axis(a), octaves: i < 2 ? 3 : 0 }));

export const bench: EffectBench[] = [
  defineBench({ id: 'cpu.film', kind: 'helper', setup, run: (_, s) => s.e.drawFilm(s.film), dispose: (_, s) => s.own?.close() }),
  defineBench({ id: 'cpu.jpeg', kind: 'helper', setup, run: (_, s) => s.e.saveJpeg(1, 1, [3, 5]), dispose: (_, s) => s.own?.close() }),
  defineBench({ id: 'cpu.noise', kind: 'helper', setup, run: (_, s) => void s.e.drawNoise(wander), dispose: (_, s) => s.own?.close() }),
];
