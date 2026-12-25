// EFFECTS: Auto of the web player. It looks at the time between the frames that show, and says when the heavy effects take their
// light form (`setLightEffects`). It holds no clock and touches no page, so a test can play any computer (tests/auto-effects.test.ts).
//
// - Down: as soon as frames are late, because the visitor sees a stutter now. The light form looks nearly the same.
// - Up: as a trial, at a cut of the film, after some good playback. A trial that fails makes the next one wait longer.
// - A clip that needed the light form has it from its first frame the next time (a seek back, a loop).

/** Frames are late when their mean time is over this (ms): 60 a second, with some room. Faster screens may show more. */
const LATE = (1000 / 60) * 1.25;
/** Far too late: acts on half the evidence. */
const VERY_LATE = 2 * LATE;
/** Playback time (ms) before a decision, and before one about very late frames. */
const LOOK = 1000, LOOK_FAST = 500;
/** Frames before a decision. */
const FRAMES = 3;
/** Not counted after a start, a seek, a cut or a change (ms): the first draws of a clip can stall once. */
const SETTLE = 250;
/** Good playback (ms) before a trial of the full effects, doubled by each trial that fails up to the maximum. */
const HOLD = 6000, HOLD_MAX = 120_000;
/** A trial that lasts this long (ms) has worked. */
const TRIAL = 5000;

export class AutoEffects {
  /** The heavy effects take their light form now. */
  light = false;
  /** Playback times between the frames since the last decision (ms). */
  private gaps: number[] = [];
  private last: number | null = null;
  private settleUntil = 0;
  private clip: string | null = null;
  /** Good playback in the light form (ms). */
  private good = 0;
  private hold = HOLD;
  /** Time left of a trial of the full effects (ms, 0: none). */
  private trial = 0;
  /** The clips that were late with the full effects. */
  private readonly heavy = new Set<string>();

  /** The visitor changed something that sets the cost of a frame (motion blur): forget what the clips needed. */
  reset() {
    this.heavy.clear();
    this.hold = HOLD;
    this.trial = 0;
    this.good = 0;
    this.light = false;
    this.pause();
  }

  /** Playback stopped or jumped, or the page was hidden: the time to the next frame says nothing. */
  pause() {
    this.last = null;
    this.gaps = [];
  }

  /** Before a frame of `clip` is drawn at page time `now` (ms), while the song plays: true for the light form. */
  frame(now: number, clip: string): boolean {
    if (this.last === null) this.settleUntil = now + SETTLE;
    else if (now >= this.settleUntil) this.gap(now, now - this.last);
    this.last = now;
    if (clip !== this.clip) this.cut(now, clip);
    return this.light;
  }

  private set(light: boolean, now: number) {
    this.light = light;
    this.good = 0;
    this.gaps = [];
    this.settleUntil = now + SETTLE;
  }

  private cut(now: number, clip: string) {
    this.clip = clip;
    this.settleUntil = now + SETTLE; // (the times so far stay: a film can cut faster than a decision takes)
    if (this.heavy.has(clip)) {
      this.trial = 0;
      if (!this.light) this.set(true, now);
    } else if (this.light && this.good >= this.hold) {
      this.trial = TRIAL;
      this.set(false, now);
    }
  }

  private gap(now: number, ms: number) {
    this.gaps.push(ms);
    let sum = 0;
    for (const g of this.gaps) sum += g;
    if (this.gaps.length < FRAMES || sum < LOOK_FAST) return;
    // without the longest one: a single stall is not a slow computer
    const mean = (sum - Math.max(...this.gaps)) / (this.gaps.length - 1);
    if (sum < LOOK && mean < VERY_LATE) return;
    this.gaps = [];
    if (mean < LATE) {
      this.good += sum;
      if (this.trial > 0 && (this.trial -= sum) <= 0) {
        this.trial = 0;
        this.hold = HOLD;
      }
      return;
    }
    this.good = 0;
    if (this.light) return;
    if (this.trial > 0) this.hold = Math.min(HOLD_MAX, this.hold * 2);
    this.trial = 0;
    this.heavy.add(this.clip!);
    this.set(true, now);
  }
}
