// hb-gpu test board (not in video.json): `pve board video/scenes/hbtest-board.ts --at a,b,c --sheet x.png`.
// The board is a one-second clip, so test time T = 3 * lt:
//   T in [0, 1)  ~1500 lyric glyphs (Noto Sans JP), each turning, scaling and stepping wght 100..900
//   T in [1, 2)  a zoom into one stroke edge of 診, 1x at T = 1 to 400x at T = 1.9 (held to 2)
//   T in [2, 3)  X-ray of 医学: fill, outline, on-curve points (squares) and off-curve points (dots)
//                from font.outline(), the wght axis sweeping 100..900
// Init prints the glyph and atlas counts as one console warning ('hbtest: ...').
import * as THREE from 'three';
import { Scene, type Frame, type PostOverrides } from '@pve/engine/scene';
import { clearRT, W, H } from '@pve/engine/gl';
import { LineBatch } from '@pve/engine/lines';
import { LIN } from '@pve/engine/palette';
import { GlyphAtlas, GlyphBatch, loadHb, type GlyphRef, type HbFont, type PathCmd } from '@pve/engine/hbtext';
import { layout, pose, SANS_ID, type Placed } from './_hbtest';

const ZOOM_MAX = 400;
const XRAY_SIZE = 760;

export default class HbTest extends Scene {
  protected font!: HbFont;
  protected atlas!: GlyphAtlas;
  protected batch!: GlyphBatch;
  protected placed: Placed[] = [];
  private lines = new LineBatch(40000, { blend: 'normal' });
  private zoomGid = 0;
  private zoomFocus = { x: 0, y: 0 };
  private xray: { gid: number; x: number }[] = [];
  private digits: GlyphRef[] = [];

  /** Test time from local time. */
  protected T(f: Frame) { return 3 * f.lt; }

  override async init() {
    const hb = await loadHb(this.ctx.asset('igaku-hb'));
    this.font = await hb.font(this.ctx.asset(SANS_ID));
    this.atlas = new GlyphAtlas(this.ctx.renderer);
    this.batch = new GlyphBatch(this.atlas, 4000);
    this.placed = layout(this.font, this.ctx.lyrics);
    // every glyph of the lyric set at the 9 wght steps
    const gids = [...new Set(this.placed.map((p) => p.gid))];
    for (let w = 100; w <= 900; w += 100) for (const g of gids) this.atlas.ref(this.font, g, { wght: w });
    const encoded = this.atlas.encoded;

    const z = this.font.shape('診').glyphs[0]!;
    this.zoomGid = z.gid;
    // focus: the middle of the longest straight edge of the glyph (a stroke side)
    let best = 0, px = 0, py = 0;
    for (const c of this.font.outline(z.gid)) {
      if (c[0] === 'L') {
        const d = Math.hypot(c[1] - px, c[2] - py);
        if (d > best) { best = d; this.zoomFocus = { x: (c[1] + px) / 2, y: (c[2] + py) / 2 }; }
      }
      if (c[0] !== 'Z') { px = c[c.length - 2] as number; py = c[c.length - 1] as number; }
    }
    const xs = this.font.shape('医学');
    const s = XRAY_SIZE / this.font.upem;
    const x0 = (W - xs.advance * s) / 2;
    this.xray = xs.glyphs.map((g) => ({ gid: g.gid, x: x0 + g.x * s }));
    this.digits = [...'0123456789x.'].map((ch) => this.atlas.ref(this.font, this.font.shape(ch).glyphs[0]!.gid));
    console.warn(`hbtest: ${this.placed.length} glyphs placed, ${gids.length} unique gids; ${encoded} encoded (9 wghts); ` +
      `atlas ${(this.atlas.bytes / 1024).toFixed(0)} KB (${this.atlas.used} texels, ` +
      `${(this.atlas.bytes / encoded / 1024).toFixed(2)} KB/glyph, texture 4096x${this.atlas.rows})`);
  }

  protected drawGlyphs(T: number) {
    const col = LIN.bone;
    this.placed.forEach((p, i) => {
      const q = pose(p, i, T);
      this.batch.add(this.atlas.ref(this.font, p.gid, { wght: q.wght }), { x: q.x, y: q.y, size: q.size, rot: q.rot, color: col });
    });
  }

  private label(text: string, x: number, y: number) {
    const keys = '0123456789x.';
    let cx = x;
    for (const ch of text) {
      const r = this.digits[keys.indexOf(ch)]!;
      this.batch.add(r, { x: cx, y, size: 40, color: LIN.signal });
      cx += 24;
    }
  }

  private drawZoom(T: number) {
    const u = Math.min(1, (T - 1) / 0.9);
    const zoom = Math.pow(ZOOM_MAX, u * u * (3 - 2 * u));
    const base = 700, s = base / this.font.upem * zoom;
    // the focus point goes from its place in the centred glyph to the frame centre
    const gx = (W - base) / 2, gy = H / 2 + base * 0.38;
    const fx0 = gx + this.zoomFocus.x * base / this.font.upem, fy0 = gy - this.zoomFocus.y * base / this.font.upem;
    const fx = fx0 + (W / 2 - fx0) * u, fy = fy0 + (H / 2 - fy0) * u;
    this.batch.add(this.atlas.ref(this.font, this.zoomGid), { x: fx - this.zoomFocus.x * s, y: fy + this.zoomFocus.y * s, size: s * this.font.upem, color: LIN.bone });
    this.label(`${zoom.toFixed(1)}x`, 60, 1020);
  }

  private drawXray(T: number, renderer: THREE.WebGLRenderer, out: THREE.WebGLRenderTarget) {
    const wght = 100 + 800 * Math.min(1, (T - 2) / 0.9);
    const s = XRAY_SIZE / this.font.upem, by = H / 2 + XRAY_SIZE * 0.36;
    const L = this.lines;
    L.clear();
    const fill: [number, number, number] = [LIN.bone[0] * 0.18, LIN.bone[1] * 0.18, LIN.bone[2] * 0.18];
    for (const g of this.xray) {
      this.batch.add(this.atlas.ref(this.font, g.gid, { wght }), { x: g.x, y: by, size: XRAY_SIZE, color: fill });
      const P = (x: number, y: number) => ({ x: g.x + x * s, y: by - y * s });
      let cur = P(0, 0);
      const on: { x: number; y: number }[] = [], off: { x: number; y: number }[] = [];
      let start = cur;
      for (const c of this.font.outline(g.gid, { wght }) as PathCmd[]) {
        if (c[0] === 'M') { cur = start = P(c[1], c[2]); on.push(cur); }
        else if (c[0] === 'L') { const e = P(c[1], c[2]); L.seg2(cur.x, cur.y, e.x, e.y, 2, LIN.bone); cur = e; on.push(e); }
        else if (c[0] === 'Q') {
          const k = P(c[1], c[2]), e = P(c[3], c[4]);
          L.seg2(cur.x, cur.y, k.x, k.y, 1, LIN.ash, 0.8); L.seg2(k.x, k.y, e.x, e.y, 1, LIN.ash, 0.8);
          let a = cur;
          for (let j = 1; j <= 12; j++) {
            const t = j / 12, m = 1 - t;
            const b = { x: m * m * cur.x + 2 * m * t * k.x + t * t * e.x, y: m * m * cur.y + 2 * m * t * k.y + t * t * e.y };
            L.seg2(a.x, a.y, b.x, b.y, 2, LIN.bone);
            a = b;
          }
          cur = e; off.push(k); on.push(e);
        } else if (c[0] === 'C') {
          const k1 = P(c[1], c[2]), k2 = P(c[3], c[4]), e = P(c[5], c[6]);
          L.seg2(cur.x, cur.y, k1.x, k1.y, 1, LIN.ash, 0.8); L.seg2(k2.x, k2.y, e.x, e.y, 1, LIN.ash, 0.8);
          let a = cur;
          for (let j = 1; j <= 16; j++) {
            const t = j / 16, m = 1 - t;
            const b = {
              x: m * m * m * cur.x + 3 * m * m * t * k1.x + 3 * m * t * t * k2.x + t * t * t * e.x,
              y: m * m * m * cur.y + 3 * m * m * t * k1.y + 3 * m * t * t * k2.y + t * t * t * e.y,
            };
            L.seg2(a.x, a.y, b.x, b.y, 2, LIN.bone);
            a = b;
          }
          cur = e; off.push(k1, k2); on.push(e);
        } else if (c[0] === 'Z') {
          if (cur.x !== start.x || cur.y !== start.y) L.seg2(cur.x, cur.y, start.x, start.y, 2, LIN.bone);
          cur = start;
        }
      }
      for (const p of on) L.seg2(p.x - 3.5, p.y, p.x + 3.5, p.y, 7, LIN.signal);
      for (const p of off) L.seg2(p.x, p.y, p.x, p.y, 7, LIN.acid);
    }
    this.label(`${wght.toFixed(0)}`, 60, 1020);
    return () => L.render(renderer, out);
  }

  render(f: Frame, out: THREE.WebGLRenderTarget): PostOverrides {
    const { renderer } = this.ctx;
    const T = this.T(f);
    clearRT(renderer, out, LIN.ink);
    this.batch.clear();
    let after: (() => void) | null = null;
    if (T < 1) this.drawGlyphs(T);
    else if (T < 2) this.drawZoom(T);
    else after = this.drawXray(T, renderer, out);
    this.batch.render(renderer, out);
    after?.();
    return { bloom: 0, halation: 0, grain: 0, ca: 0, vignette: 0 };
  }
}
