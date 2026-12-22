// Board of `@pve/engine/hbtext` with the engine fonts: a word that zooms to 40 times its size and stays sharp, a line
// whose letters ride a wave, a line set by Canvas2D next to the same line on the GPU, and a field of small moving type.
// `bun run pve board video/scenes/hbtext-board.ts -p sardine --at 0.1,0.5,0.9 --sheet <png>`.
import type * as THREE from 'three';
import { Scene, type Frame } from '@pve/engine/scene';
import { clearRT, Layer2D } from '@pve/engine/gl';
import { NO_FILM_POST } from '@pve/engine/post';
import { LIN, rgba } from '@pve/engine/palette';
import { F, font } from '@pve/engine/type';
import { addText, CANVAS_GAMMA, GlyphAtlas, GlyphBatch, loadHb, type HbFont } from '@pve/engine/hbtext';

const LINE = 'Your AVATAR, “Tokyo” — 1984', SMALL = 'platform 8 last service return ticket ';

export default class HbTextBoard extends Scene {
  private layer = new Layer2D();
  private batch!: GlyphBatch;
  private sans!: HbFont;
  private serif!: HbFont;

  override async init() {
    const hb = await loadHb();
    this.sans = hb.family(F.archivo(100, 700));
    this.serif = hb.family(F.serif(600));
    this.batch = new GlyphBatch(new GlyphAtlas(), 4000);
    this.batch.gamma = CANVAS_GAMMA;
  }

  render(f: Frame, out: THREE.WebGLRenderTarget) {
    const { renderer, comp } = this.ctx, c = this.layer.ctx, b = this.batch, t = f.lt;
    clearRT(renderer, out, LIN.ink);
    b.clear();
    // the zoom, under the rest
    const px = 60 * 40 ** t;
    addText(b, this.serif, 'Sardine', { x: 1500, y: 300 + px * 0.2, size: px, align: 'center', color: LIN.signal, alpha: 0.5 });
    for (let r = 0; r < 12; r++) {
      addText(b, this.sans, SMALL.repeat(4), { x: 60 - t * 200 * (1 + (r % 3)), y: 700 + r * 28, size: 22, color: LIN.bone, alpha: 0.6 });
    }
    const wave = (o: { x: number; y: number; rot?: number }, g: { n: number }) => {
      const p = t * 9 + g.n * 0.45;
      o.y += 26 * Math.sin(p);
      o.rot = 0.22 * Math.cos(p);
    };
    addText(b, this.serif, 'every letter rides on its own', { x: 80, y: 520, size: 90, color: LIN.bone, each: wave });
    addText(b, this.sans, LINE, { x: 80, y: 280, size: 64, color: LIN.bone });
    b.render(renderer, out);
    this.layer.clear();
    c.fillStyle = rgba('bone');
    c.font = font(F.archivo(100, 700), 64);
    c.fillText(LINE, 80, 190);
    c.font = font(F.mono(400), 20);
    c.fillText('Canvas2D', 80, 110);
    c.fillText('hbtext', 80, 330);
    comp.draw(renderer, this.layer.upload(), out);
    return NO_FILM_POST;
  }

  override dispose() {
    this.layer.dispose();
    this.batch.dispose();
    this.batch.atlas.texture.dispose();
  }
}
