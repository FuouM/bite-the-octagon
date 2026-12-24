// Footage in the picture, frame-exact by song time. `pve assets intra <id>` encodes a footage asset to an H.264 stream
// with a key frame every `gop` frames and no B-frames, so any frame decodes from the key frame before it, and playback
// decodes each frame once. The index (intra.json) gives the byte range of each frame. The page decodes a frame with WebCodecs (software decoder), copies
// its 8-bit 4:2:0 planes to the CPU and converts them to linear RGB in a shader. H.264 decoding is exact (the standard
// gives every output sample), and the frame of a song time is a pure function of that time, so a frame has the same
// pixels in any render order (stills, exports, the determinism check).
//
// Decoding is asynchronous and Scene.render is not: the engine awaits Engine.prepare(t) before it renders the frame at t,
// and each footage layer decodes the frames of that span there (SceneCtx.beforeFrame). In render, `layer.texture(t)`
// only uploads a decoded frame.
import * as THREE from 'three';
import type { AssetIntra } from './assets';
import { FSPass, makeRT } from './gl';
import { SCALE } from './scale';
import type { SceneCtx } from './scene';

/** intra.json: the index of an intra pack (written by `pve assets intra`). */
export interface IntraIndex {
  v: 1;
  /** WebCodecs codec string of the stream, e.g. `avc1.640028`. */
  codec: string;
  width: number;
  height: number;
  /** The coded picture is twice `height` tall: the colour, and below it the alpha as luma (0 to 255). */
  alpha?: true;
  /** Frame rate as an exact fraction [num, den]: frame i shows from i * den / num s of footage time. */
  fps: [number, number];
  /** Frames 0, gop, 2 * gop ... are key frames (IDR, with their own SPS and PPS). Each other frame needs the frames from its key frame on. */
  gop: number;
  /** YCbCr matrix and range of the samples. */
  matrix: 'bt709';
  range: 'tv';
  /** Per frame: byte offset and byte length in the stream, and the presentation time in microseconds. */
  frames: [number, number, number][];
}

/** Reads `length` bytes of the stream from `offset`. */
export type ByteSource = (offset: number, length: number) => Promise<Uint8Array>;

/** A ByteSource over HTTP range requests (the dev server's asset cache route answers them). */
export function rangeSource(url: string): ByteSource {
  return async (offset, length) => {
    const res = await fetch(url, { headers: { range: `bytes=${offset}-${offset + length - 1}` } });
    if (res.status !== 206) throw new Error(`footage stream ${url}: HTTP ${res.status} for a range request (expected 206)`);
    const b = new Uint8Array(await res.arrayBuffer());
    if (b.length !== length) throw new Error(`footage stream ${url}: ${b.length} bytes for a range of ${length}`);
    return b;
  };
}

const BLOCK = 256 * 1024;
/** Blocks that `webSource` keeps (64 MB), and blocks that it loads ahead of each read. */
const BLOCKS = 256, BLOCKS_AHEAD = 4;

/**
 * A ByteSource for a file on the internet, where each request takes long: it reads blocks of 256 kB, keeps them, and
 * loads the next ones ahead when the reads go on from block to block (a jump loads only what it needs). `size` is the length of the file. A server without range requests sends the whole file once.
 */
export function webSource(url: string, size: number, get: typeof fetch = fetch): ByteSource {
  const blocks = new Map<number, Promise<Uint8Array>>();
  let whole: Promise<Uint8Array> | null = null;
  const load = async (k: number): Promise<Uint8Array> => {
    const from = k * BLOCK, to = Math.min(size, from + BLOCK);
    if (whole) return (await whole).subarray(from, to);
    const res = await get(url, { headers: { range: `bytes=${from}-${to - 1}` } });
    if (res.status !== 206 && res.status !== 200) throw new Error(`footage stream ${url}: HTTP ${res.status}`);
    if (res.status === 200) {
      if (whole) await res.body?.cancel();
      else {
        const all = whole = res.arrayBuffer().then((b) => new Uint8Array(b));
        all.catch(() => { whole = null; });
      }
      return (await whole).subarray(from, to);
    }
    const b = new Uint8Array(await res.arrayBuffer());
    if (b.length !== to - from) throw new Error(`footage stream ${url}: ${b.length} bytes for a range of ${to - from}`);
    return b;
  };
  const block = (k: number): Promise<Uint8Array> => {
    // (one more try: a phone loses the network for a moment)
    const p = blocks.get(k) ?? load(k).catch(() => load(k));
    blocks.delete(k);
    blocks.set(k, p); // the last one used goes last
    p.catch(() => { if (blocks.get(k) === p) blocks.delete(k); });
    return p;
  };
  return async (offset, length) => {
    const a = Math.floor(offset / BLOCK), b = Math.floor((offset + length - 1) / BLOCK);
    const list = Array.from({ length: b - a + 1 }, (_, i) => block(a + i));
    const goesOn = blocks.has(a - 1);
    for (let k = b + 1; goesOn && k <= b + BLOCKS_AHEAD && k * BLOCK < size; k++) void block(k);
    for (const k of blocks.keys()) {
      if (blocks.size <= BLOCKS) break;
      blocks.delete(k);
    }
    const parts = await Promise.all(list), at = offset - a * BLOCK;
    if (parts.length === 1) return parts[0]!.subarray(at, at + length);
    const out = new Uint8Array(length);
    let n = 0;
    parts.forEach((p, i) => {
      const q = p.subarray(i ? 0 : at, i === parts.length - 1 ? offset + length - b * BLOCK : undefined);
      out.set(q, n);
      n += q.length;
    });
    return out;
  };
}

/** The interleaved chroma of NV12 (a hardware decoder gives it) -> the U plane, then the V plane. */
export function splitChroma(uv: Uint8Array, out: Uint8Array) {
  const n = out.length / 2;
  for (let i = 0; i < n; i++) {
    out[i] = uv[2 * i]!;
    out[n + i] = uv[2 * i + 1]!;
  }
}

/** Checks the fields of an intra.json that the page reads. */
function checkIndex(x: unknown, where: string): IntraIndex {
  const i = x as Partial<IntraIndex>;
  const ok = i && i.v === 1 && typeof i.codec === 'string' && Number.isInteger(i.width) && Number.isInteger(i.height)
    && Number.isInteger(i.gop) && i.gop! > 0 && Array.isArray(i.fps) && i.fps.length === 2 && i.fps[0]! > 0 && i.fps[1]! > 0
    && i.matrix === 'bt709' && i.range === 'tv' && Array.isArray(i.frames) && i.frames.length > 0;
  if (!ok) throw new Error(`${where}: not an intra index of version 1 (run pve assets intra again)`);
  return i as IntraIndex;
}

/**
 * What the decoder gets to show the frames of `list` (sorted) when the last frame it got is `at` (-1: none): the frames to
 * feed it, in order, and the frames to keep. It goes on from `at` when that is shorter than a start at the key frame. After
 * a jump it keeps the frames on the way too: a scrub or a play backwards asks for them next.
 */
export function decodePlan(list: readonly number[], at: number, gop: number): { feed: number[]; keep: number[] } {
  const feed: number[] = [], keep = new Set(list);
  for (const i of list) {
    const key = i - (i % gop), on = at >= key - 1 && at >= 0 && at < i;
    for (let k = on ? at + 1 : key; k <= i; k++) {
      feed.push(k);
      if (!on) keep.add(k);
    }
    at = i;
  }
  return { feed, keep: [...keep] };
}

/** Bytes of decoded frames that wait for playback, for each file. */
const SOON_BYTES = 128 * 2 ** 20;
/** A jump of the decoder waits until its frames show in less than this many seconds: then it decodes many of them in one go. */
const JUMP = 0.5;

/**
 * The frames to decode next in the background, from the `missing` frames in the order of their first use ([frame, song
 * time]) at song time `t`: the first one, and the others of its group (from one key frame up to the next). None when the
 * decoder (last frame `at`) must jump for it and there is still time.
 */
export function nextBatch(missing: readonly (readonly [number, number])[], t: number, at: number, gop: number): number[] {
  const first = missing[0];
  if (!first || (first[0] !== at + 1 && first[1] - t > JUMP)) return [];
  const group = Math.floor(first[0] / gop);
  return missing.map(([i]) => i).filter((i) => Math.floor(i / gop) === group);
}

/**
 * The decoded frames of one intra stream: a small cache of 8-bit 4:2:0 planes (Y, then U, then V, without padding), and the
 * decoder that fills it. Frames decode in batches, one batch at a time.
 */
export class Footage {
  readonly width: number;
  readonly height: number;
  readonly alpha: boolean;
  /** The height of the coded picture: twice `height` with alpha. */
  readonly codedHeight: number;
  /** Frames kept decoded (the farthest from the frames in use go first), and 4 more for each more layer. More than one `gop`, so a play backwards decodes a group of frames once or twice. */
  keep = 20;
  /** Planes, or on the web player a picture when the browser only lets the page draw its frames. */
  private readonly cache = new Map<number, Uint8Array | ImageBitmap>();
  private readonly byPts = new Map<number, number>();
  private decoder: VideoDecoder | null = null;
  /** The last frame that the decoder got: it can go on with the next one. -1: it needs a key frame. */
  private at = -1;
  /** The decoder holds pictures back until a flush. */
  private holds = false;
  /** Frames of the batch in the decoder that go into the cache. */
  private readonly waiting = new Map<number, { resolve: () => void; reject: (e: unknown) => void }>();
  private queue: Promise<void> = Promise.resolve();
  /** The frames that each layer needs for the frame it draws next: a batch that ends in between must not drop them. */
  private readonly held = new Map<object, readonly number[]>();
  /** The frames that each layer shows next in playback, in order: [song time, frame]. */
  private readonly soon = new Map<object, readonly (readonly [number, number])[]>();
  private fetching = false;
  /** Song time of the last call of `ahead`. */
  private now = 0;
  /** Frames in a batch that has not finished: frame -> the batch. */
  private readonly pending = new Map<number, Promise<void>>();

  /**
   * `web`: any decoder of the browser may decode (null: only the software decoder, which gives the same pixels everywhere).
   */
  constructor(readonly index: IntraIndex, private readonly read: ByteSource, readonly name: string, private readonly web: HardwareAcceleration | null = null) {
    this.width = index.width;
    this.height = index.height;
    this.alpha = index.alpha === true;
    this.codedHeight = this.alpha ? 2 * index.height : index.height;
    index.frames.forEach((f, i) => this.byPts.set(f[2], i));
  }

  get count() { return this.index.frames.length; }

  /** The frame shown at footage time `s` (seconds from the first frame), clamped to the stream. */
  frameAt(s: number): number {
    const [num, den] = this.index.fps;
    return Math.min(this.count - 1, Math.max(0, Math.floor((s * num) / den + 1e-6)));
  }

  has(i: number): boolean { return this.cache.has(i); }

  /** The planes of decoded frame `i` (with alpha, of the picture and the alpha below it). Throws when it is not decoded. */
  planes(i: number): Uint8Array | ImageBitmap {
    const b = this.cache.get(i);
    if (!b) throw new Error(`footage ${this.name}: frame ${i} is not decoded: await Engine.prepare(t) before Engine.render(t)`);
    return b;
  }

  /** Decodes the frames of `list` that are not decoded yet. Null when all are. `holder` keeps them until its next call. */
  need(list: readonly number[], holder?: object): Promise<void> | null {
    if (holder) this.held.set(holder, list);
    const waits = new Set<Promise<void>>();
    const missing: number[] = [];
    for (const i of new Set(list)) {
      if (this.cache.has(i)) continue;
      const p = this.pending.get(i);
      if (p) waits.add(p);
      else missing.push(i);
    }
    if (missing.length) {
      missing.sort((a, b) => a - b);
      const batch = this.queue.then(() => this.decode(missing));
      this.queue = batch.catch(() => {});
      for (const i of missing) this.pending.set(i, batch);
      void batch.finally(() => { for (const i of missing) if (this.pending.get(i) === batch) this.pending.delete(i); }).catch(() => {});
      waits.add(batch);
    }
    if (!waits.size) return null;
    return Promise.all(waits).then(() => {
      for (const i of list) if (!this.cache.has(i)) throw new Error(`footage ${this.name}: frame ${i} was decoded but is no longer kept (more frames in one frame span than Footage.keep)`);
    });
  }

  /**
   * Playback is at song time `t`, and `holder` shows the frames of `list` ([song time, frame], in order) next. Decodes the
   * frames of all layers in the background, by the time of their first use.
   */
  ahead(holder: object, t: number, list: readonly (readonly [number, number])[]) {
    this.soon.set(holder, list);
    this.now = t;
    this.fetch();
  }

  /** The frames that show next, by the time of their first use: at most as many as SOON_BYTES holds. */
  private wanted(): Map<number, number> {
    const most = Math.max(20, Math.floor(SOON_BYTES / (this.width * this.codedHeight * 1.5))), out = new Map<number, number>();
    for (const [at, i] of [...this.soon.values()].flat().sort((a, b) => a[0] - b[0])) {
      // (a layer that does not show now keeps its last list)
      if (out.has(i) || at < this.now || at > this.now + 2) continue;
      if (out.size >= most) break;
      out.set(i, at);
    }
    return out;
  }

  private fetch() {
    if (this.fetching) return;
    const batch = nextBatch([...this.wanted()].filter(([i]) => !this.cache.has(i) && !this.pending.has(i)), this.now, this.at, this.index.gop);
    if (!batch.length) return;
    this.fetching = true;
    // (a frame that fails here fails again, with its error, when a frame span needs it)
    void this.need(batch)!.then(() => true, () => false).then((ok) => {
      this.fetching = false;
      if (ok) this.fetch();
    });
  }

  /** Lets the frames of `holder` go. */
  release(holder: object) {
    this.held.delete(holder);
    this.soon.delete(holder);
  }

  private openDecoder(): VideoDecoder {
    if (this.decoder && this.decoder.state === 'configured') return this.decoder;
    this.at = -1;
    const d = new VideoDecoder({
      output: (frame) => {
        const i = this.byPts.get(frame.timestamp), w = i === undefined ? undefined : this.waiting.get(i);
        // (a frame on the way from the key frame to the one that is needed)
        if (!w) { frame.close(); return; }
        this.take(frame).then(w.resolve, w.reject);
      },
      error: (e) => {
        const err = e instanceof Error ? e : new Error(String(e));
        for (const w of this.waiting.values()) w.reject(err);
      },
    });
    d.configure({ codec: this.index.codec, codedWidth: this.width, codedHeight: this.codedHeight, hardwareAcceleration: this.web ?? 'prefer-software', optimizeForLatency: true });
    this.decoder = d;
    return d;
  }

  /** Copies the planes of a decoded frame into the cache. */
  private async take(frame: VideoFrame): Promise<void> {
    try {
      const i = this.byPts.get(frame.timestamp);
      if (i === undefined) throw new Error(`footage ${this.name}: the decoder gave a frame at ${frame.timestamp} us, which the index does not have`);
      if (frame.format !== 'I420' && !this.web) throw new Error(`footage ${this.name}: the decoder gave ${frame.format} frames, not I420 (run pve assets intra again)`);
      const w = this.width, h = this.codedHeight, cw = w >> 1, ch = h >> 1;
      if (frame.visibleRect?.width !== w || frame.visibleRect?.height !== h) throw new Error(`footage ${this.name}: frame ${i} is ${frame.visibleRect?.width}x${frame.visibleRect?.height}, the index says ${w}x${h}${this.alpha ? ' (with alpha)' : ''}`);
      if (frame.format !== 'I420' && frame.format !== 'NV12') {
        this.cache.set(i, await createImageBitmap(frame));
        return;
      }
      const buf = new Uint8Array(w * h + 2 * cw * ch);
      if (frame.format === 'I420') await frame.copyTo(buf, { layout: [{ offset: 0, stride: w }, { offset: w * h, stride: cw }, { offset: w * h + cw * ch, stride: cw }] });
      else {
        const nv = new Uint8Array(buf.length);
        await frame.copyTo(nv, { layout: [{ offset: 0, stride: w }, { offset: w * h, stride: w }] });
        buf.set(nv.subarray(0, w * h));
        splitChroma(nv.subarray(w * h), buf.subarray(w * h));
      }
      this.cache.set(i, buf);
    } finally {
      frame.close();
    }
  }

  private async decode(list: number[]): Promise<void> {
    const f = this.index.frames, d = this.openDecoder();
    const { feed, keep } = decodePlan(list, this.at, this.index.gop);
    const chunks: { i: number; data: Uint8Array }[] = [];
    // one read per run of frames that follow each other in the stream
    for (let a = 0; a < feed.length;) {
      let b = a + 1;
      while (b < feed.length && feed[b] === feed[b - 1]! + 1) b++;
      const first = f[feed[a]!]!, last = f[feed[b - 1]!]!;
      const bytes = await this.read(first[0], last[0] + last[1] - first[0]);
      for (let k = a; k < b; k++) {
        const [off, len] = f[feed[k]!]!;
        chunks.push({ i: feed[k]!, data: bytes.subarray(off - first[0], off - first[0] + len) });
      }
      a = b;
    }
    const done = Promise.all(keep.map((i) => new Promise<void>((resolve, reject) => { this.waiting.set(i, { resolve, reject }); })));
    // A flush makes the next chunk start at a key frame, so playback does not flush: with no B-frames the decoder gives each
    // picture at once. A decoder that holds pictures back gets a flush after a second, and from then on after each batch.
    const flush = () => { this.at = -1; this.holds = true; d.flush().catch(() => {}); };
    const late = setTimeout(flush, 1000);
    try {
      for (const c of chunks) d.decode(new EncodedVideoChunk({ type: c.i % this.index.gop ? 'delta' : 'key', timestamp: f[c.i]![2], data: c.data }));
      this.at = feed.at(-1)!;
      if (this.holds) flush();
      await done;
    } catch (e) {
      // start again with a new decoder: this one can be anywhere in the stream
      if (d.state !== 'closed') d.close();
      this.decoder = null;
      throw e;
    } finally {
      clearTimeout(late);
      this.waiting.clear();
    }
    this.evict(list);
  }

  /** Drops the frames that are farthest from the frames in use. The frames of `list` and the held frames stay. */
  private evict(list: readonly number[]) {
    const keep = Math.max(this.keep + 4 * Math.max(0, this.held.size - 1), list.length);
    if (this.cache.size <= keep) return;
    const stay = new Set([...list, ...[...this.held.values()].flat(), ...this.wanted().keys()]), near = [...stay];
    const far = [...this.cache.keys()].filter((i) => !stay.has(i)).map((i) => ({ i, d: Math.min(...near.map((n) => Math.abs(n - i))) }));
    far.sort((a, b) => b.d - a.d);
    for (const { i } of far.slice(0, this.cache.size - keep)) this.drop(i);
  }

  private drop(i: number) {
    const b = this.cache.get(i);
    if (b && !(b instanceof Uint8Array)) b.close();
    this.cache.delete(i);
  }

  close() {
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    for (const i of [...this.cache.keys()]) this.drop(i);
  }
}

const opened = new Map<string, Promise<Footage>>();

/** The footage of an intra pack, shared by every layer of the page that shows it. At the output scale 0.5x, its small pack. */
export function openFootage(pack: AssetIntra, name: string): Promise<Footage> {
  const intra = (SCALE < 1 && pack.small) || pack;
  let p = opened.get(intra.stream);
  if (!p) {
    p = (async () => {
      const res = await fetch(intra.index);
      if (!res.ok) throw new Error(`footage ${name}: ${intra.index}: HTTP ${res.status}`);
      const index = checkIndex(await res.json(), `footage ${name}`);
      const codedHeight = index.alpha ? 2 * index.height : index.height;
      if (typeof VideoDecoder === 'undefined') throw new Error(`footage ${name}: this browser cannot decode single video frames (it has no WebCodecs)`);
      const can = async (hardwareAcceleration: HardwareAcceleration) => (await VideoDecoder.isConfigSupported({ codec: index.codec, codedWidth: index.width, codedHeight, hardwareAcceleration })).supported === true;
      const soft = await can('prefer-software');
      if (!soft && !(intra.web && await can('no-preference'))) throw new Error(`footage ${name}: this browser has no ${intra.web ? '' : 'software '}decoder for ${index.codec} ${index.width}x${codedHeight}`);
      if (!intra.web) return new Footage(index, rangeSource(intra.stream), name);
      const last = index.frames.at(-1)!;
      return new Footage(index, webSource(intra.stream, last[0] + last[1]), name, soft ? 'prefer-software' : 'no-preference');
    })();
    opened.set(intra.stream, p);
    p.catch(() => opened.delete(intra.stream));
  }
  return p;
}

/** What footage shows before its first and after its last frame: that frame, the range again, or the range back and forth. */
export type FootageRepeat = 'hold' | 'loop' | 'pingpong';

/** Footage time = in + (song time - offset) * speed, or in + remap(song time). */
export interface FootageOptions {
  /** Song time (s) of footage time 0. Default: the start of the clip. */
  offset?: number;
  /** Footage seconds per song second. Default 1. Negative plays backwards. */
  speed?: number;
  /** The part of the footage to use, in footage seconds: from `in` up to `out`. Default: all of it. */
  in?: number;
  out?: number;
  /** What to show outside that part. Default 'hold'. */
  repeat?: FootageRepeat;
  /**
   * Seconds after `in` as a function of song time, in place of `offset` and `speed`: a speed ramp, a freeze, a jump on each
   * beat. It must be a pure function: the same song time always gives the same number.
   */
  remap?: (t: number) => number;
  /** Seconds of song decoded ahead in playback: cuts, loops and plays backwards are ready in time. Default 1. */
  ahead?: number;
}

/** Frame `n` counted from the first frame of a part of `count` frames -> the frame of the part to show (0 to count - 1). */
export function repeatFrame(n: number, count: number, repeat: FootageRepeat): number {
  if (repeat === 'hold' || count === 1) return Math.min(count - 1, Math.max(0, n));
  if (repeat === 'loop') return ((n % count) + count) % count;
  // back and forth: the first and the last frame show once per turn
  const turn = 2 * (count - 1), k = ((n % turn) + turn) % turn;
  return k < count ? k : turn - k;
}

/** Milliseconds without a jump after which the next frames decode. */
const REST = 150;
/** Looks per second of song for the frames that show next. */
const TICKS = 60;

/** Song times between which a frame function counts as constant or as a cut. */
const CUT = 1e-6;

/**
 * Every frame that `frame` gives in song times [from, to]: the sub-frames of motion blur ask for any time of the span. It
 * splits the span until neighbour times are at most one frame apart, or closer than CUT (a loop point or a jump).
 */
export function framesIn(frame: (t: number) => number, from: number, to: number): number[] {
  const out = new Set<number>([frame(from), frame(to)]);
  const split = (a: number, fa: number, b: number, fb: number) => {
    if (Math.abs(fa - fb) <= 1 || b - a <= CUT) return;
    const m = (a + b) / 2, fm = frame(m);
    out.add(fm);
    split(a, fa, m, fm);
    split(m, fm, b, fb);
  };
  // (a grid first: a remap can go away and come back inside the span)
  const n = to > from ? 16 : 0;
  for (let k = 0, a = from, fa = frame(from); k < n; k++) {
    const b = k === n - 1 ? to : from + ((to - from) * (k + 1)) / n, fb = frame(b);
    out.add(fb);
    split(a, fa, b, fb);
    a = b;
    fa = fb;
  }
  return [...out];
}

/** BT.709 limited-range 4:2:0 planes -> linear RGB, upright (texture row 0 is the bottom row of the picture). With ALPHA, premultiplied. */
const YUV_FRAG = /* glsl */ `
uniform sampler2D yTex, uTex, vTex;
uniform vec2 size;
float chroma(sampler2D t, vec2 p) {
  // p in chroma texels, between texel centres; 4 taps in float (no filtering by the texture unit)
  ivec2 n = ivec2(size) / 2 - 1;
  vec2 f = floor(p), w = p - f;
  ivec2 a = clamp(ivec2(f), ivec2(0), n), b = clamp(ivec2(f) + 1, ivec2(0), n);
  float s00 = texelFetch(t, ivec2(a.x, a.y), 0).r, s10 = texelFetch(t, ivec2(b.x, a.y), 0).r;
  float s01 = texelFetch(t, ivec2(a.x, b.y), 0).r, s11 = texelFetch(t, ivec2(b.x, b.y), 0).r;
  return mix(mix(s00, s10, w.x), mix(s01, s11, w.x), w.y);
}
void main() {
  // the picture position in luma px, y down (row 0 of the planes is the top row)
  vec2 X = vec2(vUv.x * size.x, size.y - vUv.y * size.y);
  float y = texelFetch(yTex, ivec2(floor(X)), 0).r;
  // 4:2:0 chroma sits on the left luma column and between two luma rows (H.264 chroma location 0)
  vec2 pc = vec2(X.x * 0.5 - 0.25, X.y * 0.5 - 0.5);
  float u = chroma(uTex, pc), v = chroma(vTex, pc);
  float Y = (y * 255.0 - 16.0) / 219.0, Cb = (u * 255.0 - 128.0) / 224.0, Cr = (v * 255.0 - 128.0) / 224.0;
  vec3 rgb = vec3(Y + 1.5748 * Cr, Y - 0.187324 * Cb - 0.468124 * Cr, Y + 1.8556 * Cb);
  float a = 1.0;
#ifdef ALPHA
  // the alpha picture starts below the colour. One level off each end: the encoder can miss clear and solid by 1
  a = clamp((texelFetch(yTex, ivec2(floor(X)) + ivec2(0, int(size.y)), 0).r * 255.0 - 1.0) / 253.0, 0.0, 1.0);
#endif
  fragColor = vec4(toLinear(clamp(rgb, 0.0, 1.0)) * a, a);
}`;

/** A picture that the browser converted to RGB (see Footage.cache), row 0 on top -> the same as YUV_FRAG. */
const RGB_FRAG = /* glsl */ `
uniform sampler2D tex;
uniform vec2 size;
void main() {
  ivec2 p = ivec2(floor(vec2(vUv.x * size.x, size.y - vUv.y * size.y)));
  float a = 1.0;
#ifdef ALPHA
  // the alpha is luma of the full range, and the browser stretched 16..235 to 0..1 and clipped the rest
  float g = texelFetch(tex, p + ivec2(0, int(size.y)), 0).g;
  a = g < 0.002 ? 0.0 : g > 0.998 ? 1.0 : clamp((g * 219.0 + 15.0) / 253.0, 0.0, 1.0);
#endif
  fragColor = vec4(toLinear(texelFetch(tex, p, 0).rgb) * a, a);
}`;

function plane(w: number, h: number): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(w * h), w, h, THREE.RedFormat, THREE.UnsignedByteType);
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.unpackAlignment = 1;
  t.flipY = false;
  return t;
}

/**
 * One footage asset on screen: the frame of a song time as a linear RGB texture of the footage's size. The layer holds one
 * frame at a time: `texture(t)` of another frame draws over the texture of the last call.
 */
export class FootageLayer {
  readonly rt: THREE.WebGLRenderTarget;
  readonly offset: number;
  readonly speed: number;
  readonly ahead: number;
  /** The first frame of the part in use, and its number of frames. */
  readonly first: number;
  readonly count: number;
  readonly repeat: FootageRepeat;
  private readonly remap: ((t: number) => number) | undefined;
  private readonly y: THREE.DataTexture;
  private readonly u: THREE.DataTexture;
  private readonly v: THREE.DataTexture;
  private readonly pass: FSPass;
  /** For pictures in RGB (made when the first one shows). */
  private rgb: { tex: THREE.Texture<ImageBitmap | null>; pass: FSPass } | null = null;
  private shown = -1;
  /** The end of the last prepared span. */
  private last = NaN;
  private rest: ReturnType<typeof setTimeout> | undefined;
  /** Song time after which the layer does not show. */
  private readonly end: number;

  constructor(private readonly renderer: THREE.WebGLRenderer, readonly footage: Footage, o: FootageOptions & { offset: number; end?: number }) {
    this.offset = o.offset;
    this.end = o.end ?? Infinity;
    this.speed = o.speed ?? 1;
    this.ahead = o.ahead ?? 1;
    if (!Number.isFinite(this.speed) || this.speed === 0) throw new Error(`footage ${footage.name}: speed must be a number other than 0`);
    this.remap = o.remap;
    if (o.remap && o.speed !== undefined) throw new Error(`footage ${footage.name}: give speed or remap, not both`);
    this.repeat = o.repeat ?? 'hold';
    const [num, den] = footage.index.fps, length = (footage.count * den) / num;
    const start = o.in ?? 0, end = Math.min(o.out ?? length, length);
    if (!(start >= 0 && start < end)) throw new Error(`footage ${footage.name}: in ${start} s and out ${o.out ?? length} s hold no frame (the footage has ${length.toFixed(3)} s)`);
    this.first = footage.frameAt(start);
    // (`out` is not part of the range: the frame that starts there does not show)
    this.count = Math.max(1, Math.min(footage.count, Math.ceil((end * num) / den - 1e-6)) - this.first);
    const { width: w, height: h, codedHeight: ch } = footage;
    this.y = plane(w, ch);
    this.u = plane(w >> 1, ch >> 1);
    this.v = plane(w >> 1, ch >> 1);
    this.rt = makeRT(w, h, { pxScale: 1, depthBuffer: false });
    this.pass = new FSPass((footage.alpha ? '#define ALPHA\n' : '') + YUV_FRAG, { yTex: { value: this.y }, uTex: { value: this.u }, vTex: { value: this.v }, size: { value: new THREE.Vector2(w, h) } });
  }

  get width() { return this.footage.width; }
  get height() { return this.footage.height; }
  /** True when the texture has transparency (premultiplied colour). */
  get alpha() { return this.footage.alpha; }

  /** The footage frame at song time `t`. */
  frame(t: number): number {
    const [num, den] = this.footage.index.fps;
    const s = this.remap ? this.remap(t) : (t - this.offset) * this.speed;
    if (!Number.isFinite(s)) throw new Error(`footage ${this.footage.name}: remap(${t}) is ${s}`);
    return this.first + repeatFrame(Math.floor((s * num) / den + 1e-6), this.count, this.repeat);
  }

  /** The frames that the layer shows after song time `t`, up to `ahead` seconds on: [song time, frame] at each change. */
  private next(t: number): [number, number][] {
    const out: [number, number][] = [];
    for (let k = 1, last = this.frame(t); k <= this.ahead * TICKS && t + k / TICKS < this.end; k++) {
      const i = this.frame(t + k / TICKS);
      if (i !== last) out.push([t + k / TICKS, i]);
      last = i;
    }
    return out;
  }

  /** Decodes the frames of song times [from, to] (SceneCtx.beforeFrame). In playback it also starts the frames that show next. */
  prepare(from: number, to: number): Promise<void> | null {
    const wait = this.footage.need(framesIn((t) => this.frame(t), from, to), this);
    if (to !== this.last) {
      clearTimeout(this.rest);
      const go = () => this.footage.ahead(this, to, this.next(to));
      // Small steps forward are playback. After a jump or in a hand scrub the next frames wait until the playhead rests, so
      // that they do not hold up the frame of the next jump.
      if (to > this.last && to - this.last < 0.25) go();
      else {
        this.footage.ahead(this, to, []);
        this.rest = setTimeout(go, REST);
      }
    }
    this.last = to;
    return wait;
  }

  /** The frame at song time `t` as a linear RGB texture (footage size, upright, premultiplied when `alpha`). The frame must be prepared. */
  texture(t: number): THREE.Texture {
    const i = this.frame(t);
    if (i !== this.shown) {
      const b = this.footage.planes(i), w = this.footage.width, h = this.footage.codedHeight, n = w * h, c = (w >> 1) * (h >> 1);
      let pass = this.pass;
      if (b instanceof Uint8Array) {
        this.y.image.data = b.subarray(0, n);
        this.u.image.data = b.subarray(n, n + c);
        this.v.image.data = b.subarray(n + c, n + 2 * c);
        this.y.needsUpdate = this.u.needsUpdate = this.v.needsUpdate = true;
      } else {
        this.rgb ??= this.rgbPass();
        this.rgb.tex.image = b;
        this.rgb.tex.needsUpdate = true;
        pass = this.rgb.pass;
      }
      const keep = this.renderer.getRenderTarget();
      pass.render(this.renderer, this.rt);
      this.renderer.setRenderTarget(keep);
      this.shown = i;
    }
    return this.rt.texture;
  }

  private rgbPass() {
    const tex = new THREE.Texture<ImageBitmap | null>(null);
    tex.minFilter = tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.flipY = false;
    const pass = new FSPass((this.footage.alpha ? '#define ALPHA\n' : '') + RGB_FRAG, { tex: { value: tex }, size: { value: new THREE.Vector2(this.width, this.height) } });
    return { tex, pass };
  }

  dispose() {
    this.rgb?.tex.dispose();
    this.rgb?.pass.dispose();
    clearTimeout(this.rest);
    this.footage.release(this);
    this.rt.dispose();
    this.pass.dispose();
    this.y.dispose();
    this.u.dispose();
    this.v.dispose();
  }
}

/**
 * Footage asset `id` on screen in a clip. Call it in Scene.init; then `layer.texture(f.t)` in render gives the frame of the
 * song time. Footage time = in + (song time - offset) * speed, frame = floor(footage time * fps + 1e-6). Outside the footage
 * (or its part `in` to `out`) the first or the last frame holds, or the part repeats (`repeat`). Footage with transparency
 * gives a premultiplied texture: draw it with `premult: false`. The commands that render make the intra pack that the
 * layer reads. For the studio: `pve assets intra <id>`. Write the id as a string literal.
 */
export async function footageLayer(ctx: SceneCtx, id: string, o: FootageOptions = {}): Promise<FootageLayer> {
  const footage = await assetFootage(ctx, id);
  const layer = new FootageLayer(ctx.renderer, footage, { ...o, offset: o.offset ?? ctx.start, end: ctx.end });
  ctx.beforeFrame((from, to) => layer.prepare(from, to));
  return layer;
}

async function assetFootage(ctx: Pick<SceneCtx, 'asset' | 'assetInfo'>, id: string): Promise<Footage> {
  // (ctx.asset refuses an id that the code of the scene does not name: the memo of the studio must see it)
  ctx.asset(id);
  const info = ctx.assetInfo(id);
  if (info.kind !== 'footage') throw new Error(`asset '${id}' is ${info.kind}, not footage`);
  if (!info.intra) throw new Error(`asset '${id}' has no current intra pack: run pve assets intra ${id} (for the web player: bun run site:data)`);
  return openFootage(info.intra, `'${id}'`);
}

/**
 * The planes of a decoded frame (Footage.planes) `w` x `h` px -> sRGB pixels with straight alpha: the picture that
 * FootageLayer draws, for a Canvas2D. With `alpha`, the alpha picture is below the colour.
 */
export function planesToRgba(b: Uint8Array, w: number, h: number, alpha: boolean, px = new Uint8ClampedArray(w * h * 4)): Uint8ClampedArray<ArrayBuffer> {
  const ch = alpha ? 2 * h : h, cw = w >> 1, rows = h >> 1, U = w * ch, V = U + cw * (ch >> 1);
  for (let y = 0, p = 0; y < h; y++) {
    // chroma sits on the left luma column and between two luma rows: this row takes 3/4 of the near one and 1/4 of the other
    const near = (y >> 1) * cw, far = Math.min(rows - 1, Math.max(0, (y >> 1) + (y & 1 ? 1 : -1))) * cw;
    for (let x = 0; x < w; x++, p += 4) {
      const a = alpha ? Math.min(1, Math.max(0, (b[(y + h) * w + x]! - 1) / 253)) : 1;
      if (a === 0) { px[p] = px[p + 1] = px[p + 2] = px[p + 3] = 0; continue; }
      const c0 = x >> 1, c1 = x & 1 ? Math.min(cw - 1, c0 + 1) : c0;
      const u = (3 * (b[U + near + c0]! + b[U + near + c1]!) + b[U + far + c0]! + b[U + far + c1]!) / 8 - 128;
      const v = (3 * (b[V + near + c0]! + b[V + near + c1]!) + b[V + far + c0]! + b[V + far + c1]!) / 8 - 128;
      const l = (b[y * w + x]! - 16) * (255 / 219);
      px[p] = l + v * (1.5748 * 255 / 224);
      px[p + 1] = l - u * (0.187324 * 255 / 224) - v * (0.468124 * 255 / 224);
      px[p + 2] = l + u * (1.8556 * 255 / 224);
      px[p + 3] = a * 255;
    }
  }
  return px as Uint8ClampedArray<ArrayBuffer>;
}

/** Bytes of pictures that one FootageFrames may hold. */
const FRAMES_BYTES = 768 * 2 ** 20;

/** Single frames of a footage asset, all decoded: any of them, in any order and many at once. */
export interface FootageFrames {
  /** The size of each picture. It is smaller than the file on the web player at 0.5x: place a picture by these numbers. */
  readonly width: number;
  readonly height: number;
  /** The frame numbers that are loaded, in order. */
  readonly frames: readonly number[];
  /** The picture of footage frame `i`, for `drawImage`. Throws for a frame that is not loaded. */
  image(i: number): ImageBitmap;
  dispose(): void;
}

/**
 * Loads single frames of footage asset `id` (`frames`: their numbers, default all) for a picture that a scene puts
 * together itself: a puppet of poses, mouths and blinks, or takes that show by cue. Call it in Scene.init. After that
 * `image(i)` gives any frame at once, so one frame of the video can use many of them. Each picture stays in memory
 * (8 MB at 1080p): for a take that plays, use `footageLayer`. Write the id as a string literal.
 */
export async function footageFrames(ctx: Pick<SceneCtx, 'asset' | 'assetInfo'>, id: string, o: { frames?: readonly number[] } = {}): Promise<FootageFrames> {
  const footage = await assetFootage(ctx, id), { width, height, alpha, count } = footage;
  const list = [...new Set(o.frames ?? Array.from({ length: count }, (_, i) => i))].sort((a, b) => a - b);
  const bad = list.find((i) => !Number.isInteger(i) || i < 0 || i >= count);
  if (bad !== undefined) throw new Error(`footage '${id}': it has no frame ${bad} (0 to ${count - 1})`);
  const mb = Math.round((list.length * width * height * 4) / 2 ** 20);
  if (mb * 2 ** 20 > FRAMES_BYTES) throw new Error(`footage '${id}': ${list.length} frames of ${width}x${height} take ${mb} MB: name the ones you need (frames), cut the file, or use footageLayer`);
  const images = new Map<number, ImageBitmap>(), holder = {};
  try {
    for (let a = 0; a < list.length;) {
      // the frames of one group (from a key frame up to the next) in one decode
      const group = Math.floor(list[a]! / footage.index.gop);
      let b = a + 1;
      while (b < list.length && Math.floor(list[b]! / footage.index.gop) === group) b++;
      const part = list.slice(a, b);
      await footage.need(part, holder);
      const made = await Promise.all(part.map((i) => createImageBitmap(picture(footage.planes(i), width, height, alpha))));
      part.forEach((i, k) => images.set(i, made[k]!));
      a = b;
    }
  } finally {
    footage.release(holder);
  }
  return {
    width, height, frames: list,
    image(i) {
      const b = images.get(i);
      if (!b) throw new Error(`footage '${id}': frame ${i} is not loaded (footageFrames has ${list.length} frames)`);
      return b;
    },
    dispose() {
      for (const b of images.values()) b.close();
      images.clear();
    },
  };
}

function picture(b: Uint8Array | ImageBitmap, w: number, h: number, alpha: boolean): ImageData {
  if (b instanceof Uint8Array) return new ImageData(planesToRgba(b, w, h, alpha), w, h);
  // (see RGB_FRAG)
  const c = new OffscreenCanvas(w, b.height).getContext('2d', { willReadFrequently: true })!;
  c.drawImage(b, 0, 0);
  const out = c.getImageData(0, 0, w, h);
  if (alpha) {
    const low = c.getImageData(0, h, w, h).data;
    for (let p = 0; p < low.length; p += 4) out.data[p + 3] = low[p + 1] === 0 ? 0 : low[p + 1] === 255 ? 255 : (low[p + 1]! * 219 + 15 * 255) / 253;
  }
  return out;
}
