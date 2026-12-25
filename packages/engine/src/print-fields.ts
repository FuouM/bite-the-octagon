// The soft noise of the print look (glsl/print.ts) for a player with light effects. The noise is smooth, so half the size holds it, and it changes
// 12 times a second at most. Drawn like that, the print pass reads two textures where it made up to 15 noise calls for each pixel,
// and all that is sharp (drawing, type, screens, grain) stays at the size of the frame.
import type * as THREE from 'three';
import { FSPass, H, W, makeRT } from './gl';

const HEAD = /* glsl */ `const vec2 RES = vec2(1920.0, 1080.0);`;
// (the same terms as printWander, printMottle, printPaper and printSpot: change them together)
// (1.12: what the fine noise loses between two samples)
const WANDER = /* glsl */ `${HEAD} uniform float uSeed;
void main() {
  vec2 px = vUv * RES; float s = uSeed;
  fragColor = vec4(fbm(px * 0.028 + vec2(s * 1.7, 3.1), 3), fbm(px * 0.028 + vec2(31.0, s * 1.3), 3), 1.12 * vec2(snoise(px * 0.21 + s * 3.0), snoise(px * 0.21 + 9.0 - s * 3.0)));
}`;
const PAPER = /* glsl */ `${HEAD}
void main() {
  vec2 px = vUv * RES;
  fragColor = vec4(fbm(px * 0.013 + 4.0, 2), fbm(vec2(px.x * 0.0025, px.y * 0.04), 2), fbm(px * 0.02 + 9.0, 3), 1.0);
}`;

export class PrintFields {
  private readonly wander = new FSPass(WANDER, { uSeed: { value: 0 } });
  private readonly paper = new FSPass(PAPER);
  private readonly wanderRT = makeRT(W, H, { pxScale: 0.5, depthBuffer: false });
  private readonly paperRT = makeRT(W, H, { pxScale: 0.5, depthBuffer: false });
  private seed = Number.NaN;
  /** The fields were drawn once. */
  ready = false;
  readonly uniforms = { uPrintWander: { value: this.wanderRT.texture as THREE.Texture }, uPrintPaper: { value: this.paperRT.texture as THREE.Texture } };

  /** Makes the fields ready for a print with this seed. The render target stays as it was. */
  update(renderer: THREE.WebGLRenderer, seed: number) {
    if (this.ready && seed === this.seed) return;
    const keep = renderer.getRenderTarget();
    if (!this.ready) this.paper.render(renderer, this.paperRT);
    this.ready = true;
    this.seed = seed;
    this.wander.u.uSeed!.value = seed;
    this.wander.render(renderer, this.wanderRT);
    renderer.setRenderTarget(keep);
  }

  dispose() {
    for (const p of [this.wander, this.paper]) p.dispose();
    for (const t of [this.wanderRT, this.paperRT]) t.dispose();
  }
}
