// What the render dialog renders (app/src/ui/render-options.ts): an empty choice renders nothing, and a choice of
// clips that are not next to each other never renders the clips between them (R5). A clip of unknown state renders with
// the stale ones (R3). The dialog offers only the scales that its pipeline renders (R7).
import { describe, expect, test } from 'bun:test';
import { isMasterScale } from '../packages/core/src/rendername';
import { clipRanges, PIPELINE_SCALES, renderTargets, scaleFor, type TargetInput } from '../app/src/ui/render-options';

// four one-second clips A..D
const entries = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, start: i, end: i + 1 }));
const input = (o: Partial<TargetInput>): TargetInput => ({
  scope: 'full', selected: [], clips: entries.map((e) => ({ id: e.id, hasSegment: true, isStale: false })), entries, duration: 4, loop: null, currentClip: '', ...o,
});

describe('renderTargets', () => {
  test('the whole edit', () => {
    expect(renderTargets(input({}))).toEqual({ kind: 'whole', clips: [], ranges: [[0, 4]] });
  });

  test('no selection, no stale clip, no loop and no active clip render nothing, with a reason', () => {
    for (const o of [{ scope: 'selected' }, { scope: 'stale' }, { scope: 'loop' }, { scope: 'clip' }]) {
      const r = renderTargets(input(o));
      expect(r.kind).toBe('none');
      expect(r.ranges).toEqual([]);
      expect(r.reason).toBeString();
    }
  });

  test('A and C give two spans: B is not rendered', () => {
    expect(renderTargets(input({ scope: 'selected', selected: ['c', 'a'] }))).toEqual({ kind: 'clips', clips: ['c', 'a'], ranges: [[0, 1], [2, 3]] });
  });

  test('adjacent A and B give one span', () => {
    expect(renderTargets(input({ scope: 'selected', selected: ['a', 'b'] })).ranges).toEqual([[0, 2]]);
  });

  test('stale clips only', () => {
    const clips = entries.map((e) => ({ id: e.id, hasSegment: e.id !== 'd', isStale: e.id === 'b' }));
    expect(renderTargets(input({ scope: 'stale', clips }))).toMatchObject({ kind: 'clips', clips: ['b', 'd'], ranges: [[1, 2], [3, 4]] });
  });

  test('a loop range, the active clip, and a row button', () => {
    expect(renderTargets(input({ scope: 'loop', loop: [0.5, 1.5] }))).toEqual({ kind: 'loop', clips: [], ranges: [[0.5, 1.5]] });
    expect(renderTargets(input({ scope: 'clip', currentClip: 'c' })).ranges).toEqual([[2, 3]]);
    expect(renderTargets(input({ scope: 'full', explicit: ['d'] }))).toMatchObject({ kind: 'clips', clips: ['d'], ranges: [[3, 4]] });
  });

  test('clips that are not on the timeline render nothing', () => {
    expect(renderTargets(input({ scope: 'selected', selected: ['x'] })).kind).toBe('none');
  });
});

test('clipRanges leaves out Over transitions', () => {
  expect(clipRanges(['a', 't'], [...entries, { id: 't', start: 1.5, end: 2.5, over: true }])).toEqual([[0, 1]]);
});

describe('unknown segments (R3)', () => {
  test('the stale scope renders unknown clips too', () => {
    const clips = entries.map((e) => ({ id: e.id, hasSegment: true, isStale: e.id === 'b', isUnknown: e.id === 'd' }));
    expect(renderTargets(input({ scope: 'stale', clips }))).toMatchObject({ kind: 'clips', clips: ['b', 'd'] });
  });
});

describe('scales per pipeline (R7)', () => {
  test('the segment pipeline offers only whole scales, which it accepts', () => {
    expect(PIPELINE_SCALES.ffmpeg.every((s) => isMasterScale(Number(s)))).toBe(true);
    expect(PIPELINE_SCALES.webcodecs).toContain('0.5');
  });

  test('a saved 0.5x falls back to 1x on the segment pipeline (chosen or automatic) and comes back on WebCodecs', () => {
    expect(scaleFor('ffmpeg', '0.5')).toBe('1');
    expect(scaleFor('webcodecs', '0.5')).toBe('0.5');
    expect(scaleFor('ffmpeg', '2')).toBe('2');
    expect(scaleFor('ffmpeg', null)).toBe('1');
    expect(scaleFor('webcodecs', 'junk')).toBe('1');
  });
});
