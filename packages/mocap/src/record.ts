// From the cleaned 2D points of a clip to one `MocapRecord` a frame (the input of every rig's retarget), the root
// path and the feet. The performer's size in the picture is measured per frame from the bones that look longest
// against their usual share of a body's height (a bone that points at the camera looks short), so a zoom or a walk
// toward the camera keeps the scale. Each bone is then measured against its own longest length in the clip: how much
// shorter it looks says how far it turns toward or away from the camera. The turn of the body comes from the width
// of the shoulders and of the hips against their widest, its side from where the nose is.
import { type Bone2D, type MocapBone, type MocapFace, type MocapRecord } from '@pve/engine/figure/mocap';
import type { FaceRows } from './face';
import type { V3 } from '@pve/engine/puppet';
import { quantile, rollingQuantile, smoothSeries } from './clean';
import type { Fill } from './clean';

/** COCO-WholeBody point numbers. */
export const J = {
  nose: 0, eyeL: 1, eyeR: 2, earL: 3, earR: 4, shL: 5, shR: 6, elL: 7, elR: 8, wrL: 9, wrR: 10, hipL: 11, hipR: 12, knL: 13, knR: 14, anL: 15, anR: 16,
  toeL: 17, toe2L: 18, heelL: 19, toeR: 20, toe2R: 21, heelR: 22, handL: 91, handR: 112,
} as const;
const K = 133;

/** The bones: from point, to point, usual share of a standing height (the middle of the shoulders and of the hips for
 *  the torso). */
const BONES: Record<Exclude<MocapBone, 'torso'>, [number, number, number]> = {
  upperR: [J.shR, J.elR, 0.186], foreR: [J.elR, J.wrR, 0.146], upperL: [J.shL, J.elL, 0.186], foreL: [J.elL, J.wrL, 0.146],
  thighR: [J.hipR, J.knR, 0.245], shinR: [J.knR, J.anR, 0.246], thighL: [J.hipL, J.knL, 0.245], shinL: [J.knL, J.anL, 0.246],
};
const TORSO = 0.288;
const TURN = Math.PI / 2;

/** MHR-70 point numbers (the 3D body of InstantHMR). */
export const M = {
  shL: 5, shR: 6, elL: 7, elR: 8, hipL: 9, hipR: 10, knL: 11, knR: 12, anL: 13, anR: 14, toeL: 15, heelL: 17, toeR: 18, heelR: 20, wrR: 41, wrL: 62,
} as const;
const K3 = 70;

/** The bones on the MHR points (the torso: the middle of the hips to the middle of the shoulders). */
const BONES3: Record<Exclude<MocapBone, 'torso'>, [number, number]> = {
  upperR: [M.shR, M.elR], foreR: [M.elR, M.wrR], upperL: [M.shL, M.elL], foreL: [M.elL, M.wrL],
  thighR: [M.hipR, M.knR], shinR: [M.knR, M.anR], thighL: [M.hipL, M.knL], shinL: [M.knL, M.anL],
};

/** The 3D body of a clip: n frames of 70 MHR points (camera space in metres: x right, y down, z away from the
 *  camera), gaps filled and smoothed, and whether each frame had one. */
export interface Body3D { kp: Float32Array; seen: Uint8Array }

export interface ClipRecords {
  records: MocapRecord[];
  /** x, y (performer heights from the first frame, y down) and the size (px) per frame. */
  root: Float32Array;
  /** x, y of the right and the left foot per frame (NaN: unseen). */
  feet: Float32Array;
  /** The performer's height in px per frame. */
  size: Float64Array;
}

/**
 * The records of a clip. `kp`: n frames of 133 points (x, y, score), gaps filled and smoothed; `fill`: the fill state
 * of each point (`fillGaps`); `face`: the face rows and their columns (`faceFields`). `body`: a 3D body: where a frame has one, the
 * bones take its directions, the turn of the hips and of the shoulders comes from it, and the feet get their turn and
 * pitch.
 */
export function clipRecords(kp: Float32Array, fill: Uint8Array, time: Float64Array, face: FaceRows, threshold: number, body?: Body3D): ClipRecords {
  const n = time.length;
  const X = (i: number, j: number) => kp[(i * K + j) * 3]!, Y = (i: number, j: number) => kp[(i * K + j) * 3 + 1]!, S = (i: number, j: number) => kp[(i * K + j) * 3 + 2]!;
  const has = (i: number, j: number) => (fill[i * K + j] as Fill) !== 3;
  const sees = (i: number, j: number) => S(i, j) >= threshold;
  const mid = (i: number, a: number, b: number): [number, number] => [(X(i, a) + X(i, b)) / 2, (Y(i, a) + Y(i, b)) / 2];
  const len = (i: number, a: number, b: number) => Math.hypot(X(i, b) - X(i, a), Y(i, b) - Y(i, a));
  const torso = (i: number) => { const s = mid(i, J.shL, J.shR), h = mid(i, J.hipL, J.hipR); return Math.hypot(s[0] - h[0], s[1] - h[1]); };
  const torsoHas = (i: number) => has(i, J.shL) && has(i, J.shR) && has(i, J.hipL) && has(i, J.hipR);

  // the size: per frame the second largest estimate of the bones (one bone may lie), its 90th percentile over 2 s,
  // smoothed
  const raw = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const est: number[] = [];
    for (const [a, b, k] of Object.values(BONES)) if (has(i, a) && has(i, b)) est.push(len(i, a, b) / k);
    if (torsoHas(i)) est.push(torso(i) / TORSO);
    est.sort((x, y) => y - x);
    raw[i] = est.length >= 3 ? est[1]! : est.length ? est[0]! : NaN;
  }
  const rolled = rollingQuantile(raw, time, 1, 0.9);
  const fallback = quantile(raw, 0.5);
  const size = Float64Array.from(smoothSeries(Float32Array.from(rolled, (v) => (Number.isFinite(v) ? v : fallback)), time, 1, 0.5));

  // each bone's own longest share in the clip
  const ref: Record<string, number> = {};
  for (const [name, [a, b]] of Object.entries(BONES)) ref[name] = quantile(Array.from({ length: n }, (_, i) => (sees(i, a) && sees(i, b) ? len(i, a, b) / size[i]! : NaN)), 0.95);
  ref.torso = quantile(Array.from({ length: n }, (_, i) => (torsoHas(i) ? torso(i) / size[i]! : NaN)), 0.95);
  const width = (a: number, b: number) => quantile(Array.from({ length: n }, (_, i) => (sees(i, a) && sees(i, b) ? Math.abs(X(i, a) - X(i, b)) / size[i]! : NaN)), 0.95);
  const shW = width(J.shL, J.shR), hipW = width(J.hipL, J.hipR), eyeW = width(J.eyeL, J.eyeR);
  const bone = (i: number, a: [number, number], b: [number, number], r: number): Bone2D | null => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
    if (!(l > 0) || !(r > 0)) return null;
    return [dx / l, dy / l, l / (size[i]! * r)];
  };

  // the turn: the width of the shoulders and of the hips against their widest; the side from the nose (carried over
  // frames where the nose is not seen), each kept near the frame before
  const yawS = new Float32Array(n), yawH = new Float32Array(n);
  let side = 1, ps = 0, ph = 0;
  for (let i = 0; i < n; i++) {
    const cs = Math.max(-1, Math.min(1, (X(i, J.shL) - X(i, J.shR)) / (size[i]! * shW)));
    const ch = Math.max(-1, Math.min(1, (X(i, J.hipL) - X(i, J.hipR)) / (size[i]! * hipW)));
    const d = (X(i, J.nose) - (X(i, J.shL) + X(i, J.shR)) / 2) / size[i]!;
    if (sees(i, J.nose) && Math.abs(d) > 0.015) side = Math.sign(d);
    const near = (a: number, prev: number) => a - Math.round((a - prev) / (2 * Math.PI)) * 2 * Math.PI;
    ps = yawS[i] = i ? near(side * Math.acos(cs), ps) : side * Math.acos(cs);
    ph = yawH[i] = i ? near(side * Math.acos(ch), ph) : side * Math.acos(ch);
  }
  // a 3D body: the turn of the line across the hips and the shoulders (the person's left is picture right when it
  // faces the camera), and of each foot from heel to toe; unwrapped over time
  const P3 = (i: number, j: number, c: number) => body!.kp[(i * K3 + j) * 3 + c]!;
  const across = (i: number, a: number, b: number) => Math.atan2(P3(i, a, 2) - P3(i, b, 2), P3(i, a, 0) - P3(i, b, 0));
  const along = (i: number, a: number, b: number) => Math.atan2(P3(i, b, 0) - P3(i, a, 0), -(P3(i, b, 2) - P3(i, a, 2)));
  if (body) {
    const unwrap = (v: Float32Array) => {
      for (let i = 1; i < n; i++) v[i] = v[i]! - Math.round((v[i]! - v[i - 1]!) / (2 * Math.PI)) * 2 * Math.PI;
      return v;
    };
    for (let i = 0; i < n; i++) {
      if (!body.seen[i]) continue;
      yawH[i] = across(i, M.hipL, M.hipR);
      yawS[i] = across(i, M.shL, M.shR);
    }
    unwrap(yawH);
    unwrap(yawS);
  }
  const yS = smoothSeries(yawS, time, 1, 0.08), yH = smoothSeries(yawH, time, 1, 0.08);
  const footTurn = body ? [[M.heelR, M.toeR], [M.heelL, M.toeL]].map(([a, b]) => {
    const v = Float32Array.from({ length: n }, (_, i) => along(i, a!, b!));
    for (let i = 1; i < n; i++) v[i] = v[i]! - Math.round((v[i]! - v[i - 1]!) / (2 * Math.PI)) * 2 * Math.PI;
    return smoothSeries(v, time, 1, 0.08);
  }) : null;
  // the pitch of each foot, heel to toe below the level (y down), against its median in the clip: the usual foot is
  // flat, and a camera that looks down tilts every foot alike
  const footPitch = body ? [[M.heelR, M.toeR], [M.heelL, M.toeL]].map(([a, b]) => {
    const v = Float32Array.from({ length: n }, (_, i) => Math.atan2(P3(i, b!, 1) - P3(i, a!, 1), Math.hypot(P3(i, b!, 0) - P3(i, a!, 0), P3(i, b!, 2) - P3(i, a!, 2))));
    const m = quantile(v, 0.5);
    return smoothSeries(v.map((x) => x - m), time, 1, 0.08);
  }) : null;

  // head: the eye line against the shoulder line, the nose against the eyes; held where the face is not seen
  const headRoll = new Float32Array(n), headYaw = new Float32Array(n), nod = new Float32Array(n);
  const nodRaw = Array.from({ length: n }, (_, i) => (sees(i, J.nose) && sees(i, J.eyeL) && sees(i, J.eyeR) ? (Y(i, J.nose) - (Y(i, J.eyeL) + Y(i, J.eyeR)) / 2) / size[i]! : NaN));
  const nod0 = quantile(nodRaw, 0.5);
  let hr = 0, hy = 0, hp = 0;
  for (let i = 0; i < n; i++) {
    if (sees(i, J.eyeL) && sees(i, J.eyeR) && sees(i, J.shL) && sees(i, J.shR) && sees(i, J.nose)) {
      const roll = (a: number, b: number) => Math.atan2(Y(i, a) - Y(i, b), Math.abs(X(i, a) - X(i, b)) || 1e-6);
      hr = Math.max(-0.6, Math.min(0.6, roll(J.eyeL, J.eyeR) - roll(J.shL, J.shR)));
      const k = (X(i, J.nose) - (X(i, J.eyeL) + X(i, J.eyeR)) / 2) / (size[i]! * eyeW);
      hy = Math.max(-0.5, Math.min(0.5, (Math.asin(Math.max(-1, Math.min(1, 2 * k))) - yS[i]!) / TURN));
      hp = Math.max(-0.6, Math.min(0.6, (nodRaw[i]! - nod0) / eyeW));
    }
    headRoll[i] = hr; headYaw[i] = hy; nod[i] = hp;
  }
  const hR = smoothSeries(headRoll, time, 1, 0.08), hY = smoothSeries(headYaw, time, 1, 0.08), hP = smoothSeries(nod, time, 1, 0.08);

  // the feet: the middle of the seen points of each foot; the floor: the lowest foot within 1.5 s
  const feet = new Float32Array(n * 4).fill(NaN);
  const footPts = [[J.anR, J.toeR, J.toe2R, J.heelR], [J.anL, J.toeL, J.toe2L, J.heelL]];
  for (let i = 0; i < n; i++) {
    footPts.forEach((pts, s) => {
      let x = 0, y = 0, c = 0;
      for (const j of pts) if (has(i, j)) { x += X(i, j); y += Y(i, j); c++; }
      if (c) { feet[i * 4 + s * 2] = x / c; feet[i * 4 + s * 2 + 1] = y / c; }
    });
  }
  const lowest = Array.from({ length: n }, (_, i) => Math.max(feet[i * 4 + 1]!, feet[i * 4 + 3]!));
  const floor = rollingQuantile(lowest, time, 1.5, 1);
  const s0 = quantile(size, 0.5);
  const root = new Float32Array(n * 3);
  const hip0 = mid(0, J.hipL, J.hipR);
  for (let i = 0; i < n; i++) {
    const h = mid(i, J.hipL, J.hipR);
    root[i * 3] = (h[0] - hip0[0]) / s0;
    root[i * 3 + 1] = Number.isFinite(floor[i]!) && Number.isFinite(floor[0]!) ? (floor[i]! - floor[0]!) / s0 : 0;
    root[i * 3 + 2] = size[i]!;
  }

  // finger curl: tip to wrist against the length of the finger, over the four fingers
  const curl = (i: number, b: number): number | null => {
    let s = 0;
    for (let j = 0; j < 21; j++) s += S(i, b + j);
    if (s / 21 < threshold) return null;
    let c = 0;
    for (const f of [5, 9, 13, 17]) {
      const along = len(i, b, b + f) + len(i, b + f, b + f + 1) + len(i, b + f + 1, b + f + 2) + len(i, b + f + 2, b + f + 3);
      c += 1 - len(i, b, b + f + 3) / (along || 1);
    }
    return c / 4;
  };

  const records: MocapRecord[] = [];
  const W = face.fields.length;
  // a hand that is not seen keeps its last curl
  let cR: number | null = null, cL: number | null = null;
  for (let i = 0; i < n; i++) {
    cR = curl(i, J.handR) ?? cR;
    cL = curl(i, J.handL) ?? cL;
    const bones = {} as Record<MocapBone, Bone2D | null>;
    for (const [name, [a, b]] of Object.entries(BONES)) bones[name as MocapBone] = has(i, a) && has(i, b) ? bone(i, [X(i, a), Y(i, a)], [X(i, b), Y(i, b)], ref[name]!) : null;
    bones.torso = torsoHas(i) ? bone(i, mid(i, J.hipL, J.hipR), mid(i, J.shL, J.shR), ref.torso!) : null;
    const dir3: Partial<Record<MocapBone, V3>> = {};
    if (body?.seen[i]) {
      const unit = (a: V3): V3 => {
        const l = Math.hypot(a[0], a[1], a[2]) || 1;
        // z toward the camera, as the record has it
        return [a[0] / l, a[1] / l, -a[2] / l];
      };
      const pt = (j: number): V3 => [P3(i, j, 0), P3(i, j, 1), P3(i, j, 2)];
      const midp = (a: number, b: number): V3 => [(P3(i, a, 0) + P3(i, b, 0)) / 2, (P3(i, a, 1) + P3(i, b, 1)) / 2, (P3(i, a, 2) + P3(i, b, 2)) / 2];
      const d = (a: V3, b: V3): V3 => unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      for (const [name, [a, b]] of Object.entries(BONES3)) dir3[name as MocapBone] = d(pt(a), pt(b));
      dir3.torso = d(midp(M.hipL, M.hipR), midp(M.shL, M.shR));
    }
    const hv = [X(i, J.hipL) - X(i, J.hipR), Y(i, J.hipL) - Y(i, J.hipR)];
    const front = Math.min(1, 2 * Math.abs(Math.cos(yH[i]!)));
    const lift = Number.isFinite(floor[i]!) && Number.isFinite(lowest[i]!) ? Math.max(0, (floor[i]! - lowest[i]!) / size[i]! - 0.03) : 0;
    const f = Object.fromEntries(face.fields.map((k, c) => [k, face.rows[i * W + c]!])) as MocapFace;
    records.push({
      bones, yaw: yH[i]! / TURN, twist: (yS[i]! - yH[i]!) / TURN,
      hipTilt: Math.max(-0.4, Math.min(0.4, Math.atan2(hv[1]!, Math.abs(hv[0]!) || 1e-6) * front)),
      head: hR[i]!, headYaw: hY[i]!, headPitch: hP[i]!, lift,
      curlR: cR, curlL: cL, face: f,
      ...(body?.seen[i] ? { dir3, footTurnR: footTurn![0]![i]! / TURN, footTurnL: footTurn![1]![i]! / TURN, footPitchR: footPitch![0]![i]!, footPitchL: footPitch![1]![i]! } : {}),
    });
  }
  return { records, root, feet, size };
}
