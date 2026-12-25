// Benchmark of the soft noise of the print (print-fields.ts): `print.fields` draws the noise for a new seed, which a player with light effects
// does 12 times a second.
// Engine modules load with import() in setup (bun test imports this file).
import { defineBench } from './bench/kit';
import type { EffectBench } from './bench/types';

export const bench: EffectBench[] = [defineBench({
  id: 'print.fields',
  kind: 'pass',
  async setup() {
    const { PrintFields } = await import('./print-fields');
    return { fields: new PrintFields(), seed: 0 };
  },
  run({ renderer }, s) {
    s.fields.update(renderer, (s.seed = (s.seed + 1) % 97));
  },
  dispose(_, s) {
    s.fields.dispose();
  },
})];
