// Renders the live player to a WebM, one frame at a time: bun webm/export-live.ts [--site out/site] [--out out/perf/live.webm]
// It steps the player's own audio clock by 1/30 s and waits for each draw, so a slow computer drops nothing. The picture is
// what a visitor sees, with bloom, halation and grain. The published app/public/bite-the-octagon.webm was made this way.
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { arg, launch, open, root, scenes, serve } from './live-page';

const site = resolve(root, arg('site', 'out/site')), file = resolve(root, arg('out', 'out/perf/live.webm'));
const W = 1280, H = 720, length = (await scenes()).at(-1)!.end, frames = Number(arg('frames', String(Math.floor(length * 30))));
mkdirSync(dirname(file), { recursive: true });
const ff = Bun.spawn(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', '30', '-i', '-',
  '-i', join(root, 'projects/octagon/user_input/mix.wav'), '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', '-crf', '24', '-b:v', '0', '-row-mt', '1', '-cpu-used', '3', '-g', '60',
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-vf', 'scale=out_color_matrix=bt709:out_range=tv',
  '-c:a', 'libopus', '-b:a', '160k', '-cues_to_front', '1', file], { stdin: 'pipe', stderr: 'inherit' });
const server = serve(site, { '/__frame': async r => { ff.stdin.write(new Uint8Array(await r.arrayBuffer())); await ff.stdin.flush(); return new Response('ok'); } });
const browser = await launch(false);
try {
  const { page, messages } = await open(browser, 'desktop', { init: `(()=>{
    window.__clock=0; window.__drawn=0;
    Object.defineProperty(BaseAudioContext.prototype,'currentTime',{get(){return window.__clock}});
    const p=WebGL2RenderingContext.prototype,f=p.fenceSync; p.fenceSync=function(...a){window.__drawn++;return f.apply(this,a)};
  })()` });
  await page.goto(`http://127.0.0.1:${server.port}/?project=octagon&playback=live`);
  await page.waitForFunction(() => document.documentElement.dataset.clipsReady === 'true', null, { timeout: 180000 });
  await page.click('#splash-play');
  const start = Date.now();
  await page.evaluate(async ([w, h, n]) => {
    const canvas = document.querySelector('canvas')!, c = document.createElement('canvas'), g = window as any;
    c.width = w!; c.height = h!;
    const x = c.getContext('2d', { willReadFrequently: true })!, rgb = new Uint8Array(w! * h! * 3);
    x.imageSmoothingQuality = 'high';
    for (let k = 0; k < n!; k++) {
      // A hair past the frame time, so 1/30 steps never round down to the frame before.
      g.__clock = k / 30 + 1e-5;
      const drawn = g.__drawn;
      // The first draw may have started before the clock moved. The second one cannot have.
      while (g.__drawn < drawn + 2) await new Promise(requestAnimationFrame);
      x.drawImage(canvas, 0, 0, w!, h!);
      const d = x.getImageData(0, 0, w!, h!).data;
      for (let i = 0, j = 0; i < d.length; i += 4) { rgb[j++] = d[i]!; rgb[j++] = d[i + 1]!; rgb[j++] = d[i + 2]!; }
      await fetch('/__frame', { method: 'POST', body: rgb });
    }
  }, [W, H, frames]);
  await ff.stdin.end();
  if (await ff.exited) throw Error('ffmpeg failed');
  console.log(`${frames} frames in ${((Date.now() - start) / 1000).toFixed(0)} s, ${(Bun.file(file).size / 1e6).toFixed(1)} MB: ${file}`);
  if (messages.length) console.log([...new Set(messages)].join('\n'));
} finally { await browser.close(); server.stop(true); }
