// pve swf probe: the display list of a Flash movie clip at song times, as JSON lines, without a browser. It maps each
// time to its swf clip and gives the movie folder to `probeRows` of swfkit/node/probe (the 1920x1080 frame, the symbol
// names of video/swf/<movie>.names.json).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { SwfDoc } from 'swfkit/format/doc';
import { clipPlayback, type ClipPlayback } from 'swfkit/play';
import { probeRows, type ProbeRow } from 'swfkit/node/probe';
import { CliError } from './out';
import { clipAt, type Project } from './project';
import { readSwfNames, SWF_DIR } from './swf';

/** A probe row at a song time `t` of clip `clip`. */
export interface ClipProbeRow extends ProbeRow { t: number; clip: string }

/** The rows of the clips with scene `swf` at `times`. `maxDepth` limits how deep sprites are opened (1 = root children). */
export function swfProbe(p: Project, times: number[], maxDepth = Infinity): ClipProbeRow[] {
  const docs = new Map<string, SwfDoc>();
  const players = new Map<string, ClipPlayback>();
  const rows: ClipProbeRow[] = [];
  for (const t of times) {
    const clip = clipAt(p, t);
    if (!clip || clip.scene !== 'swf' || typeof clip.params?.movie !== 'string') {
      throw new CliError({ rule: 'swf', message: `no swf clip at ${t.toFixed(3)} s (clip ${clip?.id ?? 'none'})` });
    }
    const movie = clip.params.movie;
    let doc = docs.get(movie);
    if (!doc) {
      const file = path.join(p.dir, SWF_DIR, movie, 'movie.json');
      if (!existsSync(file)) throw new CliError({ rule: 'swf', message: `no movie folder ${path.relative(p.dir, path.dirname(file))}: run pve swf import` });
      doc = JSON.parse(readFileSync(file, 'utf8')) as SwfDoc;
      docs.set(movie, doc);
    }
    const from = typeof clip.params.from === 'number' ? clip.params.from : undefined;
    const to = typeof clip.params.to === 'number' ? clip.params.to : undefined;
    const key = `${movie}:${from}:${to}`;
    let pb = players.get(key);
    if (!pb) { pb = clipPlayback(doc, from, to); players.set(key, pb); }
    const names = new Map(Object.entries(readSwfNames(p.dir, movie)).map(([n, id]) => [id, n]));
    for (const row of probeRows(pb, t - clip.start, { width: 1920, height: 1080, names, maxDepth })) rows.push({ t: Number(t.toFixed(3)), clip: clip.id, ...row });
  }
  return rows;
}
