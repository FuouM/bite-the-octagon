// The automatic quality of the web player (app/src/ui/auto-quality.ts) on simulated computers: a 60 Hz screen, a film with cuts,
// and a cost for each frame that depends on the step.
import { describe, expect, test } from 'bun:test';
import { AutoQuality, qualitySteps, type QualityStep } from '../app/src/ui/auto-quality';

const HZ = 1000 / 60;
const FPS = 30;

interface Run { at: number; clip: string; step: QualityStep }

/** Plays `seconds` of a film whose clips are `clipLen` s long. `cost`: ms that a frame keeps the computer busy. */
function play(q: AutoQuality, seconds: number, cost: (s: QualityStep, clip: string, at: number) => number, o: { clipLen?: number; from?: number; clips?: number } = {}): Run[] {
  const { clipLen = 8, from = 0, clips = 1000 } = o;
  const out: Run[] = [];
  let now = from * 1000, lastFrame = -1;
  while (now < (from + seconds) * 1000) {
    const s = now / 1000, frame = Math.floor(s * FPS + 1e-6);
    if (q.step.film && frame === lastFrame) { now += HZ; continue; }
    lastFrame = frame;
    const clip = `c${Math.floor(s / clipLen) % clips}`;
    const step = q.frame(now, clip);
    out.push({ at: s, clip, step });
    // the next tick is the first refresh after the work is done
    now += HZ * Math.max(1, Math.ceil(cost(step, clip, s) / HZ - 1e-6));
  }
  return out;
}
/** A computer whose limit is the pixels: `full` ms for a frame at full resolution without blur. */
const gpu = (full: number) => (s: QualityStep) => full * s.samples * s.resolution ** 2;
const changes = (r: Run[]) => r.filter((x, i) => i > 0 && x.step !== r[i - 1]!.step);

describe('automatic quality', () => {
  test('a fast computer keeps the best step', () => {
    const r = play(new AutoQuality(qualitySteps(), FPS), 120, gpu(8));
    expect(changes(r)).toEqual([]);
    expect(r[0]!.step).toEqual({ film: false, samples: 1, resolution: 1 });
  });

  test('a computer that is a little slow draws the frames of the film, at full resolution', () => {
    const r = play(new AutoQuality(qualitySteps(), FPS), 30, gpu(25));
    expect(r.at(-1)!.step).toEqual({ film: true, samples: 1, resolution: 1 });
    expect(changes(r)[0]!.at).toBeLessThan(2);
    expect(r.every((x) => x.step.resolution === 1)).toBe(true);
  });

  test('a slow computer goes straight to the resolution that fits', () => {
    const r = play(new AutoQuality(qualitySteps(), FPS), 6, gpu(55));
    expect(changes(r).map((x) => x.step.resolution)).toEqual([0.75]);
    const slow = play(new AutoQuality(qualitySteps(), FPS), 6, gpu(120));
    expect(changes(slow).map((x) => x.step.resolution)).toEqual([0.5]);
    expect(changes(slow)[0]!.at).toBeLessThan(1.2);
  });

  test('motion blur goes before resolution', () => {
    const r = play(new AutoQuality(qualitySteps(4), FPS), 6, gpu(20));
    expect(r.at(-1)!.step).toEqual({ film: true, samples: 1, resolution: 1 });
  });

  test('one long stall changes nothing', () => {
    let done = false;
    const r = play(new AutoQuality(qualitySteps(), FPS), 20, (_s, _c, at) => {
      if (at < 4 || done) return 8;
      done = true;
      return 400;
    });
    expect(changes(r)).toEqual([]);
  });

  test('when the pixels are not the limit, the resolution comes back', () => {
    const r = play(new AutoQuality(qualitySteps(), FPS), 7.5, () => 60);
    expect(changes(r).map((x) => x.step.resolution)).toEqual([0.75, 1]);
    expect(r.at(-1)!.step).toEqual({ film: true, samples: 1, resolution: 1 });
  });

  test('the quality goes up again after a heavy part, at a cut', () => {
    const r = play(new AutoQuality(qualitySteps(), FPS), 90, (s, _c, at) => gpu(at < 8 ? 120 : 8)(s));
    expect(r.at(-1)!.step).toEqual(qualitySteps()[0]!);
    for (const c of changes(r).slice(1)) expect(c.at % 8).toBeLessThan(0.05);
  });

  test('a computer at its limit tries less and less often', () => {
    const r = play(new AutoQuality(qualitySteps(), FPS), 600, gpu(55));
    const ups = changes(r).filter((x) => x.step.resolution === 1).map((x) => x.at);
    expect(ups.length).toBeLessThanOrEqual(8);
    expect(ups.at(-1)! - ups.at(-2)!).toBeGreaterThan(ups[1]! - ups[0]!);
    // (most of the film is in time)
    expect(r.length / (600 * FPS)).toBeGreaterThan(0.95);
  });

  test('a clip that was too heavy starts on the lower step when it comes again', () => {
    const q = new AutoQuality(qualitySteps(), FPS);
    const cost = (s: QualityStep, clip: string) => gpu(clip === 'c1' ? 120 : 8)(s);
    play(q, 80, cost, { clips: 5, clipLen: 10 });
    const again = play(q, 50, cost, { clips: 5, clipLen: 10, from: 100 }).filter((x) => x.clip === 'c1');
    expect(again[0]!.step.resolution).toBe(0.5);
  });

  test('a film that cuts faster than a decision takes is still measured', () => {
    const r = play(new AutoQuality(qualitySteps(), FPS), 6, gpu(120), { clipLen: 0.8 });
    expect(r.at(-1)!.step.resolution).toBe(0.5);
  });

  test('pixel art keeps its resolution', () => {
    const r = play(new AutoQuality(qualitySteps(1, false), FPS), 20, gpu(200));
    expect(r.at(-1)!.step).toEqual({ film: true, samples: 1, resolution: 1 });
  });

  test('a pause is not a slow frame', () => {
    const q = new AutoQuality(qualitySteps(), FPS);
    for (let k = 0; k < 40; k++) {
      play(q, 0.6, gpu(8), { from: k * 5 });
      q.pause();
    }
    expect(q.step).toEqual(qualitySteps()[0]!);
  });
});
