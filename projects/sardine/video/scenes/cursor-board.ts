// Board of `@pve/engine/cursor` and `@pve/engine/typing`: a search box that is clicked and typed into (one key goes
// wrong), a slider that is dragged and a button that is pressed. The dots are the cursor's place on each 1/60 s: far apart
// where it is fast. The second of the board shows 8 s.
// `bun run pve board video/scenes/cursor-board.ts -p sardine --at 0.2,0.45,0.7,0.99 --cols 2 --sheet <png>`.
import type * as THREE from 'three';
import { Scene, type Frame } from '@pve/engine/scene';
import { clearRT, Layer2D } from '@pve/engine/gl';
import { NO_FILM_POST } from '@pve/engine/post';
import { LIN, rgba } from '@pve/engine/palette';
import { F, font } from '@pve/engine/type';
import { cursorTrack, drawCursor } from '@pve/engine/cursor';
import { typing } from '@pve/engine/typing';

const BOX = { x: 260, y: 220, w: 900, h: 84 }, BTN = { x: 1300, y: 760, w: 300, h: 96 };
const RAIL = { x0: 360, x1: 1160, y: 560 };
const over = (b: { x: number; y: number; w: number; h: number }, x: number, y: number) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h;

export default class CursorBoard extends Scene {
  private layer = new Layer2D();
  private cursor = cursorTrack([
    { at: 0.8, to: [520, 264], click: 'left' },
    { at: 4.4, to: [RAIL.x0, RAIL.y] },
    { at: 4.6, to: [RAIL.x1 - 120, RAIL.y], drag: 1.1 },
    { at: 6.8, to: [1450, 812], click: 'left' },
  ], { start: [1700, 950], seed: 2 });
  private typed = typing('last train to osaka', { at: 1.1, speed: 9, mistakes: 1, seed: 5 });

  render(f: Frame, out: THREE.WebGLRenderTarget) {
    const { renderer, comp } = this.ctx, c = this.layer.ctx, t = f.lt * 8, p = this.cursor.at(t), k = this.typed.at(t);
    clearRT(renderer, out, LIN.ink);
    this.layer.clear();
    c.lineWidth = 3;
    c.strokeStyle = c.fillStyle = rgba('bone');
    c.strokeRect(BOX.x, BOX.y, BOX.w, BOX.h);
    c.font = font(F.mono(400), 40);
    c.fillText(k.text, BOX.x + 28, BOX.y + 56);
    if (t > 0.8 && t < 6.8 && k.caret) c.fillRect(BOX.x + 30 + c.measureText(k.text).width, BOX.y + 20, 3, 46);
    c.fillRect(RAIL.x0, RAIL.y - 2, RAIL.x1 - RAIL.x0, 4);
    // the knob is under the cursor while act 2 holds it, and stays where it was left
    const knob = this.cursor.at(Math.min(5.7, Math.max(4.6, t))).x;
    c.fillRect(knob - 14, RAIL.y - 28, 28, 56);
    const pressed = t > 6.8 && t < 6.95;
    c.fillStyle = rgba(pressed ? 'bone' : 'signal');
    c.fillRect(BTN.x, BTN.y + (pressed ? 4 : 0), BTN.w, BTN.h);
    c.fillStyle = rgba('ink');
    c.fillText('Search', BTN.x + 78, BTN.y + 62 + (pressed ? 4 : 0));
    c.fillStyle = rgba('signal');
    for (let u = 0; u < t; u += 1 / 60) { const q = this.cursor.at(u); c.fillRect(q.x - 2, q.y - 2, 4, 4); }
    drawCursor(c, p, { shape: over(BOX, p.x, p.y) ? 'text' : over(BTN, p.x, p.y) ? 'hand' : 'arrow', size: 44, ring: rgba('bone') });
    comp.draw(renderer, this.layer.upload(), out);
    return NO_FILM_POST;
  }

  override dispose() { this.layer.dispose(); }
}
