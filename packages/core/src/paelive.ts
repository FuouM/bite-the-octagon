// The playhead of Probable Audio Editor (PAE), for a studio that follows it. `pae open <song folder>` runs a local server
// and writes its address to pae/cache/live.json. The server sends its playhead as `transport` events (server-sent events)
// on /api/live. This module only reads those two formats and computes the position. app/scripts/api-pae.ts connects.

/** The address file of a running `pae open`, relative to the project folder. */
export const PAE_LIVE_FILE = 'pae/cache/live.json';

/** A playing state without a newer message for this long counts as paused: the audio editor closed or crashed. */
export const PAE_STALE_MS = 3000;

export interface PaeTransport {
  playing: boolean;
  /** The sample at the playhead, from the start of the song. */
  frame: number;
  sampleRate: number;
  /** The clock of this computer (ms, Date.now()) when `frame` was heard. */
  at: number;
  /** The loop in samples, end exclusive. */
  loop?: { start: number; end: number };
}

const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** The server address from the text of live.json, or null. Only a loopback address passes: the file comes with the project. */
export function parsePaeLive(text: string): string | null {
  try {
    const doc = JSON.parse(text) as { schema?: unknown; url?: unknown };
    return doc.schema === 'pae.live/1' && typeof doc.url === 'string' && /^http:\/\/127\.0\.0\.1:\d{1,5}\/$/.test(doc.url) ? doc.url : null;
  } catch {
    return null;
  }
}

/** The data of a `transport` event, or null when it is not one. */
export function parsePaeTransport(text: string): PaeTransport | null {
  let v: Record<string, unknown> | null;
  try {
    v = JSON.parse(text) as Record<string, unknown> | null;
  } catch {
    return null;
  }
  if (!v || typeof v.playing !== 'boolean' || !isCount(v.frame) || !isCount(v.sampleRate) || v.sampleRate === 0) return null;
  if (typeof v.at !== 'number' || !Number.isFinite(v.at)) return null;
  const { playing, frame, sampleRate, at } = v as unknown as PaeTransport;
  const loop = v.loop as { start?: unknown; end?: unknown } | undefined;
  if (loop === undefined) return { playing, frame, sampleRate, at };
  if (!loop || !isCount(loop.start) || !isCount(loop.end) || loop.end <= loop.start) return null;
  return { playing, frame, sampleRate, at, loop: { start: loop.start, end: loop.end } };
}

/** The song time in seconds at clock `now` (ms): the last position, carried on while it plays, around the loop. */
export function paePosition(state: PaeTransport, now: number): { time: number; playing: boolean } {
  const { frame, sampleRate, loop } = state;
  const age = now - state.at;
  if (!state.playing || age > PAE_STALE_MS) return { time: frame / sampleRate, playing: false };
  let at = frame + (Math.max(0, age) * sampleRate) / 1000;
  if (loop && frame < loop.end && at >= loop.end) at = loop.start + ((at - loop.end) % (loop.end - loop.start));
  return { time: at / sampleRate, playing: true };
}
