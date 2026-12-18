// The two models of a bake: the person detector (YOLOX, the export of mmdeploy with its own NMS) and the whole-body
// pose model (RTMW, SimCC heads). The pre- and post-processing follow the pipeline.json of each export: the detector
// takes the frame letterboxed to its square input (grey 114 pad, BGR, 0..255); the pose model takes the box grown by
// 1.25 to the input's aspect, RGB with the ImageNet mean and std, and gives two SimCC vectors per point (split ratio 2).
import { modelEntry, modelPath } from './models';
import { openSession, ort, type InferenceDevice } from './onnx';

/** An RGB frame: 3 bytes a pixel, rows top to bottom. */
export interface Frame { rgb: Uint8Array; w: number; h: number }

/** A box in frame px: x1, y1, x2, y2, score. */
export type Box = [number, number, number, number, number];

/**
 * Samples the frame into a CHW float tensor through an affine map: the source pixel of tensor pixel (u, v) is (ox + u
 * * k, oy + v * k) (pixel centres, bilinear). Outside the frame: `pad`. Channel c of the tensor reads RGB channel
 * `order[c]`, then (value - mean[c]) / std[c].
 */
export function sampleAffine(f: Frame, ox: number, oy: number, k: number, W: number, H: number, order: readonly number[], mean: readonly number[], std: readonly number[], pad: number, out: Float32Array) {
  const { rgb, w, h } = f, plane = W * H;
  const sc = [1 / std[0]!, 1 / std[1]!, 1 / std[2]!], padv = [(pad - mean[0]!) * sc[0]!, (pad - mean[1]!) * sc[1]!, (pad - mean[2]!) * sc[2]!];
  for (let v = 0; v < H; v++) {
    const sy = oy + v * k, y0 = Math.floor(sy), fy = sy - y0;
    for (let u = 0; u < W; u++) {
      const sx = ox + u * k, x0 = Math.floor(sx), fx = sx - x0, o = v * W + u;
      if (x0 < 0 || y0 < 0 || x0 + 1 >= w || y0 + 1 >= h) {
        // the border: nearest inside, else the pad
        const xi = Math.round(sx), yi = Math.round(sy);
        if (xi < 0 || yi < 0 || xi >= w || yi >= h) {
          for (let c = 0; c < 3; c++) out[c * plane + o] = padv[c]!;
        } else {
          const p = (yi * w + xi) * 3;
          for (let c = 0; c < 3; c++) out[c * plane + o] = (rgb[p + order[c]!]! - mean[c]!) * sc[c]!;
        }
        continue;
      }
      const p00 = (y0 * w + x0) * 3, p01 = p00 + 3, p10 = p00 + w * 3, p11 = p10 + 3;
      for (let c = 0; c < 3; c++) {
        const ch = order[c]!;
        const top = rgb[p00 + ch]! + (rgb[p01 + ch]! - rgb[p00 + ch]!) * fx;
        const bot = rgb[p10 + ch]! + (rgb[p11 + ch]! - rgb[p10 + ch]!) * fx;
        out[c * plane + o] = (top + (bot - top) * fy - mean[c]!) * sc[c]!;
      }
    }
  }
}

/** The person detector. */
export class Detector {
  private constructor(private readonly s: ort.InferenceSession, private readonly size: number) {}

  static async open(id: string, device: InferenceDevice): Promise<Detector> {
    const m = modelEntry(id);
    return new Detector(await openSession(modelPath(id), device), m.input[0]);
  }

  /** The people in a frame with a score of at least `min`, largest score first. */
  async detect(f: Frame, min = 0.3): Promise<Box[]> {
    const S = this.size, r = Math.min(S / f.w, S / f.h), x = new Float32Array(3 * S * S);
    // letterbox at the top left (cv2.resize keeps pixel centres: source = (dst + 0.5) / r - 0.5), BGR, raw 0..255
    sampleAffine(f, 0.5 / r - 0.5, 0.5 / r - 0.5, 1 / r, S, S, [2, 1, 0], [0, 0, 0], [1, 1, 1], 114, x);
    // outside the scaled frame the pad is exact: sampleAffine reads the border there
    const sw = Math.round(f.w * r), sh = Math.round(f.h * r);
    for (let c = 0; c < 3; c++) for (let v = 0; v < S; v++) for (let u = 0; u < S; u++) if (u >= sw || v >= sh) x[c * S * S + v * S + u] = 114;
    const out = await this.s.run({ [this.s.inputNames[0]!]: new ort.Tensor('float32', x, [1, 3, S, S]) });
    const dets = out.dets!.data as Float32Array, labels = out.labels!.data as BigInt64Array, n = labels.length;
    const boxes: Box[] = [];
    for (let i = 0; i < n; i++) {
      const sc = dets[i * 5 + 4]!;
      if (labels[i] !== 0n || sc < min) continue;
      boxes.push([dets[i * 5]! / r, dets[i * 5 + 1]! / r, dets[i * 5 + 2]! / r, dets[i * 5 + 3]! / r, sc]);
    }
    return boxes.sort((a, b) => b[4] - a[4]);
  }
}

/** Number of points of the whole-body models. */
export const KP = 133;

/**
 * SimCC decode: the most likely bin of each point on x and y, divided by the split ratio (model input px), and its
 * score, the lower of the two maxima (mmpose `get_simcc_maximum`). A point whose score is 0 or less gets -1, -1.
 */
export function decodeSimcc(sx: Float32Array, sy: Float32Array, k: number, wx: number, wy: number, ratio: number, out = new Float32Array(k * 3)): Float32Array {
  for (let j = 0; j < k; j++) {
    let bx = 0, mx = -Infinity, by = 0, my = -Infinity;
    for (let i = 0; i < wx; i++) { const v = sx[j * wx + i]!; if (v > mx) { mx = v; bx = i; } }
    for (let i = 0; i < wy; i++) { const v = sy[j * wy + i]!; if (v > my) { my = v; by = i; } }
    const s = Math.min(mx, my);
    out[j * 3] = s > 0 ? bx / ratio : -1;
    out[j * 3 + 1] = s > 0 ? by / ratio : -1;
    out[j * 3 + 2] = s;
  }
  return out;
}

const MEAN = [123.675, 116.28, 103.53], STD = [58.395, 57.12, 57.375];

/** The whole-body pose model. */
export class PoseModel {
  readonly W: number;
  readonly H: number;
  private readonly x: Float32Array;
  private constructor(private readonly s: ort.InferenceSession, input: [number, number], private readonly scoreScale: number) {
    [this.W, this.H] = input;
    this.x = new Float32Array(3 * this.W * this.H);
  }

  static async open(id: string, device: InferenceDevice): Promise<PoseModel> {
    const m = modelEntry(id);
    if (m.role !== 'pose' || !m.scoreScale) throw new Error(`model ${id} is no pose model with a scoreScale in models.json`);
    return new PoseModel(await openSession(modelPath(id), device), m.input, m.scoreScale);
  }

  /** The 133 points (x, y frame px, score) of the person in box `b`. */
  async points(f: Frame, b: Box): Promise<Float32Array> {
    const { W, H } = this, aspect = W / H;
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    let sw = (b[2] - b[0]) * 1.25, sh = (b[3] - b[1]) * 1.25;
    if (sw > sh * aspect) sh = sw / aspect;
    else sw = sh * aspect;
    const k = sw / W, ox = cx - sw / 2, oy = cy - sh / 2;
    sampleAffine(f, ox, oy, k, W, H, [0, 1, 2], MEAN, STD, 0, this.x);
    const out = await this.s.run({ [this.s.inputNames[0]!]: new ort.Tensor('float32', this.x, [1, 3, H, W]) });
    const sx = out.simcc_x!, sy = out.simcc_y!;
    const p = decodeSimcc(sx.data as Float32Array, sy.data as Float32Array, KP, sx.dims[2]!, sy.dims[2]!, 2);
    for (let j = 0; j < KP; j++) {
      p[j * 3] = ox + p[j * 3]! * k;
      p[j * 3 + 1] = oy + p[j * 3 + 1]! * k;
      p[j * 3 + 2] = p[j * 3 + 2]! / this.scoreScale;
    }
    return p;
  }
}
