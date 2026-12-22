// Benchmark of the print pass (print.ts): `print.pass` prints a frame with four inks, `print.one` with one.
// Engine modules load with import() in setup (bun test imports this file).
import { defineBench } from './bench/kit';
import type { EffectBench } from './bench/types';

const make = (id: string, names: readonly ('pink' | 'yellow' | 'blue' | 'black')[]) => defineBench({
  id,
  kind: 'pass',
  async setup() {
    const [{ makeRT }, { PrintPass, RISO }] = await Promise.all([import('./gl'), import('./print')]);
    return { a: makeRT(), b: makeRT(), print: new PrintPass({ inks: names.map((n) => ({ color: RISO[n] })) }), t: 0 };
  },
  run({ renderer }, s) {
    s.print.render(renderer, s.a.texture, s.b, (s.t += 0.1));
  },
  dispose(_, s) {
    s.a.dispose();
    s.b.dispose();
    s.print.dispose();
  },
});

export const bench: EffectBench[] = [make('print.pass', ['pink', 'yellow', 'blue', 'black']), make('print.one', ['black'])];
