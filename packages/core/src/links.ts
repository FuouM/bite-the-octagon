// Linked assets: files that stay outside the repository (a footage drive). The library (video/library.json) keeps the
// id, SHA-256, size and original name of a linked asset (Asset.linked). The path on this machine lives only in
// out/cache/links.json, because the repository never holds machine paths. `pve assets relink` fills it again when the
// files move.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Asset } from './library.ts';

export const LINKS_FILE = 'out/cache/links.json';

/** Linked asset id -> absolute path on this machine. */
export type Links = Record<string, string>;

/** The links of project folder `dir`: empty when the file does not exist. */
export function readLinks(dir: string): Links {
  const file = path.join(dir, LINKS_FILE);
  if (!existsSync(file)) return {};
  return JSON.parse(readFileSync(file, 'utf8')) as Links;
}

export function writeLinks(dir: string, links: Links): void {
  const file = path.join(dir, LINKS_FILE);
  mkdirSync(path.dirname(file), { recursive: true });
  const sorted = Object.fromEntries(Object.entries(links).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`);
}

/**
 * The absolute path of the file (or set folder) of asset `a`: under video/assets/, or the linked path of links.json.
 * Undefined for a linked asset with no link on this machine.
 */
export function assetPath(dir: string, a: Pick<Asset, 'id' | 'file' | 'linked'>, links?: Links): string | undefined {
  if (!a.linked) return path.join(dir, 'video/assets', a.file);
  const l = links ?? readLinks(dir);
  return Object.hasOwn(l, a.id) ? l[a.id] : undefined;
}
