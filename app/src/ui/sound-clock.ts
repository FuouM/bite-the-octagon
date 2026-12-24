// The time of a playing sound, smooth from frame to frame. A browser moves the clock of a sound in steps: in Firefox
// `currentTime` of an <audio> element moves every 40 ms, and that of an AudioContext every 12 to 29 ms (measured, Firefox
// 162 on Linux). A picture drawn at that time repeats frames and then jumps, also when each frame renders in time. This
// clock runs on the page clock between the steps and follows the sound: each step corrects a part of the difference.
// After site/src/clock.ts of swfkit.

/** The part of the difference that one step of the sound corrects. */
const PULL = 0.1;
/** A larger difference (seconds of real time) is a jump of the sound: the clock takes it at once. */
const JUMP = 0.15;
/** How far the clock runs past the last step (seconds of real time): a sound that waits for data stops the clock. */
const LEAD = 0.1;

export class SoundClock {
  private t = 0;
  private at = 0;
  /** The time of the sound at the last read (NaN: no read since `reset`). */
  private raw = NaN;
  /** The sound moved since `reset`. A sound starts some time after `play()`: the clock waits for it. */
  private moving = false;

  /** Starts again from the sound (after a seek, a start or a pause). */
  reset() {
    this.raw = NaN;
    this.moving = false;
  }

  /** The time of the last read (undefined: no read since `reset`). */
  get last(): number | undefined {
    return Number.isNaN(this.raw) ? undefined : this.t;
  }

  /** The time (seconds) at page time `now` (ms), with the sound at `raw` and played at `rate`. */
  read(raw: number, now: number, rate = 1): number {
    const first = Number.isNaN(this.raw), step = raw !== this.raw;
    // (the time of an animation frame can be before a read made outside it)
    const dt = Math.max(0, now - this.at) / 1000;
    this.at = first ? now : Math.max(this.at, now);
    this.raw = raw;
    if (first || !this.moving) {
      this.moving = !first && step;
      return (this.t = raw);
    }
    const before = this.t;
    let t = before + dt * rate;
    if (step) {
      const d = raw - t;
      if (Math.abs(d) > JUMP * rate) return (this.t = raw);
      t += d * PULL;
    }
    // never back, but for a jump
    return (this.t = Math.max(before, Math.min(t, raw + LEAD * rate)));
  }
}
