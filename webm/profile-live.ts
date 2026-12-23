// Measures the published player. bun webm/profile-live.ts --profile desktop|mobile [--site out/site] [--runs 3] [--deep] [--label name]
// To compare builds, name several: --site a,b. They take turns, so a busy or warm computer slows both alike.
// --pass cold|warm measures only that one.
// Each run is a first visit: it presses Play as soon as the page allows it (cold), then plays the song again
// with every clip decoded (warm). --deep adds GPU timers, a forced canvas flush and a CPU profile. Those cost
// time themselves, so read frame rates from the runs without it.
import { basename, join, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { arg, launch, open, root, scenes, serve, type ProfileName } from './live-page';

const name = arg('profile', 'desktop') as ProfileName;
const sites = arg('site', 'out/site').split(',').map(s => resolve(root, s)), only = arg('pass');
const runs = Number(arg('runs', '1')), deep = process.argv.includes('--deep'), label = arg('label', 'run');
const query = arg('query', '');
const out = join(root, 'out/perf');
mkdirSync(out, { recursive: true });

// Runs in the page before any of its code.
function instrument(deep: boolean) {
  const now = () => performance.now();
  const P: any = (window as any).__prof = {
    draws: [], raf: [], long: [], decode: [], copy: [], uploads: [], gpu: [], sync: {}, clips: [], play: [], stop: [], waits: 0, recoveries: 0, contextLost: 0,
  };
  let frame: any = null;
  const add = (key: string, ms: number) => {
    const s = P.sync[key] ??= { n: 0, ms: 0, inFrame: 0 };
    s.n++; s.ms += ms;
    if (frame) { s.inFrame += ms; frame[key] = (frame[key] ?? 0) + ms; }
  };
  const wrap = (proto: any, key: string, after: (ms: number, self: any, args: any[], start: number) => void, before?: (self: any, args: any[]) => void) => {
    const original = proto[key];
    proto[key] = function (...args: any[]) {
      before?.(this, args);
      const start = now();
      try { return original.apply(this, args); } finally { after(now() - start, this, args, start); }
    };
  };

  const c2d = CanvasRenderingContext2D.prototype;
  const flush = c2d.getImageData;
  for (const key of ['getImageData', 'putImageData', 'drawImage']) wrap(c2d, key, ms => add(key, ms));

  const gl = WebGL2RenderingContext.prototype;
  for (const key of ['texImage2D', 'texSubImage2D']) wrap(gl, key, (ms, _self, args) => {
    const src = args[args.length - 1];
    if (!src || typeof src !== 'object' || !('width' in src || 'displayWidth' in src)) return;
    const w = src.displayWidth ?? src.width, h = src.displayHeight ?? src.height;
    add('upload', ms);
    P.uploads.push([+now().toFixed(1), w, h, +ms.toFixed(2)]);
  }, deep ? (_self, args) => {
    // Canvas2D records its drawing and rasters it when it is read. Read one pixel first, so the raster is not counted as upload.
    const src = args[args.length - 1];
    const ctx = src instanceof HTMLCanvasElement ? src.getContext('2d') : null;
    if (!ctx) return;
    const s = now(); flush.call(ctx, 0, 0, 1, 1); add('raster', now() - s);
  } : undefined);
  wrap(gl, 'fenceSync', () => { if (frame) frame.drew = 1; });
  const wait = gl.clientWaitSync;
  gl.clientWaitSync = function (...a: any) { const r = wait.apply(this, a); if (r === 0x911b) P.waits++; return r; };

  let ext: any, ctx: any, busy = false, queries: [WebGLQuery, number][] = [];
  if (deep) {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: any) {
      const c = (get as any).apply(this, a);
      if (a[0] === 'webgl2' && c && !ctx) { ctx = c; ext = c.getExtension('EXT_disjoint_timer_query_webgl2'); }
      return c;
    } as any;
  }
  const raf = window.requestAnimationFrame;
  window.requestAnimationFrame = cb => raf.call(window, stamp => {
    const outer = frame, mine: any = frame = {};
    let q: WebGLQuery | null = null;
    if (ext && !busy) { q = ctx.createQuery(); ctx.beginQuery(ext.TIME_ELAPSED_EXT, q); busy = true; }
    const s = now();
    try { cb(stamp); } finally {
      const ms = now() - s;
      if (q) { ctx.endQuery(ext.TIME_ELAPSED_EXT); busy = false; if (mine.drew) queries.push([q, s]); else ctx.deleteQuery(q); }
      while (queries.length && ctx.getQueryParameter(queries[0]![0], ctx.QUERY_RESULT_AVAILABLE)) {
        const [done, at] = queries.shift()!;
        if (!ctx.getParameter(ext.GPU_DISJOINT_EXT)) P.gpu.push([+at.toFixed(1), ctx.getQueryParameter(done, ctx.QUERY_RESULT) / 1e6]);
        ctx.deleteQuery(done);
      }
      frame = outer;
      P.raf.push([+s.toFixed(1), +ms.toFixed(2)]);
      if (mine.drew) P.draws.push({ at: s, ms, ...mine });
    }
  });

  new PerformanceObserver(l => { for (const e of l.getEntries()) P.long.push([+e.startTime.toFixed(1), +e.duration.toFixed(1)]); }).observe({ type: 'longtask', buffered: true });

  addEventListener('DOMContentLoaded', () => {
    const html = document.documentElement;
    let frames = 0;
    new MutationObserver(() => {
      const n = Number(html.dataset.clipFrames ?? 0);
      if (n !== frames) { P.clips.push([now(), n - frames]); frames = n; }
      if (html.dataset.clipsReady && !P.ready) P.ready = now();
    }).observe(html, { attributes: true });
    const button = document.getElementById('btn-play')!;
    // The first draw also writes the label. Count a stop only after a start.
    new MutationObserver(() => {
      if (button.getAttribute('aria-label') === 'Pause') P.play.push(now());
      else if (P.stop.length < P.play.length) P.stop.push(now());
    }).observe(button, { attributes: true, attributeFilter: ['aria-label'] });
    new MutationObserver(list => { for (const m of list) for (const n of m.addedNodes) if ((n as HTMLElement).dataset && 'liveRecovery' in (n as HTMLElement).dataset) P.recoveries++; })
      .observe(document.body, { childList: true, subtree: true });
    document.querySelector('canvas')?.addEventListener('webglcontextlost', () => P.contextLost++);
  });
}

const pct = (list: number[], q: number) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))]! : 0; };
const sum = (l: number[]) => l.reduce((a, b) => a + b, 0);
const r = (v: number, d = 1) => +v.toFixed(d);
const spans = await scenes(), length = spans.at(-1)!.end;

/** Frames that reached the GPU, in slots of the 30 fps film and of a 60 Hz screen. A slot with no new picture is a dropped frame. */
function pass(P: any, i: number, cpu: Record<string, number>) {
  const start = P.play[i], end = P.stop[i] ?? start + length * 1000;
  const draws = P.draws.filter((d: any) => d.at >= start && d.at < end);
  const slots = (hz: number) => {
    const n = Math.floor((end - start) / 1000 * hz), hit = new Set(draws.map((d: any) => Math.floor((d.at - start) / 1000 * hz)));
    let missed = 0; for (let k = 0; k < n; k++) if (!hit.has(k)) missed++;
    return r(100 * missed / n);
  };
  const gaps = draws.slice(1).map((d: any, k: number) => d.at - draws[k].at);
  const long = P.long.filter(([at]: number[]) => at >= start && at < end);
  const ms = draws.map((d: any) => d.ms), uploads = draws.map((d: any) => d.upload ?? 0);
  const gpu = P.gpu.filter(([at]: number[]) => at >= start && at < end).map((g: number[]) => g[1]);
  const each = (key: string) => r(sum(draws.map((d: any) => d[key] ?? 0)) / Math.max(1, draws.length), 2);
  return {
    seconds: r((end - start) / 1000, 2), fps: r(draws.length / ((end - start) / 1000)), missed30: slots(30), missed60: slots(60),
    gapP95: r(pct(gaps, .95)), gapMax: r(Math.max(0, ...gaps)), over100: gaps.filter((g: number) => g > 100).length,
    frameMs: r(sum(ms) / Math.max(1, ms.length), 2), frameP95: r(pct(ms, .95)), frameMax: r(Math.max(0, ...ms)),
    uploadMs: r(sum(uploads) / Math.max(1, uploads.length), 2), uploadP95: r(pct(uploads, .95), 2),
    getImageData: each('getImageData'), putImageData: each('putImageData'), drawImage: each('drawImage'),
    ...(deep ? { raster: each('raster'), gpuMs: r(sum(gpu) / Math.max(1, gpu.length), 2), gpuP95: r(pct(gpu, .95), 2) } : {}),
    longTasks: long.length, longMs: r(sum(long.map((l: number[]) => l[1])), 0), longMax: r(Math.max(0, ...long.map((l: number[]) => l[1])), 0),
    ...cpu,
    scenes: Object.fromEntries(spans.map(s => {
      const d = draws.filter((x: any) => (x.at - start) / 1000 >= s.start && (x.at - start) / 1000 < s.end);
      return [s.id, { fps: r(d.length / (s.end - s.start)), ms: r(sum(d.map((x: any) => x.ms)) / Math.max(1, d.length)), max: r(Math.max(0, ...d.map((x: any) => x.ms))) }];
    })),
  };
}

async function once(run: number, site: string) {
  const server = serve(site), browser = await launch();
  try {
    const { page, cdp, messages } = await open(browser, name, { init: `const __name=f=>f;(${instrument})(${deep})` });
    const system = await browser.newBrowserCDPSession();
    const cpuTimes = async () => {
      const { processInfo } = await system.send('SystemInfo.getProcessInfo');
      const t: Record<string, number> = {};
      for (const p of processInfo) t[p.type] = (t[p.type] ?? 0) + p.cpuTime;
      return t;
    };
    const used = (a: Record<string, number>, b: Record<string, number>, s: number) =>
      ({ cpuPage: r(100 * ((b.renderer ?? 0) - (a.renderer ?? 0)) / s, 0), cpuGpu: r(100 * ((b.GPU ?? 0) - (a.GPU ?? 0)) / s, 0) });
    const cpu0 = await cpuTimes();
    await page.goto(`http://127.0.0.1:${server.port}/?project=octagon&playback=live${query}`);
    await page.waitForFunction(() => !(document.getElementById('splash-play') as HTMLButtonElement).disabled, null, { timeout: 120000 });
    const playable = await page.evaluate(() => performance.now());
    const ready = () => page.waitForFunction(() => document.documentElement.dataset.clipsReady === 'true', null, { timeout: 180000 });
    if (only === 'warm') { await ready(); await page.waitForTimeout(500); }
    if (deep) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start'); }
    const a = await cpuTimes();
    await page.click('#splash-play');
    const finished = (n: number) => page.waitForFunction(k => (window as any).__prof.stop.length >= k, n, { timeout: 150000, polling: 200 });
    await finished(1);
    const b = await cpuTimes();
    await ready();
    const loadCpu = await cpuTimes();
    await page.waitForTimeout(500);
    let hot: [string, number][] = [];
    const profile = async (file: string) => {
      const { profile } = await cdp.send('Profiler.stop');
      const self = new Map<string, number>(), byId = new Map(profile.nodes.map(n => [n.id, n]));
      profile.samples!.forEach((id, k) => {
        const f = byId.get(id)!.callFrame, key = `${f.functionName || '(anonymous)'} ${f.url.split('/').pop()?.replace(/-[\w-]{8}\.js.*/, '')}:${f.lineNumber + 1}`;
        self.set(key, (self.get(key) ?? 0) + profile.timeDeltas![k]! / 1000);
      });
      writeFileSync(join(out, file), JSON.stringify(profile));
      return [...self].sort((x, y) => y[1] - x[1]).slice(0, 24).map(([k, v]) => [k, r(v, 0)] as [string, number]);
    };
    let hotCold: typeof hot = [];
    if (deep) { hotCold = await profile(`${label}-${name}-cold.cpuprofile`); await cdp.send('Profiler.start'); }
    const c = await cpuTimes();
    if (!only) { await page.click('#btn-play'); await finished(2); }
    const d = await cpuTimes();
    if (deep) hot = await profile(`${label}-${name}-warm.cpuprofile`);
    const P = await page.evaluate(() => (window as any).__prof);
    const facts = await page.evaluate(() => ({ canvas: document.querySelector('canvas')!.width, clipBytes: Number(document.documentElement.dataset.clipBytes), previewFallback: document.documentElement.dataset.previewFallback ?? null, heap: (performance as any).memory?.usedJSHeapSize }));
    // Clips finish close to cue order. Slack below zero means the shot opened on its small preview.
    const manifest = await Bun.file(join(site, 'clips/live/stage/perform.json')).json() as Record<string, { at: number; frames: number }>;
    const cues = Object.values(manifest).map(v => v.at).sort((x, y) => x - y);
    const slack = P.clips.map(([at]: number[], k: number) => (cues[k] ?? 0) - Math.max(0, (at - P.play[0]) / 1000));
    const dec = P.decode.map((x: any) => x.end - x.start);
    return {
      run, playable: r(playable, 0), clipsReady: r(P.ready, 0), lateClips: slack.slice(1).filter((x: number) => x < 0).length, worstSlack: r(Math.min(...slack.slice(1)), 2),
      decode: { streams: P.decode.length, frames: sum(P.decode.map((x: any) => x.frames)), wallMs: r(sum(dec), 0), msPerFrame: r(sum(dec) / Math.max(1, sum(P.decode.map((x: any) => x.frames))), 2), copyMs: r(sum(P.copy) / Math.max(1, P.copy.length), 2), slowest: r(Math.max(0, ...dec), 0) },
      load: { longTasks: P.long.filter(([at]: number[]) => at < P.play[0]).length, longMs: r(sum(P.long.filter(([at]: number[]) => at < P.play[0]).map((l: number[]) => l[1])), 0), cpuSeconds: r((loadCpu.renderer ?? 0) - (cpu0.renderer ?? 0)) },
      ...(only ? { [only]: pass(P, 0, used(a, b, length)) } : { cold: pass(P, 0, used(a, b, length)), warm: pass(P, 1, used(c, d, length)) }),
      waits: P.waits, recoveries: P.recoveries, contextLost: P.contextLost, ...facts, clipMB: r(facts.clipBytes / 1e6, 0), heapMB: r((facts.heap ?? 0) / 1e6, 0),
      uploadSizes: Object.fromEntries(Object.entries(Object.groupBy(P.uploads as number[][], u => `${u[1]}x${u[2]}`)).map(([k, v]) => [k, v!.length])),
      messages: [...new Set(messages)].slice(0, 12), ...(deep ? { hotCold, hot } : {}),
    };
  } finally { await browser.close(); server.stop(true); }
}

const results: any[][] = sites.map(() => []);
const file = (k: number) => join(out, `${label}${sites.length > 1 ? '-' + basename(sites[k]!) : ''}-${name}${only ? '-' + only : ''}${deep ? '-deep' : ''}.json`);
for (let i = 0; i < runs; i++) for (let n = 0; n < sites.length; n++) {
  const k = i % 2 ? sites.length - 1 - n : n;
  const result: any = await once(i + 1, sites[k]!);
  results[k]!.push(result);
  writeFileSync(file(k), JSON.stringify(results[k], null, 1));
  if (sites.length > 1) continue;
  const { cold, warm, hot, hotCold, messages, ...rest } = result;
  const brief = ({ scenes: _, ...p }: any) => JSON.stringify(p);
  console.log(`#${i + 1} ${name}`, JSON.stringify(rest));
  if (cold) console.log('  cold', brief(cold));
  if (warm) console.log('  warm', brief(warm));
  if (messages.length) console.log('  console', messages.join('\n          '));
  if (deep) { console.log('  self time, cold (ms):', hotCold.map((h: any) => h.join(' ')).join('\n    ')); console.log('  self time, warm (ms):', hot.map((h: any) => h.join(' ')).join('\n    ')); }
}
if (sites.length > 1) {
  // Medians, and in how many rounds each later build beat the first one.
  const rows: [string, (r: any) => number, 1 | -1][] = [['clips ready ms', r => r.clipsReady, -1], ['late clips', r => r.lateClips, -1], ['worst slack s', r => r.worstSlack, 1], ['decode ms/frame', r => r.decode.msPerFrame, -1], ['clip MB', r => r.clipMB, -1]];
  for (const p of only ? [only] : ['cold', 'warm']) for (const [key, better] of [['fps', 1], ['missed30', -1], ['missed60', -1], ['frameMs', -1], ['frameP95', -1], ['uploadMs', -1], ['longTasks', -1], ['longMs', -1], ['gapP95', -1], ['gapMax', -1], ['cpuPage', -1], ['cpuGpu', -1]] as const)
    rows.push([`${p} ${key}`, r => r[p][key], better]);
  for (const s of spans) if (only !== 'cold') rows.push([`warm fps ${s.id}`, r => r.warm.scenes[s.id].fps, 1]);
  console.log(`${name}, ${runs} rounds`.padEnd(22) + sites.map(s => basename(s).padStart(24)).join(''));
  for (const [title, get, better] of rows) console.log(title.padEnd(22) + results.map((list, k) => {
    const won = list.filter((r, i) => (get(r) - get(results[0]![i])) * better > 0).length;
    return `${r(pct(list.map(get), .5), 2)}${k ? `  (${won}/${list.length} better)` : ''}`.padStart(24);
  }).join(''));
}
