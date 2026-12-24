import { expect, test } from 'bun:test';
import { decodePlan, Footage, framesIn, nextBatch, repeatFrame, type IntraIndex } from '../src/footage';

test('repeatFrame: hold, loop and pingpong on both sides of the part', () => {
  const run = (r: 'hold' | 'loop' | 'pingpong') => [-3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7].map((n) => repeatFrame(n, 4, r));
  expect(run('hold')).toEqual([0, 0, 0, 0, 1, 2, 3, 3, 3, 3, 3]);
  expect(run('loop')).toEqual([1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3]);
  expect(run('pingpong')).toEqual([3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 1]);
  for (const r of ['hold', 'loop', 'pingpong'] as const) expect(repeatFrame(5, 1, r)).toBe(0);
});

/** Every frame that a fine walk over the span finds is in the list of framesIn. */
function covers(frame: (t: number) => number, from: number, to: number) {
  const list = framesIn(frame, from, to);
  for (let k = 0; k <= 5000; k++) expect(list).toContain(frame(from + ((to - from) * k) / 5000));
  return list;
}

test('framesIn: one time, a slow span and a fast span', () => {
  const at = (speed: number) => (t: number) => Math.floor(t * 30 * speed + 1e-6);
  expect(framesIn(at(1), 2, 2)).toEqual([60]);
  expect(covers(at(1), 1.99, 2.01).sort()).toEqual([59, 60]);
  expect(covers(at(200), 1, 1.0166).length).toBeGreaterThan(95);
});

test('framesIn: a loop point and a jump give the frames of both sides only', () => {
  const loop = (t: number) => repeatFrame(Math.floor(t * 30 + 1e-6), 300, 'loop');
  expect(covers(loop, 9.995, 10.005).sort((a, b) => a - b)).toEqual([0, 299]);
  const jump = (t: number) => (t < 1.0037 ? 10 : 5000);
  expect(covers(jump, 1, 1.0166)).toEqual([10, 5000]);
});

test('decodePlan: play goes on from the last frame, a jump starts at the key frame and keeps the way', () => {
  expect(decodePlan([7], 6, 15)).toEqual({ feed: [7], keep: [7] });
  expect(decodePlan([9], 6, 15)).toEqual({ feed: [7, 8, 9], keep: [9] });
  expect(decodePlan([15, 16], 14, 15)).toEqual({ feed: [15, 16], keep: [15, 16] });
  const jump = decodePlan([33], 6, 15);
  expect(jump.feed).toEqual([30, 31, 32, 33]);
  expect(jump.keep.sort()).toEqual([30, 31, 32, 33]);
  // back by one frame: from the key frame again
  expect(decodePlan([5], 6, 15).feed).toEqual([0, 1, 2, 3, 4, 5]);
  // a new decoder, and a loop point (the last and the first frame in one span)
  expect(decodePlan([0], -1, 15).feed).toEqual([0]);
  expect(decodePlan([0, 44], 43, 15).feed).toEqual([0, ...Array.from({ length: 15 }, (_, k) => 30 + k)]);
});

test('nextBatch: goes on at once, jumps in time for the cut, and takes one group of frames', () => {
  const run = (from: number, n: number, t: number) => Array.from({ length: n }, (_, k) => [from + k, t + k / 30] as const);
  expect(nextBatch([], 0, 6, 15)).toEqual([]);
  // the frames after the last one, up to the next key frame
  expect(nextBatch(run(7, 20, 1), 1, 6, 15)).toEqual([7, 8, 9, 10, 11, 12, 13, 14]);
  // a cut to frame 40: not 0.9 s before it, but 0.4 s before it
  expect(nextBatch(run(40, 3, 1.9), 1, 6, 15)).toEqual([]);
  expect(nextBatch(run(40, 3, 1.4), 1, 6, 15)).toEqual([40, 41, 42]);
  // backwards: the rest of the group in one go
  expect(nextBatch([[44, 1.1], [43, 1.2], [29, 1.3]], 1, 59, 15)).toEqual([44, 43]);
});

test('Footage: a batch that ends late does not drop a decoded frame that a layer waits to draw', async () => {
  // a decoder that gives one 2x2 picture per chunk (WebCodecs is not in Bun)
  const real = { d: globalThis.VideoDecoder, c: globalThis.EncodedVideoChunk };
  class Decoder {
    state = 'unconfigured';
    constructor(private readonly o: { output: (f: unknown) => void }) {}
    configure() { this.state = 'configured'; }
    decode(c: { timestamp: number }) { this.o.output({ timestamp: c.timestamp, format: 'I420', visibleRect: { width: 2, height: 2 }, copyTo: async () => [], close() {} }); }
    async flush() {}
    close() { this.state = 'closed'; }
  }
  Object.assign(globalThis, { VideoDecoder: Decoder, EncodedVideoChunk: class { constructor(o: object) { Object.assign(this, o); } } });
  try {
    const frames = Array.from({ length: 40 }, (_, i): [number, number, number] => [i, 1, i * 1000]);
    const index: IntraIndex = { v: 1, codec: 'avc1.640028', width: 2, height: 2, fps: [30, 1], gop: 1, matrix: 'bt709', range: 'tv', frames };
    const f = new Footage(index, async (_, n) => new Uint8Array(n), 'test');
    f.keep = 4;
    const layer = {};
    await f.need([1], layer);
    await f.need([10, 11, 12], layer);
    const ahead = f.need([20, 21, 22, 23]);
    // frame 1 is still decoded, so there is nothing to wait for: it must stay until it is drawn
    expect(f.need([1], layer)).toBeNull();
    await ahead;
    expect(f.planes(1).length).toBe(6);
    // the next span lets it go
    await f.need([30, 31, 32, 33], layer);
    expect(f.has(1)).toBe(false);
  } finally {
    Object.assign(globalThis, { VideoDecoder: real.d, EncodedVideoChunk: real.c });
  }
});
