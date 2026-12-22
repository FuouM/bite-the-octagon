// The pictures of the movies that a PAE session cuts from. A movie is any file that the browser can play, so a picture
// comes from a video element: seek, wait, copy. An export awaits each picture. Playback shows the newest one that is
// ready, and an otomad repeats its pictures, so the cache serves most of them.

/** The pixels that the pictures of one movie may hold (about 30 pictures of 1920x1080), and the pictures that it always
 *  holds (a frame, its neighbours and the frames ahead). */
const KEEP_PIXELS = 64e6;
const KEEP_PICTURES = 8;
const TIMEOUT_MS = 20_000;

/** A cut list rounds its times (by less than 0.1 ms). A time just before a picture of the movie means that picture. */
const ROUNDING = 1e-4;

/** Movie time -> cache key. Two times in the same 0.1 ms are the same picture. */
const key = (seconds: number) => Math.round(seconds * 1e4);

export class PaeMovie {
  /** Seconds. Infinity until the movie is open. */
  duration = Infinity;
  users = 0;
  /** Why the movie did not open. */
  error?: Error;
  private readonly video = document.createElement('video');
  private readonly pictures = new Map<number, ImageBitmap>();
  private readonly gone = new AbortController();
  private queue: Promise<void>;

  constructor(readonly url: string, private readonly name: string) {
    this.queue = this.open();
    this.queue.catch((e: Error) => { this.error = e; });
  }

  /** The decoded picture at `seconds`, or undefined. */
  get(seconds: number): ImageBitmap | undefined {
    const k = key(seconds), b = this.pictures.get(k);
    if (!b) return undefined;
    this.pictures.delete(k);
    this.pictures.set(k, b);
    return b;
  }

  ready(): Promise<void> { return this.queue; }

  /** Decodes the picture at `seconds`. `wanted` is asked when its turn comes: false drops a picture that playback has passed. */
  load(seconds: number, wanted: () => boolean): Promise<void> {
    if (this.pictures.has(key(seconds))) return Promise.resolve();
    const job = this.queue.then(() => (this.pictures.has(key(seconds)) || !wanted() ? undefined : this.read(seconds)));
    // (a failed seek must not stop the pictures after it. A movie that did not open fails each time.)
    if (this.duration !== Infinity) this.queue = job.catch(() => {});
    return job;
  }

  private until(name: 'loadeddata' | 'seeked', start: () => void): Promise<void> {
    const v = this.video;
    return new Promise((resolve, reject) => {
      const end = (error?: string) => {
        clearTimeout(timer);
        off.abort();
        if (error) reject(new Error(`${this.name}: ${error}`));
        else resolve();
      };
      const off = new AbortController();
      const timer = setTimeout(() => end('no picture after 20 s'), TIMEOUT_MS);
      v.addEventListener(name, () => end(), { signal: off.signal });
      v.addEventListener('error', () => end('missing, or not a movie that this browser can play'), { signal: off.signal });
      this.gone.signal.addEventListener('abort', () => end('closed'), { signal: off.signal });
      start();
    });
  }

  private async open(): Promise<void> {
    const v = this.video;
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    // `loadeddata` can come before there is a frame to copy, and the copy is then transparent: wait for the first one
    const first = new Promise<void>((r) => { v.requestVideoFrameCallback(() => r()); setTimeout(r, 1000); });
    await this.until('loadeddata', () => { v.src = this.url; });
    await first;
    // a recorded WebM can have no length: a seek past the end finds it
    if (!Number.isFinite(v.duration)) await this.until('seeked', () => { v.currentTime = 1e8; });
    if (!v.videoWidth || !(v.duration > 0) || !Number.isFinite(v.duration)) throw new Error(`${this.name}: no picture track, or no length`);
    this.duration = v.duration;
  }

  private async read(seconds: number): Promise<void> {
    const v = this.video, at = seconds + ROUNDING;
    if (Math.abs(v.currentTime - at) > 5e-7) await this.until('seeked', () => { v.currentTime = at; });
    const b = await createImageBitmap(v);
    if (this.gone.signal.aborted) return b.close();
    this.pictures.set(key(seconds), b);
    const keep = Math.max(KEEP_PICTURES, Math.floor(KEEP_PIXELS / (b.width * b.height)));
    for (const [k, old] of this.pictures) {
      if (this.pictures.size <= keep) break;
      old.close();
      this.pictures.delete(k);
    }
  }

  close() {
    this.gone.abort();
    this.video.removeAttribute('src');
    this.video.load();
    for (const b of this.pictures.values()) b.close();
    this.pictures.clear();
  }
}

const shared = new Map<string, PaeMovie>();

/** True when a clip of the page has the movie at `url` open. */
export const movieOpen = (url: string) => shared.has(url);

/** The movie at `url`, shared by all clips of the page. Each call needs one releaseMovie. */
export function shareMovie(url: string, name: string): PaeMovie {
  let m = shared.get(url);
  if (!m) shared.set(url, (m = new PaeMovie(url, name)));
  m.users++;
  return m;
}

export function releaseMovie(m: PaeMovie) {
  if (--m.users > 0) return;
  shared.delete(m.url);
  m.close();
}
