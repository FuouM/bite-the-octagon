// Benchmarks of the 2D light (radiance.ts): lamps, walls and a line of type on a full frame. `radiance.solve` is the default
// grid (4 px cells, 16 directions, blocks of 8 columns), `radiance.solve.fine` 2 px cells, `radiance.solve.columns` the
// default grid with a draw for each column, `radiance.apply` the pass that puts the light on the picture.
// Engine modules load with import() in setup (bun test imports this file).
import { defineBench } from './bench/kit';
import type { EffectBench } from './bench/types';
import type { RadianceOpts } from './radiance';

const solve = (id: string, o: RadianceOpts) => defineBench({
  id,
  kind: 'pass',
  async setup() {
    const [{ Radiance }, { Layer2D, W, H }] = await Promise.all([import('./radiance'), import('./gl')]);
    const emit = new Layer2D(), walls = new Layer2D();
    const c = emit.ctx, w = walls.ctx;
    for (const [x, y, r, col] of [[440, 360, 36, '#ff8a2a'], [1480, 760, 56, '#3aa0ff'], [1000, 160, 12, '#ffffff']] as const) {
      c.fillStyle = col;
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    }
    c.font = '700 160px sans-serif';
    c.fillText('radiance', W * 0.3, H * 0.6);
    w.fillStyle = '#000';
    for (let i = 0; i < 12; i++) w.fillRect(300 + i * 110, 720 + (i % 3) * 60, 24, 90);
    emit.upload(); walls.upload();
    return { r: new Radiance(o), emit, walls };
  },
  run({ renderer }, s) { s.r.solve(renderer, { emit: s.emit.texture, walls: s.walls.texture, gain: 4 }); },
  dispose({ renderer }, s) {
    s.r.dispose(); s.emit.dispose(); s.walls.dispose();
    renderer.setRenderTarget(null);
  },
});

const apply = defineBench({
  id: 'radiance.apply',
  kind: 'pass',
  async setup() {
    const [{ Radiance }, { makeRT }] = await Promise.all([import('./radiance'), import('./gl')]);
    return { r: new Radiance(), picture: makeRT(), out: makeRT() };
  },
  run({ renderer }, s) { s.r.apply(renderer, s.picture.texture, s.out, { ambient: 0.1, haze: 0.2 }); },
  dispose({ renderer }, s) {
    s.r.dispose(); s.picture.dispose(); s.out.dispose();
    renderer.setRenderTarget(null);
  },
});

export const bench: EffectBench[] = [
  solve('radiance.solve', {}), solve('radiance.solve.fine', { cell: 2 }), solve('radiance.solve.columns', { block: 1 }), apply,
];
