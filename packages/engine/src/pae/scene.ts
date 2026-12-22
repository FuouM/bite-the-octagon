// The arrangement of a Probable Audio Editor session as a picture: at each frame, the movie picture of the visible cut
// (pae/cuts.json, see cuts.ts). Nothing is rendered in the audio editor, so a saved edit there shows here at once.
// Clip params: `tracks` (track ids: show only the cuts of these), `fit` ("contain", the default, or "cover"),
// `background` (CSS colour behind the picture and in gaps, default black).
import type * as THREE from 'three';
import { H, Layer2D, W } from '../gl';
import { NO_FILM_POST } from '../post';
import { Scene, type Frame, type PostOverrides } from '../scene';
import { PAE_CUTS_FILE, PaeCutPicker, parsePaeCuts, type PaePicture } from './cuts';
import { movieOpen, releaseMovie, shareMovie, type PaeMovie } from './movies';

/** Frames that playback decodes ahead. */
const AHEAD = 4;

export class PaeScene extends Scene {
  private picker!: PaeCutPicker;
  private readonly movies = new Map<number, PaeMovie>();
  private readonly durations = new Map<number, number>();
  private readonly card = new Layer2D(W, H, 1, { gpu: true });
  private background = '#000';
  private cover = false;
  private newest = 0;
  private drawn = false;

  override async init() {
    const { params: p, projectUrl } = this.ctx;
    if (!projectUrl) throw new Error('pae scene: the static site has no pae/ folder. Render the clip to a movie first.');
    if (p.tracks !== undefined && !(Array.isArray(p.tracks) && p.tracks.every((t: unknown) => typeof t === 'string'))) throw new Error('pae scene: params.tracks is a list of track ids');
    if (p.fit !== undefined && p.fit !== 'contain' && p.fit !== 'cover') throw new Error(`pae scene: params.fit is "contain" or "cover", not ${JSON.stringify(p.fit)}`);
    if (typeof p.background === 'string') this.background = p.background;
    this.cover = p.fit === 'cover';
    const res = await fetch(projectUrl + PAE_CUTS_FILE, { cache: 'no-store' });
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw new Error(`pae scene: no ${PAE_CUTS_FILE}. Run pae open or pae cuts in Probable Audio Editor.`);
    this.picker = new PaeCutPicker(parsePaeCuts(await res.json()), p.tracks);
    // after an edit the new scene takes over the open movies of the old one, with their pictures
    this.picker.list.movies.forEach((_, i) => { if (movieOpen(this.url(i))) this.movie(i); });
  }

  /** The project frame at song time t. A cut that starts inside a frame shows from that frame on, as in the audio editor. */
  private picture(n: number): PaePicture | null {
    return this.picker.at(n / this.ctx.fps, 1 / this.ctx.fps, this.durations);
  }
  private frame(t: number) { return Math.max(0, Math.floor(t * this.ctx.fps + 1e-6)); }

  /** With the hash of the movie when it has one: a replaced file is another movie. */
  private url(i: number): string {
    const { path, sha256 } = this.picker.list.movies[i]!;
    return `${this.ctx.projectUrl}pae/${path.split('/').map(encodeURIComponent).join('/')}${sha256 ? `?h=${encodeURIComponent(sha256)}` : ''}`;
  }

  private movie(i: number): PaeMovie {
    let m = this.movies.get(i);
    if (!m) {
      m = shareMovie(this.url(i), `pae/${this.picker.list.movies[i]!.path}`);
      this.movies.set(i, m);
    }
    if (m.duration !== Infinity) this.durations.set(i, m.duration);
    return m;
  }

  private async load(n: number, wanted: () => boolean): Promise<void> {
    for (;;) {
      const p = this.picture(n);
      if (!p) return;
      const m = this.movie(p.cut.movie);
      // the length of the movie decides whether this cut shows at all: with a new length, look again
      if (this.picture(n)?.cut === p.cut && m.duration !== Infinity) return m.load(p.seconds, wanted);
      await m.ready();
    }
  }

  override async prepare(lt0: number, lt1: number) {
    const a = this.frame(this.ctx.start + lt0), b = this.frame(this.ctx.start + lt1);
    const turn = ++this.newest;
    const wanted = () => turn === this.newest;
    const jobs: Promise<void>[] = [];
    for (let n = a; n <= b; n++) jobs.push(this.load(n, wanted));
    await Promise.all(jobs);
    // (a picture that fails here fails again, with its error, when a frame needs it)
    for (let n = b + 1; n <= b + AHEAD; n++) void this.load(n, wanted).catch(() => {});
  }

  render(f: Frame, out: THREE.WebGLRenderTarget): PostOverrides {
    const { comp, renderer } = this.ctx;
    const p = this.picture(this.frame(f.ft ?? f.t));
    const m = p && this.movies.get(p.cut.movie);
    if (m?.error) throw m.error;
    const bitmap = m?.get(p!.seconds);
    // playback does not wait: until the picture is ready, the one before it stays
    if (!p || bitmap || !this.drawn) this.card.clear(this.background);
    this.drawn = true;
    if (bitmap) {
      const { width: w, height: h } = bitmap;
      const s = (this.cover ? Math.max : Math.min)(W / w, H / h);
      this.card.ctx.drawImage(bitmap, (W - w * s) / 2, (H - h * s) / 2, w * s, h * s);
    }
    comp.draw(renderer, this.card.upload(), out, { mode: 'replace' });
    return NO_FILM_POST;
  }

  override dispose() {
    for (const m of this.movies.values()) releaseMovie(m);
    this.card.dispose();
  }
}

export default PaeScene;
