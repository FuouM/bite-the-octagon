// Image assets as textures. A picture that a scene loads with an <img> element decodes when it is first drawn, which takes
// longer than a frame at 1080p: playback stops for it. `imageTexture` decodes in the background and uploads while the scene
// loads, so the first draw costs what every other draw costs.
import * as THREE from 'three';
import type { SceneCtx } from './scene';

export interface ImageTextureOptions {
  /** A file inside the asset, when the asset is a set. */
  file?: string;
  /** The pixels are colours (sRGB): the texture gives linear RGB. False for data such as a mask or a normal map. Default true. */
  srgb?: boolean;
  /** Smaller copies for a picture that shows below its size. Default true. */
  mipmaps?: boolean;
}

/**
 * The picture of image asset `id` as a texture that is ready to draw: decoded and on the GPU. Call it in Scene.init, and
 * write the id as a string literal. It reads PNG, JPEG, WebP and AVIF (no SVG). The texture is upright, with straight alpha.
 * `texture.image` holds the size only: the decoded pixels are freed after the upload. The scene disposes the texture.
 */
export async function imageTexture(ctx: Pick<SceneCtx, 'asset' | 'renderer'>, id: string, o: ImageTextureOptions = {}): Promise<THREE.Texture> {
  const name = o.file === undefined ? `'${id}'` : `'${id}' ${o.file}`;
  const res = await fetch(ctx.asset(id, o.file));
  if (!res.ok) throw new Error(`image ${name}: HTTP ${res.status}`);
  let bitmap: ImageBitmap;
  try {
    // (the upload cannot flip an ImageBitmap or keep its alpha straight: the decode does both)
    bitmap = await createImageBitmap(await res.blob(), { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch (e) {
    throw new Error(`image ${name}: the browser cannot decode it (PNG, JPEG, WebP and AVIF work): ${e instanceof Error ? e.message : e}`);
  }
  const { width, height } = bitmap;
  const tex = new THREE.Texture<{ width: number; height: number }>(bitmap);
  tex.flipY = false;
  tex.colorSpace = o.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  if (o.mipmaps === false) {
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
  }
  tex.needsUpdate = true;
  ctx.renderer.initTexture(tex);
  bitmap.close();
  tex.image = { width, height };
  return tex;
}
