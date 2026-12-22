// Board of `@pve/engine/textblock`: three glosses and three written lines of the song, broken by a greedy wrap, as `rag`
// and as `balance`, in one column each. The words show in the order they are sung, over the second of the board: no word
// moves to another row later. `bun run pve board video/scenes/textblock-board.ts -p igaku --at 0.3,0.99 --sheet <png>`.
import type * as THREE from 'three';
import { Scene, type Frame } from '@pve/engine/scene';
import { clearRT, Layer2D } from '@pve/engine/gl';
import { NO_FILM_POST } from '@pve/engine/post';
import { LIN, rgba } from '@pve/engine/palette';
import { drawBlock, glossParts, textBlock, writtenParts, type BreakMode, type TextBlock } from '@pve/engine/textblock';

const FAMILY = 'TextBlockBoard', MODES: BreakMode[] = ['greedy', 'rag', 'balance'];
const COL = 560, X0 = 90, STEP = 620;
const EN = { px: 34, lead: 42, top: 170 }, JP = { px: 44, lead: 56, top: 620 };

interface Item { b: TextBlock; x: number; y: number; font: string; t0: number; t1: number }

export default class TextBlockBoard extends Scene {
  private layer = new Layer2D();
  private items: Item[] = [];

  override async init() {
    const face = new FontFace(FAMILY, `url(${this.ctx.asset('noto-sans-jp-wght')})`, { weight: '100 900' });
    document.fonts.add(await face.load());
    const c = this.layer.ctx, lines = this.ctx.lyrics.lines.filter((l) => l.written);
    const block = (kind: 'en' | 'jp') => {
      const o = kind === 'en' ? EN : JP;
      const font = `600 ${o.px}px ${FAMILY}`;
      c.font = font;
      const width = (s: string) => c.measureText(s).width;
      // the texts whose greedy wrap leaves the shortest last line
      const texts = [...new Map(lines.map((l) => [kind === 'en' ? l.written!.en : l.written!.jp, l])).values()]
        .map((l) => ({ p: kind === 'en' ? glossParts(l) : writtenParts(l), l }))
        .map((x) => ({ ...x, g: textBlock(x.p, width, { max: COL, leading: o.lead, mode: 'greedy' }) }))
        .filter((x) => x.g.lines.length > 1)
        .sort((a, b) => a.g.lines.at(-1)!.w - b.g.lines.at(-1)!.w).slice(0, 3);
      MODES.forEach((mode, k) => texts.forEach(({ p, l }, i) => {
        this.items.push({ b: textBlock(p, width, { max: COL, leading: o.lead, mode }), x: X0 + k * STEP, y: o.top + i * (o.lead * 2 + 50), font, t0: l.start, t1: l.end });
      }));
    };
    block('en');
    block('jp');
  }

  render(f: Frame, out: THREE.WebGLRenderTarget) {
    const { renderer, comp } = this.ctx, c = this.layer.ctx;
    clearRT(renderer, out, LIN.ink);
    this.layer.clear();
    MODES.forEach((m, k) => {
      c.font = `400 26px ${FAMILY}`;
      c.fillStyle = rgba('signal');
      c.fillText(m, X0 + k * STEP, 80);
      c.fillRect(X0 + k * STEP + COL, 110, 2, 900);
    });
    c.fillStyle = rgba('bone');
    for (const i of this.items) {
      c.font = i.font;
      drawBlock(c, i.b, i.x, i.y, i.t0 + (i.t1 - i.t0) * f.lt);
    }
    comp.draw(renderer, this.layer.upload(), out);
    return NO_FILM_POST;
  }

  override dispose() { this.layer.dispose(); }
}
