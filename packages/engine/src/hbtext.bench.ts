// Benchmarks of GPU text (hbtext.ts): 1500 glyphs of an engine font, each with its own turn and size that change on every
// frame, drawn with a GlyphBatch (`hbtext.glyphs`) and with Canvas2D into a Layer2D (`hbtext.canvas`), and the shaping of
// 30 lines of 50 characters (`hbtext.shape`).
// Engine modules load with import() in setup (bun test imports this file).
import { defineBench } from './bench/kit';
import type { EffectBench } from './bench/types';

const N = 1500, TEXT = 'Every copy of a copy is a little less than the one';
const pose = (i: number, t: number) => ({
  x: 40 + (i % 60) * 31, y: 60 + Math.floor(i / 60) * 40,
  rot: 0.35 * Math.sin(t + i * 0.19), size: 28 * (1 + 0.4 * Math.sin(t * 1.8 + i * 0.29)),
});

const glyphs = defineBench({
  id: 'hbtext.glyphs',
  kind: 'pass',
  async setup() {
    const [{ makeRT }, hbt, { F }] = await Promise.all([import('./gl'), import('./hbtext'), import('./type')]);
    const font = (await hbt.loadHb()).family(F.archivo(100, 700));
    const batch = new hbt.GlyphBatch(new hbt.GlyphAtlas(), N);
    const refs = font.shape(TEXT.replaceAll(' ', '')).glyphs.map((g) => batch.atlas.ref(font, g.gid));
    return { rt: makeRT(), batch, refs, t: 0 };
  },
  run({ renderer }, s) {
    s.t += 0.1;
    s.batch.clear();
    for (let i = 0; i < N; i++) s.batch.add(s.refs[i % s.refs.length]!, { ...pose(i, s.t), color: [1, 1, 1] });
    s.batch.render(renderer, s.rt);
  },
  dispose(_, s) {
    s.batch.dispose();
    s.batch.atlas.texture.dispose();
    s.rt.dispose();
  },
});

const canvas = defineBench({
  id: 'hbtext.canvas',
  kind: 'helper',
  async setup() {
    const [{ Layer2D, makeRT }, { F, font }] = await Promise.all([import('./gl'), import('./type')]);
    return { rt: makeRT(), layer: new Layer2D(), css: (px: number) => font(F.archivo(100, 700), px), text: TEXT.replaceAll(' ', ''), t: 0 };
  },
  run({ engine, renderer }, s) {
    s.t += 0.1;
    const c = s.layer.ctx;
    s.layer.clear();
    c.fillStyle = '#ffffff';
    for (let i = 0; i < N; i++) {
      const p = pose(i, s.t);
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.font = s.css(p.size);
      c.fillText(s.text[i % s.text.length]!, 0, 0);
      c.restore();
    }
    engine.comp.draw(renderer, s.layer.upload(), s.rt);
  },
  dispose(_, s) {
    s.layer.dispose();
    s.rt.dispose();
  },
});

const shape = defineBench({
  id: 'hbtext.shape',
  kind: 'helper',
  async setup() {
    const [hbt, { F }] = await Promise.all([import('./hbtext'), import('./type')]);
    return { font: (await hbt.loadHb()).family(F.archivo(100, 700)), sink: 0 };
  },
  run(_, s) {
    for (let i = 0; i < 30; i++) s.sink += s.font.shape(TEXT).advance;
  },
});

export const bench: EffectBench[] = [glyphs, canvas, shape];
