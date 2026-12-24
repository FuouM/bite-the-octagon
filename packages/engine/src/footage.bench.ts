// Benchmarks of the footage layer (footage.ts) on a 1920x1080 H.264 stream that the page encodes at setup
// (WebCodecs VideoEncoder, one key frame per FRAMES). `decode`: the next frame of a play, not decoded yet: the software decode, the
// copy of its planes, their upload and the YUV to linear RGB pass (the wall time holds the decode). `upload`: a frame that
// is decoded: the upload and the pass only (what a frame costs when the footage holds a frame over several video frames
// or the decode ran ahead). `alpha`: as `decode`, for footage with transparency (the coded picture is twice as tall).
// `picture`: a decoded frame with transparency to the pixels of a Canvas2D picture (footageFrames, once per frame at load, in a worker).
// `jump`: a frame at the end of a group with nothing decoded: the decode of the whole group (a seek at its slowest).
import type * as THREE from 'three';
import type { Footage, FootageLayer, IntraIndex } from './footage';
import { defineBench } from './bench/kit';
import type { EffectBench } from './bench/types';

const W = 1920, H = 1080, FRAMES = 15, FPS: [number, number] = [30, 1];

interface FootageBenchState {
  footage: Footage;
  layer: FootageLayer;
  i: number;
}

/** A stream of FRAMES moving frames in memory, the first one a key frame, and its index. With `alpha`, a moving disc below each picture. */
async function intraStream(alpha: boolean): Promise<{ index: IntraIndex; bytes: Uint8Array }> {
  const canvas = new OffscreenCanvas(W, alpha ? 2 * H : H), c = canvas.getContext('2d')!;
  const chunks: Uint8Array[] = [];
  let failure: unknown = null;
  const enc = new VideoEncoder({
    output: (chunk) => {
      const b = new Uint8Array(chunk.byteLength);
      chunk.copyTo(b);
      chunks.push(b);
    },
    error: (e) => { failure = e; },
  });
  const codec = alpha ? 'avc1.640033' : 'avc1.640028';
  enc.configure({ codec, width: W, height: alpha ? 2 * H : H, bitrate: 40_000_000, framerate: FPS[0], avc: { format: 'annexb' }, hardwareAcceleration: 'prefer-software' });
  for (let i = 0; i < FRAMES; i++) {
    // a gradient and a grid that move: real detail for the intra coder
    const g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, `hsl(${i * 50} 70% 40%)`);
    g.addColorStop(1, `hsl(${i * 50 + 180} 70% 60%)`);
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    c.strokeStyle = '#fff';
    for (let x = (i * 17) % 64; x < W; x += 64) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x + 200, H); c.stroke(); }
    c.font = '200px sans-serif';
    c.fillStyle = '#000';
    c.fillText(String(i), 100 + i * 150, 600);
    if (alpha) {
      c.fillStyle = '#000';
      c.fillRect(0, H, W, H);
      c.fillStyle = '#fff';
      c.beginPath();
      c.arc(500 + i * 150, H * 1.5, 400, 0, 2 * Math.PI);
      c.fill();
    }
    const vf = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6 * FPS[1]) / FPS[0]) });
    enc.encode(vf, { keyFrame: i === 0 });
    vf.close();
  }
  await enc.flush();
  enc.close();
  if (failure) throw failure;
  const bytes = new Uint8Array(chunks.reduce((n, b) => n + b.length, 0));
  const frames: IntraIndex['frames'] = [];
  let off = 0;
  for (const [i, b] of chunks.entries()) {
    bytes.set(b, off);
    frames.push([off, b.length, Math.round((i * 1e6 * FPS[1]) / FPS[0])]);
    off += b.length;
  }
  return { index: { v: 1, codec, width: W, height: H, ...(alpha ? { alpha: true as const } : {}), fps: FPS, gop: FRAMES, matrix: 'bt709', range: 'tv', frames }, bytes };
}

async function setup(renderer: THREE.WebGLRenderer, keep: number, alpha = false): Promise<FootageBenchState> {
  const [{ Footage, FootageLayer }, { index, bytes }] = await Promise.all([import('./footage'), intraStream(alpha)]);
  const footage = new Footage(index, async (o, n) => bytes.slice(o, o + n), 'bench');
  footage.keep = keep;
  const layer = new FootageLayer(renderer, footage, { offset: 0, ahead: 0 });
  return { footage, layer, i: 0 };
}

/** The song time of frame `i` (offset 0, speed 1), in the middle of the frame. */
const timeOf = (i: number) => ((i + 0.5) * FPS[1]) / FPS[0];

const decodeBench = (id: string, alpha: boolean) =>
  defineBench<FootageBenchState>({
    id,
    kind: 'helper',
    // (keep 1: each run asks for the frame after the last, which is never decoded)
    setup: ({ renderer }) => setup(renderer, 1, alpha),
    async run(_, s) {
      const t = timeOf(s.i++ % FRAMES);
      await s.layer.prepare(t, t);
      s.layer.texture(t);
    },
    dispose(_, s) {
      s.layer.dispose();
      s.footage.close();
    },
  });

export const bench: EffectBench[] = [
  decodeBench('footage.decode1080', false),
  decodeBench('footage.alpha1080', true),
  defineBench<{ make: () => unknown }>({
    id: 'footage.picture1080',
    kind: 'helper',
    async setup() {
      const { planesToRgba } = await import('./footagepixels');
      // (half of it clear, as a keyed clip)
      const planes = new Uint8Array(W * H * 3).fill(120), px = new Uint8ClampedArray(W * H * 4);
      planes.fill(0, W * H, W * H * 1.5);
      return { make: () => planesToRgba(planes, W, H, true, px) };
    },
    run(_, s) {
      s.make();
    },
    dispose() {},
  }),
  defineBench<FootageBenchState>({
    id: 'footage.jump1080',
    kind: 'helper',
    setup: ({ renderer }) => setup(renderer, 1),
    async run(_, s) {
      s.footage.close();
      const t = timeOf(FRAMES - 1);
      await s.layer.prepare(t, t);
      s.layer.texture(t);
    },
    dispose(_, s) {
      s.layer.dispose();
      s.footage.close();
    },
  }),
  defineBench<FootageBenchState>({
    id: 'footage.upload1080',
    kind: 'helper',
    async setup({ renderer }) {
      const s = await setup(renderer, 2);
      await s.layer.prepare(timeOf(0), timeOf(1));
      return s;
    },
    run(_, s) {
      s.layer.texture(timeOf(s.i++ % 2));
    },
    dispose(_, s) {
      s.layer.dispose();
      s.footage.close();
    },
  }),
];
