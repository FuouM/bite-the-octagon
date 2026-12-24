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
    return new Detector(await openSession(modelPath(id), device), m.input![0]);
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

/** Number of MHR keypoints of the 3D body (`body3d` models). */
export const KP3D = 70;

/** InstantHMR's crop: the square around the box grows by this. */
const HMR_CROP_EXPAND = 1.2;
/** The focal length of an uncalibrated camera: this many image diagonals (about 50 degrees across a 16:9 frame). */
const HMR_FOCAL_DIAG = 1.05;
/** The fit graphs' crop scales were chosen on ground-truth boxes; a detector box is smaller by about this. */
const HMR_BOX_GROW = 1 / 0.866;

/**
 * The 3D body of a person (InstantHMR network and kinematic fit, then the MHR body), following the reference
 * `instanthmr/inference.py`: the detector box grows to the ground-truth convention, each crop scale cuts a square
 * (1.2 x the scaled box, whole px) resized to the input by one bilinear map (outside the frame: black), with its CLIFF
 * vector (the box centre and size as angles over the focal length). The camera is uncalibrated.
 */
export class BodyModel3D {
  private readonly img: Uint8Array;
  private constructor(private readonly fit: ort.InferenceSession, private readonly body: ort.InferenceSession, private readonly S: number, private readonly scales: number[]) {
    this.img = new Uint8Array(scales.length * S * S * 3);
  }

  static async open(id: string, device: InferenceDevice): Promise<BodyModel3D> {
    const m = modelEntry(id);
    if (m.role !== 'body3d' || !m.input || !m.crops || !m.body) throw new Error(`model ${id} is no body3d model with input, crops and body in models.json`);
    return new BodyModel3D(await openSession(modelPath(id), device), await openSession(modelPath(m.body), device), m.input[0], m.crops);
  }

  /** The 70 MHR keypoints of the person in box `b`, camera space in metres (x right, y down, z away from the
   *  camera). */
  async joints(f: Frame, b: Box): Promise<Float32Array> {
    const S = this.S, n = this.scales.length, focal = HMR_FOCAL_DIAG * Math.hypot(f.w, f.h);
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, bw = (b[2] - b[0]) * HMR_BOX_GROW, bh = (b[3] - b[1]) * HMR_BOX_GROW;
    const cliff = new Float32Array(n * 3), boxes = new Float32Array(n * 4);
    this.scales.forEach((s, c) => {
      const size = Math.max(bw, bh) * s, side = size * HMR_CROP_EXPAND;
      cliff.set([Math.atan((cx - f.w / 2) / focal), Math.atan((cy - f.h / 2) / focal), size / focal], c * 3);
      const x1 = Math.floor(cx - side / 2), y1 = Math.floor(cy - side / 2), x2 = Math.ceil(cx - side / 2 + side), y2 = Math.ceil(cy - side / 2 + side);
      boxes.set([x1, y1, x2 - x1, y2 - y1], c * 4);
      const kx = (x2 - x1) / S, ky = (y2 - y1) / S;
      sampleU8(f, x1 + 0.5 * kx - 0.5, y1 + 0.5 * ky - 0.5, kx, ky, S, this.img, c * S * S * 3);
    });
    const out = await this.fit.run({
      image: new ort.Tensor('uint8', this.img, [n, S, S, 3]),
      cliff_cond: new ort.Tensor('float32', cliff, [n, 3]),
      crop_box: new ort.Tensor('float32', boxes, [n, 4]),
      cam: new ort.Tensor('float32', Float32Array.from([focal, f.w / 2, f.h / 2]), [1, 3]),
    });
    const j = await this.body.run({ mhr_params: out.mhr_params!, shape_params: out.shape_params! }, ['joints_3d']);
    const local = j.joints_3d!.data as Float32Array, t = out.cam_trans!.data as Float32Array, p = new Float32Array(KP3D * 3);
    for (let k = 0; k < KP3D; k++) for (let c = 0; c < 3; c++) p[k * 3 + c] = local[k * 3 + c]! + t[c]!;
    return p;
  }
}

/** Number of blendshapes of the face model (MediaPipe order: `_neutral`, `browDownLeft`, ... `noseSneerRight`). */
export const BLENDSHAPES = 52;

/** The face crop: this many times the larger side of the box of the 68 face points (they stop at the brows, the face
 *  mesh crop holds the forehead too), its centre moved up by `FACE_UP` of the crop. */
const FACE_CROP = 1.8;
const FACE_UP = 0.08;

/**
 * The face of a person (MediaPipe Face Landmarker): a square crop of the face, turned so the eyes are level, from the
 * 68 face points of the whole-body model (points 23-90); the face mesh model gives 478 points and a presence score,
 * and the blendshape model 52 blendshapes from 146 of the points in frame px. "Left" is the subject's left.
 */
export class FaceModel {
  private readonly x: Float32Array;
  private readonly pts: Float32Array;
  private constructor(private readonly mesh: ort.InferenceSession, private readonly shapes: ort.InferenceSession, private readonly S: number, private readonly subset: number[]) {
    this.x = new Float32Array(S * S * 3);
    this.pts = new Float32Array(subset.length * 2);
  }

  static async open(id: string, device: InferenceDevice): Promise<FaceModel> {
    const m = modelEntry(id);
    if (m.role !== 'face-landmarks' || !m.input || !m.blendshapes) throw new Error(`model ${id} is no face-landmarks model with input and blendshapes in models.json`);
    const b = modelEntry(m.blendshapes);
    if (!b.subset) throw new Error(`model ${b.id} has no subset in models.json`);
    return new FaceModel(await openSession(modelPath(id), device), await openSession(modelPath(b.id), device), m.input[0], b.subset);
  }

  /** The blendshapes and the presence (0..1) of the face whose 68 points are points 23-90 of `kp` (133 x, y, score),
   *  or null when fewer than half of the 68 points reach `threshold`. */
  async face(f: Frame, kp: Float32Array, threshold: number): Promise<{ shapes: Float32Array; presence: number } | null> {
    const P = (i: number): [number, number] => [kp[(23 + i) * 3]!, kp[(23 + i) * 3 + 1]!];
    let seen = 0;
    for (let i = 0; i < 68; i++) if (kp[(23 + i) * 3 + 2]! >= threshold) seen++;
    if (seen < 34) return null;
    // the eye line (right eye 36-41, left eye 42-47): the performer's left eye is on the picture's right
    const eye = (a: number) => { let x = 0, y = 0; for (let i = a; i < a + 6; i++) { x += P(i)[0]; y += P(i)[1]; } return [x / 6, y / 6]; };
    const eR = eye(36), eL = eye(42), ang = Math.atan2(eL[1]! - eR[1]!, eL[0]! - eR[0]!), c = Math.cos(ang), s = Math.sin(ang);
    // the box of the points in the turned frame
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (let i = 0; i < 68; i++) {
      const [x, y] = P(i), u = x * c + y * s, v = -x * s + y * c;
      x1 = Math.min(x1, u); x2 = Math.max(x2, u); y1 = Math.min(y1, v); y2 = Math.max(y2, v);
    }
    const S = this.S, size = FACE_CROP * Math.max(x2 - x1, y2 - y1), k = size / S;
    const cu = (x1 + x2) / 2, cv = (y1 + y2) / 2 - FACE_UP * size;
    const cx = cu * c - cv * s, cy = cu * s + cv * c;
    // crop pixel (u, v) -> frame: the centre plus the turned offset
    const toFrame = (u: number, v: number): [number, number] => {
      const du = (u + 0.5 - S / 2) * k, dv = (v + 0.5 - S / 2) * k;
      return [cx + du * c - dv * s - 0.5, cy + du * s + dv * c - 0.5];
    };
    const { rgb, w, h } = f;
    const px = (x: number, y: number, ch: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : rgb[(y * w + x) * 3 + ch]!);
    for (let v = 0; v < S; v++) {
      for (let u = 0; u < S; u++) {
        const [sx, sy] = toFrame(u, v), x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0, o = (v * S + u) * 3;
        for (let ch = 0; ch < 3; ch++) {
          const top = px(x0, y0, ch) + (px(x0 + 1, y0, ch) - px(x0, y0, ch)) * fx;
          const bot = px(x0, y0 + 1, ch) + (px(x0 + 1, y0 + 1, ch) - px(x0, y0 + 1, ch)) * fx;
          this.x[o + ch] = (top + (bot - top) * fy) / 255;
        }
      }
    }
    const out = await this.mesh.run({ [this.mesh.inputNames[0]!]: new ort.Tensor('float32', this.x, [1, S, S, 3]) });
    const [meshName, presName] = this.mesh.outputNames as [string, string];
    const mesh = out[meshName]!.data as Float32Array, presence = 1 / (1 + Math.exp(-(out[presName]!.data as Float32Array)[0]!));
    // the mesh points are in crop px (pixel corners): to the frame
    this.subset.forEach((j, i) => {
      const [x, y] = toFrame(mesh[j * 3]! - 0.5, mesh[j * 3 + 1]! - 0.5);
      this.pts[i * 2] = x + 0.5;
      this.pts[i * 2 + 1] = y + 0.5;
    });
    const b = await this.shapes.run({ [this.shapes.inputNames[0]!]: new ort.Tensor('float32', this.pts, [1, this.subset.length, 2]) });
    return { shapes: Float32Array.from(b[this.shapes.outputNames[0]!]!.data as Float32Array), presence };
  }
}

/** An S x S RGB byte crop (rows, 3 bytes a pixel) at `at` of `out`: the source of crop pixel (u, v) is (ox + u kx,
 *  oy + v ky), bilinear; the pixels outside the frame are black. */
function sampleU8(f: Frame, ox: number, oy: number, kx: number, ky: number, S: number, out: Uint8Array, at: number) {
  const { rgb, w, h } = f;
  const px = (x: number, y: number, c: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : rgb[(y * w + x) * 3 + c]!);
  for (let v = 0; v < S; v++) {
    const sy = oy + v * ky, y0 = Math.floor(sy), fy = sy - y0;
    for (let u = 0; u < S; u++) {
      const sx = ox + u * kx, x0 = Math.floor(sx), fx = sx - x0, o = at + (v * S + u) * 3;
      for (let c = 0; c < 3; c++) {
        const top = px(x0, y0, c) + (px(x0 + 1, y0, c) - px(x0, y0, c)) * fx;
        const bot = px(x0, y0 + 1, c) + (px(x0 + 1, y0 + 1, c) - px(x0, y0 + 1, c)) * fx;
        out[o + c] = Math.round(top + (bot - top) * fy);
      }
    }
  }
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
    return new PoseModel(await openSession(modelPath(id), device), m.input!, m.scoreScale);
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
