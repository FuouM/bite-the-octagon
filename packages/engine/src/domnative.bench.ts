// Benchmarks of the interface that Chrome paints (domnative.ts), with the window of dom.bench.ts at 2 canvas px per CSS px.
// `domnative.step` changes one line of text, then waits for the paint, copies and uploads the window: its wall time holds
// the wait for the next frame of the browser. `domnative.idle` is a step where the interface does not change.
// Engine modules load with import() in setup (bun test imports this file).
import { defineBench } from './bench/kit';
import type { EffectBench } from './bench/types';
import { BENCH_CSS, BENCH_HTML } from './dom.bench';

async function open(changes: boolean) {
  const { nativeUi } = await import('./domnative');
  const ui = await nativeUi({ beforeFrame() {} }, {
    html: BENCH_HTML, css: [BENCH_CSS], width: 640, height: 480, fps: 30, ahead: 0,
    surfaces: { win: { el: '#w', res: 2 } },
    set(d, t) {
      const text = changes ? `is typing ${Math.round(t * 30) % 10}` : 'is typing';
      if (d.$('#line').textContent !== text) d.$('#line').textContent = text;
    },
  });
  return { ui, k: 0 };
}

const bench1 = (id: string, changes: boolean) => defineBench({
  id,
  kind: 'helper',
  setup: () => open(changes),
  async run({ renderer }, s) {
    const t = s.k++ / 30;
    await s.ui.prepare(t, t);
    s.ui.show(t);
    renderer.initTexture(s.ui.surfaces.win.texture);
  },
  dispose(_, s) { s.ui.dispose(); },
});

export const bench: EffectBench[] = [bench1('domnative.step', true), bench1('domnative.idle', false)];
