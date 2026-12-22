// Benchmark of the PAE cut scene (pae/scene.ts) without the movie decode: find the cut of a frame in a dense arrangement,
// draw its picture and upload it, a new frame per run.
import { defineBench } from '../bench/kit';
import type { EffectBench } from '../bench/types';
import type { PaeCut } from './cuts';

export const bench: EffectBench[] = [
  defineBench({
    id: 'pae.cut',
    kind: 'helper',
    async setup({ renderer, engine }) {
      const [{ Layer2D, makeRT, W, H }, { PaeCutPicker }] = await Promise.all([import('../gl'), import('./cuts')]);
      const sampleRate = 48000;
      // 4000 cuts of 1/8 s on four rows
      const cuts = Array.from({ length: 4000 }, (_, i): PaeCut => {
        const start = Math.floor(i / 4) * 6000 + (i % 4) * 500;
        return { event: `e${i}`, track: `t${i % 4}`, label: '', movie: 0, start, end: start + 6000, runs: [[start, i % 7, 1]] };
      });
      const source = new OffscreenCanvas(1280, 720), c = source.getContext('2d')!;
      c.fillStyle = '#48a';
      c.fillRect(0, 0, 1280, 720);
      return { engine, picker: new PaeCutPicker({ sampleRate, frames: 6e6, movies: [{ path: 'a.webm' }], cuts }), picture: source.transferToImageBitmap(), layer: new Layer2D(W, H, 1, { gpu: true }), rt: makeRT(), renderer, n: 0, W, H };
    },
    run(_, s) {
      s.n = (s.n + 1) % 7000;
      s.layer.clear('#000');
      if (s.picker.at(s.n / 60, 1 / 60)) s.layer.ctx.drawImage(s.picture, 0, 0, s.W, s.H);
      s.engine.comp.draw(s.renderer, s.layer.upload(), s.rt, { mode: 'replace' });
    },
    dispose(_, s) {
      s.picture.close();
      s.layer.dispose();
      s.rt.dispose();
    },
  }),
];
