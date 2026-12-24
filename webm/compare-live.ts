// Holds the live player on fixed frames in every scene and compares them with the reference WebM.
//   bun webm/compare-live.ts [--profile desktop|mobile] [--site out/site]
//   --save name      also keep these live frames in out/perf/frames-name
//   --against name   also compare with kept live frames. This one is strict: it has no video compression to forgive
// The published WebM is a 720p30 recording of the live desktop player (export-live.ts), so it judges the whole look. Each
// live frame must also look more like its own WebM frame than like the frames around it, which judges pose and timing.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { arg, launch, open, root, scenes, seek, SEEK_INIT, serve, type ProfileName } from './live-page';

const W = 1280, H = 720, SIZE = W * H * 3;
// Measured on all 61 frames: desktop .994, 2.1 and 4 at worst, mobile .957, 2.8 and 26. Phones draw 960x540 from smaller clips.
export const LIMITS = { desktop: { ssim: .985, colour: 3.5, tile: 8 }, mobile: { ssim: .945, colour: 4, tile: 32 } };
/** How much better a neighbouring WebM frame may score. Held poses make neighbours equal, and compression adds a little noise. */
const TIMING = .003;
const STRICT = { ssim: .985, colour: 1.5, tile: 14 };

/** Tenths of a second, so each one is an exact frame of the 30 fps film: three per scene, then four held blinks. */
export async function moments() {
  const spans = await scenes(), list: { scene: string; at: number }[] = [];
  for (const s of spans) {
    const first = Math.ceil(s.start * 10 + .5), last = Math.floor(s.end * 10 - .5);
    for (const k of [.15, .5, .85]) list.push({ scene: s.id, at: Math.round(first + (last - first) * k) });
  }
  for (const at of [44, 67, 100, 136]) list.push({ scene: spans.findLast(s => s.start <= at / 10)!.id + ' blink', at });
  return list;
}

type Score = { ssim: number; colour: number; tile: number };
/** Average to 320x180 first. That removes grain and compression noise and keeps shapes. */
function shrink(rgb: Uint8Array) {
  const w = W / 4, h = H / 4, out = new Float32Array(w * h * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const from = (y * W + x) * 3, to = ((y >> 2) * w + (x >> 2)) * 3;
    for (let c = 0; c < 3; c++) out[to + c]! += rgb[from + c]! / 16;
  }
  return out;
}
export function score(a: Uint8Array, b: Uint8Array): Score {
  const A = shrink(a), B = shrink(b), w = W / 4, h = H / 4, n = w * h;
  const la = new Float32Array(n), lb = new Float32Array(n);
  let colour = 0;
  for (let i = 0; i < n; i++) {
    la[i] = .213 * A[i * 3]! + .715 * A[i * 3 + 1]! + .072 * A[i * 3 + 2]!;
    lb[i] = .213 * B[i * 3]! + .715 * B[i * 3 + 1]! + .072 * B[i * 3 + 2]!;
    for (let c = 0; c < 3; c++) colour += Math.abs(A[i * 3 + c]! - B[i * 3 + c]!) / (3 * n);
  }
  let ssim = 0, windows = 0, tile = 0;
  for (let y = 0; y + 8 <= h; y += 4) for (let x = 0; x + 8 <= w; x += 4) {
    let ma = 0, mb = 0, aa = 0, bb = 0, ab = 0, diff = 0;
    for (let j = 0; j < 8; j++) for (let k = 0; k < 8; k++) {
      const i = (y + j) * w + x + k, p = la[i]!, q = lb[i]!;
      ma += p; mb += q; aa += p * p; bb += q * q; ab += p * q; diff += Math.abs(p - q);
    }
    ma /= 64; mb /= 64; aa = aa / 64 - ma * ma; bb = bb / 64 - mb * mb; ab = ab / 64 - ma * mb;
    ssim += ((2 * ma * mb + 6.5) * (2 * ab + 58.5)) / ((ma * ma + mb * mb + 6.5) * (aa + bb + 58.5));
    windows++; tile = Math.max(tile, diff / 64);
  }
  return { ssim: ssim / windows, colour, tile };
}

/** Frame `at * 3` of the WebM as RGB, and the three on each side of it. */
async function reference(file: string, list: { at: number }[]) {
  const frames = [...new Set(list.flatMap(m => [-3, -2, -1, 0, 1, 2, 3].map(d => m.at * 3 + d)))].sort((a, b) => a - b);
  // One term per run of frames: FFmpeg refuses a sum of several hundred terms.
  const runs = frames.filter(f => !frames.includes(f - 1)).map(from => { let to = from; while (frames.includes(to + 1)) to++; return `between(n\\,${from}\\,${to})`; });
  const ff = Bun.spawn(['ffmpeg', '-v', 'error', '-i', file, '-an', '-vf', `select='${runs.join('+')}',scale=${W}:${H}:flags=area`,
    '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { stdout: 'pipe', stderr: 'inherit' });
  const raw = new Uint8Array(await new Response(ff.stdout).arrayBuffer());
  if (await ff.exited || raw.length !== frames.length * SIZE) throw Error(`ffmpeg returned ${raw.length / SIZE} of ${frames.length} frames`);
  return new Map(frames.map((f, i) => [f, raw.subarray(i * SIZE, (i + 1) * SIZE)]));
}

/** The picture on screen for each moment, read back from the player's own canvas. */
export async function capture(site: string, profile: ProfileName, list: { at: number }[], query = '') {
  let received: Uint8Array | undefined;
  const server = serve(site, { '/__frame': async r => { received = new Uint8Array(await r.arrayBuffer()); return new Response('ok'); } });
  const browser = await launch(false);
  try {
    // Count finished draws, so a frame is only read after the seek has reached the canvas.
    const { page, messages } = await open(browser, profile, { throttle: false, init: SEEK_INIT + `;(()=>{const p=WebGL2RenderingContext.prototype,f=p.fenceSync;window.__drawn=0;p.fenceSync=function(...a){window.__drawn++;return f.apply(this,a)}})()` });
    await page.goto(`http://127.0.0.1:${server.port}/?project=octagon&playback=live${query}`);
    await page.waitForFunction(() => document.documentElement.dataset.clipsReady === 'true' && document.documentElement.dataset.rasters !== 'working', null, { timeout: 180000 });
    await page.evaluate(() => { document.getElementById('splash')!.hidden = true; });
    const shots = new Map<number, Uint8Array>();
    for (const { at } of list) {
      if (shots.has(at)) continue;
      const before = await page.evaluate(() => (window as any).__drawn);
      await seek(page, at);
      await page.waitForFunction(n => (window as any).__drawn > n, before, { timeout: 20000 });
      await page.waitForTimeout(60);
      const state = await page.evaluate(async ([w, h]) => {
        const canvas = document.querySelector('canvas')!, c = document.createElement('canvas');
        c.width = w!; c.height = h!;
        const x = c.getContext('2d', { willReadFrequently: true })!;
        x.imageSmoothingQuality = 'high';
        x.drawImage(canvas, 0, 0, w!, h!);
        const rgba = x.getImageData(0, 0, w!, h!).data, rgb = new Uint8Array(w! * h! * 3);
        for (let i = 0, j = 0; i < rgba.length; i += 4) { rgb[j++] = rgba[i]!; rgb[j++] = rgba[i + 1]!; rgb[j++] = rgba[i + 2]!; }
        await fetch('/__frame', { method: 'POST', body: rgb });
        return { at: Number(document.getElementById('seek')!.getAttribute('aria-valuenow')), backup: !!document.querySelector('[data-live-recovery],[data-playback-backup]') };
      }, [W, H]);
      if (state.at !== at) throw Error(`Asked for ${at / 10} s, the player shows ${state.at / 10} s`);
      if (state.backup) throw Error(`The player fell back at ${at / 10} s`);
      shots.set(at, received!);
    }
    const fallback = await page.evaluate(() => document.documentElement.dataset.previewFallback);
    if (fallback) messages.push('error: a clip stayed on its preview');
    return { shots, messages: [...new Set(messages)] };
  } finally { await browser.close(); server.stop(true); }
}

/** Reference above, live below. */
async function sheet(file: string, rows: { a: Uint8Array; b: Uint8Array }[]) {
  const w = W / 4, h = H / 4, n = rows.length, cols = Math.min(4, n), lines = Math.ceil(n / cols), out = new Uint8Array(cols * w * lines * h * 2 * 3);
  rows.forEach(({ a, b }, i) => [a, b].forEach((full, k) => {
    const small = shrink(full), ox = (i % cols) * w, oy = (Math.floor(i / cols) * 2 + k) * h;
    for (let y = 0; y < h; y++) for (let x = 0; x < w * 3; x++) out[((oy + y) * cols * w + ox) * 3 + x] = small[y * w * 3 + x]!;
  }));
  const ff = Bun.spawn(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${cols * w}x${lines * h * 2}`, '-i', '-', file], { stdin: new Blob([out]), stderr: 'inherit' });
  await ff.exited;
}

if (import.meta.main) {
  const profile = arg('profile', 'desktop') as ProfileName, site = resolve(root, arg('site', 'out/site'));
  const save = arg('save'), against = arg('against'), out = join(root, 'out/perf');
  mkdirSync(out, { recursive: true });
  const list = await moments();
  const [webm, live] = await Promise.all([reference(resolve(root, arg('webm', 'app/public/bite-the-octagon.webm')), list), capture(site, profile, list, arg('query'))]);
  const kept = (name: string, at: number) => join(out, `frames-${name}-${profile}`, `${at}.rgb`);
  if (save) { mkdirSync(join(out, `frames-${save}-${profile}`), { recursive: true }); for (const [at, rgb] of live.shots) writeFileSync(kept(save, at), rgb); }
  const rows = [], failed: string[] = [];
  for (const m of list) {
    const b = live.shots.get(m.at)!, a = webm.get(m.at * 3)!, s = score(a, b);
    const near = [-3, -2, -1, 1, 2, 3].map(d => ({ d, ssim: score(webm.get(m.at * 3 + d)!, b).ssim })).sort((x, y) => y.ssim - x.ssim)[0]!;
    const late = near.ssim > s.ssim + TIMING ? near.d : 0;
    const old = against ? new Uint8Array(await Bun.file(kept(against, m.at)).arrayBuffer()) : null, d = old ? score(old, b) : null;
    const bad = (x: Score, l: Score) => x.ssim < l.ssim || x.colour > l.colour || x.tile > l.tile;
    const wrong = [bad(s, LIMITS[profile]) && 'webm', late && `closer to frame ${late > 0 ? '+' : ''}${late}`, d && bad(d, STRICT) && against].filter(Boolean).join(', ');
    if (wrong) failed.push(`${m.scene} ${m.at / 10}`);
    rows.push({ ...m, s, d, a: d && wrong === against ? old! : a, b, wrong });
  }
  const f = (x: Score) => `${x.ssim.toFixed(3)} ${x.colour.toFixed(1).padStart(5)} ${x.tile.toFixed(0).padStart(4)}`;
  console.log(`${profile}  scene            time    ssim  colour tile (WebM)${against ? `   ssim  colour tile (${against})` : ''}`);
  for (const r of rows) console.log(`  ${r.wrong ? 'FAIL' : ' ok '}  ${r.scene.padEnd(15)} ${(r.at / 10).toFixed(1).padStart(5)}   ${f(r.s)}${r.d ? '           ' + f(r.d) : ''}${r.wrong ? '   ' + r.wrong : ''}`);
  const worst = [...rows].sort((x, y) => Number(!!y.wrong) - Number(!!x.wrong) || (x.d ?? x.s).ssim - (y.d ?? y.s).ssim).slice(0, 8);
  await sheet(join(out, `compare-${profile}.png`), worst);
  const errors = live.messages.filter(m => !m.startsWith('warning'));
  if (live.messages.length) console.log('console:\n  ' + live.messages.join('\n  '));
  console.log(`${rows.length - failed.length} of ${rows.length} frames match in ${new Set(rows.map(r => r.scene.split(' ')[0])).size} scenes. Lowest eight: out/perf/compare-${profile}.png`);
  if (failed.length || errors.length) process.exit(1);
}
