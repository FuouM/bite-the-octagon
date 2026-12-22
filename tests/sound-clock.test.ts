// The clock of the players over a sound whose time moves in steps, as in Firefox.
import { expect, test } from 'bun:test';
import { SoundClock } from '../app/src/ui/sound-clock';

/** The clock at each frame of a 60 Hz page for `s` seconds. `sound` gives the time of the sound at a page time (s). */
function run(s: number, sound: (t: number) => number, rate = 1): number[] {
  const c = new SoundClock();
  return Array.from({ length: Math.round(s * 60) }, (_, k) => c.read(sound(k / 60), (k * 1000) / 60, rate));
}
const steps = (ms: number) => (t: number) => Math.floor(t / (ms / 1000) + 1e-9) * (ms / 1000);

test.each([40, 20.3, 11.6])('a sound in steps of %p ms moves the picture on every frame', (ms) => {
  const ts = run(10, steps(ms)).slice(60);
  for (let k = 1; k < ts.length; k++) expect(Math.abs(ts[k]! - ts[k - 1]! - 1 / 60)).toBeLessThan(0.005);
});

test('the clock stays with the sound, also when the sound runs a little faster or slower than the page', () => {
  for (const [f, rate] of [[1, 1], [1.002, 1], [0.998, 1], [2, 2], [0.5, 0.5]] as const) {
    run(60, (t) => steps(40)(t) * f, rate).forEach((t, k) => expect(Math.abs(t - (k / 60) * f)).toBeLessThan(0.045 * Math.max(1, f)));
  }
});

test('the clock waits for the start of the sound, stops with it and never runs back', () => {
  const ts = run(3, (t) => 5 + steps(40)(Math.min(Math.max(0, t - 1), 1)));
  expect(ts[50]).toBe(5);
  expect(ts[179]!).toBeLessThan(6.11);
  expect(ts[179]).toBe(ts[150]!);
  for (let k = 1; k < ts.length; k++) expect(ts[k]!).toBeGreaterThanOrEqual(ts[k - 1]!);
});

test('a jump of the sound is a jump of the clock', () => {
  expect(run(2, (t) => (t < 1 ? steps(40)(t) : steps(40)(t) + 30))[60]!).toBeGreaterThanOrEqual(31);
});

test('reset forgets the last read', () => {
  const c = new SoundClock();
  expect(c.last).toBeUndefined();
  c.read(3, 0);
  expect(c.last).toBe(3);
  c.reset();
  expect(c.last).toBeUndefined();
  expect(c.read(1, 500)).toBe(1);
});
