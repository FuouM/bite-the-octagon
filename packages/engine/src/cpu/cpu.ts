// Runs effects.c on a software renderer (../software.ts): the last pass of the engine with its bloom (post.ts) and the JPEG effect (jpeg.ts), as
// WebAssembly on some threads. The picture leaves WebGL, goes through the effect and comes back into the target. Shaders take 100 ms and more
// for the same on a CPU. When it cannot start, or at an output scale other than 1, the shaders draw.
import * as THREE from 'three';
import { LIN } from '../palette';
import type { PostParams } from '../post';
import { SCALE } from '../scale';
import { cpuAllowed, slowSoftwareGl } from '../software';
import type { NoisePart } from './noise';
import type { ToThread } from './thread.worker';

const W = 1920, H = 1080, PAGES = 4096;
/** The fields of P in effects.c, in its order. */
const FILM = ['exposure', 'bloom', 'halation', 'ca', 'grain', 'vignette', 'hud', 'fade', 'flash', 'time', 'zoom', 'invert', 'tone', 'shakeX', 'shakeY',
  'threshold', 'knee', 'radius', 'boneR', 'boneG', 'boneB', 'hasBloom', 'hasHud'] as const;

/** What effects.wasm exports. A picture is the address of its first byte. */
export interface EffectsC {
  __stack_pointer: WebAssembly.Global;
  __heap_base: WebAssembly.Global;
  input: WebAssembly.Global; hud: WebAssembly.Global; film: WebAssembly.Global; resaved: WebAssembly.Global;
  P: WebAssembly.Global; J: WebAssembly.Global; bell: WebAssembly.Global; closing: WebAssembly.Global;
  N: WebAssembly.Global; noise: WebAssembly.Global;
  drawNoise(): void;
  drawFilm(): void;
  saveJpeg(): void;
  serve(): void;
}

/** Bytes of stack for each thread that is not the page (the page has the one of the module). */
export const STACK = 262144;

/** The numbers of a film pass. */
export type FilmNumbers = Record<(typeof FILM)[number], number>;
export function filmNumbers(p: PostParams, time: number, hasHud: boolean): FilmNumbers {
  const [boneR, boneG, boneB] = LIN.bone;
  return {
    exposure: p.exposure, bloom: p.bloom / 3, halation: p.halation, ca: p.ca, grain: p.grain, vignette: p.vignette, hud: p.hud, fade: p.fade, flash: p.flash,
    time, zoom: p.zoom, invert: p.invert, tone: p.tone, shakeX: p.shake[0], shakeY: p.shake[1], threshold: p.bloomThreshold, knee: p.bloomKnee,
    radius: 0.5 + p.bloomRadius, boneR, boneG, boneB, hasBloom: p.bloom > 1e-4 || p.halation > 1e-4 ? 1 : 0, hasHud: hasHud ? 1 : 0,
  };
}

/** effects.wasm with its memory and threads, without WebGL (a test runs it alone). */
export class Effects {
  readonly input: Uint16Array;
  readonly hud: Uint8Array;
  readonly film: Uint8Array;
  readonly resaved: Uint16Array;
  private readonly noise: Float32Array;
  private readonly n: Float32Array;
  private readonly p: Float32Array;
  private readonly j: Float32Array;
  private readonly flags: Int32Array;
  /** The threads that help the page: they join when they have started. */
  threads = 0;

  private constructor(private readonly c: EffectsC, private readonly module: WebAssembly.Module, private readonly memory: WebAssembly.Memory) {
    const b = memory.buffer, at = (g: WebAssembly.Global) => g.value as number, px = W * H * 4;
    this.input = new Uint16Array(b, at(c.input), px);
    this.hud = new Uint8Array(b, at(c.hud), px);
    this.film = new Uint8Array(b, at(c.film), px);
    this.resaved = new Uint16Array(b, at(c.resaved), px);
    this.noise = new Float32Array(b, at(c.noise), px);
    this.n = new Float32Array(b, at(c.N), 29);
    this.p = new Float32Array(b, at(c.P), FILM.length);
    this.j = new Float32Array(b, at(c.J), 5);
    this.flags = new Int32Array(b);
  }

  /** `stacks`: the most threads that `addThread` will start. */
  static async load(bytes: Promise<Response> | BufferSource, stacks: number): Promise<Effects> {
    const module = bytes instanceof Promise ? await WebAssembly.compile(await (await bytes).arrayBuffer()) : await WebAssembly.compile(bytes);
    const memory = new WebAssembly.Memory({ initial: PAGES, maximum: PAGES, shared: true });
    const c = (await WebAssembly.instantiate(module, { env: { memory } })).exports as unknown as EffectsC;
    if ((c.__heap_base.value as number) + stacks * STACK > memory.buffer.byteLength) throw new Error('effects.wasm: its memory is too small');
    return new Effects(c, module, memory);
  }

  /** What a thread needs to join (thread.worker.ts). */
  thread(i: number): ToThread {
    return { module: this.module, memory: this.memory, stack: (((this.c.__heap_base.value as number) + 15) & ~15) + (i + 1) * STACK };
  }

  /** `input` and `hud` to `film`. */
  drawFilm(n: FilmNumbers) {
    FILM.forEach((k, i) => { this.p[i] = n[k]; });
    this.c.drawFilm();
  }

  /** `input` to `resaved`: `passes` saves with the tables at scale `q`, the block grid shifted by `shift` px from save to save. */
  saveJpeg(q: number, passes: number, shift: readonly [number, number]) {
    const mod = (v: number) => ((v % 8) + 8) % 8;
    for (let g = 0; g < passes; g++) {
      this.j.set([mod(g * shift[0]), mod(g * shift[1]), q, g === 0 ? 1 : 0, g === passes - 1 ? 1 : 0]);
      this.c.saveJpeg();
    }
  }

  /** One to four noises for each pixel, as 1, 2 or 4 floats in a row (3 take the room of 4). */
  drawNoise(parts: readonly NoisePart[]): Float32Array {
    this.n[0] = parts.length;
    parts.forEach((q, i) => this.n.set([q.x.a, q.x.c, q.x.d, q.y.a, q.y.c, q.y.d, q.octaves], 1 + i * 7));
    this.c.drawNoise();
    return this.noise.subarray(0, W * H * (parts.length === 3 ? 4 : parts.length));
  }

  /** Ends the threads. */
  close() {
    Atomics.store(this.flags, (this.c.closing.value as number) >> 2, 1);
    Atomics.add(this.flags, (this.c.bell.value as number) >> 2, 1);
    Atomics.notify(this.flags, (this.c.bell.value as number) >> 2);
  }
}

let effects: Effects | null = null;
let starting: Promise<void> | null = null;

/** Threads next to the page: the browser needs one core for itself. More than 7 do not help: the copies to and from WebGL are left. */
const helpers = () => (globalThis.crossOriginIsolated ? Math.min(7, Math.max(0, navigator.hardwareConcurrency - 1)) : 0);

/** Engine: loads the effects on a software renderer. `?software=shaders` leaves them out, to compare. */
export function startCpuEffects(): Promise<void> {
  if (!cpuAllowed() || SCALE !== 1) return Promise.resolve();
  return (starting ??= loadCpuEffects().then((e) => { effects = e; }, (err) => console.warn('the CPU effects did not start, the shaders draw', err)));
}

/** effects.wasm with its threads, which join when they are ready. The engine has its own (startCpuEffects). */
export async function loadCpuEffects(): Promise<Effects> {
  const n = helpers(), e = await Effects.load(fetch(new URL('./effects.wasm', import.meta.url)), n);
  for (let i = 0; i < n; i++) {
    const w = new Worker(new URL('./thread.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = () => { e.threads++; };
    w.onerror = (err) => console.warn(`an effects thread did not start: ${err.message}`);
    w.postMessage(e.thread(i));
  }
  return e;
}

/**
 * The effects for the CPU, where they are the faster way to do `job`, or null: the shaders draw. A shader uses all cores. With one thread
 * only the JPEG effect is faster than its shaders.
 */
export function cpuEffects(job: 'film' | 'noise' | 'jpeg'): Effects | null { return job === 'jpeg' || (slowSoftwareGl() && helpers() > 0) ? effects : null; }

interface Slots { get(o: object): { __webglTexture?: WebGLTexture } }
const readFb = new WeakMap<THREE.WebGLRenderer, WebGLFramebuffer>();

/** Reads all of a W x H texture into `out`: half floats, or bytes as the texture holds them. */
export function readTexture(r: THREE.WebGLRenderer, tex: THREE.Texture, out: Uint16Array | Uint8Array) {
  const gl = r.getContext() as WebGL2RenderingContext;
  if (!(r.properties as Slots).get(tex).__webglTexture || !tex.isRenderTargetTexture) r.initTexture(tex);
  let fb = readFb.get(r);
  if (!fb) readFb.set(r, (fb = gl.createFramebuffer()!));
  r.state.bindFramebuffer(gl.READ_FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, (r.properties as Slots).get(tex).__webglTexture!, 0);
  gl.readPixels(0, 0, W, H, gl.RGBA, out instanceof Uint16Array ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, out);
  r.state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
}

/** Fills the W x H target `rt` with the picture `px`. */
export function writeTarget(r: THREE.WebGLRenderer, rt: THREE.WebGLRenderTarget, px: Uint16Array | Uint8Array | Float32Array) {
  const gl = r.getContext() as WebGL2RenderingContext;
  const format = rt.texture.format === THREE.RedFormat ? gl.RED : rt.texture.format === THREE.RGFormat ? gl.RG : gl.RGBA;
  r.initRenderTarget(rt);
  r.state.bindTexture(gl.TEXTURE_2D, (r.properties as Slots).get(rt.texture).__webglTexture!);
  r.state.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  r.state.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  r.state.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, format, px instanceof Float32Array ? gl.FLOAT : px instanceof Uint16Array ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, px);
  r.state.unbindTexture();
}

/** True when `tex` holds a W x H picture of half floats, RGBA. */
export function isFrame(tex: THREE.Texture) {
  const { width, height } = tex.image as { width: number; height: number };
  return width === W && height === H && tex.type === THREE.HalfFloatType && tex.format === THREE.RGBAFormat;
}
