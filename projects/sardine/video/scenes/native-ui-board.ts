// Board of `@pve/engine/domnative`: a media player whose CSS the DOM interpreter of `@pve/engine/dom` refuses. The glass
// is `backdrop-filter`, the disc has a `clip-path` and a repeating gradient, the title is gradient text, the queue fades
// with a mask, a card stands in CSS 3D, the wave is an `<svg>` and the bar of light is a CSS animation.
// `bun run pve board video/scenes/native-ui-board.ts -p sardine --at 0.1,0.35,0.6,0.85 --sheet <png>`: one second of the
// board is `SECONDS` of the interface.
import * as THREE from 'three';
import { Scene, type Frame } from '@pve/engine/scene';
import { NO_FILM_POST } from '@pve/engine/post';
import { pixelCamera } from '@pve/engine/dom';
import { nativeUi, type NativeUi } from '@pve/engine/domnative';

const SECONDS = 4, FPS = 24;
const QUEUE = ['Platform 8', 'Last service', 'Moon over the yard', 'Tinned light', 'Return ticket'];

const CSS = `
*{box-sizing:border-box}
#app{position:absolute;left:60px;top:60px;width:560px;height:340px;border-radius:28px;overflow:hidden;font:15px Arial,sans-serif;color:#fff;
  background:radial-gradient(circle at 20% 20%,#ff8a5c,transparent 45%),radial-gradient(circle at 80% 70%,#3aa7ff,transparent 50%),#251a4a}
#disc{position:absolute;left:30px;top:40px;width:200px;height:200px;clip-path:circle(50%);background:repeating-radial-gradient(circle,#111 0 3px,#333 3px 6px)}
#disc::after{content:"";position:absolute;inset:70px;border-radius:50%;background:conic-gradient(#ff5c8a,#ffd35c,#5cffb0,#ff5c8a)}
#glass{position:absolute;left:130px;top:90px;width:400px;height:190px;border-radius:20px;padding:20px 24px;background:#ffffff22;border:1px solid #ffffff55;backdrop-filter:blur(14px) saturate(1.5)}
#title{font:900 40px Arial,sans-serif;background:linear-gradient(90deg,#ffd35c,#ff5c8a 50%,#5cd8ff);background-clip:text;color:transparent}
#queue{height:64px;overflow:hidden;line-height:22px;mask-image:linear-gradient(#000 40%,transparent)}
#bar{position:relative;height:8px;margin-top:14px;border-radius:4px;background:#0005;overflow:hidden}
#fill{height:100%;border-radius:4px;background:#ffd35c}
#bar::after{content:"";position:absolute;top:0;width:60px;height:100%;background:linear-gradient(90deg,transparent,#fff,transparent);animation:sweep 1.2s linear infinite}
@keyframes sweep{from{left:-60px}to{left:352px}}
svg{position:absolute;left:0;bottom:0}
#card{position:absolute;left:660px;top:90px;width:210px;height:260px;perspective:700px}
#face{width:100%;height:100%;border-radius:18px;padding:18px;font:700 26px Arial,sans-serif;color:#251a4a;background:linear-gradient(160deg,#ffe9b8,#ffb35c);filter:drop-shadow(0 14px 12px #0007)}
#face b{display:block;font-size:90px;mix-blend-mode:multiply;color:#ff5c8a}`;

const HTML = `<div id="app"><div id="disc"></div><svg width="560" height="70" viewBox="0 0 560 70"><path fill="none" stroke="#fff8" stroke-width="3"/></svg>
<div id="glass"><div id="title">Sardine Radio</div><div id="queue">${QUEUE.map((q) => `<div>${q}</div>`).join('')}</div><div id="bar"><div id="fill"></div></div></div></div>
<div id="card"><div id="face">Track <b>1</b></div></div>`;

export default class NativeUiBoard extends Scene {
  private ui!: NativeUi<'app' | 'card'>;
  private stage = new THREE.Scene();
  private cam = pixelCamera();

  override async init() {
    const start = this.ctx.start;
    this.ui = await nativeUi(this.ctx, {
      html: HTML, css: [CSS], width: 960, height: 480, fps: FPS * SECONDS,
      surfaces: { app: { el: '#app', res: 2.4 }, card: { el: '#card', res: 2.4 } },
      set(d, t) {
        const s = Math.max(0, t - start) * SECONDS;
        d.$('#fill').style.width = `${((s / SECONDS) * 100).toFixed(2)}%`;
        d.$('#disc').style.transform = `rotate(${(s * 90).toFixed(1)}deg)`;
        d.$('#queue').scrollTop = s * 12;
        d.$('#face').style.transform = `rotateY(${(s * 90 - 40).toFixed(1)}deg)`;
        d.$('#face b').textContent = String(1 + Math.floor(s));
        const wave = Array.from({ length: 57 }, (_, i) => `${i * 10} ${(35 + 24 * Math.sin(i * 0.4 + s * 3) * Math.sin((i / 56) * Math.PI)).toFixed(2)}`);
        d.$('path').setAttribute('d', `M${wave.join('L')}`);
        d.invalidate();
      },
    });
    const { app, card } = this.ui.surfaces;
    app.object.scale.setScalar(2.1);
    app.object.position.set(100, 180, 0);
    app.object.rotation.z = -0.03;
    card.object.scale.setScalar(2.1);
    card.object.position.set(1380, 260, 0);
    this.stage.add(app.object, card.object);
  }

  render(f: Frame, out: THREE.WebGLRenderTarget) {
    const r = this.ctx.renderer;
    this.ui.show(f.t);
    r.setRenderTarget(out);
    r.setClearColor('#d8d2c4', 1);
    r.clear();
    r.render(this.stage, this.cam);
    return NO_FILM_POST;
  }

  override dispose() { this.ui.dispose(); }
}
