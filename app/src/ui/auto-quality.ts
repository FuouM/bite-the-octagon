// The automatic quality of a player that draws a video in real time. It looks at the time between the frames that show,
// and picks a step of a ladder: every screen refresh, then the frame rate of the film, then no motion blur, then
// fewer pixels. It holds no clock and touches no page, so a test can play any computer (tests/auto-quality.test.ts).
//
// The time between frames shows every limit (CPU, GPU, the page), but not how much time is left over. So:
// - Down: at once, and straight to the step that fits, because the visitor sees a stutter now.
// - Up: one step as a trial, at a cut of the film, where nobody sees it. A trial that fails makes the next one wait longer.
// - A step down in pixels that does not make the frames faster is taken back: the limit is not the pixels.
// - A clip that needed a lower step gets it from its first frame the next time (a seek back, a loop).

/** One step of the ladder. */
export interface QualityStep {
  /** Draw only when the film has a new frame (false: at every screen refresh). */
  film: boolean;
  /** Sub-frames of motion blur (1: none). */
  samples: number;
  /** Share of the output width and height that is drawn (0..1]. */
  resolution: number;
}

/** Shares of the output size below the full one: 1440x810 and 960x540 of 1920x1080. */
const RESOLUTIONS = [0.75, 0.5];

/** The steps from best to lowest. `samples`: the motion blur that the visitor chose. `pixels` false: the film keeps its resolution (pixel art). */
export function qualitySteps(samples = 1, pixels = true): QualityStep[] {
  const steps: QualityStep[] = [{ film: false, samples, resolution: 1 }, { film: true, samples, resolution: 1 }];
  if (samples > 1) steps.push({ film: true, samples: 1, resolution: 1 });
  if (pixels) for (const resolution of RESOLUTIONS) steps.push({ film: true, samples: 1, resolution });
  return steps;
}

/** The work of one frame of a step, in output pixels shaded once. */
const work = (s: QualityStep) => s.samples * s.resolution * s.resolution;

/** A step without film pacing is good enough at this time between frames (ms): faster screens may show more. */
const SMOOTH = 1000 / 60;
/** Frames are late when their mean time is over the wanted time by this factor. */
const LATE = 1.25;
/** Far too late: acts on half the evidence. */
const VERY_LATE = 2;
/** Playback time (ms) before a decision, and before one about very late frames. */
const LOOK = 1000, LOOK_FAST = 500;
/** Frames before a decision. */
const FRAMES = 3;
/** Not counted after a start, a seek, a cut or a change of step (ms): the first draws of a clip can stall once. */
const SETTLE = 250;
/** Good playback (ms) before a trial of the next better step, doubled by each trial that fails up to the maximum. */
const HOLD = 6000, HOLD_MAX = 120_000;
/** A clip with no cut gets its trial after this many holds. */
const HOLDS_WITHOUT_CUT = 3;
/** A trial that lasts this long (ms) has worked. */
const TRIAL = 5000;
/** Fewer pixels must make the frames faster by this factor, or the step is taken back. */
const GAIN = 0.92;

export class AutoQuality {
  private level = 0;
  /** Playback times between the frames since the last settle (ms). */
  private gaps: number[] = [];
  private last: number | null = null;
  private settleUntil = 0;
  private clip: string | null = null;
  /** Good playback at this step (ms). */
  private good = 0;
  private hold = HOLD;
  /** Time left of a trial of a better step (ms, 0: none). */
  private trial = 0;
  /** The step and the frame time before the last cut in pixels, until its gain is known. */
  private before: { level: number; mean: number } | null = null;
  /** The step that each clip needed. */
  private readonly needs = new Map<string, number>();
  /** The clips where fewer pixels do not help. */
  private readonly notPixels = new Set<string>();

  /** `fps`: frames per second of the film as it plays (times the playback speed). */
  constructor(private steps: QualityStep[], private fps: number) {}

  get step(): QualityStep {
    return this.steps[this.level]!;
  }

  /** The visitor changed something (motion blur, speed): start from the best step and forget what the clips needed. */
  reset(steps: QualityStep[], fps: number) {
    this.steps = steps;
    this.fps = fps;
    this.needs.clear();
    this.notPixels.clear();
    this.hold = HOLD;
    this.trial = 0;
    this.before = null;
    this.level = 0;
    this.pause();
  }

  /** Playback stopped or jumped, or the page was hidden: the time to the next frame says nothing. */
  pause() {
    this.last = null;
    this.gaps = [];
  }

  /** The wanted time between frames of a step (ms). */
  private period(s: QualityStep) {
    return s.film ? Math.max(SMOOTH, 1000 / this.fps) : SMOOTH;
  }

  private go(level: number, now: number) {
    this.level = level;
    this.good = 0;
    this.gaps = [];
    this.settle(now);
  }

  private settle(now: number) {
    this.settleUntil = now + SETTLE;
  }

  /** Before a frame of `clip` is drawn at page time `now` (ms), while the song plays: the step to draw it with. */
  frame(now: number, clip: string): QualityStep {
    if (this.last === null) this.settle(now);
    else this.gap(now, now - this.last);
    this.last = now;
    if (clip !== this.clip) this.cut(now, clip);
    return this.step;
  }

  private cut(now: number, clip: string) {
    this.clip = clip;
    this.before = null;
    const need = this.needs.get(clip) ?? 0;
    if (need > this.level) {
      this.trial = 0;
      this.go(need, now);
    } else if (this.good >= this.hold && this.level > need) this.raise(now);
    else this.settle(now); // (the times so far stay: a film can cut faster than a decision takes)
  }

  private raise(now: number) {
    this.trial = TRIAL;
    this.go(this.level - 1, now);
  }

  private gap(now: number, ms: number) {
    if (now < this.settleUntil) return;
    this.gaps.push(ms);
    let sum = 0;
    for (const g of this.gaps) sum += g;
    if (this.gaps.length < FRAMES || sum < LOOK_FAST) return;
    // without the longest one: a single stall is not a slow computer
    const mean = (sum - Math.max(...this.gaps)) / (this.gaps.length - 1);
    const late = mean / this.period(this.step);
    if (sum < LOOK && late < VERY_LATE) return;
    this.gaps = [];
    if (late < LATE) this.isGood(now, sum);
    else this.isLate(now, mean);
  }

  private isGood(now: number, ms: number) {
    this.before = null;
    this.good += ms;
    if (this.trial > 0) {
      this.trial -= ms;
      if (this.trial <= 0) {
        this.hold = HOLD;
        this.needs.set(this.clip!, this.level);
      }
    }
    if (this.level > 0 && this.good >= this.hold * HOLDS_WITHOUT_CUT) this.raise(now);
  }

  private isLate(now: number, mean: number) {
    if (this.trial > 0) {
      this.trial = 0;
      this.hold = Math.min(HOLD_MAX, this.hold * 2);
    }
    this.good = 0;
    const clip = this.clip!;
    if (this.before && mean > this.before.mean * GAIN) {
      // the same speed with fewer pixels: something else is the limit, so give the pixels back
      this.notPixels.add(clip);
      const pixels = this.steps[this.before.level]!.resolution;
      const level = this.steps.findLastIndex((s) => s.resolution === pixels);
      this.before = null;
      this.needs.set(clip, level);
      return this.go(level, now);
    }
    const next = this.fit(mean, this.notPixels.has(clip));
    if (next === this.level) {
      this.before = null;
      return;
    }
    this.before = this.steps[next]!.resolution < this.step.resolution ? { level: this.level, mean } : null;
    this.needs.set(clip, next);
    this.go(next, now);
  }

  /** The best step below this one whose frames should be in time when a frame takes `mean` ms now, else the lowest. */
  private fit(mean: number, keepPixels: boolean): number {
    let next = this.level;
    for (let i = this.level + 1; i < this.steps.length; i++) {
      const s = this.steps[i]!;
      if (keepPixels && s.resolution < this.step.resolution) break;
      next = i;
      if ((mean * work(s)) / work(this.step) <= this.period(s) * LATE) break;
    }
    return next;
  }
}
