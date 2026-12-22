// Board of `@pve/engine/print`: a test picture (a grey ramp, a hue ramp, flat fills, type and a ball) as it is, and
// printed with several sets of inks. `lt` picks the setting: 0 the picture, 0.2 pink yellow blue black, 0.4 red and teal,
// 0.6 one blue, 0.8 a coarse black screen with no wear.
// `bun run pve board video/scenes/print-board.ts -p sardine --at 0,0.2,0.4,0.6,0.8 --cols 2 --sheet <png>`.
import type * as THREE from 'three';
import { Scene, type Frame } from '@pve/engine/scene';
import { clearRT, Layer2D, makeRT } from '@pve/engine/gl';
import { NO_FILM_POST } from '@pve/engine/post';
import { LIN } from '@pve/engine/palette';
import { F, font } from '@pve/engine/type';
import { hexToLinear } from '@pve/engine/util';
import { PrintPass, RISO, type PrintLook } from '@pve/engine/print';

const GROUND = '#e8e4da';
const FILLS = ['#ff3b30', '#ff9500', '#ffd60a', '#34c759', '#32ade6', '#5856d6', '#af52de', '#8a5a34', '#ffffff', '#000000'];

export default class PrintBoard extends Scene {
  private layer = new Layer2D();
  private rt = makeRT();
  private prints: { p: PrintPass; look: PrintLook }[] = [];

  override init() {
    const set = (names: (keyof typeof RISO)[], look: PrintLook = {}) => ({ p: new PrintPass({ inks: names.map((n) => ({ color: RISO[n] })) }), look: { white: hexToLinear(GROUND), ...look } });
    this.prints = [
      set(['pink', 'yellow', 'blue', 'black']), set(['red', 'teal']), set(['blue']), set(['black'], { cell: 14, register: 0, bleed: 0, wear: 0 }),
    ];
    const c = this.layer.ctx;
    c.fillStyle = GROUND;
    c.fillRect(0, 0, 1920, 1080);
    const ramp = (y: number, h: number, stops: string[]) => {
      const g = c.createLinearGradient(80, 0, 1840, 0);
      stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
      c.fillStyle = g;
      c.fillRect(80, y, 1760, h);
    };
    ramp(60, 120, ['#000', '#fff']);
    ramp(200, 120, ['#f00', '#ff0', '#0f0', '#0ff', '#00f', '#f0f', '#f00']);
    FILLS.forEach((f, i) => { c.fillStyle = f; c.fillRect(80 + i * 176, 340, 166, 150); });
    c.fillStyle = '#111';
    c.font = font(F.archivo(100, 700), 150);
    c.fillText('SARDINE', 80, 680);
    c.font = font(F.serif(600), 44);
    c.fillText('Last service from platform 8, every night but Sunday', 84, 770);
    const ball = c.createRadialGradient(1480, 640, 20, 1560, 740, 250);
    ball.addColorStop(0, '#ffe9c9');
    ball.addColorStop(0.45, '#ff7a45');
    ball.addColorStop(1, '#2b1a55');
    c.fillStyle = ball;
    c.beginPath();
    c.arc(1560, 760, 240, 0, 7);
    c.fill();
  }

  render(f: Frame, out: THREE.WebGLRenderTarget) {
    const { renderer, comp } = this.ctx, k = Math.round(f.lt * 5) - 1, target = k < 0 ? out : this.rt;
    clearRT(renderer, target, LIN.ink);
    comp.draw(renderer, this.layer.upload(), target);
    const s = this.prints[Math.min(k, 3)];
    s?.p.render(renderer, this.rt.texture, out, f.t, s.look);
    return NO_FILM_POST;
  }

  override dispose() {
    this.layer.dispose();
    this.rt.dispose();
    for (const s of this.prints) s.p.dispose();
  }
}
