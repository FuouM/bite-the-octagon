import { expect, test } from 'bun:test';
import { decodePlan, Footage, framesIn, nextBatch, repeatFrame, splitChroma, webSource, type IntraIndex } from '../src/footage';
import { opaqueBox, planesToRgba } from '../src/footagepixels';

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
    expect((f.planes(1) as Uint8Array).length).toBe(6);
    // the next span lets it go
    await f.need([30, 31, 32, 33], layer);
    expect(f.has(1)).toBe(false);
  } finally {
    Object.assign(globalThis, { VideoDecoder: real.d, EncodedVideoChunk: real.c });
  }
});

/** A file of `size` bytes on a server that answers range requests, or (`whole`) only sends all of it. `log`: the first bytes asked for. */
function server(size: number, whole = false) {
  const file = Uint8Array.from({ length: size }, (_, i) => (i * 7 + (i >> 9)) & 255), log: number[] = [], state = { fail: 0 };
  const get = (async (_: string, o: { headers: { range: string } }) => {
    const [a, b] = o.headers.range.slice(6).split('-').map(Number) as [number, number];
    log.push(a);
    if (state.fail-- > 0) throw new TypeError('Failed to fetch');
    return whole ? new Response(file) : new Response(file.slice(a, b + 1), { status: 206 });
  }) as unknown as typeof fetch;
  return { file, log, state, get };
}
const K = 256 * 1024;

test('webSource: a jump loads only its blocks, and reads that go on load the next blocks once', async () => {
  const s = server(10 * K + 100), read = webSource('x', s.file.length, s.get);
  expect(await read(5 * K + 9, 50)).toEqual(s.file.slice(5 * K + 9, 5 * K + 59));
  expect(s.log).toEqual([5 * K]);
  // over the edge of two blocks
  expect(await read(6 * K - 10, 30)).toEqual(s.file.slice(6 * K - 10, 6 * K + 20));
  expect(s.log).toEqual([5 * K, 6 * K]);
  await read(6 * K + 20, 10);
  await read(10 * K, 100);
  expect(s.log).toEqual([5, 6, 7, 8, 9, 10].map((k) => k * K));
});

test('webSource: a lost request is tried once more, and a later read tries again', async () => {
  const s = server(K), read = webSource('x', K, s.get);
  s.state.fail = 1;
  expect(await read(3, 4)).toEqual(s.file.slice(3, 7));
  const t = server(K), again = webSource('x', K, t.get);
  t.state.fail = 2;
  expect(again(3, 4)).rejects.toThrow('Failed to fetch');
  await Bun.sleep(5);
  expect(await again(3, 4)).toEqual(t.file.slice(3, 7));
});

test('webSource: a server without range requests sends the file, and later reads use it', async () => {
  const s = server(9 * K, true), read = webSource('x', s.file.length, s.get);
  expect(await read(2 * K + 1, 9)).toEqual(s.file.slice(2 * K + 1, 2 * K + 10));
  expect(await read(7 * K - 4, 9)).toEqual(s.file.slice(7 * K - 4, 7 * K + 5));
  expect(s.log.length).toBe(1);
});

test('splitChroma: NV12 chroma to the U plane and the V plane', () => {
  const out = new Uint8Array(6);
  splitChroma(Uint8Array.of(1, 9, 2, 8, 3, 7), out);
  expect([...out]).toEqual([1, 2, 3, 9, 8, 7]);
});

test('planesToRgba: BT.709 planes to sRGB, with the alpha picture below the colour', () => {
  // 4x2 px, two chroma columns: red (Y 63, Cb 102, Cr 240) and white. The alpha: solid, clear, half, solid
  const luma = [63, 63, 235, 235, 63, 63, 235, 235], alpha = [255, 0, 128, 255, 255, 0, 128, 255];
  const px = planesToRgba(Uint8Array.of(...luma, ...alpha, 102, 128, 128, 128, 240, 128, 128, 128), 4, 2, true);
  const at = (x: number, y: number) => [...px.slice((y * 4 + x) * 4, (y * 4 + x) * 4 + 4)];
  for (const y of [0, 1]) {
    for (const [i, v] of [255, 0, 0, 255].entries()) expect(Math.abs(at(0, y)[i]! - v)).toBeLessThanOrEqual(2);
    expect(at(1, y)).toEqual([0, 0, 0, 0]);
    expect(at(2, y)).toEqual([255, 255, 255, 128]);
    expect(at(3, y)).toEqual([255, 255, 255, 255]);
  }
  expect([...planesToRgba(Uint8Array.of(16, 16, 235, 235, 128, 128), 2, 2, false)]).toEqual([0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255]);
});

test('opaqueBox: the part that shows, with clear pixels round it inside the picture', () => {
  const px = new Uint8ClampedArray(8 * 6 * 4);
  expect(opaqueBox(px, 8, 6)).toEqual({ x: 0, y: 0, w: 2, h: 2 });
  for (const [x, y] of [[2, 1], [5, 3], [3, 4]] as const) px[(y * 8 + x) * 4 + 3] = 2;
  px[3] = 1;
  expect(opaqueBox(px, 8, 6)).toEqual({ x: 2, y: 0, w: 4, h: 6 });
  expect(opaqueBox(px, 8, 6, 1)).toEqual({ x: 0, y: 0, w: 8, h: 6 });
  expect(opaqueBox(px, 8, 6, 9)).toEqual({ x: 0, y: 0, w: 8, h: 6 });
});
