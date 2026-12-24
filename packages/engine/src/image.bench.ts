// Benchmarks of image assets as textures (image.ts) on a 1920x1080 JPEG that the page makes at setup. `load1080`: the whole
// load (the decode, the upload and the mipmaps), which a scene pays in init.
import type * as THREE from 'three';
import { defineBench } from './bench/kit';
import type { EffectBench } from './bench/types';

const W = 1920, H = 1080;

export const bench: EffectBench[] = [
  defineBench<{ url: string; load: (url: string) => Promise<THREE.Texture> }>({
    id: 'image.load1080',
    kind: 'helper',
    async setup({ renderer }) {
      const { imageTexture } = await import('./image');
      const canvas = new OffscreenCanvas(W, H), c = canvas.getContext('2d')!;
      for (let i = 0; i < 4000; i++) {
        c.fillStyle = `hsl(${(i * 47) % 360} 60% ${20 + (i % 60)}%)`;
        c.fillRect((i * 193) % W, (i * 389) % H, 20 + (i % 90), 10 + (i % 50));
      }
      const url = URL.createObjectURL(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 }));
      return { url, load: (u) => imageTexture({ renderer, asset: () => u }, 'bench') };
    },
    async run(_, s) {
      (await s.load(s.url)).dispose();
    },
    dispose(_, s) {
      URL.revokeObjectURL(s.url);
    },
  }),
];
