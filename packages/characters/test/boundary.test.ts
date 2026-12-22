// The rules of the character package that the project linter (`pve check`, which scans only `video/scenes/`) does not
// see: a character imports nothing from a project, and it draws the same picture on every render (no random numbers,
// no clock).
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');

/** The source files of the package (tests left out), as [path from the package root, text]. */
function sources(): [string, string][] {
  const out: [string, string][] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const rel = join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'test' && e.name !== 'node_modules') walk(rel);
      } else if (e.name.endsWith('.ts')) out.push([rel, readFileSync(join(ROOT, rel), 'utf8')]);
    }
  };
  walk('.');
  return out;
}

test('the package has source files', () => {
  expect(sources().length).toBeGreaterThan(0);
});

test('no file imports from a project', () => {
  const bad = sources().flatMap(([f, text]) =>
    [...text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)]
      .map((m) => m[1]!)
      .filter((spec) => /(^|\/)projects\//.test(spec) || (spec.startsWith('.') && /\.\.\/\.\.\//.test(spec)))
      .map((spec) => `${f}: ${spec}`),
  );
  expect(bad).toEqual([]);
});

test('no file reads a random number or a clock', () => {
  const bad = sources().flatMap(([f, text]) =>
    text.split('\n').flatMap((line, i) => (/Math\.random\(|Date\.now\(|performance\.now\(/.test(line) ? [`${f}:${i + 1}: ${line.trim()}`] : [])),
  );
  expect(bad).toEqual([]);
});
