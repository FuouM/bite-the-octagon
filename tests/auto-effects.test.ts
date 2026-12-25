import { expect, test } from 'bun:test';
import { AutoEffects } from '../app/src/ui/auto-effects';

/** Plays `seconds` on a 60 Hz screen. `cost`: ms that a frame takes. Clips are `clipLength` s long. Returns the log of the changes. */
function play(auto: AutoEffects, seconds: number, cost: (light: boolean, t: number) => number, clipLength = 10, start = 0) {
  const log: { t: number; light: boolean }[] = [];
  let was = auto.light, now = start * 1000;
  while (now < (start + seconds) * 1000) {
    const t = now / 1000, light = auto.frame(now, `clip${Math.floor(t / clipLength)}`);
    if (light !== was) log.push({ t, light });
    was = light;
    now += Math.max(1, Math.ceil(cost(light, t) / (1000 / 60) - 0.01)) * (1000 / 60);
  }
  return log;
}

test('a fast computer keeps the full effects', () => {
  expect(play(new AutoEffects(), 120, () => 8)).toEqual([]);
});

test('late frames bring the light form within 1.5 s', () => {
  const log = play(new AutoEffects(), 8, (light) => (light ? 12 : 30));
  expect(log.length).toBe(1);
  expect(log[0]!.light).toBe(true);
  expect(log[0]!.t).toBeLessThan(1.5);
});

test('very slow frames bring it too', () => {
  const log = play(new AutoEffects(), 20, (light) => (light ? 200 : 400));
  expect(log.length).toBe(1);
  expect(log[0]!.t).toBeLessThan(2);
});

test('one long stall does nothing', () => {
  expect(play(new AutoEffects(), 9, (_, t) => (t > 4 && t < 4.017 ? 900 : 8))).toEqual([]);
});

test('the full effects come back at a cut once the heavy clip is over', () => {
  const log = play(new AutoEffects(), 40, (light, t) => (light || t >= 10 ? 8 : 30));
  expect(log.map((x) => x.light)).toEqual([true, false]);
  expect(log[1]!.t).toBeCloseTo(10, 1);
});

test('a computer that is always too slow gets few trials', () => {
  const trials = play(new AutoEffects(), 300, (light) => (light ? 12 : 30)).filter((x) => !x.light);
  expect(trials.length).toBeGreaterThan(0);
  expect(trials.length).toBeLessThanOrEqual(5);
});

test('a heavy clip starts in the light form when it plays again', () => {
  const auto = new AutoEffects();
  play(auto, 20, (light, t) => (light || t >= 10 ? 8 : 30));
  expect(auto.light).toBe(false);
  auto.pause();
  expect(auto.frame(30_000, 'clip0')).toBe(true);
});

test('a pause is not a late frame, and reset starts again', () => {
  const auto = new AutoEffects();
  for (let i = 0; i < 20; i++) {
    auto.frame(i * 5000, 'a');
    auto.pause();
  }
  expect(auto.light).toBe(false);
  play(auto, 5, (light) => (light ? 8 : 30), 10, 200);
  expect(auto.light).toBe(true);
  auto.reset();
  expect(auto.light).toBe(false);
});
