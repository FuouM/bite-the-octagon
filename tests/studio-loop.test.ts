// The loop range of the studio (app/src/ui/loop.ts) with the real audio clock (app/src/ui/audio.ts). The audio
// clock runs on a fake AudioContext clock: no Web Audio, no DOM.
import { describe, expect, test } from 'bun:test';
import { StudioAudioEngine } from '../app/src/ui/audio';
import { SoundClock } from '../app/src/ui/sound-clock';
import { StudioLoop, type LoopRange } from '../app/src/ui/loop';

interface Clock {
  currentTime: number;
  state: AudioContextState;
}

/** A StudioAudioEngine with a decoded 12 s buffer on a fake clock (the constructor needs a browser, so it does not run). */
function audioEngine(playing: boolean): { audio: StudioAudioEngine; clock: Clock } {
  const audio = Object.create(StudioAudioEngine.prototype) as StudioAudioEngine;
  const clock: Clock = { currentTime: 0, state: 'running' };
  Object.assign(audio, {
    ctx: clock,
    buffer: { duration: 12 },
    isBufferReady: true,
    isPlaying: playing,
    loopRange: null,
    rate: 1,
    startTime: 0,
    startOffset: 0,
    currentT: 0,
    fallbackSeeking: false,
    source: null,
    fallbackAudio: { paused: true },
    clock: new SoundClock(),
    stopBufferSource() {},
    // the real playAt starts an AudioBufferSourceNode: here it only moves the clock origin
    playAt(this: { startTime: number; startOffset: number }, t: number) {
      this.startTime = clock.currentTime;
      this.startOffset = t;
    },
  });
  return { audio, clock };
}

function audioLoop(audio: StudioAudioEngine): LoopRange | null {
  return (audio as unknown as { loopRange: LoopRange | null }).loopRange;
}

/** The studio side: the loop, the timeline range, the Loop button state, and the order of the calls. */
function studio(playing: boolean) {
  const { audio, clock } = audioEngine(playing);
  const calls: string[] = [];
  const view = { timeline: null as LoopRange | null, indicator: false };
  const loop = new StudioLoop({
    audio: {
      setLoop: (r) => {
        calls.push('audio');
        audio.setLoop(r);
      },
    },
    timeline: {
      setLoop: (r) => {
        calls.push('timeline');
        view.timeline = r;
      },
    },
    controls: (on) => {
      calls.push('controls');
      view.indicator = on;
    },
    seek: (t) => {
      calls.push('seek');
      audio.seek(t);
    },
  });
  /** Moves the fake clock by dt seconds and reads the playhead, as one tick of the studio does. */
  const advance = (dt: number) => {
    clock.currentTime += dt;
    return audio.currentTime;
  };
  return { audio, loop, view, calls, advance };
}

const clipA = { start: 2.1, end: 2.4 };
const clipB = { start: 5, end: 6 };
const clips = [{ start: 0, end: 2.1 }, clipA, { start: 2.4, end: 5 }, clipB];

type Gesture = 'shift-click' | 'double-click' | 'loop button';

/** Engages the loop on clip A as the gesture does in nle.ts. */
function engage(s: ReturnType<typeof studio>, g: Gesture) {
  if (g === 'loop button') {
    s.audio.seek(clipA.start);
    s.loop.toggle(s.audio.currentTime, clips);
  } else {
    // onClipSelect with Shift and onClipDoubleClick both call loopClip
    s.loop.loopClip(clipA);
  }
}

describe('every loop gesture loops the audio and the indicator together', () => {
  for (const g of ['shift-click', 'double-click', 'loop button'] as Gesture[]) {
    test(`${g} during playback`, () => {
      const s = studio(true);
      engage(s, g);
      expect(s.view.indicator).toBe(true);
      expect(s.view.timeline).toEqual([2.1, 2.4]);
      expect(audioLoop(s.audio)).toEqual([2.1, 2.4]);
      // 350 ms after 2.10 s: without the audio loop the playhead was at 2.45 s
      const t = s.advance(0.35);
      expect(t).toBeGreaterThanOrEqual(2.1);
      expect(t).toBeLessThan(2.4);
    });

    test(`${g} while paused, then play`, () => {
      const s = studio(false);
      engage(s, g);
      expect(s.view.indicator).toBe(true);
      expect(audioLoop(s.audio)).toEqual([2.1, 2.4]);
      void s.audio.play();
      const t = s.advance(0.35);
      expect(t).toBeGreaterThanOrEqual(2.1);
      expect(t).toBeLessThan(2.4);
    });
  }

  test('a clip gesture sets the range in audio, timeline and controls before it seeks', () => {
    const s = studio(true);
    s.loop.loopClip(clipA);
    expect(s.calls).toEqual(['audio', 'timeline', 'controls', 'seek']);
    expect(s.audio.currentTime).toBe(2.1);
  });

  test('the loop button does not move the playhead', () => {
    const s = studio(false);
    s.audio.seek(2.2);
    s.loop.toggle(2.2, clips);
    expect(s.calls).toEqual(['audio', 'timeline', 'controls']);
    expect(s.audio.currentTime).toBe(2.2);
    expect(s.loop.range).toEqual([2.1, 2.4]);
  });
});

describe('moving and clearing the loop', () => {
  test('a second clip gesture during playback moves the loop', () => {
    const s = studio(true);
    s.loop.loopClip(clipA);
    s.advance(0.1);
    s.loop.loopClip(clipB);
    expect(s.view.timeline).toEqual([5, 6]);
    expect(audioLoop(s.audio)).toEqual([5, 6]);
    expect(s.advance(0.5)).toBeCloseTo(5.5, 9);
    const t = s.advance(0.7);
    expect(t).toBeGreaterThanOrEqual(5);
    expect(t).toBeLessThan(6);
  });

  test('a second clip gesture while paused moves the loop', () => {
    const s = studio(false);
    s.loop.loopClip(clipA);
    s.loop.loopClip(clipB);
    expect(s.loop.range).toEqual([5, 6]);
    expect(s.audio.currentTime).toBe(5);
    void s.audio.play();
    const t = s.advance(1.2);
    expect(t).toBeGreaterThanOrEqual(5);
    expect(t).toBeLessThan(6);
  });

  test('the loop button during playback clears the loop: playback goes past the clip end', () => {
    const s = studio(true);
    s.loop.loopClip(clipA);
    s.loop.toggle(s.audio.currentTime, clips);
    expect(s.loop.range).toBeNull();
    expect(s.view.indicator).toBe(false);
    expect(s.view.timeline).toBeNull();
    expect(audioLoop(s.audio)).toBeNull();
    expect(s.advance(0.35)).toBeCloseTo(2.45, 9);
  });

  test('the loop button while paused clears the loop', () => {
    const s = studio(false);
    s.loop.loopClip(clipA);
    s.loop.toggle(s.audio.currentTime, clips);
    expect(s.view.indicator).toBe(false);
    expect(audioLoop(s.audio)).toBeNull();
    void s.audio.play();
    expect(s.advance(0.35)).toBeCloseTo(2.45, 9);
  });

  test('the loop button with no clip at the playhead sets no loop', () => {
    const s = studio(false);
    s.loop.toggle(7, clips);
    expect(s.loop.range).toBeNull();
    expect(s.calls).toEqual([]);
  });

  test('an empty range turns the loop off', () => {
    const s = studio(false);
    s.loop.set([3, 3]);
    expect(s.loop.range).toBeNull();
    expect(s.view.indicator).toBe(false);
    expect(audioLoop(s.audio)).toBeNull();
  });
});

describe('the time of the picture (frameTime)', () => {
  /** Plays `n` frames of a 60 Hz page with an audio clock in steps of 20 ms, from page time `at` (ms). */
  const frames = (audio: StudioAudioEngine, clock: Clock, n: number, at = 0) => {
    const from = clock.currentTime;
    return Array.from({ length: n }, (_, k) => {
      clock.currentTime = from + Math.floor(k / 60 / 0.02 + 1e-9) * 0.02;
      return audio.frameTime(at + (k * 1000) / 60);
    });
  };

  test('moves on every frame, also when the audio clock moves in steps', () => {
    const { audio, clock } = audioEngine(true);
    const ts = frames(audio, clock, 120).slice(10);
    for (let k = 1; k < ts.length; k++) expect(Math.abs(ts[k]! - ts[k - 1]! - 1 / 60)).toBeLessThan(0.004);
  });

  test('a loop stays in its range and a seek shows at once', () => {
    const { audio, clock } = audioEngine(true);
    audio.setLoop([2, 2.5]);
    audio.seek(2);
    const ts = frames(audio, clock, 120);
    expect(Math.min(...ts)).toBeGreaterThanOrEqual(2);
    expect(Math.max(...ts)).toBeLessThan(2.53);
    audio.setLoop(null);
    audio.seek(7);
    expect(audio.frameTime(5000)).toBe(7);
  });

  test('a pause keeps the time of the frame on the screen', () => {
    const { audio, clock } = audioEngine(true);
    const last = frames(audio, clock, 100).at(-1)!;
    audio.pause();
    expect(audio.currentTime).toBe(last);
    expect(audio.frameTime(9999)).toBe(last);
  });
});
