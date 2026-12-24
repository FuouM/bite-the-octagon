// Follows one person through the frames of a bake: the detector finds the people of each frame, and the box that
// overlaps the person's last box most is the person. When two boxes overlap it (two dancers cross), or none does,
// the points of the candidates decide: the one whose points lie nearest the last points (object keypoint
// similarity). A person the detector misses (motion blur, a turn) keeps its last box for `memory` seconds: the pose
// model looks there, and takes the points when they look like the person. After that the person is found again near
// where it was last.
import type { Box, Detector, Frame, PoseModel } from './infer';

export interface FollowOptions {
  /** `largest`: the largest box of the first frame with people; n: the n-th person from the left (from 1). */
  person: 'largest' | number;
  /** Seconds a lost person keeps its last box. */
  memory: number;
  /** Points under this score do not count for the similarity. */
  threshold: number;
}

export interface Followed {
  /** 133 points (x, y frame px, score), or null when the person is not in the frame. */
  kp: Float32Array | null;
  /** How the person was found: a detector box, its last box (memory), or not. */
  how: 'box' | 'memory' | 'lost';
  /** The person's box (a detector box, or the box of its points), or null. */
  box: Box | null;
}

const LOST: Followed = { kp: null, how: 'lost', box: null };

const area = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);

export function iou(a: Box, b: Box): number {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const i = w * h;
  return i / (area(a) + area(b) - i);
}

/** Object keypoint similarity of the body points (0-22) of two point sets, for a person of box area `s2`. */
export function oks(a: Float32Array, b: Float32Array, s2: number, threshold: number): number {
  let sum = 0, n = 0;
  for (let j = 0; j < 23; j++) {
    if (a[j * 3 + 2]! < threshold || b[j * 3 + 2]! < threshold) continue;
    const dx = a[j * 3]! - b[j * 3]!, dy = a[j * 3 + 1]! - b[j * 3 + 1]!;
    sum += Math.exp(-(dx * dx + dy * dy) / (2 * s2 * 0.01));
    n++;
  }
  return n ? sum / n : 0;
}

/** Mean score of the body points. */
const bodyScore = (kp: Float32Array) => {
  let s = 0;
  for (let j = 0; j < 17; j++) s += kp[j * 3 + 2]!;
  return s / 17;
};

/** The box of the body points with a score of at least `threshold`, grown to a detector-like box (the head top). */
function pointsBox(kp: Float32Array, threshold: number): Box | null {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let j = 0; j < 23; j++) {
    if (kp[j * 3 + 2]! < threshold) continue;
    x1 = Math.min(x1, kp[j * 3]!); y1 = Math.min(y1, kp[j * 3 + 1]!);
    x2 = Math.max(x2, kp[j * 3]!); y2 = Math.max(y2, kp[j * 3 + 1]!);
  }
  if (!(x2 > x1 && y2 > y1)) return null;
  const w = x2 - x1, h = y2 - y1;
  return [x1 - 0.08 * w, y1 - 0.12 * h, x2 + 0.08 * w, y2 + 0.05 * h, 1];
}

export class Follower {
  private last: { box: Box; kp: Float32Array; t: number } | null = null;
  /** The person's number in the first frame with people (left to right, from 1). */
  id = 0;

  constructor(private readonly det: Detector, private readonly pose: PoseModel, private readonly o: FollowOptions) {}

  async step(f: Frame, t: number): Promise<Followed> {
    const boxes = await this.det.detect(f);
    const o = this.o, last = this.last;
    if (!last) {
      if (!boxes.length) return LOST;
      const byX = [...boxes].sort((a, b) => a[0] + a[2] - b[0] - b[2]);
      let b: Box | undefined;
      if (o.person === 'largest') b = boxes.reduce((x, y) => (area(y) > area(x) ? y : x));
      else b = byX[o.person - 1];
      if (!b) return LOST;
      this.id = byX.indexOf(b) + 1;
      return this.take(f, b, t, 'box');
    }
    const s2 = area(last.box);
    const ranked = boxes.map((b) => ({ b, iou: iou(b, last.box) })).sort((x, y) => y.iou - x.iou);
    const best = ranked[0];
    if (best && best.iou >= 0.3 && !(ranked[1] && ranked[1].iou >= 0.3)) return this.take(f, best.b, t, 'box');
    // ambiguous or no overlap: the points of the nearest candidates decide
    const cx = (last.box[0] + last.box[2]) / 2, cy = (last.box[1] + last.box[3]) / 2, diag = Math.sqrt(s2);
    const near = ranked.filter((r) => r.iou > 0 || Math.hypot((r.b[0] + r.b[2]) / 2 - cx, (r.b[1] + r.b[3]) / 2 - cy) < diag).slice(0, 3);
    let pick: { b: Box; kp: Float32Array; s: number } | null = null;
    for (const r of near) {
      const kp = await this.pose.points(f, r.b), s = oks(kp, last.kp, s2, o.threshold);
      if (s > 0.3 && (!pick || s > pick.s)) pick = { b: r.b, kp, s };
    }
    if (pick) return this.keep(pick.b, pick.kp, t, 'box');
    if (t - last.t <= o.memory) {
      const kp = await this.pose.points(f, last.box);
      if (bodyScore(kp) >= o.threshold && oks(kp, last.kp, s2, o.threshold) > 0.3) {
        const b = pointsBox(kp, o.threshold) ?? last.box;
        return this.keep(b, kp, t, 'memory');
      }
      return LOST;
    }
    // lost for longer than the memory: the box nearest where the person was last
    if (!boxes.length) return LOST;
    const b = boxes.reduce((x, y) => (Math.hypot((y[0] + y[2]) / 2 - cx, (y[1] + y[3]) / 2 - cy) < Math.hypot((x[0] + x[2]) / 2 - cx, (x[1] + x[3]) / 2 - cy) ? y : x));
    return this.take(f, b, t, 'box');
  }

  private async take(f: Frame, b: Box, t: number, how: Followed['how']): Promise<Followed> {
    return this.keep(b, await this.pose.points(f, b), t, how);
  }

  private keep(b: Box, kp: Float32Array, t: number, how: Followed['how']): Followed {
    this.last = { box: b, kp, t };
    return { kp, how, box: b };
  }
}
