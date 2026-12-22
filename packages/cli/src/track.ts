// pve track: bake a footage asset into a track (@pve/mocap), check it, and draw it next to the figure. pve models:
// the ONNX models of the bake (packages/mocap/models.json).
//
// A track is a header `video/assets/track/<name>.json` and flat channel files `video/assets/<name>.<channel>.<ext>`.
// Each file is a derived asset of the footage in video/library.json: its recipe (the footage and its SHA-256, the
// command, the settings, the models with their licences) lets `pve check` see a stale track.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import type { Asset, AssetUse, Library } from '@pve/core/library';
import { ID_RE } from '@pve/core/library';
import { Mocap, validateTrack, type MocapRig, type TrackChannel, type TrackHeader } from '@pve/engine/figure/mocap';
import { MANNEQUIN_MOCAP } from '@pve/engine/figure/mannequin';
import { TETO_MOCAP } from '@pve/characters/teto/mocap';
import { bake, type Baked } from '@pve/mocap/bake';
import { quantile } from '@pve/mocap/clean';
import { decodeFrames, probeVideo } from '@pve/mocap/decode';
import { Detector, KP3D } from '@pve/mocap/infer';
import { modelEntry, MODELS } from '@pve/mocap/models';
import { gpuProvider, type InferenceDevice } from '@pve/mocap/onnx';
import { J } from '@pve/mocap/record';
import { ASSETS_DIR } from './assets';
import { deadline, FRAME_MS, type PveWindow } from './browser';
import { loadLibrary, saveLibrary } from './library';
import { CliError } from './out';
import type { ProjectRef } from './project';
import { gitState, machine } from './records';

/** The version of the recipe of `pve track`: a change of the bake that changes its output takes a new number. */
export const TRACK_RECIPE = '3';

/** The rigs that a bake retargets to. */
export const MOCAP_RIGS: Record<string, MocapRig<unknown>> = { teto: TETO_MOCAP, mannequin: MANNEQUIN_MOCAP };

export const DETECTOR = 'yolox-tiny-humanart';
export const POSE_MODEL = 'rtmw-l-384x288';
/** The default of `--body`: a body3d model id, or 2d. */
export const BODY_MODEL = 'instanthmr-medium-commercial-fit2';
/** The default of `--face`: a face-landmarks model id, or points. */
export const FACE_MODEL = 'mp-face-landmarks';

export interface TrackOptions {
  name: string;
  from: number;
  to: number;
  person: 'largest' | number;
  offset: number;
  pose: string;
  /** A body3d model (`--body`), or none: the 2D points alone. */
  body3d?: string;
  /** A face-landmarks model (`--face`), or none: the face from the 68 face points. */
  face?: string;
  device: InferenceDevice;
  threshold: number;
  gap: number;
  smooth: number;
  rigs: string[];
  command: string[];
  onProgress?: (p: { frame: number; t: number; fps: number; total: number }) => void;
}

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const bytes = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
const USE_RANK: Record<AssetUse, number> = { 'commercial-ok': 0, unknown: 1, 'non-commercial': 2 };

/** The header file of track `name`, relative to video/assets/. */
export const headerFile = (name: string) => `track/${name}.json`;

/** Bakes footage asset `assetId` into track `name`: writes the channels and the header, and registers them. */
export async function trackBake(ref: ProjectRef, assetId: string, o: TrackOptions): Promise<{ header: TrackHeader; baked: Baked; files: string[] }> {
  if (!ID_RE.test(o.name)) throw new CliError({ rule: 'track', message: `--name ${o.name}: lower-case ASCII letters, digits and single dashes (it is the asset id of the header)` });
  const lib = loadLibrary(ref);
  const src = lib.assets.find((a) => a.id === assetId);
  if (!src) throw new CliError({ rule: 'track', message: `no asset '${assetId}'`, fix: `pve assets list kind:footage -p ${ref.id}` });
  if (src.kind !== 'footage') throw new CliError({ rule: 'track', message: `asset '${assetId}' is ${src.kind}, not footage` });
  for (const r of o.rigs) if (!Object.hasOwn(MOCAP_RIGS, r)) throw new CliError({ rule: 'track', message: `--rigs: no rig '${r}' (rigs: ${Object.keys(MOCAP_RIGS).join(', ')})` });
  const models = [modelEntry(DETECTOR), modelEntry(o.pose)];
  if (o.body3d) models.push(modelEntry(o.body3d), modelEntry(modelEntry(o.body3d).body!));
  if (o.face) models.push(modelEntry(o.face), modelEntry(modelEntry(o.face).blendshapes!));
  const baked = await bake({
    file: path.join(ref.dir, ASSETS_DIR, src.file), from: o.from, to: o.to, person: o.person, detector: DETECTOR, pose: o.pose, device: o.device,
    threshold: o.threshold, gap: o.gap, smooth: o.smooth, memory: 0.5, rigs: o.rigs.map((r) => MOCAP_RIGS[r]!), onProgress: o.onProgress,
    ...(o.body3d ? { body3d: o.body3d } : {}), ...(o.face ? { face: o.face } : {}),
  });
  const n = baked.time.length, dir = path.join(ref.dir, ASSETS_DIR);
  const ch: Record<string, { data: ArrayBufferView; dims: number[]; extra?: Partial<TrackChannel> }> = {
    time: { data: baked.time, dims: [n] },
    kp2d: { data: baked.kp2d, dims: [n, 133, 3], extra: { model: o.pose } },
    ...(baked.kp3d ? { kp3d: { data: baked.kp3d, dims: [n, KP3D, 3], extra: { model: o.body3d! } } } : {}),
    root: { data: baked.root, dims: [n, 3] },
    contact: { data: baked.contact, dims: [n, 2] },
    face: { data: baked.face.rows, dims: [n, baked.face.fields.length], extra: { fields: baked.face.fields } },
  };
  for (const p of baked.poses) ch[`pose.${p.rig}`] = { data: p.rows, dims: [n, p.fields.length], extra: { fields: p.fields, rig: p.rig, ...(Object.keys(p.choices).length ? { choices: p.choices } : {}) } };
  const ext = (k: string) => (k === 'time' ? 'f64' : k === 'contact' ? 'u8' : 'f32');
  const channels: Record<string, TrackChannel> = {};
  const written: { id: string; file: string }[] = [];
  for (const [k, c] of Object.entries(ch)) {
    const file = `${o.name}.${k}.${ext(k)}`, b = bytes(c.data);
    writeFileSync(path.join(dir, file), b);
    channels[k] = { file, dims: c.dims, sha256: sha256(b), ...c.extra };
    written.push({ id: `${o.name}-${k.replace('.', '-')}`, file });
  }
  const srcUse = src.rights?.use ?? 'unknown';
  const use = [srcUse, ...models.map((m) => m.use)].reduce((a, b) => (USE_RANK[b] > USE_RANK[a] ? b : a), 'commercial-ok' as AssetUse);
  const header: TrackHeader = {
    v: 1, kind: 'pve-track',
    source: { asset: src.id, file: src.file, sha256: src.sha256, fps: baked.info.fps, frames: n, size: [baked.info.w, baked.info.h], from: baked.time[0]!, to: baked.time[n - 1]! + 1 / (baked.info.fps || 30) },
    sync: { offset: o.offset, speed: 1, from: 'manual' },
    person: { id: baked.personId, pick: o.person === 'largest' ? 'largest' : 'number' },
    clean: { threshold: o.threshold, gap: o.gap, smooth: o.smooth },
    channels: channels as TrackHeader['channels'],
    models: models.map((m) => ({ id: m.id, sha256: m.fileSha256, licence: m.licence, use: m.use })),
    use,
  };
  const v = validateTrack(header);
  if (!v.header) throw new Error(`pve track made a header that does not pass its own check: ${v.problems.join('; ')}`);
  mkdirSync(path.join(dir, 'track'), { recursive: true });
  writeFileSync(path.join(dir, headerFile(o.name)), JSON.stringify(header, null, 2) + '\n');
  written.unshift({ id: o.name, file: headerFile(o.name) });
  register(ref, lib, src, written, header, o);
  return { header, baked, files: written.map((w) => w.file) };
}

/** Puts the files of a bake into the library as derived assets of the footage (a new bake of the same name replaces
 *  the entries of its files). */
function register(ref: ProjectRef, lib: Library, src: Asset, files: { id: string; file: string }[], h: TrackHeader, o: TrackOptions) {
  const made = new Date().toISOString();
  for (const w of files) {
    const other = lib.assets.find((a) => a.id === w.id && a.file !== w.file);
    if (other) throw new CliError({ rule: 'track', message: `asset id '${w.id}' is taken by ${other.file}`, fix: 'bake with another --name, or pve assets mv' });
    const abs = path.join(ref.dir, ASSETS_DIR, w.file);
    const entry: Asset = {
      id: w.id, kind: 'data', file: w.file, sha256: sha256(readFileSync(abs)), size: statSync(abs).size,
      name: w.file === headerFile(o.name) ? `track ${o.name} of ${src.id}` : undefined, tags: ['track'],
      rights: { use: h.use, source: `pve track of asset ${src.id}`, ...(src.rights?.licence ? { licence: src.rights.licence } : {}), ...(src.rights?.author ? { author: src.rights.author } : {}), ...(src.rights?.private ? { private: true } : {}), ...(src.rights?.people ? { people: true } : {}) },
      derived: {
        from: [src.id], sourceSha: { [src.id]: src.sha256 }, tool: 'pve track', version: TRACK_RECIPE, command: o.command,
        params: { from: o.from, to: Number.isFinite(o.to) ? o.to : null, person: o.person, offset: o.offset, pose: o.pose, body: o.body3d ?? '2d', face: o.face ?? 'points', detector: DETECTOR, device: o.device, threshold: o.threshold, gap: o.gap, smooth: o.smooth, rigs: o.rigs },
        models: h.models, made,
      },
      ...(w.id !== o.name ? { partOf: o.name } : {}),
      added: made.slice(0, 10),
    };
    if (entry.name === undefined) delete entry.name;
    const i = lib.assets.findIndex((a) => a.file === w.file);
    if (i >= 0) lib.assets[i] = { ...entry, added: lib.assets[i]!.added };
    else lib.assets.push(entry);
  }
  saveLibrary(ref, lib);
}

/** The bench record `track.bake.<models>` of a bake (`<pose>` or `<pose>+<body3d>`): the wall ms of a frame (its
 *  decode and the models): the median and the 90th percentile, the first frame (the start of the GPU provider) as
 *  `compileMs`; `wallMedianMs` is the mean of the whole bake with the clean-up. */
export function bakeRecord(ref: ProjectRef, b: Baked, models: string, device: InferenceDevice) {
  const n = b.time.length, { commit, dirty } = gitState();
  return {
    id: `track.bake.${models}`, kind: 'stage', method: 'fence', n, medianMs: quantile(b.frameMs, 0.5), p90Ms: quantile(b.frameMs, 0.9), compileMs: b.frameMs[0]!,
    wallMedianMs: ((b.inferS + b.cleanS) * 1000) / n,
    ts: new Date().toISOString(), commit, dirty, machine: machine(`onnxruntime-node ${device === 'gpu' ? gpuProvider() ?? 'cpu' : 'cpu'}`, '-'),
    project: ref.id, scale: 1, size: [b.info.w, b.info.h], cleanMsPerFrame: (b.cleanS * 1000) / n,
  };
}

/** The header and all channels of track `name`. */
export function readTrack(ref: ProjectRef, name: string): Mocap {
  const f = path.join(ref.dir, ASSETS_DIR, headerFile(name));
  if (!existsSync(f)) throw new CliError({ rule: 'track', message: `no track '${name}': no ${ASSETS_DIR}/${headerFile(name)}`, fix: `pve track <footage-id> --name ${name} -p ${ref.id}` });
  const v = validateTrack(JSON.parse(readFileSync(f, 'utf8')));
  if (!v.header) throw new CliError({ rule: 'track', file: `${ASSETS_DIR}/${headerFile(name)}`, message: v.problems.join('; ') });
  const H = v.header;
  const load = (k: string) => {
    const c = H.channels[k]!, b = readFileSync(path.join(ref.dir, ASSETS_DIR, c.file));
    if (sha256(b) !== c.sha256) throw new CliError({ rule: 'track', message: `${c.file} differs from the SHA-256 in its header`, fix: 'bake the track again' });
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  };
  const pose: Record<string, Float32Array> = {};
  for (const k of Object.keys(H.channels)) if (k.startsWith('pose.')) pose[k.slice(5)] = new Float32Array(load(k));
  return new Mocap(H, {
    time: new Float64Array(load('time')), kp2d: new Float32Array(load('kp2d')), root: new Float32Array(load('root')),
    contact: new Uint8Array(load('contact')), face: new Float32Array(load('face')), pose,
  });
}

// ------------------------------------------------------------------ check

export interface TrackRange { from: number; to: number; frames: number }
export interface TrackReport {
  name: string;
  frames: number;
  seconds: number;
  /** Frames where the body was not seen (most body points under the threshold), as ranges of footage time. */
  gaps: TrackRange[];
  /** Per part, the ranges where its points stay under the threshold for 0.2 s or more. */
  low: Record<string, TrackRange[]>;
  /** Frames where the shoulders swap sides faster than a turn can (a front-back flip of the model). */
  flips: { t: number; from: number; to: number }[];
  /** Share of frames with each foot planted. */
  planted: [number, number];
  /** Body score: the median and the 10th percentile. */
  score: { median: number; p10: number };
}

const PARTS: Record<string, number[]> = {
  head: [J.nose, J.eyeL, J.eyeR, J.earL, J.earR], armR: [J.shR, J.elR, J.wrR], armL: [J.shL, J.elL, J.wrL],
  legR: [J.hipR, J.knR, J.anR], legL: [J.hipL, J.knL, J.anL], feet: [17, 18, 19, 20, 21, 22],
  face: Array.from({ length: 68 }, (_, i) => 23 + i), handR: Array.from({ length: 21 }, (_, i) => 112 + i), handL: Array.from({ length: 21 }, (_, i) => 91 + i),
};

/** The ranges of frames where `bad(i)` holds for at least `min` seconds. */
function ranges(time: Float64Array, bad: (i: number) => boolean, min: number): TrackRange[] {
  const out: TrackRange[] = [];
  let a = -1;
  for (let i = 0; i <= time.length; i++) {
    if (i < time.length && bad(i)) { if (a < 0) a = i; continue; }
    if (a >= 0) {
      const to = i < time.length ? time[i]! : time[i - 1]!;
      if (to - time[a]! >= min - 1e-9) out.push({ from: time[a]!, to, frames: i - a });
      a = -1;
    }
  }
  return out;
}

/** The gaps, the low-score ranges, the flips and the contacts of a track. */
export function trackCheck(trk: Mocap, name: string): TrackReport {
  const T = trk.data.time, kp = trk.data.kp2d!, n = trk.n, thr = trk.header.clean.threshold;
  const S = (i: number, j: number) => kp[(i * 133 + j) * 3 + 2]!;
  const partScore = (i: number, js: number[]) => js.reduce((s, j) => s + S(i, j), 0) / js.length;
  const body = Array.from({ length: n }, (_, i) => partScore(i, Array.from({ length: 17 }, (_, j) => j)));
  const low: Record<string, TrackRange[]> = {};
  for (const [k, js] of Object.entries(PARTS)) {
    const r = ranges(T, (i) => partScore(i, js) < thr, 0.2);
    if (r.length) low[k] = r;
  }
  // a flip: the sign of the shoulder line changes and changes back within 0.25 s, while the shoulders look wide
  // (a real turn narrows them first)
  const X = (i: number, j: number) => kp[(i * 133 + j) * 3]!;
  const w = Array.from({ length: n }, (_, i) => X(i, J.shL) - X(i, J.shR));
  const size = trk.data.root!;
  const flips: TrackReport['flips'] = [];
  for (let i = 1; i < n; i++) {
    if (Math.sign(w[i]!) === Math.sign(w[i - 1]!)) continue;
    const wide = Math.abs(w[i]!) / size[i * 3 + 2]! > 0.06 && Math.abs(w[i - 1]!) / size[(i - 1) * 3 + 2]! > 0.06;
    let back = false;
    for (let k = i + 1; k < n && T[k]! - T[i]! <= 0.25; k++) if (Math.sign(w[k]!) === Math.sign(w[i - 1]!)) { back = true; break; }
    if (wide || back) flips.push({ t: T[i]!, from: Math.sign(w[i - 1]!), to: Math.sign(w[i]!) });
  }
  const c = trk.data.contact!;
  let pr = 0, pl = 0;
  for (let i = 0; i < n; i++) { pr += c[i * 2]!; pl += c[i * 2 + 1]!; }
  return {
    name, frames: n, seconds: T[n - 1]! - T[0]!, gaps: ranges(T, (i) => body[i]! < thr, 0), low, flips,
    planted: [pr / n, pl / n], score: { median: quantile(body, 0.5), p10: quantile(body, 0.1) },
  };
}

// ------------------------------------------------------------------ sheet

/** The people of a footage frame, as `pve track --person` counts them: the boxes left to right (number 1 first). */
export interface TrackPeople {
  /** The footage second of the frame (the first frame at or after the asked time). */
  t: number;
  /** The frame size in px. */
  size: [number, number];
  /** x1, y1, x2, y2 (frame px) and the score of each person, left to right. */
  boxes: [number, number, number, number, number][];
  /** The frame as a PNG `h` px high, base64. */
  png: string;
  /** What a bake of this footage can choose (for a dialog): the body and face models with their use, the rigs and
   *  the defaults. */
  choices: { body: { id: string; use: string }[]; face: { id: string; use: string }[]; rigs: string[]; defaults: { body: string; face: string } };
}

/** The choices of a bake (`TrackPeople.choices`): `2d` and `points` are the bake without the extra models. */
export function trackChoices(): TrackPeople['choices'] {
  const of = (role: string) => MODELS.filter((m) => m.role === role).map((m) => ({ id: m.id, use: m.use }));
  return { body: [{ id: '2d', use: 'commercial-ok' }, ...of('body3d')], face: [{ id: 'points', use: 'commercial-ok' }, ...of('face-landmarks')], rigs: Object.keys(MOCAP_RIGS), defaults: { body: BODY_MODEL, face: FACE_MODEL } };
}

/** The people that the detector finds in the frame of footage asset `assetId` at footage second `at`. */
export async function trackPeople(ref: ProjectRef, assetId: string, at: number, h = 360): Promise<TrackPeople> {
  const src = loadLibrary(ref).assets.find((a) => a.id === assetId);
  if (!src || src.kind !== 'footage') throw new CliError({ rule: 'track', message: `no footage asset '${assetId}'`, fix: `pve assets list kind:footage -p ${ref.id}` });
  const file = path.join(ref.dir, ASSETS_DIR, src.file), info = probeVideo(file);
  const det = await Detector.open(DETECTOR, gpuProvider() ? 'gpu' : 'cpu');
  for await (const f of decodeFrames(file, info, at, at + 2)) {
    const boxes = (await det.detect(f)).sort((a, b) => a[0] + a[2] - b[0] - b[2]);
    return { t: f.t, size: [f.w, f.h], boxes, png: footagePng(file, f.t, h).toString('base64'), choices: trackChoices() };
  }
  throw new CliError({ rule: 'track', message: `${src.file}: no frame at ${at} s` });
}

/** One footage frame (PNG, `h` px high) at footage time ft: the frame shown at that time. */
export function footagePng(file: string, ft: number, h: number): Buffer {
  const r = Bun.spawnSync(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, ft)), '-i', file, '-frames:v', '1', '-vf', `scale=-2:${h}`, '-f', 'image2pipe', '-vcodec', 'png', '-']);
  if (r.exitCode !== 0 || !r.stdout.length) throw new Error(`ffmpeg: no frame at ${ft} s of ${file}: ${r.stderr.toString().trim()}`);
  return Buffer.from(r.stdout);
}

/** The bones the sheet draws between points. */
const LINKS: [number, number][] = [
  [J.shL, J.shR], [J.hipL, J.hipR], [J.shL, J.hipL], [J.shR, J.hipR], [J.shL, J.elL], [J.elL, J.wrL], [J.shR, J.elR], [J.elR, J.wrR],
  [J.hipL, J.knL], [J.knL, J.anL], [J.hipR, J.knR], [J.knR, J.anR], [J.anL, J.heelL], [J.anL, J.toeL], [J.anR, J.heelR], [J.anR, J.toeR],
  [J.nose, J.eyeL], [J.nose, J.eyeR], [J.eyeL, J.earL], [J.eyeR, J.earR],
];

export interface SheetItem { t: number; label: string; png: string; points: number[]; w: number; h: number }

type SheetWindow = PveWindow & { __trackSheet?: HTMLCanvasElement };

/**
 * One contact sheet: per song time a tile of the footage frame with the tracked points (right side blue, left red,
 * the face and hands as dots) next to the frame of the video at that time. `crop` ([x, y, w, h] in 1920x1080 px):
 * the part of the video frame to show (the figure).
 */
export async function trackSheet(page: Page, items: SheetItem[], cols: number, out: string, o: { samples: unknown; shutter: number; fps: number }, crop: [number, number, number, number], threshold: number) {
  const H = 480, pad = 4, lab = 20, fw = Math.max(...items.map((it) => Math.round((it.w * H) / it.h)));
  const vw = Math.round((crop[2] * H) / crop[3]), tw = fw + vw, rows = Math.ceil(items.length / cols);
  await page.evaluate(({ w, h }) => {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const c = cv.getContext('2d')!;
    c.fillStyle = '#222'; c.fillRect(0, 0, w, h);
    (window as unknown as SheetWindow).__trackSheet = cv;
  }, { w: cols * (tw + pad) + pad, h: rows * (H + lab + pad) + pad });
  for (const [i, it] of items.entries()) {
    const x = pad + (i % cols) * (tw + pad), y = pad + Math.floor(i / cols) * (H + lab + pad);
    await deadline(page.evaluate(async ({ it, x, y, H, fw, vw, lab, crop, links, thr, samples, shutter, fps }) => {
      const w = window as unknown as SheetWindow, c = w.__trackSheet!.getContext('2d')!;
      const img = new Image();
      img.src = `data:image/png;base64,${it.png}`;
      await img.decode();
      const k = H / it.h, iw = it.w * k, ox = x + (fw - iw) / 2, oy = y + lab;
      c.drawImage(img, ox, oy, iw, H);
      const P = (j: number) => [ox + it.points[j * 3]! * k, oy + it.points[j * 3 + 1]! * k, it.points[j * 3 + 2]!] as const;
      c.lineWidth = 2;
      for (const [a, b] of links) {
        const p = P(a), q = P(b);
        if (p[2] < thr || q[2] < thr) continue;
        // the performer's right (odd COCO numbers are left)
        const right = (a % 2 === 0 && a > 4) || (b % 2 === 0 && b > 4);
        c.strokeStyle = right ? '#3af' : '#f54';
        c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]); c.stroke();
      }
      for (let j = 23; j < 133; j++) {
        const p = P(j);
        if (p[2] < thr) continue;
        c.fillStyle = j < 91 ? '#ff0' : '#0f8';
        c.fillRect(p[0] - 1, p[1] - 1, 2, 2);
      }
      const pv = w.__pve!;
      pv.still(it.t, samples as never, shutter, fps);
      const frame = document.getElementById('c') as HTMLCanvasElement, s = frame.width / 1920;
      c.drawImage(frame, crop[0] * s, crop[1] * s, crop[2] * s, crop[3] * s, x + fw, y + lab, vw, H);
      c.fillStyle = '#ddd'; c.font = '13px monospace'; c.fillText(it.label, x + 2, y + 14);
    }, { it, x, y, H, fw, vw, lab, crop, links: LINKS, thr: threshold, samples: o.samples, shutter: o.shutter, fps: o.fps }), FRAME_MS, `the track sheet tile at ${it.t} s`);
  }
  const dataUrl: string = await page.evaluate(() => { const w = window as unknown as SheetWindow; const u = w.__trackSheet!.toDataURL('image/png'); delete w.__trackSheet; return u; });
  mkdirSync(path.dirname(out), { recursive: true });
  await Bun.write(out, Buffer.from(dataUrl.split(',')[1]!, 'base64'));
}
