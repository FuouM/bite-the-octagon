// The clean-up of tracked points. Offline, so every filter looks both ways in time. Times are the footage seconds of
// each frame (a variable frame rate keeps its real spacing).

/** How a point of a frame was filled: 0 seen, 1 interpolated over a short gap, 2 held over a long gap (or before the
 *  first sight, after the last), 3 never seen in the clip. */
export type Fill = 0 | 1 | 2 | 3;

/**
 * Fills the gaps of `k` points over `n` frames (`xs`: x, y, score per point, frame after frame). A point under
 * `threshold` is missing. A gap of at most `gap` seconds between two sightings is interpolated linearly in time; a
 * longer gap holds the last sighting, and the frames before the first sighting hold the first one. The scores stay as
 * they are. Returns the fill state of each point of each frame.
 */
export function fillGaps(xs: Float32Array, time: Float64Array, k: number, threshold: number, gap: number): Uint8Array {
  const n = time.length, fill = new Uint8Array(n * k);
  for (let j = 0; j < k; j++) {
    const ok = (i: number) => xs[(i * k + j) * 3 + 2]! >= threshold;
    const copy = (to: number, from: number) => {
      xs[(to * k + j) * 3] = xs[(from * k + j) * 3]!;
      xs[(to * k + j) * 3 + 1] = xs[(from * k + j) * 3 + 1]!;
    };
    let prev = -1;
    for (let i = 0; i <= n; i++) {
      if (i < n && !ok(i)) continue;
      // frames prev+1 .. i-1 are missing
      for (let m = prev + 1; m < i; m++) {
        if (prev < 0 && i === n) fill[m * k + j] = 3;
        else if (prev < 0) { copy(m, i); fill[m * k + j] = 2; }
        else if (i === n || time[i]! - time[prev]! > gap + 1e-9) { copy(m, prev); fill[m * k + j] = 2; }
        else {
          const w = (time[m]! - time[prev]!) / (time[i]! - time[prev]!), a = (prev * k + j) * 3, b = (i * k + j) * 3, o = (m * k + j) * 3;
          xs[o] = xs[a]! + (xs[b]! - xs[a]!) * w;
          xs[o + 1] = xs[a + 1]! + (xs[b + 1]! - xs[a + 1]!) * w;
          fill[m * k + j] = 1;
        }
      }
      prev = i;
    }
  }
  return fill;
}

/**
 * One row of `width` values per frame, or null where the frame has none: the missing rows interpolated linearly in
 * time between their neighbours (held before the first and after the last), then smoothed two-sided (`sigma` s).
 * Null when no frame has a row.
 */
export function fillRows(rows: readonly (Float32Array | null)[], time: Float64Array, width: number, sigma: number): Float32Array | null {
  const n = rows.length, out = new Float32Array(n * width);
  const have = rows.flatMap((r, i) => (r ? [i] : []));
  if (!have.length) return null;
  let k = 0;
  for (let i = 0; i < n; i++) {
    while (k + 1 < have.length && have[k + 1]! <= i) k++;
    const a = have[k]!, b = have[Math.min(k + 1, have.length - 1)]!;
    // at a row, before the first one, or after the last one: that row
    if (i <= a || a === b) out.set(rows[a]!, i * width);
    else {
      const w = (time[i]! - time[a]!) / (time[b]! - time[a]!), ra = rows[a]!, rb = rows[b]!;
      for (let c = 0; c < width; c++) out[i * width + c] = ra[c]! + (rb[c]! - ra[c]!) * w;
    }
  }
  return smoothSeries(out, time, width, sigma);
}

/**
 * Two-sided Gaussian smoothing of a series of `width` values per frame (sigma in seconds). `weight(i, c)`: how much
 * value c of frame i counts (a low score counts less). Returns a new array; sigma 0 copies.
 */
export function smoothSeries(v: Float32Array, time: Float64Array, width: number, sigma: number, weight: (i: number, c: number) => number = () => 1): Float32Array {
  const n = time.length, out = new Float32Array(v.length);
  if (!(sigma > 0)) { out.set(v); return out; }
  const r = 3 * sigma, inv = 1 / (2 * sigma * sigma);
  for (let i = 0; i < n; i++) {
    let lo = i, hi = i;
    while (lo > 0 && time[i]! - time[lo - 1]! <= r) lo--;
    while (hi < n - 1 && time[hi + 1]! - time[i]! <= r) hi++;
    for (let c = 0; c < width; c++) {
      let s = 0, ws = 0;
      for (let m = lo; m <= hi; m++) {
        const dt = time[m]! - time[i]!, w = Math.exp(-dt * dt * inv) * weight(m, c);
        s += v[m * width + c]! * w;
        ws += w;
      }
      out[i * width + c] = ws > 0 ? s / ws : v[i * width + c]!;
    }
  }
  return out;
}

/** The q-quantile (0..1) of the finite values of `xs`, or NaN when there are none. */
export function quantile(xs: ArrayLike<number>, q: number): number {
  const v = Array.from(xs).filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const p = (v.length - 1) * q, i = Math.floor(p);
  return v[i]! + (v[Math.min(i + 1, v.length - 1)]! - v[i]!) * (p - i);
}

/** For each frame, the q-quantile of the finite values of `xs` within `half` seconds before and after it. */
export function rollingQuantile(xs: ArrayLike<number>, time: Float64Array, half: number, q: number): Float64Array {
  const n = time.length, out = new Float64Array(n);
  let lo = 0, hi = 0;
  for (let i = 0; i < n; i++) {
    while (time[i]! - time[lo]! > half) lo++;
    while (hi < n - 1 && time[hi + 1]! - time[i]! <= half) hi++;
    const win: number[] = [];
    for (let m = lo; m <= hi; m++) win.push(xs[m]!);
    out[i] = quantile(win, q);
  }
  return out;
}

/** The thresholds of `footContacts`, in performer heights. */
export interface ContactOptions {
  /** A planted foot moves slower than this (heights a second). */
  speed: number;
  /** A planted foot is at most this far over the floor. */
  height: number;
  /** The floor is the lowest foot within this many seconds before and after. */
  window: number;
  /** Shorter runs of planted or lifted frames (s) are taken as noise and join their neighbours. */
  min: number;
}

export const CONTACT: ContactOptions = { speed: 0.5, height: 0.05, window: 1.5, min: 0.07 };

/**
 * Which feet are planted: [right, left] per frame (1 planted). `feet`: x, y (frame px, y down) of the right and the
 * left foot per frame (NaN when unseen: not planted); `size`: the performer's height in px per frame. A foot is
 * planted when it moves slowly and is near the floor: the lowest foot point (the largest y) seen within `window`.
 */
export function footContacts(feet: Float32Array, size: ArrayLike<number>, time: Float64Array, o: ContactOptions = CONTACT): Uint8Array {
  const n = time.length, out = new Uint8Array(n * 2);
  const low = new Float64Array(n);
  for (let i = 0; i < n; i++) low[i] = Math.max(Number.isFinite(feet[i * 4 + 1]!) ? feet[i * 4 + 1]! : -Infinity, Number.isFinite(feet[i * 4 + 3]!) ? feet[i * 4 + 3]! : -Infinity);
  const floor = rollingQuantile(Array.from(low, (v) => (v === -Infinity ? NaN : v)), time, o.window, 1);
  for (let s = 0; s < 2; s++) {
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), x = feet[i * 4 + s * 2]!, y = feet[i * 4 + s * 2 + 1]!;
      if (!Number.isFinite(x) || !Number.isFinite(y) || a === b) continue;
      const dx = feet[b * 4 + s * 2]! - feet[a * 4 + s * 2]!, dy = feet[b * 4 + s * 2 + 1]! - feet[a * 4 + s * 2 + 1]!;
      const v = Math.hypot(dx, dy) / (time[b]! - time[a]!) / size[i]!;
      const over = (floor[i]! - y) / size[i]!;
      out[i * 2 + s] = Number.isFinite(v) && v < o.speed && over <= o.height ? 1 : 0;
    }
    // runs shorter than `min` seconds flip to their neighbours' state
    let i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && out[(j + 1) * 2 + s] === out[i * 2 + s]) j++;
      if (i > 0 && j < n - 1 && time[j + 1]! - time[i]! < o.min + 1e-9) for (let m = i; m <= j; m++) out[m * 2 + s] = 1 - out[m * 2 + s]!;
      i = j + 1;
    }
  }
  return out;
}
