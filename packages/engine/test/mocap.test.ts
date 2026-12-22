import { describe, expect, it } from 'bun:test';
import { fadeGaps, MOCAP_FACE, MOCAP_GAZE, Mocap, mocapParts, validateTrack, type MocapRecord, type TrackHeader } from '../src/figure/mocap.ts';

const SHA = 'ab'.repeat(32);

/** A header of n frames with a pose channel `rig` of the given fields and choices. */
function header(n: number, fields: string[], choices: Record<string, string[]> = {}, offset = 0, speed = 1): Record<string, unknown> {
  return {
    v: 1, kind: 'pve-track',
    source: { asset: 'clip', file: 'clip.mp4', sha256: SHA, fps: 10, frames: n, size: [640, 360], from: 0, to: n / 10 },
    sync: { offset, speed, from: 'manual' }, person: { id: 1, pick: 'largest' }, clean: { threshold: 0.3, gap: 0.25, smooth: 0.04 },
    channels: {
      time: { file: 'a.time.f64', dims: [n], sha256: SHA },
      contact: { file: 'a.contact.u8', dims: [n, 2], sha256: SHA },
      'pose.rig': { file: 'a.pose.rig.f32', dims: [n, fields.length], sha256: SHA, fields, rig: 'rig', choices },
    },
    models: [{ id: 'm', sha256: SHA, licence: 'Apache-2.0', use: 'commercial-ok' }], use: 'commercial-ok',
  };
}

describe('validateTrack', () => {
  it('accepts a well-formed header', () => {
    expect(validateTrack(header(3, ['yaw'])).problems).toEqual([]);
  });

  it('names the broken fields', () => {
    const h = header(3, ['yaw', 'hand'], { hand: ['open', 'fist'], nope: ['x'] });
    const ch = h.channels as Record<string, Record<string, unknown>>;
    ch.contact!.dims = [4, 2];
    ch.time!.file = 'a.time.f32';
    (h.sync as Record<string, unknown>).speed = 0;
    const p = validateTrack(h).problems;
    expect(p).toContain('channels.contact.dims: 4 frames, time has 3');
    expect(p).toContain('channels.time.file: a file name in video/assets/ that ends with .f64');
    expect(p).toContain('sync.speed: a number over 0');
    expect(p).toContain('channels.pose.rig.choices.nope: not a field');
  });

  it('rejects a column count that differs from the field names', () => {
    const h = header(2, ['a', 'b']);
    ((h.channels as Record<string, Record<string, unknown>>)['pose.rig']!).dims = [2, 3];
    expect(validateTrack(h).problems).toContain('channels.pose.rig.fields: 2 names for 3 columns');
  });
});

describe('Mocap sampler', () => {
  // frames at uneven footage times (a variable frame rate): 1.0, 1.1, 1.3, 1.4
  const time = Float64Array.from([1.0, 1.1, 1.3, 1.4]);
  const fields = ['yaw', 'footR.1', 'hand'];
  const rows = Float32Array.from([0, 10, 0, 1, 20, 1, 3, 40, 1, 4, 50, 0]);
  const make = (offset = 0, speed = 1) => new Mocap(validateTrack(header(4, fields, { hand: ['open', 'fist'] }, offset, speed)).header as TrackHeader, {
    time, contact: Uint8Array.from([1, 0, 1, 1, 0, 1, 0, 0]), pose: { rig: rows },
  });

  it('interpolates numbers linearly in footage time, nested paths into arrays', () => {
    const p = make().pose<{ yaw: number; footR: number[] }>('rig', 0.2); // footage 1.2, half way from 1.1 to 1.3
    expect(p.yaw).toBeCloseTo(2, 6);
    expect(p.footR[1]).toBeCloseTo(30, 6);
  });

  it('switches a choice at the half', () => {
    const t = make();
    expect(t.pose<{ hand: string }>('rig', 0.04).hand).toBe('open'); // 1.04: w 0.4 from frame 0
    expect(t.pose<{ hand: string }>('rig', 0.06).hand).toBe('fist');
  });

  it('maps song time through the offset and the speed, and holds the end frames', () => {
    const t = make(10, 2);
    expect(t.footageTime(10.1)).toBeCloseTo(1.2, 9);
    expect(t.pose<{ yaw: number }>('rig', 5).yaw).toBe(0);
    expect(t.pose<{ yaw: number }>('rig', 50).yaw).toBe(4);
    expect(t.span()[0]).toBe(10);
    expect(t.span()[1]).toBeCloseTo(10.2, 9);
  });

  it('samples on the hold grid', () => {
    const t = make();
    // 4 fps grid: 0.3 holds at 0.25 (footage 1.25: yaw 2.5)
    expect(t.pose<{ yaw: number }>('rig', 0.3, { hold: 4 }).yaw).toBeCloseTo(2.5, 6);
    expect(t.pose<{ yaw: number }>('rig', 0.49, { hold: 4 }).yaw).toBeCloseTo(2.5, 6);
  });

  it('reads the contacts of the nearer frame', () => {
    const t = make();
    expect(t.contact(0.04)).toEqual([true, false]);
    expect(t.contact(0.06)).toEqual([true, true]);
  });

  it('throws for a rig whose pose is not loaded', () => {
    expect(() => make().pose('teto', 0)).toThrow("no loaded pose for rig 'teto'");
  });
});

describe('the face channel', () => {
  const make = (fields: readonly string[]) => {
    const h = header(2, ['yaw']), W = fields.length;
    (h.channels as Record<string, unknown>).face = { file: 'a.face.f32', dims: [2, W], sha256: SHA, fields: [...fields] };
    const v = validateTrack(h);
    return { problems: v.problems, face: () => new Mocap(v.header!, { time: Float64Array.from([0, 1]), face: Float32Array.from({ length: 2 * W }, (_, i) => (i < W ? 0 : i - W)), pose: {} }).face(0.5) };
  };
  const look = (face: ReturnType<ReturnType<typeof make>['face']>) => mocapParts({ face } as MocapRecord).look;

  it('reads the gaze columns into the look of a pose', () => {
    const t = make([...MOCAP_FACE, ...MOCAP_GAZE]);
    expect(t.problems).toEqual([]);
    expect(look(t.face())).toEqual([4.5, 5]);
  });

  it('still reads a track without gaze, and gives the pose no look', () => {
    const t = make(MOCAP_FACE), f = t.face();
    expect(t.problems).toEqual([]);
    expect(f.score).toBe(4);
    expect('lookX' in f).toBe(false);
    expect(look(f)).toBeUndefined();
  });

  it('refuses half a gaze', () => {
    expect(make([...MOCAP_FACE, 'lookX']).problems.join()).toContain('channels.face.fields');
  });
});

describe('fadeGaps', () => {
  const fields = [{ path: 'yaw', wrap: 4 }, { path: 'armR' }, { path: 'handR', choices: ['open', 'fist'] }];
  const time = Array.from({ length: 41 }, (_, i) => i * 0.05);
  // seen for frames 0..9 and 31..40, lost for 10..30 (1 s): yaw 4.1 (a full turn past 0.1), arm 1, a fist
  const rows = () => time.map(() => [4.1, 1, 1]);
  const lost = time.map((_, i) => (i >= 10 && i <= 30 ? 1 : 0));

  it('holds the pose at the start of a gap, reaches the base in its middle, and never spins an angle', () => {
    const out = fadeGaps(rows(), fields, [0, 0, 0], time, lost, { hold: 0.25, fade: 0.2 });
    expect(out[11]).toEqual([4.1, 1, 1]);
    expect(out[20]![0]).toBeCloseTo(4, 6);
    expect(out[20]![1]).toBeCloseTo(0, 6);
    expect(out[20]![2]).toBe(0);
    expect(out[29]).toEqual([4.1, 1, 1]);
    expect(out[5]).toEqual([4.1, 1, 1]);
  });

  it('fades a gap at the end of the clip from its seen side only', () => {
    const end = time.map((_, i) => (i >= 10 ? 1 : 0));
    const out = fadeGaps(rows(), fields, [0, 0, 0], time, end, { hold: 0.25, fade: 0.2 });
    expect(out[40]![1]).toBeCloseTo(0, 6);
  });
});
