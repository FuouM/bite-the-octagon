// Run with bun test tests/clip-frames.test.ts. The clip worker and the <video> fallback share this packing.
import { expect, test } from 'bun:test';
import { cut, matte, packets } from '../packages/engine/src/clip-frames';

test('a matte keeps visible pixels and joins gaps under 8 px', () => {
  const a = new Uint8Array(40);
  a.set([7, 255, 6], 2);   // 6 is still transparent
  a[9] = 90;               // 5 px after the last visible one: same span
  a[30] = 12;              // far away: its own span
  const m = matte(a);
  expect([...m.runs]).toEqual([2, 10, 30, 31]);
  expect([...m.alpha]).toEqual([7, 255, 6, 0, 0, 0, 0, 90, 12]);
});

test('a span that reaches the last pixel is closed', () => {
  const a = new Uint8Array(12).fill(200, 9);
  expect([...matte(a).runs]).toEqual([9, 12]);
  expect(matte(new Uint8Array(12)).runs.length).toBe(0);
});

test('a cutout takes colour from the picture and opacity from the matte', () => {
  const a = new Uint8Array([0, 128, 255, 0]);
  const rgba = Uint8ClampedArray.from({ length: 16 }, (_, i) => i % 4 === 3 ? 255 : i);
  const { runs, values } = cut(matte(a), rgba);
  expect([...runs]).toEqual([1, 3]);
  expect([...new Uint8Array(values.buffer)]).toEqual([4, 5, 6, 128, 8, 9, 10, 255]);
});

test('every published clip parses to the frames its index lists', async () => {
  const folder = new URL('../webm/clips/', import.meta.url);
  const index = await Bun.file(new URL('live/stage/perform.json', folder)).json();
  for (const clip of Object.values(index) as any[]) for (const size of [clip, { ...clip, ...clip.mobile }]) {
    const list = packets(new Uint8Array(await Bun.file(new URL(size.file, folder)).arrayBuffer()), size);
    expect(list.length).toBe(clip.frames);
    // The worker copies planes with even strides.
    expect((size.width | size.height) & 1).toBe(0);
  }
});
