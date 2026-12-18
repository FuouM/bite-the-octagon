// Face level 1: the face fields from the 68 face points of the whole-body model (points 23-90, in the order of the
// 300-W / iBUG 68 layout: jaw 0-16, brows 17-26, nose 27-35, eyes 36-47, outer lips 48-59, inner lips 60-67; "right"
// is the performer's right). Each measure is a ratio of point distances, so the size of the face in the picture does
// not matter. The fields are normalised by the performer's own range over the clip (the 5th and 95th percentiles):
// the performer's usual face is a neutral face. No gaze: the 68 points have no iris.
import { MOCAP_FACE } from '@pve/engine/figure/mocap';
import { quantile } from './clean';

const F0 = 23;

/** The raw measures of one frame (NaN when the face is not seen). */
export interface FaceMeasure {
  eyeL: number; eyeR: number; brow: number; tilt: number; open: number; wide: number; round: number; smile: number; score: number;
}

/** The raw face measures of a frame of 133 points `kp` (x, y, score). */
export function faceMeasure(kp: Float32Array, at = 0): FaceMeasure {
  const P = (i: number): [number, number] => [kp[at + (F0 + i) * 3]!, kp[at + (F0 + i) * 3 + 1]!];
  const d = (a: number, b: number) => { const p = P(a), q = P(b); return Math.hypot(p[0] - q[0], p[1] - q[1]); };
  let score = 0;
  for (let i = 0; i < 68; i++) score += kp[at + (F0 + i) * 3 + 2]!;
  score /= 68;
  const faceH = d(27, 8) || NaN, eyeW = d(36, 45) || NaN;
  // eyes: lid distance over eye width (right eye 36-41, left eye 42-47)
  const eyeR = (d(37, 41) + d(38, 40)) / (2 * d(36, 39) || NaN), eyeL = (d(43, 47) + d(44, 46)) / (2 * d(42, 45) || NaN);
  // brows: brow middle to the upper lid, over the face height; tilt: inner ends lower than outer ends (+ angry)
  const brow = ((P(37)[1] - P(19)[1]) + (P(44)[1] - P(24)[1])) / (2 * faceH);
  const tilt = ((P(21)[1] + P(22)[1]) - (P(17)[1] + P(26)[1])) / (2 * faceH);
  // mouth: inner lips apart over face height; corner distance over eye width; height over width (round); corners
  // over the lip middle (smile)
  const open = d(62, 66) / faceH, width = d(48, 54);
  const wide = width / eyeW, round = d(51, 57) / (width || NaN);
  const smile = ((P(51)[1] + P(57)[1]) / 2 - (P(48)[1] + P(54)[1]) / 2) / faceH;
  return { eyeL, eyeR, brow, tilt, open, wide, round, smile, score };
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Maps v so that the median goes to 0, the 5th percentile to -1 and the 95th to 1. */
const bipolar = (v: number, lo: number, mid: number, hi: number) => clamp(v >= mid ? (v - mid) / (hi - mid || 1) : (v - mid) / (mid - lo || 1), -1, 1);

/**
 * The face fields (`MOCAP_FACE`) of each frame from the raw measures of the clip. Frames whose face score is under
 * `threshold` are not seen: they take the fields of the nearest seen frame, with their score. Returns n rows.
 */
export function faceFields(ms: FaceMeasure[], threshold: number): Float32Array {
  const n = ms.length, W = MOCAP_FACE.length, out = new Float32Array(n * W);
  const seen = ms.filter((m) => m.score >= threshold);
  const q = (k: keyof FaceMeasure, p: number) => quantile(seen.map((m) => m[k]), p);
  const st = (k: keyof FaceMeasure) => [q(k, 0.05), q(k, 0.5), q(k, 0.95)] as const;
  const eye = Math.max(q('eyeL', 0.95), q('eyeR', 0.95));
  // a closed eye has about a third of the lid distance of an open one; a performer who never blinks keeps open eyes
  const shut = Math.min(Math.min(q('eyeL', 0.05), q('eyeR', 0.05)), 0.4 * eye);
  const brow = st('brow'), tilt = st('tilt'), wide = st('wide'), round = st('round'), smile = st('smile'), open = q('open', 0.95);
  let last = -1;
  const rows: number[][] = ms.map((m) => {
    if (!(m.score >= threshold) || !seen.length) return [];
    return [
      clamp((m.eyeL - shut) / (eye - shut || 1), 0, 1), clamp((m.eyeR - shut) / (eye - shut || 1), 0, 1),
      bipolar(m.brow, ...brow), bipolar(m.tilt, ...tilt),
      clamp(m.open / (open || 1), 0, 1), bipolar(m.wide, ...wide), clamp(bipolar(m.round, ...round), 0, 1), bipolar(m.smile, ...smile),
      clamp(m.score, 0, 1),
    ].map((v) => (Number.isFinite(v) ? v : 0));
  });
  // unseen frames: the nearest seen frame (the one before; before the first sighting, the first), with their score
  const neutral = [1, 1, 0, 0, 0, 0, 0, 0, 0];
  const first = rows.findIndex((r) => r.length);
  for (let i = 0; i < n; i++) {
    let r = rows[i]!;
    if (r.length) last = i;
    else r = [...(last >= 0 ? rows[last]! : first >= 0 ? rows[first]! : neutral).slice(0, W - 1), clamp(ms[i]!.score || 0, 0, 1)];
    out.set(r, i * W);
  }
  return out;
}
