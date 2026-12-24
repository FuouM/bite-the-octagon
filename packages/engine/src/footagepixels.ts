// The pixels of a decoded footage frame for a Canvas2D picture: the conversion and the search for the part that shows.
// No imports: the worker of footageFrames (footagepixels.worker.ts) runs this file off the main thread.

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

/** A part of a picture, in its pixels. */
export interface PixelBox { x: number; y: number; w: number; h: number }

/**
 * The part of an RGBA picture `w` x `h` that is not clear (an alpha of 1 in 255 is noise of the encoder), with up to `pad` clear pixels on each side (a picture that is
 * drawn scaled mixes its edge pixels with them). Its edges are on even pixels, so a half-size copy keeps its place. A
 * picture that is clear everywhere gives the first 2x2 pixels. `w` and `h` are even (4:2:0).
 */
export function opaqueBox(px: Uint8ClampedArray, w: number, h: number, pad = 0): PixelBox {
  const row = (y: number) => {
    for (let p = y * w * 4 + 3, end = p + w * 4; p < end; p += 4) if (px[p]! > 1) return true;
    return false;
  };
  let top = 0, bottom = h - 1;
  while (top < h && !row(top)) top++;
  if (top === h) return { x: 0, y: 0, w: 2, h: 2 };
  while (!row(bottom)) bottom--;
  let left = w, right = -1;
  for (let y = top; y <= bottom; y++) {
    const at = y * w * 4 + 3;
    for (let x = 0; x < left; x++) if (px[at + x * 4]! > 1) left = x;
    for (let x = w - 1; x > right; x--) if (px[at + x * 4]! > 1) right = x;
  }
  const x = Math.max(0, left - pad) & ~1, y = Math.max(0, top - pad) & ~1;
  return { x, y, w: (Math.min(w, right + 1 + pad) + 1 & ~1) - x, h: (Math.min(h, bottom + 1 + pad) + 1 & ~1) - y };
}
