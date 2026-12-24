// Motion capture tracks (`pve track`): a scene plays a baked track of a performer's motion on a figure. The bake reads
// footage, finds the 2D whole-body points of one person and retargets them to each rig. A scene only reads the baked
// numbers: `loadMocap(ctx, id)` loads the track, `pose(rig, u)` samples the pose of rig `rig` at song time u. So a frame
// stays a pure function of its time.
//
// Track files: the header `video/assets/track/<name>.json` (an asset of kind data) and its channels, flat binaries in
// video/assets/ (little-endian, row-major): `<name>.time.f64` (footage seconds of each frame), `<name>.kp2d.f32` (133
// COCO-WholeBody points: x, y in source px, score), `<name>.root.f32` (x, y in performer heights from the first frame,
// y down; the size of the performer in px), `<name>.contact.u8` (right, left foot planted), `<name>.face.f32` (face
// fields, `MOCAP_FACE`, and `MOCAP_GAZE` when the face model gives gaze) and `<name>.pose.<rig>.f32` (the fields of a rig). The header holds the SHA-256 of each
// channel file, so the code version of a scene that names the header asset changes when the bake changes.
//
// The retarget (`retarget2d`) is the same for every figure body: a rig module gives its body, its height and the
// fields it keeps (Teto in `@pve/characters/teto/mocap`, the mannequin in `figure/mannequin`).
import type { MouthShape, V3 } from '../puppet';
import type { SceneCtx } from '../scene';
import { smooth } from '../util';
import type { Body, FigurePose } from './body';

export const TRACK_KIND = 'pve-track';

/** The face fields of the `face` channel, in its order. Eye openness 0..1, brow lift and tilt -1..1, the mouth as
 *  `MouthShape` (open, round 0..1; wide, smile -1..1), and the face score 0..1 (how sure the points are). */
export const MOCAP_FACE = ['eyeOpenL', 'eyeOpenR', 'browLift', 'browTilt', 'open', 'wide', 'round', 'smile', 'score'] as const;
export type MocapFaceField = (typeof MOCAP_FACE)[number];
/** The gaze: two more columns after `MOCAP_FACE`, only in a track whose face model gives gaze. -1..1 each, 0 the
 *  performer's usual gaze in the clip, as `FaceParams.look` (x toward the performer's left, y down). */
export const MOCAP_GAZE = ['lookX', 'lookY'] as const;
export type MocapFace = Record<MocapFaceField, number> & Partial<Record<(typeof MOCAP_GAZE)[number], number>>;

/** One channel of a track: a flat binary file in video/assets/ and its shape. */
export interface TrackChannel {
  /** File name in video/assets/ (no folder). */
  file: string;
  /** Shape, frames first. */
  dims: number[];
  sha256: string;
  /** The model that made it (kp2d). */
  model?: string;
  /** The names of the columns (face, pose). */
  fields?: string[];
  /** Pose channels: the rig. */
  rig?: string;
  /** Pose channels: the named choices of a field, stored as the index of the name. */
  choices?: Record<string, string[]>;
}

/** The header of a track: `video/assets/track/<name>.json`. */
export interface TrackHeader {
  v: 1;
  kind: typeof TRACK_KIND;
  /** The footage: its asset, file, SHA-256 at bake time, rate, frame count of the range and size; `from` and `to` are
   *  the footage seconds of the range that was tracked. */
  source: { asset: string; file: string; sha256: string; fps: number; frames: number; size: [number, number]; from: number; to: number };
  /** Song time `offset` shows the first tracked frame; the footage plays `speed` seconds per song second. */
  sync: { offset: number; speed: number; from: 'manual' };
  /** The followed person: its number in the first frame with people (left to right, from 1), and how it was picked. */
  person: { id: number; pick: 'largest' | 'number' };
  /** The clean-up: points under `threshold` are missing; gaps up to `gap` s are filled, longer ones hold; `smooth` is
   *  the sigma (s) of the two-sided smoothing. */
  clean: { threshold: number; gap: number; smooth: number };
  channels: { time: TrackChannel } & Record<string, TrackChannel>;
  /** `use`: what the licence allows (`packages/mocap/models.json`). */
  models: { id: string; sha256: string; licence: string; use: 'commercial-ok' | 'non-commercial' }[];
  /** The most restrictive licence of the footage and the models. */
  use: 'commercial-ok' | 'non-commercial' | 'unknown';
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const SHA = /^[0-9a-f]{64}$/;
const FLAT = /^[^/\\]+$/;
const EXT: Record<string, string> = { time: '.f64', contact: '.u8' };

/** Checks the shape of a parsed track header. The header is usable when no problem is returned. */
export function validateTrack(doc: unknown): { header?: TrackHeader; problems: string[] } {
  const out: string[] = [];
  if (!isRecord(doc)) return { problems: ['the header is not a JSON object'] };
  if (doc.v !== 1) out.push('v: must be 1');
  if (doc.kind !== TRACK_KIND) out.push(`kind: must be '${TRACK_KIND}'`);
  const src = doc.source;
  if (!isRecord(src)) out.push('source: missing');
  else {
    for (const k of ['asset', 'file'] as const) if (typeof src[k] !== 'string' || !src[k]) out.push(`source.${k}: a string`);
    if (typeof src.sha256 !== 'string' || !SHA.test(src.sha256)) out.push('source.sha256: 64 hex digits');
    for (const k of ['fps', 'frames', 'from', 'to'] as const) if (typeof src[k] !== 'number' || !Number.isFinite(src[k])) out.push(`source.${k}: a number`);
    if (!Array.isArray(src.size) || src.size.length !== 2 || !src.size.every((v) => Number.isInteger(v) && (v as number) > 0)) out.push('source.size: [width, height]');
    if (typeof src.from === 'number' && typeof src.to === 'number' && !(src.to > src.from)) out.push('source.to: after source.from');
  }
  const sync = doc.sync;
  if (!isRecord(sync)) out.push('sync: missing');
  else {
    if (typeof sync.offset !== 'number' || !Number.isFinite(sync.offset)) out.push('sync.offset: a number (s)');
    if (typeof sync.speed !== 'number' || !(sync.speed > 0)) out.push('sync.speed: a number over 0');
    if (sync.from !== 'manual') out.push("sync.from: 'manual'");
  }
  const person = doc.person;
  if (!isRecord(person) || !Number.isInteger(person.id) || (person.pick !== 'largest' && person.pick !== 'number')) out.push("person: { id, pick: 'largest' | 'number' }");
  const clean = doc.clean;
  if (!isRecord(clean) || !['threshold', 'gap', 'smooth'].every((k) => typeof clean[k] === 'number' && (clean[k] as number) >= 0)) out.push('clean: { threshold, gap, smooth } (numbers, 0 or more)');
  const ch = doc.channels;
  if (!isRecord(ch)) out.push('channels: missing');
  else if (!isRecord(ch.time)) out.push('channels.time: missing');
  else {
    const n = Array.isArray(ch.time.dims) ? ch.time.dims[0] : undefined;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) out.push('channels.time.dims: [frames]');
    for (const [name, c] of Object.entries(ch)) {
      if (!isRecord(c)) { out.push(`channels.${name}: an object`); continue; }
      const ext = EXT[name] ?? '.f32';
      if (typeof c.file !== 'string' || !FLAT.test(c.file) || !c.file.endsWith(ext)) out.push(`channels.${name}.file: a file name in video/assets/ that ends with ${ext}`);
      if (typeof c.sha256 !== 'string' || !SHA.test(c.sha256)) out.push(`channels.${name}.sha256: 64 hex digits`);
      if (!Array.isArray(c.dims) || !c.dims.length || !c.dims.every((d) => Number.isInteger(d) && (d as number) > 0)) { out.push(`channels.${name}.dims: whole numbers over 0`); continue; }
      if (typeof n === 'number' && c.dims[0] !== n) out.push(`channels.${name}.dims: ${c.dims[0]} frames, time has ${n}`);
      if (c.fields !== undefined) {
        if (!Array.isArray(c.fields) || !c.fields.every((f) => typeof f === 'string')) out.push(`channels.${name}.fields: names`);
        else if (c.dims[1] !== c.fields.length) out.push(`channels.${name}.fields: ${c.fields.length} names for ${c.dims[1]} columns`);
      }
      if (name.startsWith('pose.')) {
        if (c.rig !== name.slice(5)) out.push(`channels.${name}.rig: '${name.slice(5)}'`);
        if (!Array.isArray(c.fields)) out.push(`channels.${name}.fields: missing`);
        if (c.choices !== undefined) {
          if (!isRecord(c.choices)) out.push(`channels.${name}.choices: an object`);
          else for (const [f, names] of Object.entries(c.choices)) {
            if (!Array.isArray(c.fields) || !c.fields.includes(f)) out.push(`channels.${name}.choices.${f}: not a field`);
            if (!Array.isArray(names) || !names.length || !names.every((s) => typeof s === 'string')) out.push(`channels.${name}.choices.${f}: names`);
          }
        }
      }
    }
    const want: Record<string, number> = { kp2d: 3, root: 2, contact: 2, face: 2 };
    for (const [name, d] of Object.entries(want)) {
      const c = ch[name];
      if (isRecord(c) && Array.isArray(c.dims) && c.dims.length !== d) out.push(`channels.${name}.dims: ${d} numbers`);
    }
    if (isRecord(ch.face) && Array.isArray(ch.face.fields) && ch.face.fields.join() !== MOCAP_FACE.join() && ch.face.fields.join() !== [...MOCAP_FACE, ...MOCAP_GAZE].join()) out.push(`channels.face.fields: ${MOCAP_FACE.join(', ')}, and none or both of ${MOCAP_GAZE.join(', ')}`);
  }
  if (!Array.isArray(doc.models) || !doc.models.every((m) => isRecord(m) && typeof m.id === 'string' && typeof m.sha256 === 'string' && SHA.test(m.sha256) && typeof m.licence === 'string' && (m.use === 'commercial-ok' || m.use === 'non-commercial'))) out.push("models: [{ id, sha256, licence, use: 'commercial-ok' | 'non-commercial' }]");
  if (doc.use !== 'commercial-ok' && doc.use !== 'non-commercial' && doc.use !== 'unknown') out.push('use: commercial-ok, non-commercial or unknown');
  return out.length ? { problems: out } : { header: doc as unknown as TrackHeader, problems: [] };
}

// ------------------------------------------------------------------ pose fields

/** A column of a pose channel: a path into the pose (`yaw`, `footR.1`, `mouthShape.open`). `wrap`: an angle whose
 *  samples are unwrapped by this period before they are stored (2 pi for rad, 4 for turns), so a sample between two
 *  frames never spins the long way. `choices`: a named field, stored as the index of its name; it switches at the half
 *  between two frames. `gaze`: a field that a bake writes only when its face model gives gaze, so a scene keeps the
 *  gaze of its own base pose with the other tracks. */
export interface MocapField { path: string; wrap?: number; choices?: readonly string[]; gaze?: true }

/** The channels of a bake that the foot planting reads: footage seconds, contacts (right, left per frame) and the
 *  root (x, y in performer heights, size; 3 per frame). */
export interface TrackContacts { time: ArrayLike<number>; contact: ArrayLike<number>; root: ArrayLike<number> }

/** A figure that a track can drive: its rig name, its fields and the pose of one frame of the record. `plant`: the
 *  poses of the whole clip with the planted feet held still (`plantTrack`), before they are stored. */
export interface MocapRig<P> {
  rig: string;
  fields: readonly MocapField[];
  pose(rec: MocapRecord): P;
  plant?(poses: P[], c: TrackContacts): P[];
  /** The pose that a long gap fades to (`fadeGaps`); none: every field 0 (the rig's rest). */
  base?: P;
}

const getPath = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((v, k) => (v == null ? undefined : (v as Record<string, unknown>)[k]), o);

const POLLUTION_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function setPath(o: Record<string, unknown>, path: string, v: unknown) {
  const ks = path.split('.');
  if (ks.some((k) => POLLUTION_KEYS.has(k))) return;
  let cur: Record<string, unknown> = o;
  for (let i = 0; i < ks.length - 1; i++) {
    const k = ks[i]!;
    cur[k] ??= /^\d+$/.test(ks[i + 1]!) ? [] : {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[ks[ks.length - 1]!] = v;
}

/** The row of a pose: one number per field (a choice as the index of its name). A field the pose leaves out is 0, or
 *  the first choice. */
export function encodePose(p: unknown, fields: readonly MocapField[]): number[] {
  return fields.map((f) => {
    const v = getPath(p, f.path);
    if (f.choices) return Math.max(0, f.choices.indexOf(v as string));
    return typeof v === 'number' ? v : typeof v === 'boolean' ? +v : 0;
  });
}

/** Rows of poses with the angle fields unwrapped over time (`MocapField.wrap`). */
export function unwrapRows(rows: number[][], fields: readonly MocapField[]): number[][] {
  fields.forEach((f, j) => {
    if (!f.wrap) return;
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1]![j]!;
      rows[i]![j] = rows[i]![j]! - Math.round((rows[i]![j]! - prev) / f.wrap) * f.wrap;
    }
  });
  return rows;
}

/** How a long gap of a track fades: the pose holds `hold` s into the gap, then goes to the base pose over `fade` s
 *  (and back again before the person is seen again). */
export interface GapFade { hold: number; fade: number }
export const GAP_FADE: GapFade = { hold: 0.25, fade: 0.5 };

/**
 * Rows of poses (after `unwrapRows`) with the frames where the person is lost (`lost[i]` 1) faded toward the row
 * `base`: the weight of the base is `smooth((d - hold) / fade)`, d the seconds to the nearest seen frame (a gap at
 * the start or the end of the clip has one side only). An angle field goes to the base angle nearest its value (by its
 * wrap), so it never spins; a choice switches at the half. Returns the rows, changed in place.
 */
export function fadeGaps(rows: number[][], fields: readonly MocapField[], base: readonly number[], time: ArrayLike<number>, lost: ArrayLike<number>, o: GapFade = GAP_FADE): number[][] {
  const n = rows.length;
  // seconds to the last seen frame before each frame, and to the next one after it
  const before = new Float64Array(n).fill(Infinity), after = new Float64Array(n).fill(Infinity);
  for (let i = 0, last = -1; i < n; i++) {
    if (!lost[i]) last = i;
    else if (last >= 0) before[i] = time[i]! - time[last]!;
  }
  for (let i = n - 1, next = -1; i >= 0; i--) {
    if (!lost[i]) next = i;
    else if (next >= 0) after[i] = time[next]! - time[i]!;
  }
  for (let i = 0; i < n; i++) {
    if (!lost[i]) continue;
    const d = Math.min(before[i]!, after[i]!);
    if (!Number.isFinite(d)) continue;
    const k = smooth(Math.max(0, Math.min(1, (d - o.hold) / o.fade)));
    if (k <= 0) continue;
    const r = rows[i]!;
    fields.forEach((f, j) => {
      const b = f.wrap ? base[j]! + Math.round((r[j]! - base[j]!) / f.wrap) * f.wrap : base[j]!;
      r[j] = f.choices ? (k < 0.5 ? r[j]! : b) : r[j]! + (b - r[j]!) * k;
    });
  }
  return rows;
}

// ------------------------------------------------------------------ the sampler

/** The loaded channels of a track. */
export interface MocapData {
  time: Float64Array;
  root?: Float32Array;
  contact?: Uint8Array;
  face?: Float32Array;
  kp2d?: Float32Array;
  /** Rig name -> its pose rows. */
  pose: Record<string, Float32Array>;
}

/** How a sample reads the track. `hold`: sample on a grid of this many frames a second (animation on twos: 24 with a
 *  30 fps footage, as `hold(t, 24)` of a scene). */
export interface MocapSample { hold?: number }

/** Two frames and the weight of the second, for a footage time. */
export interface FramePair { i: number; j: number; w: number }

/** A baked track: samples of its channels at song time. */
export class Mocap {
  readonly n: number;
  constructor(readonly header: TrackHeader, readonly data: MocapData) {
    this.n = data.time.length;
  }

  /** The footage time (s) that song time u shows (`sync`), with `hold` applied to u. */
  footageTime(u: number, o: MocapSample = {}): number {
    const s = this.header.sync, uh = o.hold ? Math.floor(u * o.hold + 1e-6) / o.hold : u;
    return this.data.time[0]! + (uh - s.offset) * s.speed;
  }

  /** The two frames around footage time ft and the weight of the second. Before the first frame or after the last the
   *  end frame holds. */
  frameAt(ft: number): FramePair {
    const T = this.data.time, n = this.n;
    if (ft <= T[0]!) return { i: 0, j: 0, w: 0 };
    if (ft >= T[n - 1]!) return { i: n - 1, j: n - 1, w: 0 };
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (T[mid]! <= ft) lo = mid;
      else hi = mid;
    }
    return { i: lo, j: hi, w: (ft - T[lo]!) / (T[hi]! - T[lo]!) };
  }

  /** The song time span the track covers: [start, end). */
  span(): [number, number] {
    const s = this.header.sync, T = this.data.time;
    return [s.offset, s.offset + (T[this.n - 1]! - T[0]!) / s.speed];
  }

  private row(buf: Float32Array, width: number, f: FramePair, out: Float32Array) {
    const a = f.i * width, b = f.j * width;
    for (let k = 0; k < width; k++) out[k] = buf[a + k]! + (buf[b + k]! - buf[a + k]!) * f.w;
  }

  /** The pose of rig `rig` at song time u: numbers interpolate linearly, a choice switches at the half. */
  pose<P = Record<string, unknown>>(rig: string, u: number, o: MocapSample = {}): P {
    const ch = this.header.channels[`pose.${rig}`], buf = this.data.pose[rig];
    if (!ch || !buf) throw new Error(`mocap: the track has no loaded pose for rig '${rig}' (loadMocap with rigs [${JSON.stringify(rig)}])`);
    const fields = ch.fields!, f = this.frameAt(this.footageTime(u, o)), w = fields.length;
    const out: Record<string, unknown> = {};
    for (let k = 0; k < w; k++) {
      const name = fields[k]!, a = buf[f.i * w + k]!, b = buf[f.j * w + k]!;
      const names = ch.choices?.[name];
      setPath(out, name, names ? names[Math.round(f.w < 0.5 ? a : b)] : a + (b - a) * f.w);
    }
    return out as P;
  }

  /** Where the performer is at song time u: x and y in performer heights from the first frame (y down), and the size
   *  of the performer in source px. */
  root(u: number, o: MocapSample = {}): [number, number, number] {
    const r = this.data.root;
    if (!r) throw new Error('mocap: the track has no root channel loaded');
    const out = new Float32Array(3);
    this.row(r, 3, this.frameAt(this.footageTime(u, o)), out);
    return [out[0]!, out[1]!, out[2]!];
  }

  /** The face fields at song time u (`MOCAP_FACE`, and `MOCAP_GAZE` when the track has them). */
  face(u: number, o: MocapSample = {}): MocapFace {
    const r = this.data.face;
    if (!r) throw new Error('mocap: the track has no face channel loaded');
    const fields = this.header.channels.face?.fields ?? MOCAP_FACE, out = new Float32Array(fields.length);
    this.row(r, fields.length, this.frameAt(this.footageTime(u, o)), out);
    return Object.fromEntries(fields.map((k, i) => [k, out[i]!])) as MocapFace;
  }

  /** Which feet are planted at song time u: [right, left], from the nearer frame. */
  contact(u: number, o: MocapSample = {}): [boolean, boolean] {
    const r = this.data.contact;
    if (!r) throw new Error('mocap: the track has no contact channel loaded');
    const f = this.frameAt(this.footageTime(u, o)), i = f.w < 0.5 ? f.i : f.j;
    return [r[i * 2] === 1, r[i * 2 + 1] === 1];
  }

  /** The 133 whole-body points (x, y source px, score) at footage time ft, interpolated; `out` is filled. */
  points(ft: number, out = new Float32Array(133 * 3)): Float32Array {
    const r = this.data.kp2d;
    if (!r) throw new Error('mocap: the track has no kp2d channel loaded');
    this.row(r, 133 * 3, this.frameAt(ft), out);
    return out;
  }
}

/** The channels of a header that `loadMocap` loads: time, root, contact, face, and the pose of each rig in `rigs`. */
const LOADED = ['time', 'root', 'contact', 'face'];

/**
 * Loads the track whose header is asset `id` (write the id as a string literal in the scene), with the poses of the
 * rigs `rigs`. The channel files sit next to the header's folder in video/assets/. The studio keeps the loaded
 * numbers in its memo: the header holds the SHA-256 of each channel, so a new bake is a new version of the scene.
 */
export async function loadMocap(ctx: Pick<SceneCtx, 'asset' | 'assetInfo' | 'memo'>, id: string, rigs: readonly string[]): Promise<Mocap> {
  const url = ctx.asset(id), path = ctx.assetInfo(id).path;
  const enc = path.split('/').map(encodeURIComponent).join('/');
  if (!url.endsWith(enc)) throw new Error(`mocap: the URL of asset '${id}' does not end with its path ${path}`);
  const base = url.slice(0, url.length - enc.length);
  const get = async (u: string) => {
    const r = await fetch(u);
    if (!r.ok) throw new Error(`mocap: ${u}: HTTP ${r.status}`);
    return r;
  };
  const header = await (await get(url)).json();
  const v = validateTrack(header);
  if (!v.header) throw new Error(`mocap: track '${id}': ${v.problems.join('; ')}`);
  const H = v.header;
  for (const r of rigs) if (!H.channels[`pose.${r}`]) throw new Error(`mocap: track '${id}' has no pose for rig '${r}' (it has ${Object.keys(H.channels).filter((k) => k.startsWith('pose.')).map((k) => k.slice(5)).join(', ') || 'none'})`);
  const names = [...LOADED.filter((k) => H.channels[k]), ...rigs.map((r) => `pose.${r}`)];
  const bufs = await ctx.memo(`mocap:${id}:${rigs.join(',')}`, async () => {
    const out: Record<string, ArrayBuffer> = {};
    for (const k of names) out[k] = await (await get(base + encodeURIComponent(H.channels[k]!.file))).arrayBuffer();
    return out;
  });
  const pose: Record<string, Float32Array> = {};
  for (const r of rigs) pose[r] = new Float32Array(bufs[`pose.${r}`]!);
  return new Mocap(H, {
    time: new Float64Array(bufs.time!),
    ...(bufs.root ? { root: new Float32Array(bufs.root) } : {}),
    ...(bufs.contact ? { contact: new Uint8Array(bufs.contact) } : {}),
    ...(bufs.face ? { face: new Float32Array(bufs.face) } : {}),
    pose,
  });
}

/**
 * The mouth of a frame: the lip-sync mouth `lip` (from `lipSync`: the syllables of the lyrics) mixed with the tracked
 * mouth. The viseme stays the lip-sync one while a syllable is sung; `open`, `wide`, `round` and `smile` are tracked x
 * w + lip-sync x (1 - w). Use w = face score x a clip setting. With no sung syllable (`lip.viseme` closed) the tracked
 * mouth is used alone.
 */
export function blendMouth(lip: MouthShape, face: MocapFace, w: number): MouthShape {
  if (lip.viseme === 'closed') return { ...lip, open: face.open, wide: face.wide, round: face.round, smile: face.smile };
  const k = Math.max(0, Math.min(1, w));
  const mix = (a: number, b: number) => a * k + b * (1 - k);
  return { ...lip, open: mix(face.open, lip.open), wide: mix(face.wide, lip.wide), round: mix(face.round, lip.round), smile: mix(face.smile, lip.smile) };
}

// ------------------------------------------------------------------ the 2D retarget

/** A bone seen in the picture: its direction (x right, y down; unit) and how long it looks against its own longest
 *  length in the clip (1: across the picture, less: it points toward or away from the camera). */
export type Bone2D = [number, number, number];

/** The bones of the record. */
export type MocapBone = 'torso' | 'upperR' | 'foreR' | 'upperL' | 'foreL' | 'thighR' | 'shinR' | 'thighL' | 'shinL';

/**
 * One frame of a performer as the picture shows it, for any rig. The bake makes it from the 2D points
 * (`@pve/mocap/record`). Turns in turn units (`FigurePose.yaw`), angles in rad.
 */
export interface MocapRecord {
  /** Null: the bone was not seen (the rig keeps its own). */
  bones: Record<MocapBone, Bone2D | null>;
  /** The turn of the hips, and of the shoulders against the hips. */
  yaw: number;
  twist: number;
  hipTilt: number;
  /** Head tilt (rad, + toward the left shoulder), turn against the chest (turn units), nod (rad, + down). */
  head: number;
  headYaw: number;
  headPitch: number;
  /** How far the lowest foot is over the floor (performer heights). */
  lift: number;
  /** Finger curl of each hand, 0 open .. 1 fist; null when the hand was not seen. */
  curlR: number | null;
  curlL: number | null;
  face: MocapFace;
  /** A 3D body (`pve track --body`): the direction of each bone (unit; x right, y down, z toward the camera). It
   *  replaces the guess of `Bone2D` between toward and away from the camera. */
  dir3?: Partial<Record<MocapBone, V3>>;
  /** A 3D body: the turn of each foot, heel to toe (turn units, as `yaw`). */
  footTurnR?: number;
  footTurnL?: number;
  /** A 3D body: the pitch of each foot, heel to toe against its usual pitch in the clip (rad, + toes down). */
  footPitchR?: number;
  footPitchL?: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addk = (a: V3, b: V3, k: number): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The two 3D directions of a bone seen in the picture: toward the camera (+z) and away from it. */
function both(b: Bone2D): [V3, V3] {
  const r = Math.min(1, b[2]), z = Math.sqrt(Math.max(0, 1 - r * r));
  return [[b[0] * r, b[1] * r, z], [b[0] * r, b[1] * r, -z]];
}

/** Of the two directions of a bone, the one whose `score` in the given frame is larger; the 3D direction when the
 *  record has one. */
function pick(b: Bone2D, score: (d: V3) => number, d3?: V3): V3 {
  if (d3) return d3;
  const [a, c] = both(b);
  return score(a) >= score(c) ? a : c;
}

/** How far a foot may turn against the hips (turn units). */
const FOOT_TURN = 0.6;
/** How far a foot may pitch (rad): toes up, toes down. */
const FOOT_PITCH = [0.6, 1.0] as const;

/**
 * The body fields of a pose from a record, for a figure `body` that stands `height` units tall: the turn, the bow and
 * side bend of the trunk, the head, the arms by FK (the inverse of `Body.armOf`: each arm in front of the chest where
 * the picture cannot tell), and the feet (the leg directions on the figure's own bone lengths from its hips, the knee
 * turned toward where the knee shows, the lower foot on the floor unless the performer is off it). The fields of the
 * parts (hands, face) are the rig's.
 */
export function retarget2d<P extends FigurePose>(body: Body<P>, rec: MocapRecord, height: number): FigurePose {
  const Pr = body.prop, A = Pr.arm, L = Pr.leg, S = Pr.spread, B = rec.bones;
  const p: FigurePose = { yaw: rec.yaw, twist: rec.twist, hipTilt: rec.hipTilt, head: rec.head, headYaw: rec.headYaw, headPitch: rec.headPitch };
  // the trunk: the torso points up the spine; a bow leans it forward (the picture cannot tell a bow from a lean back)
  const root = body.bones({ yaw: rec.yaw } as P).root.inv();
  if (B.torso) {
    const d = root.dir(pick(B.torso, (v) => root.dir(v)[2], rec.dir3?.torso));
    p.pitch = Math.atan2(d[2], -d[1]) / (S.pelvisPitch + S.spinePitch);
    p.body = Math.atan2(d[0], -d[1]);
  }
  // the arms in the chest frame of the trunk above
  const chest = body.bones(p as P).chest.inv();
  for (const s of [-1, 1] as const) {
    const n = s < 0 ? 'R' : 'L', up = B[`upper${n}`], fo = B[`fore${n}`];
    if (!up || !fo) continue;
    const front = (v: V3) => chest.dir(v)[2];
    const sph = (v: V3) => ({ a: Math.atan2(s * v[0], v[1]), f: Math.asin(Math.max(-1, Math.min(1, v[2]))) });
    const u = sph(chest.dir(pick(up, front, rec.dir3?.[`upper${n}`]))), f = sph(chest.dir(pick(fo, front, rec.dir3?.[`fore${n}`])));
    const bend = f.a - u.a + A.elbow;
    Object.assign(p, { [`arm${n}`]: u.a - A.rest, [`elbow${n}`]: bend, [`armFwd${n}`]: u.f, [`flex${n}`]: f.f - u.f - Math.max(0, bend) * A.flexFwd });
  }
  // the legs from the hips of the pose: a thigh forward where the picture cannot tell, the shin on the side of the
  // thigh that a knee can bend to
  const b = body.bones(p as P), r = b.root.inv(), feet: Partial<Record<'R' | 'L', V3>> = {};
  for (const s of [-1, 1] as const) {
    const n = s < 0 ? 'R' : 'L', th = B[`thigh${n}`], sh = B[`shin${n}`];
    if (!th || !sh) continue;
    const H = body.legEnds(b, p as P, s).H;
    const tDir = pick(th, (v) => r.dir(v)[2], rec.dir3?.[`thigh${n}`]);
    const tl = r.dir(tDir), ta = Math.atan2(tl[2], tl[1]);
    const sDir = pick(sh, (v) => {
      const l = r.dir(v), a = Math.atan2(l[2], l[1]);
      // a shin turns back from its thigh: the candidate that does so the least wins
      return a <= ta + 0.05 ? 10 - Math.abs(ta - a) : -Math.abs(ta - a);
    }, rec.dir3?.[`shin${n}`]);
    const fp = s < 0 ? rec.footPitchR : rec.footPitchL;
    if (fp !== undefined) (p as Record<string, unknown>)[`footPitch${n}`] = Math.max(-FOOT_PITCH[0], Math.min(FOOT_PITCH[1], fp));
    const turn = s < 0 ? rec.footTurnR : rec.footTurnL;
    if (turn !== undefined) {
      const rel = turn - rec.yaw;
      (p as Record<string, unknown>)[`footYaw${n}`] = Math.max(-FOOT_TURN, Math.min(FOOT_TURN, rel - Math.round(rel / 4) * 4));
    }
    const K = addk(H, tDir, L.thigh), T = addk(K, sDir, L.shin);
    const loc = r.apply(T);
    feet[n] = [loc[0] - s * L.foot, loc[1] + Pr.foot.ankle, loc[2]];
    // the knee: how far it stands off the line hip to ankle, and to which side
    const c = sub(T, H), kh = sub(K, H), off = addk(kh, c, -dot3(kh, c) / (dot3(c, c) || 1));
    if (Math.hypot(off[0], off[1], off[2]) > 0.08 * L.thigh) {
      const o = r.dir(off), out = Math.max(-1.2, Math.min(1.2, Math.atan2(o[0], Math.max(0.05, o[2]))));
      (p as Record<string, unknown>)[`knee${n}`] = (L.kneeOut[2] * Math.tan(out) - s * L.kneeOut[0]) / L.kneeOut[1];
    }
  }
  if (feet.R && feet.L) {
    // the lower foot on the floor, both over it by the performer's lift: the hips come down (or up) as much
    const shift = Math.max(feet.R[1], feet.L[1]) + rec.lift * height;
    feet.R[1] -= shift;
    feet.L[1] -= shift;
    p.hip = [0, -shift, 0];
    p.footR = feet.R;
    p.footL = feet.L;
  }
  return p;
}

/** How `plantTrack` holds the feet. `ease`: seconds over which a foot takes hold before a contact, lets go after it,
 *  and moves from one hold to the next. `tol`: a hold ends when the foot's own place is this far from it across the
 *  picture (performer heights): a contact that shuffles makes a chain of holds, not one place for the whole run. The
 *  depth holds at the mean of the hold whatever it does (2D footage does not show it). `turn`: a hold also ends when
 *  the turn of the foot (`yaw` + `footYaw`, turn units) is this far from the turn it holds: a planted foot keeps its
 *  turn while the hips turn above it, and a pivot on the ball of the foot makes a chain of turns. */
export interface PlantOptions { ease: number; tol: number; turn: number }
export const PLANT: PlantOptions = { ease: 0.12, tol: 0.05, turn: 0.15 };

/**
 * The poses of a clip with each planted foot held on one place of the floor (`Body.plant`), as a foot on the ground
 * does not slide. A run of contact frames (`TrackContacts.contact`) holds its ankle joint at the mean place of its
 * frames while the foot's own place stays within `tol` of it across the picture, then starts a new hold (`PlantOptions`). The
 * place is in the picture: the figure part plus the performer's own travel (the root x, `height` units per
 * performer height), so a scene that moves the figure by the root sees the foot stand still, and one that does not
 * sees it move by the travel only. Over `ease` seconds the foot blends from its own place into a hold, from one hold
 * to the next, and out of the last one. A planted foot also comes down to the floor (the line of the lower foot), and
 * keeps the turn of its hold (`footYawR`, `footYawL`). The bake smooths the root first: the travel of a hold must not
 * jitter.
 */
export function plantTrack<P extends FigurePose>(body: Body<P>, poses: P[], c: TrackContacts, height: number, o: PlantOptions = PLANT): P[] {
  const n = poses.length, T = c.time, ease = o.ease, tol = o.tol * height;
  if (n === 0) return poses;
  const travel = Float64Array.from({ length: n }, (_, i) => (c.root[i * 3] ?? 0) * height);
  const piv = poses.map((p) => (p.footR && p.footL ? body.pivots(p) : null));
  const turnOf = (p: P, s: 0 | 1) => (p.yaw ?? 0) + ((s ? p.footYawL : p.footYawR) ?? 0);
  // per side: the weight of the hold and its place (picture x, z) for every frame
  const holds = ([0, 1] as const).map((s) => {
    const held = (m: number) => c.contact[m * 2 + s] === 1 && piv[m] !== null;
    const own = (m: number): [number, number] => {
      const v = s ? piv[m]!.L : piv[m]!.R;
      return [v[0] + travel[m]!, v[2]];
    };
    // the holds: piecewise means over the runs, a new one when the foot leaves the mean by `tol` or `turn`
    const hx = new Float64Array(n), hz = new Float64Array(n), ht = new Float64Array(n), run = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; ) {
      if (!held(i)) {
        i++;
        continue;
      }
      let a = i, sx = 0, sz = 0, st = 0, k = 0;
      const close = (end: number) => {
        for (let m = a; m < end; m++) [hx[m], hz[m], ht[m]] = [sx / k, sz / k, st / k];
      };
      let m = i;
      for (; m < n && held(m); m++) {
        run[m] = i;
        // the turn on the side of the hold's mean (a yaw that wraps past the back keeps its hold)
        const [x, z] = own(m), t0 = turnOf(poses[m]!, s), t = k ? t0 - Math.round((t0 - st / k) / 4) * 4 : t0;
        // across the picture only: the depth of a foot is a guess of the retarget and flips from frame to frame
        if (k && (Math.abs(x - sx / k) > tol || Math.abs(t - st / k) > o.turn)) {
          close(m);
          [a, sx, sz, st, k] = [m, 0, 0, 0, 0];
        }
        sx += x;
        sz += z;
        st += t;
        k++;
      }
      close(m);
      i = m;
    }
    // one hold slides into the next over `ease`: the mean of the holds of the run within ease/2
    const same = (i: number, m: number) => m >= 0 && m < n && run[m] === run[i];
    const ax = windowMean(T, hx, same, ease / 2), az = windowMean(T, hz, same, ease / 2), aturn = windowMean(T, ht, same, ease / 2);
    // the frames within `ease` of a run blend toward its end; a frame between two runs takes the nearer one
    const w = new Float64Array(n), at = new Float64Array(n * 3), near = new Float64Array(n).fill(Infinity);
    const mark = (m: number, d: number, from: number) => {
      if (d >= near[m]!) return;
      near[m] = d;
      w[m] = 1 - smooth(d / ease);
      at[m * 3] = ax[from]!;
      at[m * 3 + 1] = az[from]!;
      at[m * 3 + 2] = aturn[from]!;
    };
    for (let i = 0; i < n; i++) {
      if (run[i] < 0) continue;
      mark(i, 0, i);
      if (i === 0 || run[i - 1] !== run[i]) for (let m = i - 1; m >= 0 && T[i]! - T[m]! < ease; m--) mark(m, T[i]! - T[m]!, i);
      if (i === n - 1 || run[i + 1] !== run[i]) for (let m = i + 1; m < n && T[m]! - T[i]! < ease; m++) mark(m, T[m]! - T[i]!, i);
    }
    return { w, at };
  });
  return poses.map((p, i) => {
    const pv = piv[i];
    if (!pv) return p;
    let q = p;
    const goals: { R?: V3; L?: V3 } = {};
    for (const s of [0, 1] as const) {
      const { w, at } = holds[s]!, k = w[i]!;
      if (k <= 0) continue;
      const key = s ? 'footL' : 'footR', yawKey = s ? 'footYawL' : 'footYawR', own = s ? pv.L : pv.R, f = q[key]!;
      // down to the floor (the line of the lower foot, y down), and the turn of the hold
      const floor = Math.max(p.footR![1], p.footL![1]), fy = (s ? p.footYawL : p.footYawR) ?? 0;
      const held = at[i * 3 + 2]! - (p.yaw ?? 0);
      q = { ...q, [key]: [f[0], f[1] + (floor - f[1]) * k, f[2] ?? 0], [yawKey]: fy + (held - fy) * k };
      const gx = at[i * 3]! - travel[i]!, gz = at[i * 3 + 1]!;
      goals[s ? 'L' : 'R'] = [own[0] + (gx - own[0]) * k, own[1], own[2] + (gz - own[2]) * k];
    }
    if (!goals.R && !goals.L) return q;
    // the second foot's solve moves the pelvis (`plantDrop`) and so the first foot: a second pass meets both
    q = body.plant(q, goals, 3, false);
    return goals.R && goals.L ? body.plant(q, goals, 3, false) : q;
  });
}

/** The mean of `v` over the frames m within `r` seconds of each frame i for which `keep(i, m)` holds (frame i always). */
function windowMean(T: ArrayLike<number>, v: Float64Array, keep: (i: number, m: number) => boolean, r: number): Float64Array {
  const n = v.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = v[i]!, k = 1;
    for (let m = i - 1; keep(i, m) && T[i]! - T[m]! <= r; m--) (s += v[m]!), k++;
    for (let m = i + 1; keep(i, m) && T[m]! - T[i]! <= r; m++) (s += v[m]!), k++;
    out[i] = s / k;
  }
  return out;
}

/** The angle fields of `retarget2d` with their wrap, and its other fields: the body part of a rig's field list. */
export const MOCAP_BODY_FIELDS: readonly MocapField[] = [
  { path: 'yaw', wrap: 4 }, { path: 'twist', wrap: 4 }, { path: 'pitch' }, { path: 'body' }, { path: 'hipTilt' },
  { path: 'head' }, { path: 'headYaw' }, { path: 'headPitch' },
  { path: 'armR', wrap: 2 * Math.PI }, { path: 'elbowR', wrap: 2 * Math.PI }, { path: 'armFwdR' }, { path: 'flexR' },
  { path: 'armL', wrap: 2 * Math.PI }, { path: 'elbowL', wrap: 2 * Math.PI }, { path: 'armFwdL' }, { path: 'flexL' },
  { path: 'hip.0' }, { path: 'hip.1' }, { path: 'hip.2' },
  { path: 'footR.0' }, { path: 'footR.1' }, { path: 'footR.2' }, { path: 'footL.0' }, { path: 'footL.1' }, { path: 'footL.2' },
  { path: 'kneeR' }, { path: 'kneeL' }, { path: 'footYawR', wrap: 4 }, { path: 'footYawL', wrap: 4 }, { path: 'footPitchR' }, { path: 'footPitchL' },
];

const VISEMES = ['closed', 'a', 'i', 'u', 'e', 'o'] as const;
const HANDS = ['open', 'fist'] as const;

/** The face and hand fields of `mocapParts`, for a figure with the face of `figure/face` and the hands of
 *  `figure/hand`. */
export const MOCAP_PART_FIELDS: readonly MocapField[] = [
  { path: 'eyeOpenR' }, { path: 'eyeOpenL' }, { path: 'look.0', gaze: true }, { path: 'look.1', gaze: true }, { path: 'browLift' }, { path: 'browTilt' },
  { path: 'mouthShape.viseme', choices: VISEMES }, { path: 'mouthShape.open' }, { path: 'mouthShape.wide' }, { path: 'mouthShape.round' },
  { path: 'mouthShape.smile' }, { path: 'mouthShape.teeth' }, { path: 'mouthShape.tongue' },
  { path: 'handR', choices: HANDS }, { path: 'handL', choices: HANDS },
];

/** A finger curl over this is a fist. */
const FIST = 0.42;

/**
 * The face (`figure/face`: eyes, the gaze when the record has it, brows, a continuous mouth) and the hands (`figure/hand`: open or fist) of a record.
 * The viseme is the nearest vowel shape of the tracked mouth; a scene that has the lyrics takes the lip-sync viseme
 * with `blendMouth`.
 */
export function mocapParts(rec: MocapRecord): { eyeOpenR: number; eyeOpenL: number; look?: [number, number]; browLift: number; browTilt: number; mouthShape: MouthShape; handR: 'open' | 'fist'; handL: 'open' | 'fist' } {
  const f = rec.face;
  const viseme = f.open < 0.15 ? 'closed' : f.round > 0.5 ? (f.open < 0.4 ? 'u' : 'o') : f.wide > 0.4 ? (f.open > 0.4 ? 'e' : 'i') : 'a';
  return {
    eyeOpenR: f.eyeOpenR, eyeOpenL: f.eyeOpenL, ...(f.lookX !== undefined && f.lookY !== undefined ? { look: [f.lookX, f.lookY] as [number, number] } : {}), browLift: f.browLift, browTilt: f.browTilt,
    mouthShape: { viseme, open: f.open, wide: f.wide, round: f.round, smile: f.smile, teeth: 0.3 * f.open, tongue: 0 },
    handR: (rec.curlR ?? 0) > FIST ? 'fist' : 'open', handL: (rec.curlL ?? 0) > FIST ? 'fist' : 'open',
  };
}
