import { describe, expect, it } from 'bun:test';
import { resolveAnchor } from '../src/resolve.ts';
import { TimingData } from '../src/timing.ts';

function grid(beats: number[], downbeats: number[], duration: number): TimingData {
  return new TimingData({ beats, downbeats, duration, bpm: 120, beatPeriod: 0.5, lines: [], sections: [] });
}

// A pickup of 4 s before the first downbeat, then bars of 4 s and 2 s. The first and the last intervals differ
// from the mean period, so the old extrapolation (mean period one way, nearest interval the other) did not invert.
const pickup = grid([4, 5, 6, 7, 8, 8.5, 9, 9.5, 10], [4, 8, 10], 10);

describe('grid extrapolation', () => {
  it('barAt and timeOfBar are inverses before, between and after the downbeats', () => {
    for (const t of [-3, 0, 0.2, 3.99, 4, 5.5, 8, 8.7, 9.75, 10, 10.4, 12, 20]) {
      expect(pickup.timeOfBar(pickup.barAt(t))).toBeCloseTo(t, 9);
      expect(pickup.timeOfBeat(pickup.beatAt(t))).toBeCloseTo(t, 9);
    }
    for (const i of [-3.5, -1, -0.25, 0, 0.5, 1.25, 2, 2.5, 3.7]) {
      expect(pickup.barAt(pickup.timeOfBar(i))).toBeCloseTo(i, 9);
      expect(pickup.beatAt(pickup.timeOfBeat(i))).toBeCloseTo(i, 9);
    }
  });

  it('extrapolates with the period of the first interval before the grid and of the last after it', () => {
    expect(pickup.barAt(0)).toBeCloseTo(-1, 9); // first bar interval 4 s
    expect(pickup.timeOfBar(-1)).toBeCloseTo(0, 9);
    expect(pickup.barAt(12)).toBeCloseTo(3, 9); // last bar interval 2 s
    expect(pickup.timeOfBar(3)).toBeCloseTo(12, 9);
    expect(pickup.timeOfBeat(-2)).toBeCloseTo(2, 9); // first beat interval 1 s
    expect(pickup.timeOfBeat(10)).toBeCloseTo(11, 9); // last beat interval 0.5 s
  });

  it('the downbeat at or before t is never after t', () => {
    expect(pickup.downbeatAtOrBefore(0.2)).toBeCloseTo(0, 9);
    for (let t = -6; t <= 14; t += 0.05) {
      expect(pickup.downbeatAtOrBefore(t)).toBeLessThanOrEqual(t + 1e-9);
    }
  });

  it('a snap to the preceding beat or downbeat never lands after the input beyond its tolerance', () => {
    const ctx = { timing: pickup, fps: 30 };
    expect(resolveAnchor('0.2@downbeat<=', ctx)).toBeCloseTo(0, 9);
    for (let t = 0; t <= 14; t += 0.05) {
      const x = t.toFixed(2);
      expect(resolveAnchor(`${x}@downbeat<=`, ctx)).toBeLessThanOrEqual(Number(x) + 0.02 + 1e-9);
      expect(resolveAnchor(`${x}@beat<=`, ctx)).toBeLessThanOrEqual(Number(x) + 0.02 + 1e-9);
    }
  });

  it('a constant grid extrapolates as before', () => {
    const constant = grid([1, 1.5, 2, 2.5, 3], [1, 3], 3);
    expect(constant.timeOfBeat(-2)).toBeCloseTo(0, 9);
    expect(constant.timeOfBar(-0.5)).toBeCloseTo(0, 9);
    expect(constant.timeOfBeat(6)).toBeCloseTo(4, 9);
  });
});
