// The start of the song in StudioAudioEngine while the browser is slow to start its audio context (Safari), and a
// start time that comes before the sound is ready (?t=).
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { StudioAudioEngine } from '../app/src/ui/audio';

const param = () => ({ value: 1, setValueAtTime() {}, cancelScheduledValues() {}, linearRampToValueAtTime() {} });
const node = () => ({ connect() {}, disconnect() {} });

/** The audio context of the last engine. `resume` waits for `go`, and its clock runs before that. */
let ctx: FakeContext;
class FakeContext {
  state = 'suspended';
  currentTime = 0;
  destination = {};
  starts: number[] = [];
  private waiting: (() => void)[] = [];
  constructor() { ctx = this; }
  createGain() { return { ...node(), gain: param() }; }
  createBufferSource() { return { ...node(), buffer: null, playbackRate: param(), start: (_: number, at: number) => { this.starts.push(at); }, stop() {} }; }
  decodeAudioData() { return decode(); }
  resume() { return new Promise<void>((r) => this.waiting.push(r)); }
  async go() {
    this.state = 'running';
    for (const w of this.waiting.splice(0)) w();
    await Bun.sleep(0);
  }
}

/** An <audio> element as in Safari: a seek before the metadata does nothing. */
let element: FakeAudio;
class FakeAudio extends EventTarget {
  preload = ''; src = ''; volume = 1; playbackRate = 1; duration = NaN; paused = true; readyState = 0;
  private at = 0;
  constructor() { super(); element = this; }
  get currentTime() { return this.at; }
  set currentTime(t: number) {
    if (!this.readyState) return;
    this.at = t;
    this.dispatchEvent(new Event('seeked'));
  }
  async play() { this.paused = false; }
  pause() { this.paused = true; }
}

const g = globalThis as Record<string, unknown>;
const real = { window: g.window, Audio: g.Audio, fetch: g.fetch };
let decode: () => Promise<{ duration: number }>;
beforeEach(() => {
  decode = async () => ({ duration: 100 });
  Object.assign(g, { window: { AudioContext: FakeContext }, Audio: FakeAudio, fetch: async () => new Response(new Uint8Array(4)) });
});
afterAll(() => { Object.assign(g, real); });

const engineAt = async (t: number) => {
  const a = new StudioAudioEngine('mix.mp3');
  await a.ready;
  a.seek(t);
  return a;
};

test('the song time stands still until the sound starts, then runs from there', async () => {
  const a = await engineAt(40);
  void a.play();
  ctx.currentTime = 0.5; // the clock of the context runs, `resume` still waits
  expect(a.playing).toBe(true);
  expect(a.frameTime(500)).toBe(40);
  await ctx.go();
  expect(ctx.starts).toEqual([40]);
  expect(a.frameTime(516)).toBe(40);
  ctx.currentTime = 1.5;
  expect(a.currentTime).toBe(41);
});

test('a pause before the sound starts cancels it', async () => {
  const a = await engineAt(40);
  void a.play();
  ctx.currentTime = 0.5;
  a.pause();
  await ctx.go();
  expect(ctx.starts).toEqual([]);
  expect(a.currentTime).toBe(40);
});

test('pause and play before the sound starts give one sound, and a seek in that time moves its start', async () => {
  const a = await engineAt(40);
  void a.play();
  a.pause();
  void a.play();
  a.seek(60);
  expect(ctx.starts).toEqual([]);
  await ctx.go();
  expect(ctx.starts).toEqual([60]);
});

test('an interrupted context (Safari on iOS) starts again', async () => {
  const a = await engineAt(40);
  ctx.state = 'interrupted';
  void a.play();
  await ctx.go();
  expect(ctx.starts).toEqual([40]);
});

test('a start time set before the mix is decoded holds', async () => {
  const a = new StudioAudioEngine('mix.mp3');
  a.seek(40);
  await a.ready;
  void a.play();
  expect(a.currentTime).toBe(40);
  await ctx.go();
  expect(ctx.starts).toEqual([40]);
});

test('the <audio> element takes the start time when it has its metadata', async () => {
  decode = () => Promise.reject(new Error('no decoder'));
  const a = await engineAt(40);
  void a.play();
  await ctx.go();
  expect(element.paused).toBe(false);
  expect(a.currentTime).toBe(40);
  element.readyState = 1;
  element.dispatchEvent(new Event('loadedmetadata'));
  expect(element.currentTime).toBe(40);
  element.currentTime = 41;
  expect(a.currentTime).toBe(41);
});
