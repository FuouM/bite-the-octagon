// A bake: footage in, the channels of a track out. Decode (ffmpeg), detect and follow one person, whole-body points,
// then the clean-up (gaps, two-sided smoothing), the records, the foot contacts, the face and the pose of each rig
// with its planted feet held (`MocapRig.plant`).
// Nothing here writes files: `pve track` writes the channels and the header (packages/cli/src/track.ts).
import { encodePose, fadeGaps, unwrapRows, type MocapRig } from '@pve/engine/figure/mocap';
import { fillGaps, fillRows, footContacts, smoothSeries } from './clean';
import { decodeFrames, probeVideo, type VideoInfo } from './decode';
import { blendshapeMeasure, faceFields, faceMeasure, NO_FACE, type FaceMeasure, type FaceRows } from './face';
import { Follower } from './follow';
import { BodyModel3D, Detector, FaceModel, KP, KP3D, PoseModel } from './infer';
import type { InferenceDevice } from './onnx';
import { clipRecords } from './record';

export interface BakeOptions {
  file: string;
  /** Footage seconds of the range (`to` past the end: the end). */
  from: number;
  to: number;
  person: 'largest' | number;
  detector: string;
  pose: string;
  device: InferenceDevice;
  /** Score under which a point is missing. */
  threshold: number;
  /** Longest gap (s) that is interpolated. */
  gap: number;
  /** Sigma (s) of the smoothing of the points. */
  smooth: number;
  /** Seconds a lost person keeps its last box. */
  memory: number;
  rigs: readonly MocapRig<unknown>[];
  /** A body3d model (InstantHMR): the 3D body of each frame from the person's box. None: the 2D points alone. */
  body3d?: string;
  /** A face-landmarks model (MediaPipe): the face fields from its blendshapes. None: from the 68 face points. */
  face?: string;
  /** Progress every 10 frames: the frame, its footage time, frames a second, and about how many frames the range has. */
  onProgress?: (p: { frame: number; t: number; fps: number; total: number }) => void;
}

/** COCO-WholeBody body points from the shoulders to the ankles (5..16). */
const LIMBS = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];

/** The frames where the person is lost: fewer than half of the limb points are seen or bridged over a short gap
 *  (`fillGaps` 0 or 1); the rest hold over a long gap or were never seen. */
export function lostFrames(fill: Uint8Array, n: number): Uint8Array {
  return Uint8Array.from({ length: n }, (_, i) => (LIMBS.filter((j) => fill[i * KP + j]! <= 1).length < LIMBS.length / 2 ? 1 : 0));
}

/** Sigma (s) of the smoothing of the root x and y: the hips of the 2D points jitter by a few px a frame. */
const ROOT_SMOOTH = 0.25;

export interface BakedPose { rig: string; fields: string[]; choices: Record<string, string[]>; rows: Float32Array }

export interface Baked {
  info: VideoInfo;
  personId: number;
  time: Float64Array;
  kp2d: Float32Array;
  /** With `body3d`: 70 MHR points per frame (camera space in metres), gaps filled and smoothed. */
  kp3d?: Float32Array;
  fill: Uint8Array;
  root: Float32Array;
  contact: Uint8Array;
  face: FaceRows;
  poses: BakedPose[];
  /** Frames where the person was found by a box, by its last box, or not at all. */
  found: { box: number; memory: number; lost: number };
  /** Wall seconds of the decode and the models, and of the clean-up and the retarget. */
  inferS: number;
  /** Wall ms of each frame: its decode (the wait for it) and the models. */
  frameMs: Float64Array;
  cleanS: number;
}

export async function bake(o: BakeOptions): Promise<Baked> {
  const info = probeVideo(o.file);
  const to = Math.min(o.to, Number.isFinite(info.duration) ? info.duration : o.to);
  const det = await Detector.open(o.detector, o.device), pose = await PoseModel.open(o.pose, o.device);
  const follow = new Follower(det, pose, { person: o.person, memory: o.memory, threshold: o.threshold });
  const body3d = o.body3d ? await BodyModel3D.open(o.body3d, o.device) : null;
  const faceModel = o.face ? await FaceModel.open(o.face, o.device) : null;
  const faces: FaceMeasure[] = [];
  const times: number[] = [], rows: Float32Array[] = [], rows3: (Float32Array | null)[] = [], ms: number[] = [];
  const found = { box: 0, memory: 0, lost: 0 };
  const t0 = performance.now();
  let tf = t0;
  for await (const f of decodeFrames(o.file, info, o.from, to)) {
    const r = await follow.step(f, f.t);
    if (body3d) rows3.push(r.box ? await body3d.joints(f, r.box) : null);
    if (faceModel) {
      // the face of the raw points of this frame (the clean-up runs after the loop)
      const got = r.kp ? await faceModel.face(f, r.kp, o.threshold) : null;
      faces.push(got ? blendshapeMeasure(got.shapes, got.presence) : NO_FACE);
    }
    const now = performance.now();
    ms.push(now - tf);
    tf = now;
    found[r.how]++;
    times.push(f.t);
    rows.push(r.kp ?? new Float32Array(KP * 3));
    if (o.onProgress && times.length % 10 === 0) o.onProgress({ frame: times.length, t: f.t, fps: times.length / ((performance.now() - t0) / 1000), total: Math.max(times.length, Math.round((to - o.from) * info.fps)) });
  }
  const inferS = (performance.now() - t0) / 1000;
  const n = times.length;
  if (!n) throw new Error(`${o.file}: no frames from ${o.from} s to ${to} s`);
  if (!follow.id) throw new Error(`${o.file}: no person in the range${typeof o.person === 'number' ? ` (--person ${o.person})` : ''}`);
  const t1 = performance.now();
  const time = Float64Array.from(times), raw = new Float32Array(n * KP * 3);
  rows.forEach((r, i) => raw.set(r, i * KP * 3));
  const fill = fillGaps(raw, time, KP, o.threshold, o.gap);
  // smooth x and y (a point counts by its score); the scores stay the model's
  const kp2d = smoothSeries(raw, time, KP * 3, o.smooth, (i, c) => (c % 3 === 2 ? 1 : Math.max(0.05, Math.min(1, raw[i * KP * 3 + c - (c % 3) + 2]!))));
  for (let i = 0; i < n * KP; i++) kp2d[i * 3 + 2] = raw[i * 3 + 2]!;
  // the blendshapes of each frame stand alone: smoothed as the points are
  const face = faceFields(faceModel ? faces : Array.from({ length: n }, (_, i) => faceMeasure(kp2d, i * KP * 3)), o.threshold);
  if (faceModel) face.rows = smoothSeries(face.rows, time, face.fields.length, o.smooth);
  const kp3d = body3d ? fillRows(rows3, time, KP3D * 3, o.smooth) : undefined;
  if (body3d && !kp3d) throw new Error(`${o.file}: ${o.body3d} found no body in the range`);
  const rec = clipRecords(kp2d, fill, time, face, o.threshold, kp3d ? { kp: kp3d, seen: new Uint8Array(n).fill(1) } : undefined);
  const contact = footContacts(rec.feet, rec.size, time);
  // the travel steadied: the planted feet hold against it (`plantTrack`), and a scene moves the figure by it
  const root = smoothSeries(rec.root, time, 3, ROOT_SMOOTH);
  for (let i = 0; i < n; i++) root[i * 3 + 2] = rec.root[i * 3 + 2]!;
  const lost = lostFrames(fill, n);
  const gazed = rec.records[0]!.face.lookX !== undefined;
  const poses = o.rigs.map((rig): BakedPose => {
    const fields = rig.fields.filter((f) => gazed || !f.gaze);
    const each = rec.records.map((r) => rig.pose(r));
    const posed = rig.plant ? rig.plant(each, { time, contact, root }) : each;
    // a long gap holds the last pose, then fades to the rig's base pose
    const rowsOf = fadeGaps(unwrapRows(posed.map((p) => encodePose(p, fields)), fields), fields, encodePose(rig.base ?? {}, fields), time, lost);
    const out = new Float32Array(n * fields.length);
    rowsOf.forEach((r, i) => out.set(r, i * fields.length));
    const choices = Object.fromEntries(fields.filter((f) => f.choices).map((f) => [f.path, [...f.choices!]]));
    return { rig: rig.rig, fields: fields.map((f) => f.path), choices, rows: out };
  });
  return { info, personId: follow.id, time, kp2d, ...(kp3d ? { kp3d } : {}), fill, root, contact, face, poses, found, inferS, frameMs: Float64Array.from(ms), cleanS: (performance.now() - t1) / 1000 };
}
