// The static site (vite.site.config.ts) plays a snapshot of the project inputs (site-data.ts) because the
// build has no Lyric-Sync. This file hashes the files the snapshot is made from, so the build can refuse a
// snapshot that is older than them. Plain node: no lyricsync import.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** Files of a project folder that `projectInputs` (inputs.ts) reads, and the folders it reads whole. */
const FILES = ['video/video.json', 'generated/timing.ai.json', 'generated/features.json', 'user_input/lyrics.calibrated.json'];
/** Files that only some projects have: the lyric map (Japanese units and English phrases). */
const OPTIONAL = ['user_input/lyrics.map.json', 'video/library.json'];
const TREES = ['video/assets'];

export interface SiteManifest {
  project: string;
  /** Project-relative path -> SHA-256 of the file the snapshot was made from. */
  sources: Record<string, string>;
  /**
   * The mix, encoded as MP3. The file is not in git: it is a release asset (`release` is its tag, `file` its
   * name) that CI downloads, and `sha256` ties it to this snapshot.
   */
  audio: { file: string; duration: number; sha256: string; release: string };
  /** The web packs of the footage that the clips use (absent: none). */
  footage?: SiteFootage[];
}

/**
 * A web pack of a footage asset: the large one, or the small one for the output scale 0.5x. The stream is not in git:
 * it is a release asset, as the mix is. Its index (engine IntraIndex) is `footage/<packName>.json` beside the
 * manifest, in git.
 */
export interface SiteFootage {
  /** The asset id. */
  id: string;
  size: 'large' | 'small';
  file: string;
  sha256: string;
  release: string;
  /** SHA-256 of the footage file, and the version of the encode (SITE_RECIPE): the stream is made again when one changes. */
  source: string;
  recipe: number;
}

/** The name of the files of a web pack in the site, without the extension. (An asset id has no dot.) */
export const packName = (f: Pick<SiteFootage, 'id' | 'size'>) => (f.size === 'small' ? `${f.id}.small` : f.id);

/** The files of the release that the site of a project needs. */
export const releaseFiles = (m: SiteManifest) => [m.audio, ...(m.footage ?? [])].map(({ file, sha256, release }) => ({ file, sha256, release }));

/** The folder of the snapshot of project `dir`: inputs.json, subtitles.json, thumbnail.jpg and manifest.json (and the local copy of the MP3). */
export const siteDir = (dir: string) => path.join(dir, 'site');

function walk(root: string, rel: string, out: string[]) {
  for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const r = `${rel}/${e.name}`;
    if (e.isDirectory()) walk(root, r, out);
    else if (e.isFile()) out.push(r);
  }
}

/** SHA-256 of every source file of project `dir`, by project-relative path. */
export function sourceHashes(dir: string): Record<string, string> {
  const files = [...FILES, ...OPTIONAL.filter((f) => existsSync(path.join(dir, f)))];
  for (const t of TREES) if (existsSync(path.join(dir, t))) walk(dir, t, files);
  const out: Record<string, string> = {};
  // text files, hashed with LF line endings: a Windows checkout (autocrlf) and the CI's must give the same hash
  for (const f of files.sort()) out[f] = createHash('sha256').update(readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n')).digest('hex');
  return out;
}

/** The paths whose hash differs between the manifest and the files now (added, removed or changed). */
export function staleSources(dir: string, manifest: SiteManifest): string[] {
  const now = sourceHashes(dir);
  const all = new Set([...Object.keys(now), ...Object.keys(manifest.sources)]);
  return [...all].filter((f) => now[f] !== manifest.sources[f]).sort();
}
