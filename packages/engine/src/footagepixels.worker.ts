// The worker of footageFrames: the planes of a decoded frame -> an ImageBitmap, off the main thread (footagepicture.ts starts it).
import { opaqueBox, planesToRgba, type PixelBox } from './footagepixels';

export interface PictureJob { n: number; planes: Uint8Array; w: number; h: number; alpha: boolean; trim: number | null }
export type PictureDone = { n: number; image: ImageBitmap; box: PixelBox } | { n: number; error: string };

// (the types of the engine are those of a page)
const port = self as unknown as { onmessage: (e: MessageEvent<PictureJob>) => void; postMessage(m: PictureDone, move?: Transferable[]): void };
port.onmessage = async ({ data: { n, planes, w, h, alpha, trim } }) => {
  try {
    const px = planesToRgba(planes, w, h, alpha), box = trim === null ? { x: 0, y: 0, w, h } : opaqueBox(px, w, h, trim);
    const image = await createImageBitmap(new ImageData(px, w, h), box.x, box.y, box.w, box.h);
    port.postMessage({ n, image, box }, [image]);
  } catch (e) {
    port.postMessage({ n, error: String(e) });
  }
};
