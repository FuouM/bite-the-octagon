// Benchmark of the light JPEG effect (jpeg-light.ts), next to `jpeg.1pass` of jpeg.bench.ts.
import { benchFrames, defineBench, disposeFrames } from './bench/kit';
import type { EffectBench } from './bench/types';

export const bench: EffectBench[] = [defineBench({
  id: 'jpeg.light.1pass',
  kind: 'pass',
  async setup({ engine }) {
    const [{ JpegLight }, { makeRT }, frames] = await Promise.all([import('./jpeg-light'), import('./gl'), benchFrames(engine)]);
    return { frames, jpeg: new JpegLight(), rt: makeRT() };
  },
  run({ renderer }, s) {
    s.jpeg.render(renderer, s.frames.input.texture, s.rt, { quality: 50, passes: 1 }, 1);
  },
  dispose(_, s) {
    s.jpeg.dispose();
    s.rt.dispose();
    disposeFrames(s.frames);
  },
})];
