// Interface code that Chrome itself paints (the HTML-in-Canvas API: `drawElementImage`), as objects of a scene.
// dom.ts reads the computed style and paints it again, so it draws the CSS that it knows. This module asks the browser
// for its own picture, so every CSS property works: filters, backdrop-filter, clip-path, masks, blend modes, 3D
// transforms, gradient text, `<svg>` and form controls.
//
// Chrome gives the picture of an element only after its next paint, and Scene.render is synchronous. So the interface
// is held on a frame rate: `nativeUi` registers a step of each frame (SceneCtx.beforeFrame) that puts the interface at
// the time of each step the frame needs, waits for the paint and keeps the picture. `show(t)` then picks the picture of
// t. The state of a step is a function of its time, so a frame does not depend on the frames before it.
import * as THREE from 'three';
import { DomUi, pictureMaterial, pictureTexture, QUAD, type DomUiOptions } from './dom';
import { SCALE } from './scale';
import type { SceneCtx } from './scene';
import { stepN } from './util';

/** The part of the HTML-in-Canvas API that this module uses (the TypeScript DOM library does not have it). */
interface HostCanvas extends HTMLCanvasElement {
  requestPaint(): void;
}
interface HostContext extends CanvasRenderingContext2D {
  drawElementImage(el: Element, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number, o?: { preserveElementGeometry?: boolean }): void;
}

/** Longest wait for the paint of the browser (ms). A hidden tab does not paint. */
const PAINT_TIMEOUT = 10_000;

export interface NativeSurfaceSpec {
  /** The selector of the element. */
  el: string;
  /** Canvas px for each CSS px (default 1). */
  res?: number;
  /** Transparent CSS px round the border box, for the shadows and the children that reach outside it (default 32). */
  pad?: number;
}

export interface NativeUiOptions<K extends string> extends Omit<DomUiOptions, 'native'> {
  /** The elements that become objects. One element must not contain another of them. */
  surfaces: Record<K, NativeSurfaceSpec>;
  /** Puts the interface at song time `t` (s): texts, classes, attributes. It must depend on `t` only. CSS animations follow by themselves. */
  set?: (ui: DomUi, t: number) => void;
  /** Steps per second of the interface (default 30). */
  fps?: number;
  /** Steps made before they are needed, for smooth live playback (default 2). */
  ahead?: number;
  /** Steps that stay in memory (default 8). */
  keep?: number;
}

/** True when this browser has the HTML-in-Canvas API (Chrome 157 and later). */
export function hasNativeDom(): boolean {
  return typeof CanvasRenderingContext2D !== 'undefined' && 'drawElementImage' in CanvasRenderingContext2D.prototype && 'requestPaint' in HTMLCanvasElement.prototype;
}

/** The pictures of all surfaces for one state of the interface. Steps with the same state share one. */
interface Shot {
  textures: THREE.CanvasTexture[];
  boxes: { w: number; h: number }[];
}

/** One element that Chrome paints: `object` has its origin at the top left of the border box, y down, 1 unit = 1 CSS px. */
export class NativeSurface {
  readonly object = new THREE.Group();
  readonly material = pictureMaterial(null);
  /** The size of the border box at the time of the last `show()`, CSS px. */
  w = 0; h = 0;
  private mesh = new THREE.Mesh(QUAD, this.material);

  constructor(readonly el: HTMLElement, readonly res: number, readonly pad: number) {
    this.mesh.frustumCulled = false;
    this.object.add(this.mesh);
  }

  /** The picture that this surface shows. */
  get texture(): THREE.CanvasTexture { return this.material.uniforms.map!.value as THREE.CanvasTexture; }

  /** Shows `texture`, the picture of a border box of w x h CSS px. */
  put(texture: THREE.CanvasTexture, w: number, h: number) {
    const k = this.res * SCALE, p = Math.ceil(this.pad * k) / k;
    this.w = w;
    this.h = h;
    this.material.uniforms.map!.value = texture;
    this.mesh.position.set(-p, -p, 0);
    this.mesh.scale.set(texture.image.width / k, texture.image.height / k, 1);
  }
}

export class NativeUi<K extends string = string> {
  readonly fps: number;
  readonly surfaces: Record<K, NativeSurface>;
  private list: NativeSurface[];
  private host: HostCanvas;
  private c: HostContext;
  /** The picture of each step, the oldest use first. */
  private steps = new Map<number, Shot>();
  /** The picture of the state that the DOM has now. */
  private last: Shot | null = null;
  /** The work on the DOM runs one step after the other. */
  private queue: Promise<unknown> = Promise.resolve();
  private pending = new Map<number, Promise<void>>();
  private dead = false;

  constructor(readonly ui: DomUi, private o: NativeUiOptions<K>) {
    this.fps = o.fps ?? 30;
    this.host = ui.$<HTMLCanvasElement>('[data-pve-host]') as HostCanvas;
    this.c = this.host.getContext('2d') as HostContext;
    const all = Object.entries<NativeSurfaceSpec>(o.surfaces).map(([name, s]) => {
      const el = ui.$(s.el);
      el.setAttribute('drawable', '');
      return [name, new NativeSurface(el, s.res ?? 1, s.pad ?? 32)] as const;
    });
    this.surfaces = Object.fromEntries(all) as Record<K, NativeSurface>;
    this.list = all.map(([, s]) => s);
    for (const a of this.list) for (const b of this.list) if (a !== b && a.el.contains(b.el)) throw new Error('domnative: one surface contains another: make them siblings');
  }

  /** Makes the pictures of song times [from, to]. Null when all are there. SceneCtx.beforeFrame calls it. */
  prepare(from: number, to: number): Promise<void> | null {
    const lo = stepN(from, this.fps, 0), hi = stepN(to, this.fps, 0);
    const waits: Promise<void>[] = [];
    for (let n = lo; n <= hi; n++) {
      const w = this.need(n);
      if (w) waits.push(w);
    }
    // (a step that fails here fails again, with its error, when a frame needs it)
    for (let k = 1; k <= (this.o.ahead ?? 2); k++) this.need(hi + k)?.catch(() => {});
    return waits.length ? Promise.all(waits).then(() => {}) : null;
  }

  /** Shows the interface at song time `t` on every surface. The step of `t` must be prepared. Returns the step. */
  show(t: number): number {
    const n = stepN(t, this.fps), shot = this.steps.get(n);
    if (!shot) throw new Error(`domnative: the step at ${(n / this.fps).toFixed(3)} s is not painted: await Engine.prepare(t) before Engine.render(t)`);
    this.use(n, shot);
    this.list.forEach((s, i) => s.put(shot.textures[i]!, shot.boxes[i]!.w, shot.boxes[i]!.h));
    return n;
  }

  private need(n: number): Promise<void> | null {
    const shot = this.steps.get(n);
    if (shot) {
      this.use(n, shot);
      return null;
    }
    let p = this.pending.get(n);
    if (!p) {
      p = this.queue.then(() => this.make(n)).finally(() => this.pending.delete(n));
      this.queue = p.catch(() => {});
      this.pending.set(n, p);
    }
    return p;
  }

  private async make(n: number) {
    if (this.dead) return;
    const { ui } = this, t = n / this.fps;
    this.o.set?.(ui, t);
    ui.animate(t);
    // a state equal to the last one has the same picture: no paint and no upload
    if (ui.touched() || !this.last || ui.doc.getAnimations().length) {
      await this.painted();
      if (this.dead) return;
      const old = this.last;
      this.last = this.shoot();
      if (old) this.free(old);
    }
    this.use(n, this.last);
  }

  /** Waits for the next paint of the browser: from it, `drawElementImage` draws the state that the DOM has now. */
  private painted(): Promise<void> {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const late = setTimeout(() => reject(new Error(`domnative: no paint in ${PAINT_TIMEOUT / 1000} s (a hidden tab does not paint)`)), PAINT_TIMEOUT);
    this.host.addEventListener('paint', () => {
      clearTimeout(late);
      resolve();
    }, { once: true });
    this.host.requestPaint();
    return promise;
  }

  /** The pictures of the state of the last paint. */
  private shoot(): Shot {
    const shot: Shot = { textures: [], boxes: [] };
    for (const s of this.list) {
      const k = s.res * SCALE, p = Math.ceil(s.pad * k);
      // the layout box: offsetWidth has no fraction, and getBoundingClientRect holds the transforms
      const cs = this.ui.win.getComputedStyle(s.el), inner = cs.boxSizing === 'border-box';
      const sum = (...v: string[]) => v.reduce((a, x) => a + parseFloat(x), 0);
      const w = parseFloat(cs.width) + (inner ? 0 : sum(cs.paddingLeft, cs.paddingRight, cs.borderLeftWidth, cs.borderRightWidth));
      const h = parseFloat(cs.height) + (inner ? 0 : sum(cs.paddingTop, cs.paddingBottom, cs.borderTopWidth, cs.borderBottomWidth));
      if (!(w > 0 && h > 0)) throw new Error(`domnative: ${s.el.tagName.toLowerCase()} has no box (${cs.display}, ${cs.width} x ${cs.height})`);
      const cw = Math.ceil(w * k) + 2 * p, ch = Math.ceil(h * k) + 2 * p;
      // only the host canvas can draw its children: the picture is a copy of it (a new size clears the canvas)
      this.host.width = cw;
      this.host.height = ch;
      // (the source rectangle reaches outside the border box: without it Chrome cuts the shadows off)
      this.c.drawElementImage(s.el, -p / k, -p / k, cw / k, ch / k, 0, 0, cw, ch, { preserveElementGeometry: true });
      const copy = this.ui.doc.createElement('canvas');
      copy.width = cw;
      copy.height = ch;
      copy.getContext('2d', { willReadFrequently: true })!.drawImage(this.host, 0, 0);
      const tex = pictureTexture(copy);
      tex.needsUpdate = true;
      shot.textures.push(tex);
      shot.boxes.push({ w, h });
    }
    return shot;
  }

  /** Marks step n as the newest use, and drops the steps over the limit. */
  private use(n: number, shot: Shot) {
    this.steps.delete(n);
    this.steps.set(n, shot);
    const keep = Math.max(this.o.keep ?? 8, (this.o.ahead ?? 2) + 2);
    for (const [k, old] of this.steps) {
      if (this.steps.size <= keep) break;
      this.steps.delete(k);
      this.free(old);
    }
  }

  /** Frees the textures of a picture that no step and no surface shows. */
  private free(shot: Shot) {
    if (shot === this.last) return;
    for (const s of this.steps.values()) if (s === shot) return;
    for (const t of shot.textures) t.dispose();
  }

  dispose() {
    this.dead = true;
    for (const shot of new Set([...this.steps.values(), ...(this.last ? [this.last] : [])])) for (const t of shot.textures) t.dispose();
    this.steps.clear();
    this.last = null;
    for (const s of this.list) s.material.dispose();
    this.ui.dispose();
  }
}

/**
 * Loads interface code that Chrome paints and registers its step of each frame. Call it in Scene.init, add
 * `ui.surfaces.<name>.object` to a scene, and call `ui.show(f.t)` in render. Throws in a browser without the API.
 */
export async function nativeUi<K extends string>(ctx: Pick<SceneCtx, 'beforeFrame'>, o: NativeUiOptions<K>): Promise<NativeUi<K>> {
  if (!hasNativeDom()) throw new Error('domnative: this browser has no HTML-in-Canvas API (Chrome 157 and later have it): use DomUi of @pve/engine/dom');
  const dom = await DomUi.create({ ...o, native: true });
  // a face that the first state does not use loads when a later state asks for it: load them all now
  await Promise.all([...dom.doc.fonts].map((f) => f.load()));
  const ui = new NativeUi(dom, o);
  ctx.beforeFrame((from, to) => ui.prepare(from, to));
  return ui;
}
