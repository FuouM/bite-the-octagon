// Run with bun test tests/playback.test.js. Keep media clocks deterministic.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { StudioAudioEngine } from '../app/src/ui/audio.ts';

let element, context, starts, original;
class Media extends EventTarget {
  paused = true;
  currentTime = 0;
  duration = 42;
  readyState = 4;
  seekable = { length: 1 };
  src = '';
  constructor() { super(); element = this; }
  async play() { this.paused = false; }
  pause() { this.paused = true; }
}
class Context {
  state = 'running';
  currentTime = 0;
  constructor() { context = this; }
  createGain() {
    return { connect() {}, gain: { setValueAtTime() {}, cancelScheduledValues() {}, linearRampToValueAtTime() {} } };
  }
  createBufferSource() {
    return { connect() {}, disconnect() {}, start() { starts++; }, stop() {}, playbackRate: { setValueAtTime() {} } };
  }
  async decodeAudioData() { return { duration: 42 }; }
  async close() {}
}
beforeEach(() => {
  starts = 0;
  const mocks = { window: globalThis, Audio: Media, AudioContext: Context, fetch: async () => new Response('mix') };
  original = Object.keys(mocks).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.assign(globalThis, mocks);
});
afterEach(() => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});

test('native audio starts inside the gesture and the clock advances even without seeked', async () => {
  const audio = new StudioAudioEngine('mix', undefined, undefined, undefined, true);
  audio.seek(11);
  const starting = audio.play();
  expect(element.paused).toBe(false);
  await starting;
  element.currentTime = 11.74;
  expect(audio.currentTime).toBe(11.74);
  audio.pause();
  element.play = async () => { throw new DOMException('interrupted', 'AbortError'); };
  await expect(audio.play()).rejects.toThrow('interrupted');
  expect(audio.playing).toBe(false);
});

test('a start position is set again once an iPhone makes sound', async () => {
  // Until then it reports the position it was given, but plays from 0. A seek to the reported time does nothing.
  const audio = new StudioAudioEngine('mix', undefined, undefined, undefined, true, 0, true);
  let reported = 0, sound = 0, began = false;
  Object.defineProperty(element, 'currentTime', { get: () => reported, set: v => {
    if (began && v !== reported) sound = v;
    reported = v;
  } });
  element.played = { length: 0 };
  audio.seek(20);
  const starting = audio.play();
  element.dispatchEvent(new Event('loadedmetadata'));
  element.dispatchEvent(new Event('canplay'));
  expect(audio.currentTime).toBe(20); // the picture waits there for the sound
  expect(sound).toBe(0);
  began = true; // even without a 'playing' event
  await starting;
  expect(sound).toBeCloseTo(20, 1);
  expect(audio.currentTime).toBeCloseTo(20, 1);
  // Buffering later on must not move it back.
  reported = sound = 24;
  element.dispatchEvent(new Event('playing'));
  expect(sound).toBe(24);
  audio.seek(5);
  expect(sound).toBe(5);
});

test('a delayed resume cannot restart audio after pause', async () => {
  const audio = new StudioAudioEngine('mix');
  await audio.ready;
  expect(element.src).toBe('');
  context.state = 'suspended';
  const resumed = Promise.withResolvers();
  context.resume = () => resumed.promise;
  const starting = audio.play();
  audio.pause();
  resumed.resolve();
  await starting;
  expect(starts).toBe(0);
});

test('looping follows the audio clock even if no frame renders across the boundary', async () => {
  const audio = new StudioAudioEngine('mix');
  await audio.ready;
  audio.setLoop([0, 42]);
  await audio.play();
  context.currentTime = 42.75;
  expect(audio.currentTime).toBe(.75);
  expect(starts).toBe(1);
  audio.setLoop(null);
  context.currentTime = 43;
  expect(audio.currentTime).toBe(1);
  audio.pause();
});

test('stalled decode falls back once, then reports a native media failure', async () => {
  const late = Promise.withResolvers();
  const audio = new StudioAudioEngine('mix', undefined, undefined, undefined, false, 30);
  context.decodeAudioData = () => late.promise;
  await audio.ready;
  expect(element.src).toBe('mix');
  late.resolve({ duration: 90 });
  await Bun.sleep(1);
  expect(audio.duration).toBe(42);
  await audio.play();
  let reported;
  audio.onPlaybackError = e => { reported = e; };
  element.error = new Error('interrupted');
  element.dispatchEvent(new Event('error'));
  expect(reported).toBe(element.error);
  expect(audio.playing).toBe(false);
});

async function guardedMedia(at = 11) {
  let now = 0;
  original.push(['performance', Object.getOwnPropertyDescriptor(globalThis, 'performance')]);
  Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true });
  const audio = new StudioAudioEngine('mix', undefined, undefined, undefined, true, 0, true);
  element.readyState = 4;
  element.played = { length: 0 };
  element.playbackRate = 1;
  audio.seek(at);
  await audio.play();
  audio.seek(at); // the first start lands slightly later
  return { audio, advance(ms) { now += ms; return audio.currentTime; } };
}

test('a pinned iPhone clock keeps speed, follows seeks, pauses and yields to fresh native time', async () => {
  const { audio, advance } = await guardedMedia();
  expect(advance(100)).toBe(11);
  expect(advance(900)).toBe(12);
  audio.setPlaybackRate(.5);
  expect(advance(1000)).toBe(12.5);
  audio.seek(29);
  expect(advance(800)).toBeCloseTo(29.4);
  audio.pause();
  expect(advance(5000)).toBeCloseTo(29.4);
  await audio.play();
  expect(advance(1000)).toBeCloseTo(29.9);
  element.currentTime = 30.2;
  expect(advance(100)).toBe(30.2);
});

test('a seek can report waiting while the played range continues to grow', async () => {
  const { audio, advance } = await guardedMedia();
  audio.seek(29);
  element.readyState = 2;
  let end = 29;
  element.played = { length: 1, start: () => 29, end: () => end };
  element.dispatchEvent(new Event('waiting'));
  element.dispatchEvent(new Event('seeked'));
  expect(advance(500)).toBe(29);
  expect(advance(500)).toBe(29);
  end = 29.38;
  expect(advance(380)).toBe(29.38);
  end = 29.41;
  expect(advance(30)).toBe(29.41);
  expect(advance(2000)).toBe(29.41);
  element.readyState = 4;
  element.currentTime = end;
  element.dispatchEvent(new Event('canplay'));
  expect(advance(1000)).toBeCloseTo(30.41);
});

test('rewinding never jumps to the end of a previously played range', async () => {
  const { audio, advance } = await guardedMedia(30);
  element.played = { length: 1, start: () => 0, end: () => 30 };
  audio.seek(3);
  expect(advance(500)).toBe(3.5);
  expect(advance(500)).toBe(4);
  audio.seek(41);
  audio.setLoop([0, 42]);
  expect(advance(1500)).toBe(.5);
});

test('a real waiting event holds the recovered position through buffering', async () => {
  const { advance } = await guardedMedia();
  expect(advance(1000)).toBe(12);
  element.dispatchEvent(new Event('waiting'));
  expect(advance(5000)).toBe(12);
  element.dispatchEvent(new Event('playing'));
  expect(advance(1000)).toBe(13);
});

test('switching resolution rebuilds the post shaders at the selected pixel scale', async () => {
  const { Post } = await import('../packages/engine/src/post.ts');
  for (const scale of [.5, 1, 2, .5]) {
    const post = new Post(scale);
    for (const pass of [post.prefilter, post.final]) {
      expect(pass.mat.fragmentShader).toContain(`const float PX_SCALE = ${scale.toFixed(1)};`);
    }
    expect(post.mips[0].width).toBe(960);
    post.dispose();
  }
});
