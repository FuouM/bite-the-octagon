import { expect, test } from 'bun:test';
import { PAE_STALE_MS, paePosition, parsePaeLive, parsePaeTransport, type PaeTransport } from '../src/paelive.ts';

const state: PaeTransport = { playing: true, frame: 48_000, sampleRate: 48_000, at: 10_000 };

test('live.json: only a loopback address passes', () => {
  const doc = (url: unknown, schema = 'pae.live/1') => JSON.stringify({ schema, url, pid: 1 });
  expect(parsePaeLive(doc('http://127.0.0.1:17338/'))).toBe('http://127.0.0.1:17338/');
  for (const url of ['http://example.com/', 'http://127.0.0.1:17338@example.com/', 'https://127.0.0.1:1/', 'file:///etc/passwd', 5]) {
    expect(parsePaeLive(doc(url))).toBeNull();
  }
  expect(parsePaeLive(doc('http://127.0.0.1:17338/', 'pae.live/2'))).toBeNull();
  expect(parsePaeLive('{')).toBeNull();
});

test('transport events: a wrong field rejects the event', () => {
  expect(parsePaeTransport(JSON.stringify(state))).toEqual(state);
  const loop = { start: 0, end: 96_000 };
  expect(parsePaeTransport(JSON.stringify({ ...state, loop }))).toEqual({ ...state, loop });
  for (const bad of [{ frame: -1 }, { frame: 0.5 }, { sampleRate: 0 }, { at: null }, { playing: 1 }, { loop: { start: 5, end: 5 } }, { loop: null }]) {
    expect(parsePaeTransport(JSON.stringify({ ...state, ...bad }))).toBeNull();
  }
  expect(parsePaeTransport('null')).toBeNull();
  expect(parsePaeTransport('x')).toBeNull();
});

test('position: carried on while it plays, still when paused or stale', () => {
  expect(paePosition(state, 10_500)).toEqual({ time: 1.5, playing: true });
  // a clock step back never moves the picture before the heard sample
  expect(paePosition(state, 9_000)).toEqual({ time: 1, playing: true });
  expect(paePosition({ ...state, playing: false }, 10_500)).toEqual({ time: 1, playing: false });
  expect(paePosition(state, 10_001 + PAE_STALE_MS)).toEqual({ time: 1, playing: false });
});

test('position: wraps at the loop end, and a playhead past the loop goes on', () => {
  const loop = { start: 24_000, end: 72_000 };
  expect(paePosition({ ...state, loop }, 10_400).time).toBeCloseTo(1.4, 9);
  expect(paePosition({ ...state, loop }, 10_750).time).toBeCloseTo(0.75, 9);
  expect(paePosition({ ...state, frame: 96_000, loop }, 10_500).time).toBeCloseTo(2.5, 9);
});
