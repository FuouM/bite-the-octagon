// Benchmarks of the footage layer (footage.ts) on a 1920x1080 all-intra H.264 stream that the page encodes at setup
// (WebCodecs VideoEncoder, every frame a key frame). `decode`: one frame that is not decoded yet: the software decode, the
// copy of its planes, their upload and the YUV to linear RGB pass (the wall time holds the decode). `upload`: a frame that
// is decoded: the upload and the pass only (what a frame costs when the footage holds a frame over several video frames
// or the decode ran ahead).
import type * as THREE from 'three';
import type { Footage, FootageLayer, IntraIndex } from './footage';
import { defineBench } from './bench/kit';
import type { EffectBench } from './bench/types';

const W = 1920, H = 1080, FRAMES = 6, FPS: [number, number] = [30, 1];

interface FootageBenchState {
  footage: Footage;
  layer: FootageLayer;
  i: number;
}

/** An all-intra stream of FRAMES moving frames in memory, and its index. */
async function intraStream(): Promise<{ index: IntraIndex; bytes: Uint8Array }> {
  const canvas = new OffscreenCanvas(W, H), c = canvas.getContext('2d')!;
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
  const codec = 'avc1.640028';
  enc.configure({ codec, width: W, height: H, bitrate: 40_000_000, framerate: FPS[0], avc: { format: 'annexb' }, hardwareAcceleration: 'prefer-software' });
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
    const vf = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6 * FPS[1]) / FPS[0]) });
    enc.encode(vf, { keyFrame: true });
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
  return { index: { v: 1, codec, width: W, height: H, fps: FPS, matrix: 'bt709', range: 'tv', frames }, bytes };
}

async function setup(renderer: THREE.WebGLRenderer, keep: number): Promise<FootageBenchState> {
  const [{ Footage, FootageLayer }, { index, bytes }] = await Promise.all([import('./footage'), intraStream()]);
  const footage = new Footage(index, async (o, n) => bytes.slice(o, o + n), 'bench');
  footage.keep = keep;
  const layer = new FootageLayer(renderer, footage, { offset: 0, ahead: 0 });
  return { footage, layer, i: 0 };
}

/** The song time of frame `i` (offset 0, speed 1), in the middle of the frame. */
const timeOf = (i: number) => ((i + 0.5) * FPS[1]) / FPS[0];

export const bench: EffectBench[] = [
  defineBench<FootageBenchState>({
    id: 'footage.decode1080',
    kind: 'helper',
    // (keep 1: each run asks for the frame after the last, which is never decoded)
    setup: ({ renderer }) => setup(renderer, 1),
    async run(_, s) {
      const t = timeOf(s.i++ % FRAMES);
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
