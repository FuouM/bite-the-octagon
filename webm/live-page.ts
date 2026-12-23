// Shared by profile-live.ts and compare-live.ts. Serves a built site and drives
// the published player from outside, so the page under test needs no hooks.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Browser, Page } from 'playwright-core';

export const root = resolve(import.meta.dir, '..');
const { chromium } = createRequire(join(root, 'packages/cli/package.json'))('playwright-core') as typeof import('playwright-core');

const CHROME = process.env.PVE_CHROME ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find(existsSync);

/** Static files with byte ranges (the WebM backup needs them) and caching off, so every run is a first visit. */
export function serve(site: string, routes: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  if (!existsSync(join(site, 'index.html'))) throw Error(`No build at ${site}. Run bun run site:build first.`);
  return Bun.serve({
    port: 0, hostname: '127.0.0.1', idleTimeout: 120,
    async fetch(req) {
      const url = new URL(req.url);
      const route = routes[url.pathname];
      if (route) return route(req);
      const path = decodeURIComponent(url.pathname);
      const file = Bun.file(join(site, path.endsWith('/') ? path + 'index.html' : path));
      if (path.includes('..') || !(await file.exists())) return new Response('Not found', { status: 404 });
      const headers: Record<string, string> = { 'cache-control': 'no-store', 'accept-ranges': 'bytes', 'content-type': file.type };
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('range') ?? '');
      if (!range) return new Response(file, { headers });
      const from = Number(range[1]), to = range[2] ? Number(range[2]) : file.size - 1;
      headers['content-range'] = `bytes ${from}-${to}/${file.size}`;
      return new Response(file.slice(from, to + 1), { status: 206, headers });
    },
  });
}

export const PROFILES = {
  desktop: {
    context: { viewport: { width: 1600, height: 950 }, deviceScaleFactor: 1 },
    cpu: 1, network: null,
  },
  // A mid-range Android phone. The player picks 960x540, the small clips and the media element clock from this.
  mobile: {
    context: {
      viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
    },
    cpu: 4, network: { offline: false, latency: 60, downloadThroughput: 1.5e6, uploadThroughput: 5e5 },
  },
};
export type ProfileName = keyof typeof PROFILES;

/** --headed opens a window. Headless Chrome presents through another path, so check frame rates in both. */
export async function launch(headed = process.argv.includes('--headed')): Promise<Browser> {
  if (!CHROME) throw Error('Set PVE_CHROME to the Chrome executable');
  return chromium.launch({
    executablePath: CHROME, headless: !headed,
    args: ['--mute-audio', '--window-size=1640,1060', '--window-position=0,0', '--autoplay-policy=no-user-gesture-required', '--enable-gpu',
      ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []),
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
}

// Runs in the page or in a worker, before its code. Times each decoder from its creation to the end of its flush.
function watchDecoders(report: (kind: 'decode' | 'copy', value: any) => void) {
  if (typeof VideoDecoder === 'undefined') return;
  const now = () => performance.now(), Native = VideoDecoder;
  (globalThis as any).VideoDecoder = class extends Native {
    rec: any;
    constructor(init: VideoDecoderInit) {
      const rec: any = { start: now(), frames: 0, output: 0 };
      super({ ...init, output(f) { const s = now(); rec.frames++; rec.size = f.codedWidth + 'x' + f.codedHeight; init.output(f); rec.output += now() - s; } });
      this.rec = rec;
    }
    override async flush() { await super.flush(); this.rec.end = now(); report('decode', this.rec); }
  };
  const copy = VideoFrame.prototype.copyTo;
  VideoFrame.prototype.copyTo = async function (...a) { const s = now(); try { return await copy.apply(this, a); } finally { report('copy', now() - s); } };
}
// Chrome's CPU throttle slows the page and none of its workers. A phone slows both, so a worker here spins for
// (cpu - 1) times the time it just used. Its decoder times come back over a channel.
function watchWorkers(watch: string, cpu: number) {
  const Native = Worker, channel = 'pve-profile';
  new BroadcastChannel(channel).onmessage = ({ data: [kind, value] }) => (window as any).__prof?.[kind].push(value);
  const spin = `let last=performance.now();setInterval(()=>{const used=performance.now()-last,end=performance.now()+${cpu - 1}*used;while(performance.now()<end);last=performance.now()},4);`;
  const first = `const __name=f=>f,channel=new BroadcastChannel(${JSON.stringify(channel)});(${watch})((...m)=>channel.postMessage(m));${cpu > 1 ? spin : ''}`;
  (window as any).Worker = class extends Native {
    constructor(url: string | URL, o?: WorkerOptions) {
      const code = `import ${JSON.stringify('data:text/javascript,' + encodeURIComponent(first))};import ${JSON.stringify(new URL(url, location.href).href)};`;
      super(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })), { ...o, type: 'module' });
    }
  };
}

export async function open(browser: Browser, name: ProfileName, o: { init?: string; throttle?: boolean } = {}) {
  const p = PROFILES[name];
  const context = await browser.newContext(p.context);
  const page = await context.newPage();
  const messages: string[] = [];
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') messages.push(`${m.type()}: ${m.text().slice(0, 240)}`); });
  page.on('pageerror', e => messages.push('pageerror: ' + String(e).slice(0, 240)));
  const cdp = await context.newCDPSession(page);
  if (o.throttle !== false) {
    if (p.cpu !== 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: p.cpu });
    if (p.network) { await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', p.network); }
  }
  if (o.init) await page.addInitScript(o.init);
  await page.addInitScript(`{const __name=f=>f,watch=${watchDecoders};watch((kind,value)=>window.__prof?.[kind].push(value));(${watchWorkers})(String(watch),${o.throttle === false ? 1 : p.cpu})}`);
  return { context, page, cdp, messages };
}

/** Lets a synthetic pointer drive the seek bar at sub-pixel positions, so a seek lands on an exact tenth of a second. */
export const SEEK_INIT = `(() => {
  const held = new WeakSet();
  Element.prototype.setPointerCapture = function () { held.add(this); };
  Element.prototype.hasPointerCapture = function () { return held.has(this); };
  Element.prototype.releasePointerCapture = function () { held.delete(this); };
})()`;
export async function seek(page: Page, tenths: number) {
  await page.evaluate(v => {
    const bar = document.getElementById('seek')!;
    const r = bar.getBoundingClientRect(), max = Number(bar.getAttribute('aria-valuemax'));
    const at = (x: number) => ({ clientX: r.left + x / max * r.width, clientY: r.top + r.height / 2, pointerId: 1, button: 0, bubbles: true });
    // The bar ignores a press on its current position. Leave first, so the player always gets the seek.
    bar.dispatchEvent(new PointerEvent('pointerdown', at(v === 0 ? 1 : v - 1)));
    bar.dispatchEvent(new PointerEvent('pointermove', at(v)));
    bar.dispatchEvent(new PointerEvent('pointerup', at(v)));
  }, tenths);
}

export type SceneSpan = { id: string; start: number; end: number };
export async function scenes(): Promise<SceneSpan[]> {
  const { video, timing } = await Bun.file(join(root, 'projects/octagon/site/inputs.json')).json();
  const at = (v: number | string) => typeof v === 'number' ? v
    : v.startsWith('@') ? video.markers[v.slice(1)].at : timing.downbeats[Number(v.slice(4)) - 1];
  const clips = video.clips as { id: string; at: number | string }[];
  return clips.map((c, i) => ({ id: c.id, start: at(c.at), end: clips[i + 1] ? at(clips[i + 1]!.at) : timing.duration }));
}
export const arg = (name: string, fallback = '') => {
  const i = process.argv.indexOf('--' + name);
  return i < 0 ? fallback : process.argv[i + 1] ?? '';
};
