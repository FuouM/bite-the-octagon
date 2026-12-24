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

test('an iPhone is not asked to seek before it makes sound', async () => {
  // Safari loads nothing before the tap. A seek made then never ends, and holds back every later one.
  const audio = new StudioAudioEngine('mix', undefined, undefined, undefined, true, 0, true);
  let sound = 0, stuck, began = false;
  Object.defineProperty(element, 'currentTime', { get: () => stuck ?? sound, set: v => {
    if (!began || stuck !== undefined) stuck = v;
    else sound = v;
  } });
  element.played = { length: 0 };
  audio.seek(12);
  audio.seek(20);
  const starting = audio.play();
  element.dispatchEvent(new Event('loadedmetadata'));
  sound = .02; // WebKit can report this much before it plays
  element.dispatchEvent(new Event('canplay'));
  element.dispatchEvent(new Event('timeupdate'));
  expect(audio.currentTime).toBe(20); // the picture waits there for the sound
  element.dispatchEvent(new Event('playing'));
  await starting;
  expect(audio.currentTime).toBe(20);
  expect(sound).toBe(.02);
  began = true;
  sound = .05;
  expect(audio.currentTime).toBe(20);
  expect(sound).toBe(20);
  sound = 24;
  element.dispatchEvent(new Event('playing')); // buffering later on must not move it back
  expect(sound).toBe(24);
  audio.seek(5);
  expect(sound).toBe(5);
  expect(stuck).toBeUndefined();
});

test('the opening of the song is muted until an iPhone reaches the start position', async () => {
  const audio = new StudioAudioEngine('mix', undefined, undefined, undefined, true, 0, true);
  element.played = { length: 0 };
  audio.seek(20);
  await audio.play();
  expect(element.muted).toBe(true);
  audio.setVolume(.8);                  // the volume slider must not uncover it
  expect(element.muted).toBe(true);
  element.currentTime = .03;
  audio.currentTime;                    // jumps
  expect([element.currentTime, element.muted]).toEqual([20, true]);
  audio.currentTime;                    // landed
  expect(element.muted).toBe(false);

  // Safari may pause it for being unmuted outside a tap.
  let plays = 0;
  const play = element.play;
  element.play = function () { plays++; return play.call(this); };
  element.paused = true;
  element.dispatchEvent(new Event('pause'));
  await Bun.sleep(1);
  expect([plays, element.paused, audio.playing]).toEqual([1, false, true]);
  element.paused = true;                // a second one is a real interruption
  element.dispatchEvent(new Event('pause'));
  expect([plays, audio.playing]).toEqual([1, false]);

  // Going to the start of the song before it lands leaves nothing to wait for.
  const home = new StudioAudioEngine('mix', undefined, undefined, undefined, true, 0, true);
  element.played = { length: 0 };
  home.seek(20);
  await home.play();
  element.currentTime = .03;
  home.currentTime;
  expect(element.muted).toBe(true);
  home.seek(0);
  expect([element.currentTime, element.muted]).toEqual([0, false]);

  // From the start of the song nothing has to be hidden.
  const fresh = new StudioAudioEngine('mix', undefined, undefined, undefined, true, 0, true);
  await fresh.play();
  expect(element.muted).toBe(false);
});

test('an iPhone that refuses to go on after the mute asks for a tap', async () => {
  const audio = new StudioAudioEngine('mix', undefined, undefined, undefined, true, 0, true);
  let reported;
  audio.onPlaybackError = e => { reported = e; };
  element.played = { length: 0 };
  audio.seek(20);
  await audio.play();
  element.currentTime = .03;
  audio.currentTime;
  audio.currentTime;
  const play = element.play;
  element.play = async () => { throw new DOMException('tap first', 'NotAllowedError'); };
  element.paused = true;
  element.dispatchEvent(new Event('pause'));
  await Bun.sleep(1);
  expect(reported?.name).toBe('NotAllowedError');
  expect([audio.playing, element.muted]).toEqual([false, false]);
  element.play = play;
  await audio.play();
  expect([audio.playing, element.muted]).toEqual([true, false]);
});

test('a start position dropped before the metadata is set as soon as it arrives', async () => {
  const audio = new StudioAudioEngine('mix', undefined, undefined, undefined, true);
  let sound = 0;
  element.readyState = 0;
  Object.defineProperty(element, 'currentTime', { get: () => sound, set: v => { if (element.readyState) sound = v; } });
  audio.seek(20);
  await audio.play();
  expect([audio.currentTime, sound]).toEqual([20, 0]);
  element.readyState = 1;
  element.dispatchEvent(new Event('loadedmetadata'));
  expect(sound).toBe(20);
  sound = 21;
  expect(audio.currentTime).toBe(21);
});

test('a jump that an iPhone drops is made again until it lands', async () => {
  let now = 0, sound = 0, dropped = 0;
  original.push(['performance', Object.getOwnPropertyDescriptor(globalThis, 'performance')]);
  Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true });
  const audio = new StudioAudioEngine('mix', undefined, undefined, undefined, true, 0, true);
  Object.defineProperty(element, 'currentTime', { get: () => sound, set: v => { if (now < 1000) dropped++; else sound = v; } });
  element.played = { length: 0 };
  audio.seek(20);
  await audio.play();
  for (now = 100; now < 1000; now += 100) {
    sound += .1;
    expect(audio.currentTime).toBe(20); // never follows it to the start of the song
  }
  expect(dropped).toBeGreaterThan(1);
  for (; sound < 20; now += 100) audio.currentTime;
  expect(now).toBeLessThan(1600);
  sound = 20.5;
  expect(audio.currentTime).toBe(20.5);
});

test('an iPhone whose clock stands still is still moved to the start position', async () => {
  let now = 0;
  original.push(['performance', Object.getOwnPropertyDescriptor(globalThis, 'performance')]);
  Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true });
  const audio = new StudioAudioEngine('mix', undefined, undefined, undefined, true, 0, true);
  element.played = { length: 0 };
  audio.seek(20);
  await audio.play();
  now = 200;
  expect([audio.currentTime, element.currentTime]).toEqual([20, 0]);
  now = 500;
  expect([audio.currentTime, element.currentTime]).toEqual([20, 20]);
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
  element.currentTime = .01; // sound begins, and moves to the start position
  audio.currentTime;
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

test('the picture runs smoothly between the steps of the Web Audio clock, and a pause keeps the frame on screen', async () => {
  const audio = new StudioAudioEngine('mix');
  await audio.ready;
  audio.seek(10);
  await audio.play();
  // The sound clock moves every 20 ms, the page draws every 16.7 ms.
  const times = [];
  for (let k = 0; k < 120; k++) {
    const ms = k * 1000 / 60;
    context.currentTime = Math.floor(ms / 20) * .02;
    times.push(audio.frameTime(ms));
  }
  for (let k = 61; k < 120; k++) expect(Math.abs(times[k] - times[k - 1] - 1 / 60)).toBeLessThan(.005);
  expect(Math.abs(times[119] - (10 + 119 / 60))).toBeLessThan(.045);
  audio.pause();
  expect(audio.currentTime).toBe(times[119]);
  // A seek is taken at once, and the next start does not reuse the old reading.
  audio.seek(30);
  expect(audio.frameTime(2100)).toBe(30);
  await audio.play();
  expect(audio.frameTime(2200)).toBe(30);
});

test('a phone keeps the clock of its media element', async () => {
  const audio = new StudioAudioEngine('mix', undefined, undefined, undefined, true);
  await audio.play();
  element.currentTime = 5.2;
  expect(audio.frameTime(100)).toBe(5.2);
  element.currentTime = 5.24;
  expect(audio.frameTime(116)).toBe(5.24);
});
