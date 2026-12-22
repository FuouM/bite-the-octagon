// Benchmark of the cursor (cursor.ts, typing.ts): `cursor.draw` asks a track of 60 acts and a typed line for one time,
// draws the cursor, its ring and the text into a Layer2D, uploads it and samples it.
// Engine modules load with import() in setup (bun test imports this file).
import { defineBench } from './bench/kit';
import type { EffectBench } from './bench/types';

const draw = defineBench({
  id: 'cursor.draw',
  kind: 'helper',
  async setup() {
    const [{ Layer2D, makeRT }, cur, { typing }] = await Promise.all([import('./gl'), import('./cursor'), import('./typing')]);
    const track = cur.cursorTrack(
      Array.from({ length: 60 }, (_, i) => ({ at: i + 1, to: [200 + ((i * 577) % 1500), 200 + ((i * 331) % 700)] as const, click: 'left' as const })),
      { start: [0, 0] },
    );
    return { layer: new Layer2D(), rt: makeRT(), cur, track, typed: typing('every copy of a copy', { at: 1, end: 50, mistakes: 3 }), t: 0 };
  },
  run({ engine, renderer }, s) {
    s.t = (s.t + 0.31) % 60;
    const c = s.layer.ctx;
    s.layer.clear();
    c.font = '400 40px sans-serif';
    c.fillStyle = '#ffffff';
    c.fillText(s.typed.at(s.t).text, 200, 100);
    s.cur.drawCursor(c, s.track.at(s.t), { ring: '#ffffff' });
    engine.comp.draw(renderer, s.layer.upload(), s.rt);
  },
  dispose(_, s) {
    s.layer.dispose();
    s.rt.dispose();
  },
});

export const bench: EffectBench[] = [draw];
