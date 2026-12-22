// A lab board of the engine's 2D light (`Radiance`), no clip of the video. It shows the look, and it checks the light
// against a brute-force march of 512 rays for each cell. The time in the board picks the view:
//   0 to 0.2    lamps, walls and smoked glass
//   0.2 to 0.4  a line of type as the lamp, with bars in front of it
//   0.4 to 0.6  the light of the check scene, from the sweep (8 px cells, so that the march ends in seconds)
//   0.6 to 0.8  the same light from the march
//   0.8 to 1    the difference, times 8, with the error as a number
// `PVE_FRAME_TIMEOUT=600 bun run pve board video/scenes/radiance-lab.ts -p igaku --at 0.1,0.3,0.5,0.7,0.9 --sheet <out.png>`
import type * as THREE from 'three';
import { Scene, type Frame, type PostOverrides } from '@pve/engine/scene';
import { NO_FILM_POST } from '@pve/engine/post';
import { FSPass, Layer2D, W, clearRT, makeRT } from '@pve/engine/gl';
import { Radiance } from '@pve/engine/radiance';
import { F, font } from '@pve/engine/type';

const CHECK_CELL = 8;

/** The march: the truth for the same cells. Every ray walks in half cells until it leaves the picture. */
const MARCH = /* glsl */ `
uniform sampler2D cells;
void main() {
  vec2 grid = vec2(textureSize(cells, 0));
  vec3 sum = vec3(0.0);
  const int RAYS = 512;
  for (int i = 0; i < RAYS; i++) {
    float a = 6.28318530718 * (float(i) + 0.5) / float(RAYS), open = 1.0;
    vec2 dir = vec2(cos(a), sin(a)), p = gl_FragCoord.xy + dir * 0.75;
    for (int s = 0; s < 1200 && open > 1e-3; s++) {
      vec2 edge = min(p, grid - p) + 0.5;
      if (min(edge.x, edge.y) <= 0.0) break;
      vec4 c = texture(cells, p / grid) * sat(edge.x) * sat(edge.y);
      float k = c.a > 1e-4 ? (1.0 - pow(1.0 - min(c.a, 1.0), 0.5)) / c.a : 0.5;
      sum += open * c.rgb * k;
      open *= 1.0 - c.a * k;
      p += dir * 0.5;
    }
  }
  fragColor = vec4(sum / float(RAYS), 1.0);
}`;

const SHOW = /* glsl */ `
uniform sampler2D a, b;
uniform float uDiff;
void main() {
  vec3 v = texture(a, vUv).rgb;
  if (uDiff > 0.0) v = abs(v - texture(b, vUv).rgb) * uDiff;
  fragColor = vec4(v, 1.0);
}`;

export default class RadianceLab extends Scene {
  private look = new Radiance({ cell: 4 });
  private check = new Radiance({ cell: CHECK_CELL });
  private emit = new Layer2D();
  private walls = new Layer2D();
  private note = new Layer2D();
  private paper = makeRT();
  private truth = makeRT(this.check.light.width, this.check.light.height, { pxScale: 1, depthBuffer: false });
  private march = new FSPass(MARCH, { cells: { value: null } });
  private show = new FSPass(SHOW, { a: { value: null }, b: { value: null }, uDiff: { value: 0 } });

  private disc(c: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
    c.fillStyle = color;
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
  }

  private lamps() {
    this.emit.clear(); this.walls.clear();
    const e = this.emit.ctx, w = this.walls.ctx;
    this.disc(e, 440, 360, 36, '#ff9a3c');
    this.disc(e, 1480, 760, 56, '#46a6ff');
    this.disc(e, 1000, 160, 16, '#fff4e0');
    w.fillStyle = '#000';
    w.fillRect(704, 360, 32, 240);
    w.fillRect(936, 588, 208, 24);
    w.fillRect(1248, 288, 64, 64);
    w.fillRect(1672, 320, 16, 320);
    for (let i = 0; i < 9; i++) w.fillRect(552 + i * 56, 732, 16, 16);
    this.disc(w, 800, 860, 64, '#000');
    this.disc(w, 1320, 940, 44, 'rgba(0,0,0,0.4)');
  }

  private type() {
    this.emit.clear(); this.walls.clear();
    const e = this.emit.ctx, w = this.walls.ctx;
    e.textAlign = 'center';
    e.font = font(F.archivo(100, 700), 250);
    e.fillStyle = '#ff5a36';
    e.fillText('LIGHT', W / 2, 520);
    w.fillStyle = '#000';
    for (let i = 0; i < 22; i++) w.fillRect(60 + i * 84, 640, 22, 40);
  }

  /** The root mean square error of the sweep as a part of the march, over the cells with no wall. */
  private error(r: THREE.WebGLRenderer) {
    const { width: w, height: h } = this.truth, n = w * h * 4;
    const read = (rt: THREE.WebGLRenderTarget) => { const d = new Uint16Array(n); r.readRenderTargetPixels(rt, 0, 0, w, h, d); return d; };
    const half = (v: number) => { const e = (v >> 10) & 31, m = v & 1023; return e ? 2 ** (e - 15) * (1 + m / 1024) : m * 2 ** -24; };
    const a = read(this.check.light), b = read(this.truth), s = read(this.check.shapes);
    let d2 = 0, t2 = 0, sa = 0, sb = 0;
    for (let i = 0; i < n; i++) {
      if (i % 4 === 3 || half(s[i | 3]!) > 0.05) continue;
      const x = half(a[i]!), y = half(b[i]!);
      d2 += (x - y) ** 2; t2 += y * y; sa += x; sb += y;
    }
    return { rms: Math.sqrt(d2 / t2), energy: sa / sb };
  }

  render(f: Frame, out: THREE.WebGLRenderTarget): PostOverrides {
    const r = this.ctx.renderer, view = Math.min(4, Math.floor(f.lt * 5 + 1e-6));
    if (view === 1) this.type(); else this.lamps();
    const emit = this.emit.upload(), walls = this.walls.upload();
    let text = '';
    if (view < 2) {
      this.look.solve(r, { emit, walls, gain: view ? 1.3 : 7 });
      clearRT(r, this.paper, [0.62, 0.6, 0.56]);
      this.look.apply(r, this.paper.texture, out, { ambient: 0.02, amount: 1 });
      this.ctx.comp.draw(r, walls, out);
      this.ctx.comp.draw(r, emit, out);
    } else {
      this.check.solve(r, { emit, walls, gain: 7 });
      if (view > 2) { this.march.u.cells!.value = this.check.shapes.texture; this.march.render(r, this.truth); }
      this.show.u.a!.value = view === 3 ? this.truth.texture : this.check.light.texture;
      this.show.u.b!.value = this.truth.texture;
      this.show.u.uDiff!.value = view === 4 ? 8 : 0;
      this.show.render(r, out);
      text = view === 2 ? 'sweep' : 'march, 512 rays';
      if (view === 4) {
        const e = this.error(r);
        text = `difference x 8   rms ${(100 * e.rms).toFixed(2)} %   energy ${(100 * e.energy).toFixed(2)} %`;
      }
    }
    if (text) {
      this.note.clear();
      this.note.ctx.font = font(F.mono(500), 40);
      this.note.ctx.fillStyle = '#fff';
      this.note.ctx.fillText(text, 48, 1040);
      this.ctx.comp.draw(r, this.note.upload(), out);
    }
    return NO_FILM_POST;
  }

  override dispose() {
    this.look.dispose(); this.check.dispose();
    this.emit.dispose(); this.walls.dispose(); this.note.dispose();
    this.paper.dispose(); this.truth.dispose(); this.march.dispose(); this.show.dispose();
  }
}
