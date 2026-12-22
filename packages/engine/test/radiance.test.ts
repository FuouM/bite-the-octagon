import { expect, test } from 'bun:test';
import { blockAtlas, fan } from '../src/radiance';

test.each([2, 8, 16, 33])('a fan of %d directions covers 45 degrees once', (n) => {
  const f = fan(n);
  expect(f.weight.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
  for (let i = 0; i < n; i++) {
    expect(f.slope[i]).toBeGreaterThan(i ? f.slope[i - 1]! : 0);
    expect(f.slope[i]).toBeLessThan(1);
    expect(f.path[i]).toBeCloseTo(Math.hypot(1, f.slope[i]!), 5);
    // the same at both ends: the fan next to it is its mirror
    expect(f.weight[i]).toBeCloseTo(f.weight[n - 1 - i]!, 5);
  }
});

test('the block textures hold every block but the first', () => {
  // 480 columns in blocks of 8: 60 blocks, 59 states, 30 of them in the even texture
  expect(blockAtlas(480, 270, 16, 8)).toEqual({ states: 59, w: 270, h: 30 * 64 });
  // a last block that is not full counts
  expect(blockAtlas(270, 480, 16, 8).states).toBe(33);
  // one block: no state, and still a target of a legal size
  expect(blockAtlas(8, 4, 2, 8)).toEqual({ states: 0, w: 4, h: 8 });
});
