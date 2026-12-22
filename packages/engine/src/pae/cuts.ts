// The picture cuts of Probable Audio Editor (PAE): projects/<id>/pae/cuts.json, which `pae open` and `pae cuts` write. It
// says which part of which movie shows at each sample of the song. The first cut in the list that covers a sample is the
// visible one, the cuts after it lie underneath. This module reads the format and picks a cut. It draws nothing.

/** The file, relative to the project folder. Movie paths in it are relative to its own folder. */
export const PAE_CUTS_FILE = 'pae/cuts.json';

/** From sample `from` on, the movie time is `seconds + speed * (sample - from) / sampleRate`. */
export type PaeRun = [from: number, seconds: number, speed: number];

export interface PaeCut {
  event: string;
  track: string;
  label: string;
  /** Index in PaeCuts.movies. */
  movie: number;
  /** Samples [start, end). */
  start: number;
  end: number;
  runs: PaeRun[];
}

export interface PaeCuts {
  sampleRate: number;
  frames: number;
  movies: { path: string; sha256?: string; offline?: boolean }[];
  cuts: PaeCut[];
}

const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** A relative path that stays in its folder. The file comes with the project, so its paths are not trusted. */
const inside = (p: unknown): p is string =>
  typeof p === 'string' && p !== '' && !/[\\:\0]/.test(p) && p.split('/').every((s) => s !== '' && s !== '.' && s !== '..');

/** Checks a cuts.json. Throws with the reason. */
export function parsePaeCuts(value: unknown): PaeCuts {
  const fail = (why: string): never => { throw new Error(`${PAE_CUTS_FILE}: ${why}`); };
  const v = (value ?? {}) as Partial<PaeCuts> & { schema?: unknown };
  if (v.schema !== 'pae.cuts/1') fail('not a cut list of version 1 (update pve or Probable Audio Editor)');
  if (!count(v.sampleRate) || v.sampleRate === 0 || !count(v.frames)) fail('no sample rate or length');
  if (!Array.isArray(v.movies) || !Array.isArray(v.cuts)) return fail('no movies or cuts');
  v.movies.forEach((m, i) => { if (!inside(m?.path)) fail(`movie ${i} has no relative path`); });
  for (const [i, c] of v.cuts.entries()) {
    if (typeof c?.event !== 'string' || typeof c.track !== 'string' || !v.movies[c.movie]) fail(`cut ${i} names no event, track or movie`);
    if (!count(c.start) || !count(c.end) || c.end <= c.start) fail(`cut ${i} has no length`);
    if (!Array.isArray(c.runs) || c.runs[0]?.[0] !== c.start) fail(`cut ${i} does not start with a run`);
    c.runs.forEach((r, k) => {
      if (!count(r[0]) || r[0] >= c.end || (k > 0 && r[0] <= c.runs[k - 1]![0]) || !Number.isFinite(r[1]) || r[1] < 0 || !Number.isFinite(r[2])) fail(`cut ${i} has an invalid run`);
    });
  }
  return v as PaeCuts;
}

/** The movie time (s) of cut `c` at sample `at`. */
export function paeCutTime(c: PaeCut, at: number, sampleRate: number): number {
  let run = c.runs[0]!;
  for (const r of c.runs) {
    if (r[0] > at) break;
    run = r;
  }
  return Math.max(0, run[1] + (run[2] * (at - run[0])) / sampleRate);
}

export interface PaePicture {
  cut: PaeCut;
  /** Movie time in seconds. */
  seconds: number;
}

/** Finds the cut at a song time. */
export class PaeCutPicker {
  /** The cuts of `tracks` (all when it is not given), by the second in which they show. */
  private readonly buckets: number[][] = [];

  constructor(readonly list: PaeCuts, tracks?: readonly string[]) {
    list.cuts.forEach((c, i) => {
      if (tracks && !tracks.includes(c.track)) return;
      for (let s = Math.floor(c.start / list.sampleRate); s * list.sampleRate < c.end; s++) (this.buckets[s] ??= []).push(i);
    });
  }

  /**
   * The visible cut in the frame of song times [t, t + dt), or null. A cut that starts and ends inside the frame shows
   * too. `durations`: the length in seconds of the movies that are open (a cut past the end of its movie shows nothing).
   */
  at(t: number, dt = 0, durations?: ReadonlyMap<number, number>): PaePicture | null {
    const { cuts, sampleRate } = this.list;
    const from = Math.max(0, Math.round(t * sampleRate)), to = Math.max(from + 1, Math.round((t + dt) * sampleRate));
    let best = -1;
    let seconds = 0;
    for (let s = Math.floor(from / sampleRate); s * sampleRate < to; s++) {
      for (const i of this.buckets[s] ?? []) {
        if (best >= 0 && i >= best) break;
        const c = cuts[i]!;
        if (c.end <= from || c.start >= to) continue;
        const time = paeCutTime(c, Math.max(from, c.start), sampleRate);
        if (time >= (durations?.get(c.movie) ?? Infinity)) continue;
        best = i;
        seconds = time;
        break;
      }
    }
    return best < 0 ? null : { cut: cuts[best]!, seconds };
  }
}
