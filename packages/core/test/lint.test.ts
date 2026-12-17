import { describe, expect, it } from 'bun:test';
import { lintVideo } from '../src/lint.ts';
import { resolveVideo } from '../src/resolve.ts';
import { TimingData } from '../src/timing.ts';
import type { ResolvedClip, ResolvedVideo } from '../src/types.ts';
import { syntheticTiming } from './fixtures/song.ts';

function resolvedVideo(clips: ResolvedClip[]): ResolvedVideo {
  return {
    title: 'lint-test',
    fps: 60,
    size: [1920, 1080],
    duration: 8,
    bpm: 120, // 0.5 s per beat
    markers: {},
    clips,
    transitions: [],
  };
}

function clip(id: string, start: number, end: number, startBeat: number, endBeat: number): ResolvedClip {
  return { id, start, end, dur: end - start, startBeat, endBeat };
}

// 120 bpm: a beat every 0.5 s from 0.
const grid = syntheticTiming(120);

describe('lintVideo', () => {
  it('reports nothing on two clips that meet on beats', () => {
    const result = lintVideo(resolvedVideo([clip('clip1', 0, 4, 0, 8), clip('clip2', 4, 8, 8, 16)]), grid);
    expect(result).toEqual({ valid: true, findings: [] });
  });

  it('detects overlaps as errors and marks the video invalid', () => {
    const result = lintVideo(resolvedVideo([clip('clip1', 0, 5.0, 0, 10), clip('clip2', 4.5, 9.0, 9, 18)]), grid);
    expect(result.valid).toBe(false);
    const overlap = result.findings.find((f) => f.rule === 'clip-overlap');
    expect(overlap?.severity).toBe('error');
    expect(overlap?.clipId).toBe('clip2');
    expect(overlap?.t).toBe(4.5);
  });

  it('detects gaps as warnings without marking the video invalid', () => {
    const result = lintVideo(resolvedVideo([clip('clip1', 0, 4.0, 0, 8), clip('clip2', 5.5, 9.0, 11, 18)]), grid);
    expect(result.valid).toBe(true);
    const gap = result.findings.find((f) => f.rule === 'clip-gap');
    expect(gap?.severity).toBe('warning');
    expect(gap?.t).toBe(4.0);
  });

  it('ignores edge differences up to 1 ms', () => {
    const result = lintVideo(resolvedVideo([clip('clip1', 0, 4.0005, 0, 8), clip('clip2', 4.0, 8, 8, 16)]), grid);
    expect(result.findings.filter((f) => f.rule !== 'cut-off-beat')).toEqual([]);
  });

  it('detects cuts off beat by more than tolerance', () => {
    // 120 bpm: 0.1 beat = 50 ms > 20 ms tolerance.
    const result = lintVideo(resolvedVideo([clip('clip1', 0.05, 4.0, 0.1, 8), clip('clip2', 4.0, 8.0, 8.0, 16.0)]), grid);
    const offBeat = result.findings.filter((f) => f.rule === 'cut-off-beat');
    expect(offBeat.length).toBe(1);
    expect(offBeat[0]!.clipId).toBe('clip1');
    expect(result.valid).toBe(true);
  });

  it('accepts cuts within the 20 ms tolerance', () => {
    // 0.03 beat = 15 ms.
    const result = lintVideo(resolvedVideo([clip('clip1', 0.015, 4.0, 0.03, 8)]), grid);
    expect(result.findings).toEqual([]);
  });

  it('does not lint the start of a clip at 0: the song start is not a cut', () => {
    // the first beat is 216 ms into the song, as in pdoom_original
    const result = lintVideo(resolvedVideo([clip('open', 0, 4.0, -0.43, 8)]), grid);
    expect(result.findings).toEqual([]);
  });

  it('lints the output of resolveVideo', () => {
    const timing = syntheticTiming(120);
    const resolved = resolveVideo(
      {
        v: 2,
        title: 't',
        fps: 60,
        size: [1920, 1080],
        markers: {},
        clips: [
          { id: 'a', at: 0, to: 'word:sudden' },
          { id: 'b', at: 'lyric:There was a sudden drop' },
          { id: 'c', at: 'word:sudden +0.5s' },
        ],
      },
      timing,
    );
    const result = lintVideo(resolved, timing);
    // a ends at 5.0, b starts at 4.02: overlap. b starts 20 ms off beat, inside tolerance. c starts on beat 5.5.
    expect(result.valid).toBe(false);
    expect(result.findings.some((f) => f.rule === 'clip-overlap')).toBe(true);
    expect(result.findings.some((f) => f.rule === 'cut-off-beat')).toBe(false);
  });

  // Beats 0.5 s apart to 2 s, then 1 s apart to 6 s, then 0.25 s apart: the song BPM (120) fits only the first part.
  const changing = new TimingData({
    beats: [0, 0.5, 1, 1.5, 2, 3, 4, 5, 6, 6.25, 6.5, 6.75, 7],
    downbeats: [0, 2, 6, 7],
    duration: 7, bpm: 120, beatPeriod: 0.5, lines: [], sections: [],
  });
  const offBeat = (cut: number) => {
    const edit = resolveVideo({ v: 2, title: 't', fps: 30, size: [1920, 1080], markers: {}, clips: [{ id: 'a', at: 0 }, { id: 'b', at: cut }] }, changing);
    return lintVideo(edit, changing).findings.find((f) => f.rule === 'cut-off-beat');
  };

  it('measures the distance to the nearest measured beat, with its sign', () => {
    // 30 ms after the beat at 2 s, where beats are 1 s apart: the song BPM made it 0.03 beat = 15 ms
    expect(offBeat(2.03)?.message).toBe("Clip 'b' starts 30.0ms off beat, late (tolerance 20ms)");
    // 30 ms before the beat at 3 s
    expect(offBeat(2.97)?.message).toBe("Clip 'b' starts 30.0ms off beat, early (tolerance 20ms)");
    // 15 ms after the beat at 6 s, where beats are 0.25 s apart: the song BPM made it 0.06 beat = 30 ms
    expect(offBeat(6.015)).toBeUndefined();
    // the tolerance and the 1 ms edge stay
    expect(offBeat(2.0205)).toBeUndefined();
    expect(offBeat(2.022)).toBeDefined();
  });

  it('warns about a clip shorter than one frame; a clip of one frame passes', () => {
    const one = lintVideo(resolvedVideo([clip('a', 0, 2, 0, 4), clip('b', 2, 2 + 1 / 60, 4, 4.03), clip('c', 2 + 1 / 60, 4, 4.03, 8)]), grid);
    expect(one.findings.filter((f) => f.rule === 'clip-subframe')).toEqual([]);
    const sub = lintVideo(resolvedVideo([clip('a', 0, 2, 0, 4), clip('b', 2, 2.005, 4, 4.01), clip('c', 2.005, 4, 4.01, 8)]), grid);
    expect(sub.findings.filter((f) => f.rule === 'clip-subframe').map((f) => [f.clipId, f.severity])).toEqual([['b', 'warning']]);
    expect(sub.valid).toBe(true);
  });
});
