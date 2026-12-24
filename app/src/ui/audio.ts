// High-Performance Zero-Latency Audio Engine for pve-next NLE Studio
// Uses Web Audio API (AudioBuffer in memory) with HTML5 Audio fallback.
// Eliminates demuxer seek stalls, buffer underruns, backward clock flicker, and clip jump hitches.
import { SoundClock } from './sound-clock';

declare global {
  interface Window {
    webkitAudioContext?: typeof AudioContext;
  }
}
export class StudioAudioEngine {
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
  private fallbackSeeking = false;
  /** `play` waits for the browser to start the audio context: the song time stands still until the sound starts. */
  private starting = false;
  /** Counts the starts and pauses: a `play` that waited knows that a later call replaced it. */
  private startSeq = 0;
  private clock = new SoundClock();

  /** Resolves when the mix is decoded to a buffer (or Web Audio failed and the HTML5 element plays on). */
  readonly ready: Promise<void>;
  /** Why the mix did not load into Web Audio (null: it loaded). A blocked download leaves the HTML5 element without the file too. */
  loadError: unknown = null;

  constructor(
    private url: string,
    public onTimeUpdate?: (t: number) => void,
    public onEndedCb?: () => void,
    /** Download progress of the mix, 0..1. */
    private onLoad?: (fraction: number) => void,
  ) {
    // `preload` before `src`: Web Audio downloads the same file, so the element loads it only when it has to play it
    this.fallbackAudio = new Audio();
    this.fallbackAudio.preload = 'none';
    this.fallbackAudio.src = url;

    this.fallbackAudio.addEventListener('seeked', () => {
      this.fallbackSeeking = false;
    });

    // Safari drops a seek of an element that has no metadata yet: the element takes the time when it has it
    this.fallbackAudio.addEventListener('loadedmetadata', () => {
      if (this.fallbackSeeking) this.fallbackAudio.currentTime = this.currentT;
    });

    this.fallbackAudio.addEventListener('ended', () => {
      this.pause();
      this.currentT = 0;
      this.onEndedCb?.();
    });

    this.ready = this.initWebAudio();
  }

  private async initWebAudio() {
    try {
      const AudioCtx = window.AudioContext ?? window.webkitAudioContext;
      if (!AudioCtx) {
        this.fallbackAudio.preload = 'auto';
        return;
      }
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
      this.gainNode = this.ctx.createGain();
      this.gainNode.connect(this.master);

      const res = await fetch(this.url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${new URL(this.url, location.href).href}`);
      const arrayBuf = await this.download(res);
      this.buffer = await this.ctx.decodeAudioData(arrayBuf);
      this.isBufferReady = true;

      // If playback started on HTMLAudio while buffer was decoding, promote seamlessly
      if (this.isPlaying && this.fallbackAudio && !this.fallbackAudio.paused) {
        const cur = this.fallbackAudio.currentTime;
        this.fallbackAudio.pause();
        this.playAt(cur);
      }
    } catch (e) {
      // Keep using fallbackAudio if Web Audio fails
      this.loadError = e;
      this.fallbackAudio.preload = 'auto';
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
    if (this.starting) return this.currentT;
    if (this.isBufferReady && this.ctx && this.isPlaying) {
      const elapsed = this.ctx.currentTime - this.startTime;
      let t = this.startOffset + elapsed * this.rate;
      // Loop wrap-around
      if (this.loopRange && t >= this.loopRange[1]) {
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

    if (this.fallbackSeeking) {
      return this.currentT;
    }

    if (!this.fallbackAudio.paused) {
      return this.fallbackAudio.currentTime;
    }

    return this.currentT;
  }

  /**
   * The song time of the picture at page time `now` (ms, of the animation frame): `currentTime` without the steps of the
   * browser's audio clock (see SoundClock). A loop that draws the song reads this one.
   */
  frameTime(now: number): number {
    const raw = this.currentTime;
    return this.isPlaying ? this.clock.read(raw, now, this.rate) : raw;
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
    this.fallbackAudio.preservesPitch = false;
    const fb = this.fallbackAudio as unknown as Record<string, unknown>;
    fb.webkitPreservesPitch = false;
    fb.mozPreservesPitch = false;
  }

  setLoop(range: [number, number] | null) {
    this.loopRange = range;
  }

  /** Master volume 0..1 (a muted player is volume 0). */
  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master) this.master.gain.value = this.volume;
    this.fallbackAudio.volume = this.volume;
  }
  async play() {
    if (this.isPlaying) return;
    const dur = this.duration;
    if (dur > 0 && this.currentT >= dur - 0.05) {
      this.currentT = 0;
    }
    this.isPlaying = true;
    this.clock.reset();

    // The context can run before `resume` resolves (Safari takes long): its clock counts only from `playAt`. A pause in
    // this time cancels the start. (Safari on iOS also has the state 'interrupted', after a call or a locked screen.)
    const seq = ++this.startSeq;
    if (this.ctx && this.ctx.state !== 'running') {
      this.starting = true;
      await this.ctx.resume().catch(() => {});
      if (seq !== this.startSeq) return;
      this.starting = false;
    }

    if (this.isBufferReady && this.buffer && this.ctx) {
      this.playAt(this.currentT);
    } else {
      this.seekFallback();
      this.fallbackAudio.play().catch(() => {});
    }
  }

  /** Moves the HTML5 element to the song time (at once, or when it has its metadata). */
  private seekFallback() {
    this.fallbackSeeking = true;
    if (this.fallbackAudio.readyState > 0) this.fallbackAudio.currentTime = this.currentT;
  }

  pause() {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    this.startSeq++;
    if (this.starting) {
      // no sound yet: the song stays where it is
      this.starting = false;
      this.clock.reset();
      return;
    }
    if (this.isBufferReady && this.ctx) {
      const elapsed = this.ctx.currentTime - this.startTime;
      this.currentT = Math.min(this.duration || Infinity, this.startOffset + elapsed * this.rate);
      this.stopBufferSource();
    } else {
      if (!this.fallbackSeeking) this.currentT = this.fallbackAudio.currentTime;
      this.fallbackAudio.pause();
    }
    // the frame on the screen stays: the audio clock can be a step behind it
    this.currentT = this.clock.last ?? this.currentT;
    this.clock.reset();
  }

  toggle() {
    if (this.isPlaying) this.pause();
    else this.play();
  }

  seek(targetT: number) {
    const dur = this.duration || Infinity;
    this.currentT = Math.max(0, Math.min(dur - 0.001, targetT));
    this.clock.reset();

    if (this.starting) {
      // `play` starts the sound at currentT
    } else if (this.isBufferReady && this.buffer && this.ctx) {
      if (this.isPlaying) {
        // Zero-latency instant buffer jump with fast 3ms crossfade to prevent pops
        this.playAt(this.currentT);
      } else {
        this.startOffset = this.currentT;
      }
    } else {
      this.seekFallback();
      if (this.isPlaying) {
        this.fallbackAudio.play().catch(() => {});
      }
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
    this.source.playbackRate.setValueAtTime(this.rate, this.ctx.currentTime);
    this.source.connect(this.gainNode);

    this.startTime = this.ctx.currentTime;
    this.startOffset = offsetSec;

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
    this.pause();
    this.stopBufferSource();
    this.fallbackAudio.src = '';
    this.ctx?.close().catch(() => {});
  }
}
