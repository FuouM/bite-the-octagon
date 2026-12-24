// The sound of the web player on an iPhone or an iPad (Bite the Octagon edition). Every other device uses
// StudioAudioEngine (./audio.ts). Safari on these devices loads nothing before the tap, and a seek that is made
// before the element makes sound never ends: the element reports the new time, plays from 0 and holds back every
// later seek. So this engine plays the song with the audio element of the phone, started inside the tap, never
// seeks it before it makes sound, then jumps once and checks that the jump landed. The opening is muted until then.
// This was confirmed on a real iPhone. It has the same members as StudioAudioEngine, so the player can hold either.
import { SoundClock } from './sound-clock';

declare global {
  interface Window {
    webkitAudioContext?: typeof AudioContext;
  }
}
// Decoding and AudioContext.resume() can remain pending even if the element
// player works. The studio keeps its existing unbounded import of large mixes.
async function bounded<T>(task: Promise<T>, ms: number): Promise<T> {
  if (!ms) return task;
  let timer: number | undefined;
  try {
    return await Promise.race([task, new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new Error('Web Audio timed out')), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

// Keep the media element authoritative. Only consult the played range and
// monotonic clock if the same reading persists while audio is playing.
class MediaClock {
  private running = false;
  private sample = 0;
  private position = 0;
  private since = 0;
  private previousEnd: number | undefined;
  private rate = 1;

  constructor(private media: HTMLAudioElement) {
    media.addEventListener('playing', () => this.start());
    media.addEventListener('waiting', () => this.stop());
    media.addEventListener('canplay', () => this.start());
    media.addEventListener('seeked', () => {
      this.reset();
      if (media.readyState >= 3) this.start();
    });
  }

  start() {
    if (this.running || this.media.paused || this.media.ended) return;
    this.running = true;
    this.reset(this.media.currentTime === this.sample ? this.position : this.media.currentTime);
  }

  stop() { this.running = false; }

  reset(position = this.media.currentTime) {
    this.sample = this.media.currentTime;
    this.position = position;
    this.since = performance.now();
    this.rate = this.media.playbackRate;
    this.previousEnd = undefined;
  }

  read() {
    const m = this.media;
    const time = m.currentTime;
    const now = performance.now();
    if (time !== this.sample || m.ended || m.paused) {
      this.position = this.sample = time;
      this.since = now;
      this.previousEnd = undefined;
      return time;
    }
    const elapsed = now - this.since;
    if (elapsed < 250 && this.previousEnd === undefined) return this.position;
    const estimate = this.position + elapsed * this.rate / 1000;

    // A seek can leave readyState at HAVE_CURRENT_DATA even as audio
    // advances. Check for a growing edge, never the furthest point of
    // an already played range (which can be far ahead after a rewind).
    const ranges = m.played;
    for (let i = 0; i < ranges.length; i++) {
      const end = ranges.end(i);
      if (ranges.start(i) > time + .05 || end < time) continue;
      const grew = this.previousEnd !== undefined && this.previousEnd >= 0 && end > this.previousEnd;
      this.previousEnd = end;
      // Merging adjacent ranges can make the end jump several seconds.
      if (grew && end <= estimate + 1) {
        this.position = end;
        this.since = now;
        return end;
      }
      break;
    }

    // Do not simulate progress while buffering or waiting for a user tap.
    if (!this.running || m.readyState < 3) return this.position;
    this.previousEnd ??= -1;
    this.since = now;
    this.position = estimate;
    if (Number.isFinite(m.duration) && m.duration > 0) {
      this.position = m.loop ? estimate % m.duration : Math.min(m.duration, estimate);
    }
    return this.position;
  }
}

export class AppleAudioEngine {
  private ctx: AudioContext | null = null;
  private buffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private master: GainNode | null = null;
  private volume = 1;

  // HTML5 Audio fallback for immediate playback while buffer decodes
  private fallbackAudio: HTMLAudioElement;

  private isPlaying = false;
  private currentT = 0;
  private startTime = 0;
  private startOffset = 0;
  private rate = 1.0;
  private loopRange: [number, number] | null = null;
  private isBufferReady = false;
  private playId = 0;
  private mediaStarted = false;
  /** The element has made sound since its file was set. */
  private mediaBegan = false;
  /** The element still has to be moved to currentT once it makes sound. */
  private unplaced = false;
  /** The clock and the element's position when it reported playing. */
  private playingSince: [number, number] | null = null;
  /** Jumps made to currentT while unplaced, and when the last one was. */
  private jumps = 0;
  private jumpedAt = 0;
  /** Muted until the first jump lands, so the opening of the song is not heard. */
  private hushed = false;
  private unhushedAt = -Infinity;
  private mediaClock?: MediaClock;
  /** Smooths the steps of the Web Audio clock for the picture (frameTime). */
  private clock = new SoundClock();
  private loading: AbortController | null = null;
  private disposed = false;
  /** Errors after native playback started. Initial play failures reject play(). */
  onPlaybackError?: (error: unknown) => void;

  /** Resolves when the mix is decoded to a buffer (or Web Audio failed and the HTML5 element plays on). */
  readonly ready: Promise<void>;
  /** A Web Audio failure is recoverable through the separate media element. */
  loadError: unknown = null;

  constructor(
    private url: string,
    public onTimeUpdate?: (t: number) => void,
    public onEndedCb?: () => void,
    /** Download progress of the mix, 0..1. */
    private onLoad?: (fraction: number) => void,
    nativeMedia = false,
    private webAudioTimeoutMs = 0,
    guardMediaClock = false,
  ) {
    // Assign the URL only when native playback is needed. Assigning two URLs
    // eagerly starts a competing media range request alongside the buffer fetch.
    const media = this.fallbackAudio = new Audio();
    if (guardMediaClock) {
      this.mediaClock = new MediaClock(media);
      // Rejoin a native session resumed by the OS without a button press.
      media.addEventListener('playing', () => {
        if (!media.paused && !this.disposed && !this.isBufferReady) {
          this.mediaStarted = this.isPlaying = true;
        }
      });
    }
    media.addEventListener('playing', () => {
      this.playingSince ??= [performance.now(), media.currentTime];
      this.soundBegan();
    });
    media.addEventListener('timeupdate', () => this.soundBegan());
    // Other browsers can drop a seek made before the metadata, but take one as soon as they have it.
    media.addEventListener('loadedmetadata', () => {
      if (this.unplaced && !this.mediaClock && !this.isBufferReady) this.placeMedia();
    });
    media.addEventListener('ended', () => {
      if (!this.isPlaying || this.isBufferReady) return;
      this.pause();
      this.currentT = 0;
      this.onEndedCb?.();
    });
    media.addEventListener('error', () => {
      if (!this.mediaStarted || !this.isPlaying || this.isBufferReady || !media.error) return;
      this.pause();
      this.onPlaybackError?.(media.error);
    });
    media.addEventListener('pause', () => {
      // Safari can pause an element that is unmuted outside a tap. Start it again. If it refuses, ask for a tap.
      if (this.isPlaying && !this.isBufferReady && media.paused && !media.ended && performance.now() - this.unhushedAt < 1500) {
        this.unhushedAt = -Infinity;
        media.play().catch((error) => {
          this.pause();
          this.onPlaybackError?.(error);
        });
        return;
      }
      // The OS can interrupt media playback without going through pause().
      if (this.mediaStarted && media.paused && !media.ended && !media.error && !this.isBufferReady && this.isPlaying) this.pause();
    });
    if (nativeMedia) this.prepareMedia();
    this.ready = nativeMedia ? Promise.resolve() : this.initWebAudio();
  }

  private prepareMedia() {
    const media = this.fallbackAudio;
    if (media.src && !media.error) return;
    this.mediaBegan = false;
    this.playingSince = null;
    media.preload = 'auto';
    media.src = this.url;
  }

  private hush(on: boolean) {
    if (this.hushed && !on && this.isPlaying) this.unhushedAt = performance.now();
    this.hushed = on;
    this.fallbackAudio.muted = on || this.volume === 0;
  }

  private soundBegan() {
    const media = this.fallbackAudio;
    if ((this.mediaBegan && !this.unplaced) || media.paused || media.readyState < 1 || this.isBufferReady) return;
    // On Apple devices, wait for the clock to move as well. It can also stand still, so not for long.
    const since = this.playingSince;
    if (this.mediaClock && (!since || (media.currentTime === since[1] && performance.now() - since[0] < 400))) return;
    this.mediaBegan = true;
    // A phone can also drop the jump and play on from 0. Hold the picture and jump again until it lands. The element
    // shows the new time at once, so that only counts when the seek has ended, or did not take it back for a while.
    const settled = !this.jumps || !media.seeking || performance.now() - this.jumpedAt > 400;
    if (!this.unplaced || (settled && media.currentTime > this.currentT - .25) || this.jumps >= 12) {
      this.unplaced = false;
      if (this.hushed) this.hush(false);
    } else if (!this.jumps || performance.now() - this.jumpedAt > 400) {
      this.jumps++;
      this.jumpedAt = performance.now();
      media.currentTime = this.currentT;
      this.mediaClock?.reset(this.currentT);
    }
  }

  /**
   * Moves the element to currentT. Safari on an iPhone loads nothing before the tap, and a seek made then never ends:
   * the element reports the new time, plays from 0 and holds back every later seek. So there the first one waits for sound.
   */
  private placeMedia() {
    this.unplaced = (this.unplaced || !this.mediaBegan) && this.currentT > 0;
    this.jumps = 0;
    if (this.hushed && !this.unplaced) this.hush(false);
    if (!this.unplaced || !this.mediaClock) this.fallbackAudio.currentTime = this.currentT;
    this.mediaClock?.reset(this.currentT);
  }

  /** Reports each step of the media element, for phones without a console. */
  trace(log: (line: string) => void) {
    const media = this.fallbackAudio, from = performance.now();
    const spans = (r: TimeRanges) => Array.from({ length: r.length }, (_, i) => `${r.start(i).toFixed(1)}-${r.end(i).toFixed(1)}`).join(' ') || 'none';
    for (const event of ['loadedmetadata', 'canplay', 'play', 'playing', 'pause', 'waiting', 'stalled', 'seeking', 'seeked', 'error', 'timeupdate']) {
      media.addEventListener(event, () => log(`${((performance.now() - from) / 1000).toFixed(2)} ${event}: element ${media.currentTime.toFixed(2)}, picture ${this.currentTime.toFixed(2)}, ` +
        `state ${media.readyState}${media.seeking ? ' seeking' : ''}${media.muted ? ' muted' : ''}, played ${spans(media.played)}`));
    }
  }

  private useMedia(error: unknown) {
    this.loadError = error;
    this.isBufferReady = false;
    this.buffer = null;
    this.stopBufferSource();
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.master = this.gainNode = null;
    if (!this.disposed) this.prepareMedia();
  }

  private async initWebAudio() {
    const controller = this.loading = new AbortController();
    try {
      const AudioCtx = window.AudioContext ?? window.webkitAudioContext;
      if (!AudioCtx) return this.prepareMedia();
      const ctx = this.ctx = new AudioCtx();
      this.master = ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(ctx.destination);
      this.gainNode = ctx.createGain();
      this.gainNode.connect(this.master);

      const decode = async () => {
        const res = await fetch(this.url, { signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${new URL(this.url, location.href).href}`);
        return ctx.decodeAudioData(await this.download(res));
      };
      const decoded = await bounded(decode(), this.webAudioTimeoutMs);
      if (this.disposed) return;
      const cur = this.unplaced ? this.currentT : this.fallbackAudio.currentTime;
      this.buffer = decoded;
      this.isBufferReady = true;
      if (this.isPlaying) {
        this.fallbackAudio.pause();
        this.playAt(cur);
      }
    } catch (e) {
      controller.abort();
      if (!this.disposed) this.useMedia(e);
    } finally {
      this.loading = null;
    }
  }

  /** The body of `res`, read as a stream so that `onLoad` sees the progress (without a Content-Length it reports 1 at the end). */
  private async download(res: Response): Promise<ArrayBuffer> {
    const total = Number(res.headers.get('content-length')) || 0;
    if (!res.body || !total) {
      const buf = await res.arrayBuffer();
      this.onLoad?.(1);
      return buf;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      n += value.length;
      this.onLoad?.(Math.min(1, n / total));
    }
    const out = new Uint8Array(n);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out.buffer;
  }

  get duration(): number {
    if (this.buffer) return this.buffer.duration;
    return this.fallbackAudio.duration || 0;
  }

  get playing(): boolean {
    return this.isPlaying;
  }

  get currentTime(): number {
    if (this.isBufferReady && this.ctx && this.isPlaying) {
      if (!this.source) return this.currentT; // resume() is still pending
      const elapsed = this.ctx.currentTime - this.startTime;
      let t = this.startOffset + elapsed * this.rate;
      // Loop wrap-around
      if (this.loopRange && t >= this.loopRange[1]) {
        if (this.source.loop) {
          const [start, end] = this.loopRange;
          return start + (t - start) % (end - start);
        }
        this.seek(this.loopRange[0]);
        return this.loopRange[0];
      }

      // Stop and jump to 0 at end of song when not looping
      const dur = this.duration;
      if (!this.loopRange && dur > 0 && t >= dur) {
        this.isPlaying = false;
        this.currentT = 0;
        this.stopBufferSource();
        this.onEndedCb?.();
        return 0;
      }
      return t;
    }

    // currentTime already exposes the requested seek destination. Waiting
    // for seeked can pin the picture if the seek was issued before metadata.
    if (this.unplaced) this.soundBegan();
    if (this.fallbackAudio.paused || this.unplaced) return this.currentT;
    return this.mediaClock?.read() ?? this.fallbackAudio.currentTime;
  }

  /**
   * The song time of the picture at page time `now` (ms, of the animation frame). Web Audio moves its clock in steps
   * (12 to 29 ms in Firefox), so a picture drawn at the raw time repeats frames and jumps: SoundClock runs on the page
   * clock between the steps. The media element of a phone keeps its own clock (MediaClock, and the wait for sound).
   */
  frameTime(now: number): number {
    const raw = this.currentTime;
    return this.isPlaying && this.source ? this.clock.read(raw, now, this.rate) : raw;
  }

  get playbackRate(): number {
    return this.rate;
  }

  setPlaybackRate(speed: number) {
    if (speed <= 0) return;
    if (this.isPlaying) {
      this.currentT = this.currentTime;
      this.startOffset = this.currentT;
      if (this.ctx) this.startTime = this.ctx.currentTime;
      if (this.source && this.ctx) {
        this.source.playbackRate.setValueAtTime(speed, this.ctx.currentTime);
      }
    }
    this.rate = speed;

    // HTML5 fallback: disable pitch correction (varispeed / tape style)
    this.fallbackAudio.playbackRate = speed;
    if (this.isPlaying && !this.isBufferReady) this.mediaClock?.reset(this.currentT);
    this.fallbackAudio.preservesPitch = false;
    const fb = this.fallbackAudio as unknown as Record<string, unknown>;
    fb.webkitPreservesPitch = false;
    fb.mozPreservesPitch = false;
  }

  setLoop(range: [number, number] | null) {
    // A whole-song loop belongs to the audio clock, even if rendering stalls.
    // Studio clip loops still seek at their selected boundaries.
    if (this.source && this.ctx && this.isPlaying) {
      this.startOffset = this.currentTime;
      this.startTime = this.ctx.currentTime;
    }
    this.loopRange = range;
    this.fallbackAudio.loop = !!range && range[0] === 0 && range[1] >= this.duration - .05;
    if (this.source) this.configureLoop(this.source);
  }

  private configureLoop(source: AudioBufferSourceNode) {
    const range = this.loopRange;
    source.loop = !!range && range[0] === 0 && range[1] > 0 && range[1] >= this.duration - .05;
    if (source.loop && range) source.loopEnd = range[1];
  }

  /** Master volume 0..1 (a muted player is volume 0). */
  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master) this.master.gain.value = this.volume;
    this.fallbackAudio.muted = this.hushed || this.volume === 0;
    this.fallbackAudio.volume = this.volume;
  }
  async play() {
    if (this.isPlaying || this.disposed) return;
    const token = ++this.playId;
    const dur = this.duration;
    if (dur > 0 && this.currentT >= dur - 0.05) this.currentT = 0;
    this.isPlaying = true;
    if (this.isBufferReady && this.ctx) {
      try {
        if (this.ctx.state !== 'running') {
          await bounded(this.ctx.resume(), this.webAudioTimeoutMs ? 2000 : 0);
          if (token !== this.playId) return;
        }
        this.playAt(this.currentT);
        return;
      } catch (err) {
        if (token !== this.playId) return;
        this.useMedia(err);
      }
    }
    try {
      // Keep native play() in the original tap handler on mobile.
      this.prepareMedia();
      if (this.unplaced || this.fallbackAudio.currentTime !== this.currentT) this.placeMedia();
      if (this.mediaClock) this.hush(this.unplaced);
      await this.fallbackAudio.play();
      if (token === this.playId) {
        this.mediaStarted = true;
        this.playingSince ??= [performance.now(), this.fallbackAudio.currentTime];
        this.soundBegan();
        this.mediaClock?.start();
      }
    } catch (err) {
      if (token !== this.playId || this.isBufferReady) return;
      this.isPlaying = false;
      if (this.hushed) this.hush(false);
      throw err;
    }
  }

  pause() {
    if (!this.isPlaying) return;
    this.playId++;
    this.mediaStarted = false;
    if (this.source && this.ctx) {
      const elapsed = this.ctx.currentTime - this.startTime;
      const t = this.startOffset + elapsed * this.rate;
      this.currentT = this.source.loop && this.loopRange ? t % this.loopRange[1] : Math.min(this.duration || Infinity, t);
      // The frame on the screen stays: the audio clock can be a step behind it.
      const shown = this.clock.last;
      if (shown !== undefined) this.currentT = Math.min(shown, (this.duration || Infinity) - .001);
      this.stopBufferSource();
    } else if (!this.isBufferReady) {
      if (!this.unplaced) this.currentT = this.mediaClock?.read() ?? this.fallbackAudio.currentTime;
      this.mediaClock?.stop();
      this.fallbackAudio.pause();
    }
    this.isPlaying = false;
    this.clock.reset();
    if (this.hushed) this.hush(false);
  }

  toggle() {
    if (this.isPlaying) this.pause();
    else void this.play().catch(error => console.error('Audio playback failed', error));
  }

  seek(targetT: number) {
    const dur = this.duration || Infinity;
    this.currentT = Math.max(0, Math.min(dur - 0.001, targetT));

    if (this.isBufferReady && this.buffer && this.ctx) {
      if (this.isPlaying && this.source) {
        // Zero-latency instant buffer jump with fast 3ms crossfade to prevent pops
        this.playAt(this.currentT);
      } else {
        this.startOffset = this.currentT;
      }
    } else {
      if (this.fallbackAudio.src) this.placeMedia();
    }

    this.onTimeUpdate?.(this.currentT);
  }

  private playAt(offsetSec: number) {
    if (!this.ctx || !this.buffer || !this.gainNode) return;

    // Fast 3ms anti-pop ramp down on previous source
    if (this.source) {
      try {
        const now = this.ctx.currentTime;
        this.gainNode.gain.cancelScheduledValues(now);
        this.gainNode.gain.setValueAtTime(this.gainNode.gain.value, now);
        this.gainNode.gain.linearRampToValueAtTime(0, now + 0.003);
        const old = this.source;
        setTimeout(() => {
          try { old.stop(); old.disconnect(); } catch {}
        }, 5);
      } catch {}
    }

    // Create fresh gain node for the new source to ramp in
    this.gainNode = this.ctx.createGain();
    this.gainNode.connect(this.master ?? this.ctx.destination);
    const now = this.ctx.currentTime;
    this.gainNode.gain.setValueAtTime(0, now);
    this.gainNode.gain.linearRampToValueAtTime(1, now + 0.003);

    this.source = this.ctx.createBufferSource();
    this.source.buffer = this.buffer;
    this.configureLoop(this.source);
    this.source.playbackRate.setValueAtTime(this.rate, this.ctx.currentTime);
    this.source.connect(this.gainNode);

    this.startTime = this.ctx.currentTime;
    this.startOffset = offsetSec;
    this.clock.reset();

    this.source.start(0, offsetSec);
  }

  private stopBufferSource() {
    if (this.source && this.ctx && this.gainNode) {
      try {
        const now = this.ctx.currentTime;
        this.gainNode.gain.cancelScheduledValues(now);
        this.gainNode.gain.setValueAtTime(this.gainNode.gain.value, now);
        this.gainNode.gain.linearRampToValueAtTime(0, now + 0.003);
        const s = this.source;
        setTimeout(() => {
          try { s.stop(); s.disconnect(); } catch {}
        }, 5);
      } catch {}
      this.source = null;
    }
  }

  dispose() {
    this.disposed = true;
    this.loading?.abort();
    this.pause();
    this.stopBufferSource();
    this.fallbackAudio.removeAttribute('src');
    this.fallbackAudio.load();
    this.ctx?.close().catch(() => {});
  }
}

/** True on an iPhone, an iPod or an iPad (an iPad says that it is a Mac, but a Mac has no touch screen). */
export function appleTouch(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** The sound of an Apple touch device, with the arguments of `new StudioAudioEngine`. `onError`: the sound did not start, or it stopped. `?debug=audio` shows the steps of the audio element on the page, for a phone without a console. */
export function appleAudio(url: string, onTimeUpdate?: (t: number) => void, onEnded?: () => void, onLoad?: (fraction: number) => void, onError?: (error: unknown) => void): AppleAudioEngine {
  const audio = new AppleAudioEngine(url, onTimeUpdate, onEnded, onLoad, true, 8000, true);
  // Safari can refuse to play, and the phone can stop the sound (a call, another app): `onError` asks for a new tap
  const report = (error: unknown) => {
    console.error(error);
    onError?.(error);
  };
  const start = audio.play.bind(audio);
  audio.play = () => start().catch(report);
  audio.onPlaybackError = report;
  if (new URLSearchParams(location.search).get('debug') === 'audio') {
    const box = document.body.appendChild(document.createElement('pre')), lines: string[] = [];
    box.style.cssText = 'position:fixed;left:0;right:0;bottom:0;margin:0;padding:6px;z-index:9999;background:#000c;color:#fff;font:11px/1.4 monospace;white-space:pre-wrap;pointer-events:none';
    // Keep the start. After that, show only the latest time update.
    audio.trace((line) => {
      if (line.includes('timeupdate') && lines.at(-1)?.includes('timeupdate')) lines.pop();
      if (lines.length < 24) lines.push(line);
      box.textContent = lines.join('\n');
    });
  }
  return audio;
}
