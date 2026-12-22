import { describe, expect, it } from 'bun:test';
import { deflateRawSync } from 'node:zlib';
import { Body } from '@pve/engine/figure/body';
import { MANNEQUIN_PROPORTIONS, NEUTRAL_BUILD, type MannequinPose } from '@pve/engine/figure/mannequin';
import { MOCAP_FACE, MOCAP_GAZE, plantTrack } from '@pve/engine/figure/mocap';
import { fillGaps, fillRows, footContacts } from '../src/clean.ts';
import { blendshapeMeasure, faceFields, faceMeasure, NO_FACE, type FaceMeasure } from '../src/face.ts';
import { BLENDSHAPES, decodeSimcc } from '../src/infer.ts';
import { unzipMember } from '../src/models.ts';

/** One point over frames: x per frame, score per frame. */
function series(xs: number[], scores: number[]): Float32Array {
  const a = new Float32Array(xs.length * 3);
  xs.forEach((x, i) => { a[i * 3] = x; a[i * 3 + 1] = -x; a[i * 3 + 2] = scores[i]!; });
  return a;
}

describe('fillGaps', () => {
  it('interpolates a short gap in footage time, also with uneven frame times', () => {
    const time = Float64Array.from([0, 0.1, 0.15, 0.3]);
    const a = series([0, 99, 99, 30], [1, 0, 0, 1]);
    const fill = fillGaps(a, time, 1, 0.3, 0.3);
    expect(Array.from(fill)).toEqual([0, 1, 1, 0]);
    expect(a[3]).toBeCloseTo(10, 5);
    expect(a[6]).toBeCloseTo(15, 5);
    expect(a[7]).toBeCloseTo(-15, 5);
    // the scores stay the model's
    expect(a[5]).toBe(0);
  });

  it('holds the last sighting over a long gap, the first before it is seen, and marks a point never seen', () => {
    const time = Float64Array.from([0, 0.1, 0.2, 0.3, 0.4, 0.5]);
    const a = series([5, 1, 99, 99, 99, 7], [0, 1, 0, 0, 0, 1]);
    const fill = fillGaps(a, time, 1, 0.3, 0.25);
    expect(Array.from(fill)).toEqual([2, 0, 2, 2, 2, 0]);
    expect([a[0], a[6], a[9], a[12]]).toEqual([1, 1, 1, 1]);
    const never = series([3, 4], [0, 0.1]);
    expect(Array.from(fillGaps(never, Float64Array.from([0, 0.1]), 1, 0.3, 1))).toEqual([3, 3]);
  });
});

describe('footContacts', () => {
  it('plants a slow foot near the floor and lifts a fast or raised one', () => {
    const n = 60, time = Float64Array.from({ length: n }, (_, i) => i / 30), size = new Array(n).fill(1000);
    const feet = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      // right foot: stands at x 0 until frame 20, swings 300 px a frame up and over until 35, stands again at x 900
      const swing = i >= 20 && i < 35;
      feet[i * 4] = i < 20 ? 0 : swing ? (i - 20) * 60 : 900;
      feet[i * 4 + 1] = swing ? 900 - 80 * Math.sin(((i - 20) / 15) * Math.PI) : 900;
      // left foot: stands all the time
      feet[i * 4 + 2] = 400;
      feet[i * 4 + 3] = 900;
    }
    const c = footContacts(feet, size, time);
    const right = Array.from({ length: n }, (_, i) => c[i * 2]), left = Array.from({ length: n }, (_, i) => c[i * 2 + 1]);
    expect(left.every((v) => v === 1)).toBe(true);
    expect(right.slice(0, 19).every((v) => v === 1)).toBe(true);
    expect(right.slice(21, 35).every((v) => v === 0)).toBe(true);
    expect(right.slice(37).every((v) => v === 1)).toBe(true);
  });

  it('lifts no foot of a jump that the floor window sees', () => {
    const n = 90, time = Float64Array.from({ length: n }, (_, i) => i / 30), size = new Array(n).fill(1000);
    const feet = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const up = i >= 40 && i < 50 ? 200 : 0;
      feet[i * 4] = 0; feet[i * 4 + 1] = 900 - up; feet[i * 4 + 2] = 300; feet[i * 4 + 3] = 900 - up;
    }
    const c = footContacts(feet, size, time);
    expect(c[45 * 2]).toBe(0);
    expect(c[45 * 2 + 1]).toBe(0);
    expect(c[10 * 2]).toBe(1);
  });
});

describe('fillRows', () => {
  it('interpolates missing rows in time, holds the ends, and gives null without a row', () => {
    const time = Float64Array.from([0, 0.1, 0.2, 0.5, 0.6]);
    const r = (v: number) => Float32Array.from([v, -v]);
    const out = fillRows([null, r(1), null, r(4), null], time, 2, 0)!;
    // 0.2 s lies a quarter of the way from 0.1 s to 0.5 s
    expect(Array.from(out)).toEqual([1, -1, 1, -1, 1.75, -1.75, 4, -4, 4, -4]);
    expect(fillRows([null, null], time.subarray(0, 2), 2, 0.04)).toBeNull();
  });
});

describe('plantTrack', () => {
  const body = new Body<MannequinPose>(MANNEQUIN_PROPORTIONS);
  const n = 60, time = Float64Array.from({ length: n }, (_, i) => i / 30), root = new Float32Array(n * 3);
  // a standing pose whose right foot jitters across the picture (the noise of the 2D points) and whose hips turn
  const pose = (i: number, step = 0): MannequinPose => ({
    yaw: 0.004 * i, hip: [0, 0, 0], footR: [8 * Math.sin(i * 2.3) + (i >= 30 ? step : 0), 0, 0], footL: [0, 0, 0],
  });
  const contact = (from: number, to: number) => Uint8Array.from({ length: n * 2 }, (_, k) => (k % 2 === 0 && k / 2 >= from && k / 2 < to ? 1 : 0));
  const xs = (ps: MannequinPose[], from: number, to: number) => ps.slice(from, to).map((p) => body.pivots(p).R[0]);
  const spread = (v: number[]) => Math.max(...v) - Math.min(...v);

  it('holds the ankle joint and the turn of a planted foot, and leaves a lifted one alone', () => {
    const raw = Array.from({ length: n }, (_, i) => pose(i));
    const out = plantTrack(body, raw, { time, contact: contact(10, 50), root }, NEUTRAL_BUILD.height);
    expect(spread(xs(raw, 14, 46))).toBeGreaterThan(10);
    expect(spread(xs(out, 14, 46))).toBeLessThan(0.5);
    const turns = out.slice(14, 46).map((p) => p.yaw! + (p.footYawR ?? 0));
    expect(spread(turns)).toBeLessThan(1e-6);
    expect(out[0]).toEqual(raw[0]!);
    expect(out[59]).toEqual(raw[59]!);
  });

  it('starts a new hold when the foot moves past the tolerance, and steps between the two', () => {
    const raw = Array.from({ length: n }, (_, i) => pose(i, 120));
    const out = plantTrack(body, raw, { time, contact: contact(0, n), root }, NEUTRAL_BUILD.height);
    const a = xs(out, 4, 26), b = xs(out, 34, 56);
    expect(spread(a)).toBeLessThan(0.5);
    expect(spread(b)).toBeLessThan(0.5);
    expect(b[0]! - a[0]!).toBeGreaterThan(100);
    // the step takes the ease, not one frame
    const at = xs(out, 26, 34), moves = at.slice(1).map((x, i) => x - at[i]!);
    expect(Math.max(...moves)).toBeLessThan(0.6 * (b[0]! - a[0]!));
  });

  it('holds the foot still in the picture while the performer travels', () => {
    const r = Float32Array.from({ length: n * 3 }, (_, k) => (k % 3 === 0 ? (k / 3) * 0.002 : 0));
    const raw = Array.from({ length: n }, (_, i) => pose(i));
    const out = plantTrack(body, raw, { time, contact: contact(10, 50), root: r }, NEUTRAL_BUILD.height);
    const world = out.slice(14, 46).map((p, j) => body.pivots(p).R[0] + r[(j + 14) * 3]! * NEUTRAL_BUILD.height);
    expect(spread(world)).toBeLessThan(0.5);
  });
});

describe('decodeSimcc', () => {
  it('takes the most likely bin of each axis over the split ratio, and the lower maximum as the score', () => {
    // 2 points, 8 x bins, 6 y bins
    const sx = new Float32Array(16), sy = new Float32Array(12);
    sx[5] = 0.9; sy[2] = 0.6; // point 0: x bin 5, y bin 2
    sx[8 + 1] = 0.4; sy[6 + 4] = 0.7; // point 1: x bin 1, y bin 4
    const out = decodeSimcc(sx, sy, 2, 8, 6, 2);
    expect(Array.from(out)).toEqual([2.5, 1, Math.fround(0.6), 0.5, 2, Math.fround(0.4)]);
  });

  it('marks a point with no positive maximum as missing', () => {
    const sx = Float32Array.from([-1, -0.5, -2]), sy = Float32Array.from([-3, -1]);
    expect(Array.from(decodeSimcc(sx, sy, 1, 3, 2, 2))).toEqual([-1, -1, -1]);
  });
});

describe('gaze', () => {
  // MediaPipe's blendshape numbers
  const N = { blinkL: 9, blinkR: 10, downL: 11, downR: 12, inL: 13, inR: 14, outL: 15, outR: 16, upL: 17, upR: 18 };
  const measure = (v: Partial<Record<keyof typeof N, number>>) => {
    const s = new Float32Array(BLENDSHAPES);
    for (const [k, x] of Object.entries(v)) s[N[k as keyof typeof N]] = x;
    return blendshapeMeasure(s, 1);
  };
  const rows = (ms: FaceMeasure[]) => {
    const f = faceFields(ms, 0.3), W = f.fields.length;
    const col = (k: string) => ms.map((_, i) => f.rows[i * W + f.fields.indexOf(k)]!);
    return { fields: f.fields, x: col('lookX'), y: col('lookY'), score: col('score') };
  };
  const ahead = measure({}), left = measure({ outL: 0.7, inR: 0.7 });

  it("is + toward the performer's left and + down", () => {
    expect(left.lookX).toBeCloseTo(0.7, 5);
    expect(measure({ inL: 0.7, outR: 0.7 }).lookX).toBeCloseTo(-0.7, 5);
    expect(measure({ downL: 0.4, downR: 0.4 }).lookY).toBeCloseTo(0.4, 5);
    expect(measure({ upL: 0.4, upR: 0.4 }).lookY).toBeCloseTo(-0.4, 5);
  });

  it('takes the open eye of a wink, and none from two shut eyes', () => {
    expect(measure({ blinkL: 1, downL: 0.9 }).lookY).toBeCloseTo(0, 5);
    expect(measure({ blinkL: 0.8, blinkR: 0.8, downL: 0.9, downR: 0.9 }).lookY).toBeNaN();
  });

  it("is against the performer's usual gaze, and does not grow small moves", () => {
    const off = (d: number) => measure({ outL: 0.2 + d, inR: 0.2 + d });
    const r = rows([off(0), off(0), off(0.07), off(0), off(0), off(0.7)]);
    expect(r.fields).toEqual([...MOCAP_FACE, ...MOCAP_GAZE]);
    expect(r.x[0]).toBeCloseTo(0, 5);
    expect(r.x[2]).toBeCloseTo(0.1, 5);
    expect(r.x[5]).toBeCloseTo(1, 5);
  });

  it('moves on through a blink and holds while the face is lost', () => {
    const shut = measure({ blinkL: 1, blinkR: 1, downL: 1, downR: 1 });
    const r = rows([ahead, ahead, ahead, shut, left, NO_FACE, left]);
    expect(r.x[3]).toBeCloseTo(0.5, 5);
    expect(r.y[3]).toBeCloseTo(0, 5);
    expect(r.x[5]).toBeCloseTo(1, 5);
    expect(r.score[5]).toBe(0);
  });

  it('is left out when the face comes from the 68 points', () => {
    const kp = Float32Array.from({ length: 133 * 3 }, (_, i) => (i % 3 === 2 ? 1 : (i * 7919) % 101));
    expect(faceFields([faceMeasure(kp), faceMeasure(kp)], 0.3).fields).toEqual([...MOCAP_FACE]);
  });
});

describe('unzipMember', () => {
  it('takes a deflated file out of a zip', () => {
    const body = new TextEncoder().encode('model bytes '.repeat(50)), comp = deflateRawSync(body), name = new TextEncoder().encode('d/m.onnx');
    const local = new Uint8Array(30 + name.length), cd = new Uint8Array(46 + name.length), end = new Uint8Array(22);
    const lv = new DataView(local.buffer), cv = new DataView(cd.buffer), ev = new DataView(end.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(8, 8, true); lv.setUint32(18, comp.length, true); lv.setUint32(22, body.length, true); lv.setUint16(26, name.length, true);
    local.set(name, 30);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(10, 8, true); cv.setUint32(20, comp.length, true); cv.setUint32(24, body.length, true); cv.setUint16(28, name.length, true); cv.setUint32(42, 0, true);
    cd.set(name, 46);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, 1, true); ev.setUint16(10, 1, true); ev.setUint32(12, cd.length, true); ev.setUint32(16, local.length + comp.length, true);
    const zip = new Uint8Array([...local, ...comp, ...cd, ...end]);
    expect(new TextDecoder().decode(unzipMember(zip, 'd/m.onnx'))).toBe('model bytes '.repeat(50));
    expect(() => unzipMember(zip, 'other')).toThrow('no file other');
  });
});
