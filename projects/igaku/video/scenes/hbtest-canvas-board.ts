// The first part of hbtest-board.ts drawn the current pve way, for comparison: ~1500 moving lyric glyphs in a
// Canvas2D Layer2D (the same subset Noto Sans JP variable font as a FontFace), raster again every frame.
// The glyph places come from the same layout (_hbtest.ts). T = lt over the one-second board.
import type * as THREE from 'three';
import { Scene, type Frame, type PostOverrides } from '@pve/engine/scene';
import { clearRT, Layer2D } from '@pve/engine/gl';
import { LIN, rgba } from '@pve/engine/palette';
import { loadHb } from '@pve/engine/hbtext';
import { layout, pose, SANS_ID, type Placed } from './_hbtest';

const FAMILY = 'HbTestSans';

export default class HbTestCanvas extends Scene {
  private layer = new Layer2D();
  private placed: Placed[] = [];

  override async init() {
    const face = new FontFace(FAMILY, `url(${this.ctx.asset(SANS_ID)})`, { weight: '100 900' });
    await face.load();
    document.fonts.add(face);
    const hb = await loadHb(this.ctx.asset('igaku-hb'));
    this.placed = layout(await hb.font(this.ctx.asset(SANS_ID)), this.ctx.lyrics);
  }

  render(f: Frame, out: THREE.WebGLRenderTarget): PostOverrides {
    const { renderer, comp } = this.ctx;
    clearRT(renderer, out, LIN.ink);
    const c = this.layer.ctx;
    this.layer.clear();
    c.fillStyle = rgba('bone');
    c.textBaseline = 'alphabetic';
    this.placed.forEach((p, i) => {
      const q = pose(p, i, f.lt);
      c.save();
      c.translate(q.x, q.y);
      c.rotate(q.rot);
      c.font = `${q.wght} ${q.size}px ${FAMILY}`;
      c.fillText(p.ch, 0, 0);
      c.restore();
    });
    comp.draw(renderer, this.layer.upload(), out);
    return { bloom: 0, halation: 0, grain: 0, ca: 0, vignette: 0 };
  }
}
