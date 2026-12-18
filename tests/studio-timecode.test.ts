// The frame numbers and bar.beat of the studio (app/src/ui/timecode.ts): the transport readout, the frame step
// buttons and keys, and the review notes use these functions.
import { describe, expect, test } from 'bun:test';
import { TimingData, type SongTiming } from '../packages/core/src/index.ts';
import { AudioData } from '../packages/engine/src/audio';
import { fmtBarBeat } from '../packages/cli/src/out';
import { barBeatAt, fmtBarBeatLcd, fmtBarBeatText, frameAt, projectFps, stepFrames, timeOfFrame } from '../app/src/ui/timecode';

/** On a frame: t * fps is an integer (within float rounding). */
function onFrame(t: number, fps: number): boolean {
  return Math.abs(t * fps - Math.round(t * fps)) < 1e-6;
}

describe('projectFps', () => {
  test('reads fps of video.json and falls back to 30', () => {
    expect(projectFps({ fps: 60 })).toBe(60);
    expect(projectFps({ fps: 29.97 })).toBe(29.97);
    expect(projectFps({ fps: 24 })).toBe(24);
    expect(projectFps({})).toBe(30);
    expect(projectFps({ fps: 0 })).toBe(30);
    expect(projectFps({ fps: '60' })).toBe(30);
    expect(projectFps(undefined)).toBe(30);
  });
});

describe('frames at the project rate', () => {
  for (const fps of [24, 29.97, 30, 60]) {
    test(`${fps} fps: frame number at 2 s`, () => {
      // the readout and the notes use frameAt: at 2 s a 60 fps project is on frame 120, a 24 fps project on frame 48
      expect(frameAt(2, fps)).toBe(Math.round(2 * fps));
    });

    test(`${fps} fps: frame-aligned times`, () => {
      for (let f = 0; f <= 20000; f += 7) {
        const t = timeOfFrame(f, fps);
        expect(frameAt(t, fps)).toBe(f);
        expect(stepFrames(t, fps, 1)).toBe(timeOfFrame(f + 1, fps));
        expect(stepFrames(t, fps, -1)).toBe(timeOfFrame(f - 1, fps));
        expect(stepFrames(t, fps, 5)).toBe(timeOfFrame(f + 5, fps));
      }
    });

    test(`${fps} fps: paused subframe times step to a frame`, () => {
      for (const f of [0, 1, 59, 60, 119, 120, 1247, 9999]) {
        // a pause between two frames: 0.3 of a frame after f shows f, 0.7 of a frame after f shows f + 1
        const early = (f + 0.3) / fps;
        const late = (f + 0.7) / fps;
        expect(frameAt(early, fps)).toBe(f);
        expect(frameAt(late, fps)).toBe(f + 1);
        expect(stepFrames(early, fps, 1)).toBe(timeOfFrame(f + 1, fps));
        expect(stepFrames(early, fps, -1)).toBe(timeOfFrame(f - 1, fps));
        expect(stepFrames(late, fps, 1)).toBe(timeOfFrame(f + 2, fps));
        expect(stepFrames(late, fps, -1)).toBe(timeOfFrame(f, fps));
        for (const t of [early, late]) {
          for (const n of [-2, -1, 1, 2]) {
            const s = stepFrames(t, fps, n);
            expect(onFrame(s, fps)).toBe(true);
            // one step moves the frame readout by exactly n
            expect(frameAt(s, fps)).toBe(frameAt(t, fps) + n);
          }
        }
      }
    });
  }

  test('a step at 60 fps is one 60 fps frame, not one 30 fps frame', () => {
    expect(stepFrames(2, 60, 1)).toBeCloseTo(2 + 1 / 60, 12);
    expect(stepFrames(2, 24, 1)).toBeCloseTo(2 + 1 / 24, 12);
    expect(stepFrames(2, 30, 1)).toBeCloseTo(2 + 1 / 30, 12);
  });
});

/** A song with a beat every 0.5 s from 0 s to 11.5 s and the given downbeats. */
function song(downbeats: number[]): SongTiming {
  const beats = Array.from({ length: 24 }, (_, i) => i * 0.5);
  return { duration: 12, bpm: 120, beatPeriod: 0.5, beats, downbeats, sections: [], lines: [] };
}

function audio(s: SongTiming): AudioData {
  return new AudioData({ ...s, fps: 30, envelopes: {}, onsets: {} });
}

/** Times to compare: every beat, the points between beats, and a time just before each beat. */
function times(): number[] {
  const out: number[] = [];
  for (let i = 0; i < 24; i++) out.push(i * 0.5, i * 0.5 + 0.25, i * 0.5 + 0.499);
  return out;
}

describe('bar.beat matches fmtBarBeat of the CLI', () => {
  const cases: Array<{ name: string; downbeats: number[]; expect: Record<string, string> }> = [
    {
      name: 'one-beat pickup in 4/4',
      downbeats: [0.5, 2.5, 4.5, 6.5, 8.5, 10.5],
      expect: { '0': '0.1', '0.25': '0.1', '0.5': '1.1', '1': '1.2', '2': '1.4', '2.5': '2.1', '4.5': '3.1' },
    },
    {
      name: 'bars of three beats',
      downbeats: [0, 1.5, 3, 4.5, 6, 7.5, 9, 10.5],
      expect: { '0': '1.1', '0.5': '1.2', '1': '1.3', '1.5': '2.1', '2.5': '2.3', '3': '3.1' },
    },
    {
      name: '4/4 without a pickup (control)',
      downbeats: [0, 2, 4, 6, 8, 10],
      expect: { '0': '1.1', '0.5': '1.2', '1.5': '1.4', '2': '2.1', '3.75': '2.4', '4': '3.1' },
    },
  ];
  for (const c of cases) {
    test(c.name, () => {
      const s = song(c.downbeats);
      const timing = new TimingData(s);
      const studio = audio(s);
      for (const t of times()) {
        const cli = fmtBarBeat(timing, t);
        // the studio reads the grid of the engine (AudioData), the CLI the grid of core (TimingData)
        expect({ t, bb: fmtBarBeatText(barBeatAt(studio, t)) }).toEqual({ t, bb: cli });
        expect({ t, bb: fmtBarBeatText(barBeatAt(timing, t)) }).toEqual({ t, bb: cli });
      }
      for (const [t, bb] of Object.entries(c.expect)) {
        expect({ t, bb: fmtBarBeatText(barBeatAt(studio, Number(t))) }).toEqual({ t, bb });
      }
    });
  }

  test('the downbeat after a one-beat pickup is beat 1 on the readout', () => {
    const studio = audio(song([0.5, 2.5, 4.5, 6.5]));
    expect(fmtBarBeatLcd(barBeatAt(studio, 0.5))).toBe('001.1');
    expect(fmtBarBeatLcd(barBeatAt(studio, 0))).toBe('000.1');
    expect(fmtBarBeatLcd(barBeatAt(studio, 2.6))).toBe('002.1');
  });
});
