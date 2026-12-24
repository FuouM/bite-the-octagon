// The pictures of footageFrames: the planes of a decoded frame -> an ImageBitmap. The conversion of one 1080p frame takes
// tens of milliseconds, so it runs in a worker: pictures that load while the song plays do not hold up the page. The
// pixels are the same on both sides (the same function).
import { opaqueBox, planesToRgba, type PixelBox } from './footagepixels';
import type { PictureDone, PictureJob } from './footagepixels.worker';

export interface FramePicture { image: ImageBitmap; box: PixelBox }

type Waiting = { resolve: (p: FramePicture) => void; reject: (e: unknown) => void };
const waiting = new Map<number, Waiting>();
let jobs = 0;
/** Undefined: not started. Null: the page cannot run it (an old browser, or a security policy without workers). */
let worker: Worker | null | undefined;

function start(): Worker | null {
  try {
    const w = new Worker(new URL('./footagepixels.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }: MessageEvent<PictureDone>) => {
      const job = waiting.get(data.n);
      waiting.delete(data.n);
      if ('error' in data) job?.reject(new Error(data.error));
      else job?.resolve(data);
    };
    // (its script did not load: the main thread does the pictures from now on, also those that wait)
    w.onerror = () => {
      worker = null;
      w.terminate();
      const lost = [...waiting.values()];
      waiting.clear();
      for (const j of lost) j.reject(GONE);
    };
    return w;
  } catch {
    return null;
  }
}
const GONE = new Error('the picture worker stopped');

async function here(px: Uint8ClampedArray<ArrayBuffer>, w: number, h: number, trim: number | null): Promise<FramePicture> {
  const box = trim === null ? { x: 0, y: 0, w, h } : opaqueBox(px, w, h, trim);
  return { image: await createImageBitmap(new ImageData(px, w, h), box.x, box.y, box.w, box.h), box };
}

/** The picture of a frame. `trim`: cut the clear border off, but for this many pixels (null: keep the whole frame). */
export async function framePicture(b: Uint8Array | ImageBitmap, w: number, h: number, alpha: boolean, trim: number | null): Promise<FramePicture> {
  if (!(b instanceof Uint8Array)) return here(rgbPixels(b, w, h, alpha), w, h, trim);
  if (worker === undefined) worker = start();
  if (worker) {
    const n = jobs++, { promise, resolve, reject } = Promise.withResolvers<FramePicture>();
    waiting.set(n, { resolve, reject });
    worker.postMessage({ n, planes: b, w, h, alpha, trim } satisfies PictureJob);
    try {
      return await promise;
    } catch (e) {
      if (e !== GONE) throw e;
    }
  }
  return here(planesToRgba(b, w, h, alpha), w, h, trim);
}

/** The pixels of a frame that the browser converted to RGB (see RGB_FRAG in footage.ts). */
function rgbPixels(b: ImageBitmap, w: number, h: number, alpha: boolean): Uint8ClampedArray<ArrayBuffer> {
  const c = new OffscreenCanvas(w, b.height).getContext('2d', { willReadFrequently: true })!;
  c.drawImage(b, 0, 0);
  const out = c.getImageData(0, 0, w, h).data;
  if (alpha) {
    const low = c.getImageData(0, h, w, h).data;
    for (let p = 0; p < low.length; p += 4) out[p + 3] = low[p + 1] === 0 ? 0 : low[p + 1] === 255 ? 255 : (low[p + 1]! * 219 + 15 * 255) / 253;
  }
  return out as Uint8ClampedArray<ArrayBuffer>;
}
