// Entry: preview player (default) or export mode (?export=1, driven by scripts/render.ts).
import { Vector4 } from 'three';
import { Engine, type AdaptiveSampling, type InitProgress } from '@pve/engine/engine';
import { PW, PH, SCALE } from '@pve/engine/gl';
import { cameras, marks, metrics, recordRender } from '@pve/engine/marks';
import { indexedDbMemo, setMemoStore } from '@pve/engine/memo';
import { lastFigures, setFigureMode } from '@pve/engine/figure/show';
import type { BenchOptions } from '@pve/engine/bench/types';
import { inputs, loadProject, project } from './project';
import { fetchInputs } from './inputs';
import { NleStudio } from './ui/nle';
import { StudioAudioEngine } from './ui/audio';
import { Loader } from './ui/loader';
import { mountThemeMenu } from './ui/theme-menu';

const params = new URLSearchParams(location.search);
const EXPORT = params.has('export');
const ONLY = params.get('only'); // comma-separated scene ids to load (faster stills)
const FROM = params.get('t') ? parseFloat(params.get('t')!) : null;

const canvas = document.getElementById('c') as HTMLCanvasElement;
// physical size: 1920x1080 times ?scale= (the page CSS keeps showing it at 1920x1080)
canvas.width = PW;
canvas.height = PH;

const themeHost = document.getElementById('menu-right');
if (themeHost && !EXPORT) mountThemeMenu(themeHost);

const engine = new Engine(canvas, loadProject);

declare global {
  /** The export API (setupExport), or the boot error. Read by app/scripts/browser.ts. */
  interface Window { __pve?: object }
}

let TIMELINE: typeof engine.timeline = [];

async function boot() {
  const host = document.getElementById('monitor-loading');
  if (EXPORT && host) host.style.display = 'none';
  const loader = host && !EXPORT ? new Loader(host, { title: params.get('project') ?? 'pve', steps: ['data', 'fonts', 'scenes', 'audio'], diag: `${PW}\u00d7${PH} \u00b7 WebGL2` }) : null;
  const onProgress = (p: InitProgress) => {
    if (project?.title) loader?.setTitle(project.title);
    loader?.engine(p);
  };

  const onlySet = ONLY ? new Set(ONLY.split(',')) : null;
  let audio: StudioAudioEngine | null = null;
  try {
    if (!EXPORT) {
      // the studio keeps slow init results between page loads (SceneCtx.memo, physics bakes); exports always compute
      setMemoStore(await indexedDbMemo());
      // the studio downloads and decodes the mix while the scenes load
      audio = new StudioAudioEngine((await fetchInputs()).mix, undefined, undefined, (f) => loader?.audio(f));
    }
    // (the live player warms the first frame of each clip: no stall at a clip boundary. Exports render every frame anyway.)
    await engine.init(onlySet ? (e) => onlySet.has(e.id) : undefined, onProgress, !EXPORT);
  } catch (e) {
    loader?.fail(String((e as Error)?.message ?? e));
    throw e;
  }
  TIMELINE = engine.timeline;
  document.title = project.title;

  if (EXPORT) return setupExport();
  const studio = setupPlayer(audio!);
  // the overlay stays until the mix is decoded: before that the studio cannot play
  await studio.audioReady;
  loader?.audio(1, true);
  if (host && loader) {
    host.classList.add('fading');
    setTimeout(() => host.remove(), 250);
  }
}

// ------------------------------------------------------------------ export API
/** The last frame stream() rendered (a range starting right after it needs no warm-up). */
let lastStreamed = -2;
const senders = new Map<string, Sender>();
interface Sender { send(n: number, fill: (buf: Uint8Array) => Promise<unknown>): Promise<void> }

/** Frames that one sender worker posts before a new one takes over: about 100 MB. */
const WORKER_FRAMES = Math.max(4, Math.floor(1e8 / Engine.RGB_BYTES));

/**
 * Posts frames from a worker thread, one HTTP request per frame (`<url>&n=<frame>`): send() fills a pooled frame buffer,
 * transfers it to the worker (no copy) and returns once the buffer is on its way, waiting first while `inflight` frames
 * are not answered. The body is a Blob: Chrome hands it over in shared memory. A WebSocket masks each byte of a frame and
 * the receiver unmasks it, which costs about five times the CPU time in the receiver.
 * A Blob keeps its memory until the garbage collector of its thread runs, and that sees only a small object: after some
 * hundred frames Chrome is out of blob memory. So a worker posts WORKER_FRAMES frames and ends, which frees its Blobs.
 */
function sender(url: string, inflight: number): Sender {
  const known = senders.get(url);
  if (known) return known;
  const src = `onmessage = (e) => {
      const { url, n, buf } = e.data;
      const body = new Blob([buf]); // (copies the frame: the buffer can go straight back)
      postMessage({ free: buf }, [buf]);
      fetch(url, { method: 'POST', body }).then(
        (r) => postMessage(r.ok ? { acked: true } : { error: 'frame ' + n + ' was not taken (HTTP ' + r.status + ')' }),
        (err) => postMessage({ error: 'frame ' + n + ' was not sent: ' + err }),
      );
    };`;
  const script = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  const free: ArrayBuffer[] = [];
  let open = 0, failed = '', pool = 0;
  let wake: (() => void) | null = null;
  const notify = () => { const f = wake; wake = null; f?.(); };
  const wait = () => new Promise<void>((r) => { wake = r; });
  interface Poster { w: Worker; sent: number; open: number }
  let poster: Poster | null = null;
  const newPoster = (): Poster => {
    const p: Poster = { w: new Worker(script), sent: 0, open: 0 };
    p.w.onmessage = (e) => {
      const m = e.data;
      if (m.free) free.push(m.free);
      else {
        if (m.error) failed ||= m.error;
        open--;
        if (--p.open === 0 && p.sent === WORKER_FRAMES) p.w.terminate();
      }
      notify();
    };
    p.w.onerror = (e) => { failed ||= `sender worker: ${e.message}`; notify(); };
    return p;
  };
  const s: Sender = {
    async send(n, fill) {
      while (!failed && open >= inflight) await wait();
      // pooled frame buffers: enough to keep `inflight` frames moving without starving the render loop
      if (!free.length && pool < Math.max(2, inflight)) { free.push(new ArrayBuffer(Engine.RGB_BYTES)); pool++; }
      while (!failed && !free.length) await wait();
      if (failed) throw new Error(failed);
      const buf = free.pop()!;
      await fill(new Uint8Array(buf));
      if (!poster || poster.sent === WORKER_FRAMES) poster = newPoster();
      poster.sent++; poster.open++; open++;
      poster.w.postMessage({ url: `${url}&n=${n}`, n, buf }, [buf]);
    },
  };
  senders.set(url, s);
  return s;
}

function setupExport() {
  document.body.classList.add('export');
  // `pve still --figures`: every frame shows the figures alone (@pve/engine/figure/show)
  if (params.get('figures') === 'only') setFigureMode('only');
  // `pve probe --cams`: every render records its camera and viewport. Off unless a probe turns it on (it costs a little per render)
  let camsOn = false;
  const r = engine.renderer, render = r.render.bind(r), vp = new Vector4();
  r.render = (scene, cam) => {
    render(scene, cam);
    if (!camsOn) return;
    r.getCurrentViewport(vp);
    recordRender(cam, [vp.x, vp.y, vp.z, vp.w]);
  };
  const api = {
    project: project.id,
    engine,
    duration: engine.duration,
    errors: engine.errors,
    /** Output size in px (1920x1080 times scale); stream() sends frames of width*height*3 bytes (rgb24). */
    scale: SCALE,
    width: PW,
    height: PH,
    timeline: TIMELINE.map(({ id, start, end }) => ({ id, start, end })),
    /** Render a single frame at t (seeks as needed), with the shutter of a frame at `fps` as in stream(). Awaits the frame steps first (Engine.prepare). */
    async still(t: number, samples: number | AdaptiveSampling = 1, shutter = 0.5, fps = 60) {
      const ready = engine.prepare(t, 1 / fps, samples, shutter);
      if (ready) await ready;
      return engine.render(t, 1 / fps, true, samples, shutter);
    },
    /** The named objects of the last rendered frame (scenes call `mark`), boxes in 1920x1080 px. */
    marks() { return [...marks()]; },
    /** The metrics (scenes call `metric`) and, when `recordCams(true)`, the cameras of the last rendered frame. */
    metrics() { return [...metrics()]; },
    cameras() { return [...cameras()]; },
    /** The figures of the last frame in the figure pass (`?figures=only`): kind and place in frame px. */
    figures() { return [...lastFigures()]; },
    recordCams(on: boolean) { camsOn = on; },
    /** The last rendered frame as a full-resolution (PW x PH) PNG, base64 (for stills at scale > 1). */
    async png() {
      const px = await engine.readPixelsAsync(), row = PW * 4;
      const img = new ImageData(PW, PH);
      for (let y = 0; y < PH; y++) img.data.set(px.subarray((PH - 1 - y) * row, (PH - y) * row), y * row); // bottom-up -> top-down
      const oc = new OffscreenCanvas(PW, PH);
      oc.getContext('2d')!.putImageData(img, 0, 0);
      const b = new Uint8Array(await (await oc.convertToBlob({ type: 'image/png' })).arrayBuffer());
      let s = '';
      for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
      return btoa(s);
    },
    /**
     * Render [from, to) at fps and post raw rgb24 frames (bottom-up) to `url`, one HTTP request per frame.
     * Returns when all frames were handed to the sender, with per-frame statistics: sub-frames, GPU time of
     * the render (a TIME_ELAPSED query per frame; null without EXT_disjoint_timer_query_webgl2 or after a
     * disjoint event) and the wall time of the loop iteration. The receiver answers the request of a
     * frame once it has taken it, and at most `inflight` frames are unanswered:
     * backpressure from the encoder, so a slow encode (4K) cannot pile frames up in memory. Pipelined: frame
     * n's readback is collected while n+1 renders, and the requests come from a worker thread. Calls with
     * the same `url` share it, so a renderer can be handed several ranges; a range that goes on
     * where the last one ended skips the warm-up. With `webcodecs` the frames go out as H.264 chunks over a WebSocket to
     * the same address, and the receiver sends its running count of chunks.
     */
    async stream(opts: { from: number; to: number; fps: number; url: string; samples?: number | AdaptiveSampling; shutter?: number; inflight?: number; webcodecs?: boolean }) {
      const dt = 1 / opts.fps;
      const n0 = Math.round(opts.from * opts.fps), n1 = Math.round(opts.to * opts.fps);
      const S = opts.samples ?? 1, SH = opts.shutter ?? 0.5;
      if (n0 > 0 && lastStreamed !== n0 - 1) {
        const s0 = typeof S === 'number' ? S : 1, ready = engine.prepare((n0 - 1) * dt, dt, s0, SH);
        if (ready) await ready;
        engine.render((n0 - 1) * dt, dt, false, s0, SH);
      }
      const gl = engine.renderer.getContext() as WebGL2RenderingContext;
      const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
      if (ext) gl.getParameter(ext.GPU_DISJOINT_EXT);

      const frames: { n: number; samples: number; gpuMs: number | null; wallMs: number }[] = [];
      const queries: { i: number; q: WebGLQuery }[] = [];
      const collect = () => {
        while (queries.length && gl.getQueryParameter(queries[0]!.q, gl.QUERY_RESULT_AVAILABLE)) {
          const { i, q } = queries.shift()!;
          frames[i]!.gpuMs = (gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / 1e6;
          gl.deleteQuery(q);
        }
      };

      if (opts.webcodecs && typeof VideoEncoder !== 'undefined') {
        const ws = new WebSocket(opts.url.replace(/^http/, 'ws'));
        ws.binaryType = 'arraybuffer';
        await new Promise<void>((res, rej) => {
          ws.onopen = () => res();
          ws.onerror = () => rej(new Error('webcodecs ws open failed'));
        });
        let acked = 0;
        ws.onmessage = (e) => { acked = Math.max(acked, +e.data || 0); };
        const encoder = new VideoEncoder({
          output: (chunk) => {
            const b = new Uint8Array(chunk.byteLength);
            chunk.copyTo(b);
            ws.send(b);
          },
          error: (e) => console.error('VideoEncoder error:', e),
        });
        const targetW = PW, targetH = PH;
        const codec = SCALE >= 2 ? 'avc1.640033' : 'avc1.640028';
        const bitrate = SCALE >= 2 ? 50_000_000 : Math.round(16_000_000 * (SCALE === 1 ? 1 : 0.6));
        encoder.configure({
          codec,
          width: targetW,
          height: targetH,
          bitrate,
          framerate: opts.fps,
          avc: { format: 'annexb' },
          hardwareAcceleration: 'prefer-hardware',
        });

        for (let n = n0; n < n1; n++) {
          while (n - n0 - acked >= (opts.inflight ?? 8)) {
            await new Promise((r) => setTimeout(r, 1));
          }
          const w0 = performance.now();
          const ready = engine.prepare(n * dt, dt, S, SH);
          if (ready) await ready;
          const q = ext ? gl.createQuery() : null;
          if (ext && q) gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
          const k = engine.render(n * dt, dt, true, S, SH);
          if (ext && q) { gl.endQuery(ext.TIME_ELAPSED_EXT); queries.push({ i: frames.length, q }); }
          const vf = new VideoFrame(canvas, { timestamp: Math.round(n * (1_000_000 / opts.fps)) });
          encoder.encode(vf, { keyFrame: (n - n0) % 30 === 0 });
          vf.close();
          frames.push({ n, samples: k, gpuMs: null, wallMs: performance.now() - w0 });
          collect();
        }
        await encoder.flush();
        encoder.close();
        ws.close();
      } else {
        const snd = sender(opts.url, opts.inflight ?? 4);
        const PBO_SLOTS = 3;
        const pending: number[] = [];
        for (let n = n0; n < n1; n++) {
          const w0 = performance.now();
          const ready = engine.prepare(n * dt, dt, S, SH);
          if (ready) await ready;
          const q = ext ? gl.createQuery() : null;
          if (ext && q) gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
          const k = engine.render(n * dt, dt, false, S, SH);
          if (ext && q) { gl.endQuery(ext.TIME_ELAPSED_EXT); queries.push({ i: frames.length, q }); }
          engine.readStart(n % PBO_SLOTS);
          pending.push(n);
          if (pending.length >= PBO_SLOTS) {
            const fn = pending.shift()!;
            await snd.send(fn, (buf) => engine.readFinish(fn % PBO_SLOTS, buf));
          }
          frames.push({ n, samples: k, gpuMs: null, wallMs: performance.now() - w0 });
          collect();
        }
        while (pending.length) {
          const fn = pending.shift()!;
          await snd.send(fn, (buf) => engine.readFinish(fn % PBO_SLOTS, buf));
        }
      }
      for (let tries = 0; queries.length && tries < 1000; tries++) {
        collect();
        if (!queries.length) break;
        const { promise, resolve } = Promise.withResolvers<void>();
        setTimeout(resolve, 1);
        await promise;
      }
      for (const { q } of queries.splice(0)) gl.deleteQuery(q);
      if (ext && gl.getParameter(ext.GPU_DISJOINT_EXT)) for (const f of frames) f.gpuMs = null;
      lastStreamed = n1 - 1;
      return frames;
    },
    /** GPU benchmark of the engine (scripts/bench.ts). Loaded on demand: the normal page carries no bench code. */
    bench: (opts?: BenchOptions) => import('@pve/engine/bench/runner').then((m) => m.runBench(engine, opts)),
  };
  window.__pve = { ...api, ready: true };
}

// ------------------------------------------------------------------ preview player
function setupPlayer(audio: StudioAudioEngine) {
  const errs = document.getElementById('errs');
  if (errs && engine.errors.length) {
    errs.textContent = engine.errors.join('\n\n');
    errs.classList.add('visible');
  }

  const projLabel = document.getElementById('project-name');
  if (projLabel) projLabel.textContent = project.id;

  return new NleStudio(engine, inputs, TIMELINE, canvas, FROM, audio);
}

boot().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML('beforeend', `<pre class="nle-boot-error">${String(e?.stack ?? e)}</pre>`);
  window.__pve = { error: String(e?.stack ?? e) };
});
