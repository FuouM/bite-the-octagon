// Benchmark of the text block (textblock.ts): `textblock.layout` breaks and lays out 8 texts of about 60 characters (the
// work when the texts change), `textblock.draw` draws the 8 blocks into a Layer2D word by word, then uploads and samples it.
// Engine modules load with import() in setup (bun test imports this file).
import { defineBench } from './bench/kit';
import type { EffectBench } from './bench/types';

const TEXTS = [
  'Every copy of a copy is a little less than the one before it', '神っぽいね、それっぽいねって言いながら、みんな同じ顔をしている',
];
const OPTS = { max: 420, leading: 48 };
const FONT = '500 36px sans-serif';

const layout = defineBench({
  id: 'textblock.layout',
  kind: 'helper',
  async setup() {
    const { textBlock } = await import('./textblock');
    const c = document.createElement('canvas').getContext('2d')!;
    c.font = FONT;
    return { textBlock, c, sink: 0 };
  },
  run(_, s) {
    for (let i = 0; i < 8; i++) s.sink += s.textBlock(TEXTS[i % 2]!, (x) => s.c.measureText(x).width, OPTS).w;
  },
});

const draw = defineBench({
  id: 'textblock.draw',
  kind: 'helper',
  async setup() {
    const [{ Layer2D, makeRT }, tb] = await Promise.all([import('./gl'), import('./textblock')]);
    const layer = new Layer2D(), c = layer.ctx;
    c.font = FONT;
    const blocks = Array.from({ length: 8 }, (_, i) => tb.textBlock(TEXTS[i % 2]!, (x) => c.measureText(x).width, OPTS));
    return { layer, rt: makeRT(), tb, blocks };
  },
  run({ engine, renderer }, s) {
    const c = s.layer.ctx;
    s.layer.clear();
    c.font = FONT;
    c.fillStyle = '#ffffff';
    s.blocks.forEach((b, i) => s.tb.drawBlock(c, b, 60 + (i % 4) * 460, 120 + Math.floor(i / 4) * 480));
    engine.comp.draw(renderer, s.layer.upload(), s.rt);
  },
  dispose(_, s) {
    s.layer.dispose();
    s.rt.dispose();
  },
});

export const bench: EffectBench[] = [layout, draw];
