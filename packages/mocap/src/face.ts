// The face fields. Level 1 (`faceMeasure`): from the 68 face points of the whole-body model (points 23-90, in the order of the
// 300-W / iBUG 68 layout: jaw 0-16, brows 17-26, nose 27-35, eyes 36-47, outer lips 48-59, inner lips 60-67; "right"
// is the performer's right). Each measure is a ratio of point distances, so the size of the face in the picture does
// not matter. Level 2 (`blendshapeMeasure`): from the 52 blendshapes of the MediaPipe face model. Either way the
// fields are normalised by the performer's own range over the clip (the 5th and 95th percentiles):
// the performer's usual face is a neutral face. The gaze comes from level 2 only: the 68 points have no iris.
import { MOCAP_FACE, MOCAP_GAZE } from '@pve/engine/figure/mocap';
import { quantile } from './clean';

const F0 = 23;

/** The raw measures of one frame (NaN when the face is not seen). */
export interface FaceMeasure {
  eyeL: number; eyeR: number; brow: number; tilt: number; open: number; wide: number; round: number; smile: number; score: number;
  /** The gaze (x toward the performer's left, y down), NaN when it is not measured: level 1, or both eyes shut. */
  lookX: number; lookY: number;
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
  return { eyeL, eyeR, brow, tilt, open, wide, round, smile, score, lookX: NaN, lookY: NaN };
}

/** Both eyes less open than this (1 - blink): no gaze. */
const GAZE_OPEN = 0.5;
/** The change of the gaze blendshapes that is a full look to the side, up or down (1). A fixed measure, not the
 *  performer's own range: the eyes of a performer who looks at the camera all the time stay still. The largest change
 *  in four face clips was 0.7. */
const GAZE_FULL = 0.7;

/** Blendshape numbers (MediaPipe order) that the face fields read. */
const B = {
  browDownL: 1, browDownR: 2, browInnerUp: 3, browOuterUpL: 4, browOuterUpR: 5, eyeBlinkL: 9, eyeBlinkR: 10,
  lookDownL: 11, lookDownR: 12, lookInL: 13, lookInR: 14, lookOutL: 15, lookOutR: 16, lookUpL: 17, lookUpR: 18, jawOpen: 25,
  frownL: 30, frownR: 31, funnel: 32, pucker: 38, smileL: 44, smileR: 45, stretchL: 46, stretchR: 47,
} as const;

/**
 * Face level 2: the raw measures of one frame from the 52 blendshapes of the face model (`FaceModel`; "left" is the
 * subject's left, as here) and its presence as the score. The eyes: 1 - blink. The brows: inner up against down; the
 * tilt (+ angry): down and outer up against inner up. The mouth: jaw open, stretch against pucker (wide), pucker or
 * funnel (round), smile against frown. `faceFields` then measures them against the clip's own range, as level 1. The
 * gaze: out against in and down against up, each eye by how open it is, because the lids of a blink or a wink read as
 * a look down. With both eyes more than half shut there is no gaze.
 */
export function blendshapeMeasure(s: Float32Array, presence: number): FaceMeasure {
  const avg = (a: number, b: number) => (s[a]! + s[b]!) / 2;
  const oL = 1 - s[B.eyeBlinkL]!, oR = 1 - s[B.eyeBlinkR]!, sees = Math.max(oL, oR) >= GAZE_OPEN;
  const gaze = (l: number, r: number) => (sees ? (l * oL + r * oR) / (oL + oR) : NaN);
  return {
    eyeL: oL, eyeR: oR,
    brow: s[B.browInnerUp]! - avg(B.browDownL, B.browDownR),
    tilt: avg(B.browDownL, B.browDownR) + avg(B.browOuterUpL, B.browOuterUpR) - s[B.browInnerUp]!,
    open: s[B.jawOpen]!, wide: avg(B.stretchL, B.stretchR) - s[B.pucker]!, round: Math.max(s[B.pucker]!, s[B.funnel]!),
    smile: avg(B.smileL, B.smileR) - avg(B.frownL, B.frownR), score: presence,
    lookX: gaze(s[B.lookOutL]! - s[B.lookInL]!, s[B.lookInR]! - s[B.lookOutR]!),
    lookY: gaze(s[B.lookDownL]! - s[B.lookUpL]!, s[B.lookDownR]! - s[B.lookUpR]!),
  };
}

/** The measures of a frame without a face. */
export const NO_FACE: FaceMeasure = { eyeL: NaN, eyeR: NaN, brow: NaN, tilt: NaN, open: NaN, wide: NaN, round: NaN, smile: NaN, score: 0, lookX: NaN, lookY: NaN };

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Maps v so that the median goes to 0, the 5th percentile to -1 and the 95th to 1. */
const bipolar = (v: number, lo: number, mid: number, hi: number) => clamp(v >= mid ? (v - mid) / (hi - mid || 1) : (v - mid) / (mid - lo || 1), -1, 1);

/** The finite values of `v` with the others interpolated between their neighbours (the ends hold). */
function bridge(v: number[]): number[] {
  const at = v.flatMap((x, i) => (Number.isFinite(x) ? [i] : []));
  let k = 0;
  return v.map((_, i) => {
    while (k < at.length - 1 && at[k + 1]! <= i) k++;
    const a = at[k]!, b = at[k + 1] ?? a;
    return i <= a || a === b ? v[a]! : v[a]! + ((v[b]! - v[a]!) * (i - a)) / (b - a);
  });
}

/** The columns of the face rows and the rows themselves (n x fields). */
export interface FaceRows { fields: string[]; rows: Float32Array }

/**
 * The face fields (`MOCAP_FACE`, and `MOCAP_GAZE` when a frame has a gaze) of each frame from the raw measures of the clip. Frames whose face score is under
 * `threshold` are not seen: they take the fields of the nearest seen frame, with their score. The gaze is against the
 * performer's usual gaze (the median: the camera is rarely straight ahead), and moves on through a blink.
 */
export function faceFields(ms: FaceMeasure[], threshold: number): FaceRows {
  const n = ms.length, C = MOCAP_FACE.length;
  const seen = ms.filter((m) => m.score >= threshold);
  const gazed = seen.some((m) => Number.isFinite(m.lookX));
  const fields = gazed ? [...MOCAP_FACE, ...MOCAP_GAZE] : [...MOCAP_FACE], W = fields.length, out = new Float32Array(n * W);
  const q = (k: keyof FaceMeasure, p: number) => quantile(seen.map((m) => m[k]), p);
  const st = (k: keyof FaceMeasure) => [q(k, 0.05), q(k, 0.5), q(k, 0.95)] as const;
  const eye = Math.max(q('eyeL', 0.95), q('eyeR', 0.95));
  // a closed eye has about a third of the lid distance of an open one; a performer who never blinks keeps open eyes
  const shut = Math.min(Math.min(q('eyeL', 0.05), q('eyeR', 0.05)), 0.4 * eye);
  const brow = st('brow'), tilt = st('tilt'), wide = st('wide'), round = st('round'), smile = st('smile'), open = q('open', 0.95);
  const look = (k: 'lookX' | 'lookY') => { const mid = q(k, 0.5); return bridge(seen.map((m) => clamp((m[k] - mid) / GAZE_FULL, -1, 1))); };
  const lookX = gazed ? look('lookX') : [], lookY = gazed ? look('lookY') : [];
  let last = -1, s = -1;
  const rows: number[][] = ms.map((m) => {
    if (!(m.score >= threshold) || !seen.length) return [];
    s++;
    return [
      clamp((m.eyeL - shut) / (eye - shut || 1), 0, 1), clamp((m.eyeR - shut) / (eye - shut || 1), 0, 1),
      bipolar(m.brow, ...brow), bipolar(m.tilt, ...tilt),
      clamp(m.open / (open || 1), 0, 1), bipolar(m.wide, ...wide), clamp(bipolar(m.round, ...round), 0, 1), bipolar(m.smile, ...smile),
      clamp(m.score, 0, 1),
      ...(gazed ? [lookX[s]!, lookY[s]!] : []),
    ].map((v) => (Number.isFinite(v) ? v : 0));
  });
  // unseen frames: the nearest seen frame (the one before; before the first sighting, the first), with their score
  const neutral = [1, 1, 0, 0, 0, 0, 0, 0, 0];
  const first = rows.findIndex((r) => r.length);
  for (let i = 0; i < n; i++) {
    let r = rows[i]!;
    if (r.length) last = i;
    else {
      r = [...(last >= 0 ? rows[last]! : first >= 0 ? rows[first]! : neutral)];
      r[C - 1] = clamp(ms[i]!.score || 0, 0, 1);
    }
    out.set(r, i * W);
  }
  return { fields, rows: out };
}
