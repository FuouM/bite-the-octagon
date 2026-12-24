// A small song in memory for the lyric tests: lines of one word each, a 120 BPM grid, no files.
import { TimingData, type SongLine } from '@pve/core';
import type { View } from '../src/project';

/** One line of one word. `syl` gives its syllables as [text, start, end]; without it the word is one syllable. */
export function phrase(text: string, start: number, end: number, syl?: [string, number, number][]): SongLine {
  const s = (syl ?? [[text, start, end]]).map(([text, start, end]) => ({ text, start, end }));
  return { text, start, end, words: [{ text, start, end, syl: s }] };
}

/** A view of the lines at `fps`, with no edit and no lyric map. */
export function timingView(lines: SongLine[], fps = 30): View {
  const timing = new TimingData({
    duration: 4, bpm: 120, beatPeriod: 0.5, beats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], downbeats: [0, 2], lines, sections: [],
  });
  return { timing, resolved: { fps, markers: {}, clips: [] } } as unknown as View;
}
