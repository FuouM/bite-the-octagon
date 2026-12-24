// pve publish: the steps that put a video on the web player, in one command (docs/SITE.md). The site data, the gate, the MP3
// of the release site-audio (upload, then download it again and check its SHA-256 against site/manifest.json), and a pull
// request from ONE commit: the tree of HEAD on top of the base branch, pushed to release/<id>. The working branch and its
// history are never pushed: a pushed branch or a pull request shows every commit, and GitHub keeps a pull request for good.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './browser';
import { changedPaths } from './commit';
import { CliError } from './out';
import type { ProjectRef } from './project';

function run(cmd: string[], what: string, stdin?: string): string {
  const r = Bun.spawnSync(cmd, { cwd: ROOT, stdout: 'pipe', stderr: 'pipe', ...(stdin !== undefined ? { stdin: Buffer.from(stdin) } : {}) });
  if (r.exitCode !== 0) throw new CliError({ rule: 'publish', message: `${what} failed (exit ${r.exitCode}): ${(r.stderr.toString() || r.stdout.toString()).trim()}` });
  return r.stdout.toString().trim();
}

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

export interface PublishOptions {
  /** Run app/scripts/site-data.ts first (with --keep-audio when `keepAudio`). */
  data: boolean;
  keepAudio: boolean;
  /** Upload the MP3 to the release (gh release upload --clobber) before the check. */
  upload: boolean;
  /** Push the squash commit to `branch`, and open a pull request into `base`. */
  push: boolean;
  pr: boolean;
  /** The branch the pull request goes into (default main), and the branch of the squash commit (default release/<id>). */
  base: string;
  branch: string;
  /** Push over an existing `branch`. */
  force: boolean;
  title: string;
  log: (line: string) => void;
}

interface ReleaseFile { file: string; sha: string; release: string; name: string }

/** The files of the site that are not in git (the MP3, the web packs of footage), with the SHA-256 that site/manifest.json gives. */
function releaseFilesOf(ref: ProjectRef): ReleaseFile[] {
  const manifest = path.join(ref.dir, 'site/manifest.json');
  if (!existsSync(manifest)) throw new CliError({ rule: 'publish', message: `no ${path.relative(ROOT, manifest)}`, fix: `run bun run site:data -- ${ref.id}` });
  interface Entry { file: string; sha256: string; release: string }
  const m = JSON.parse(readFileSync(manifest, 'utf8')) as { audio?: Entry; footage?: Entry[] };
  if (!m.audio) throw new CliError({ rule: 'publish', message: `${path.relative(ROOT, manifest)} has no audio entry` });
  return [m.audio, ...(m.footage ?? [])].map((f) => ({ file: path.join(ref.dir, 'site', f.file), sha: f.sha256, release: f.release, name: f.file }));
}

/** Runs the steps. Returns the squash commit, and the URL of the pull request when one was opened. */
export function publish(ref: ProjectRef, o: PublishOptions): { commit: string; pr?: string } {
  if (o.data) {
    o.log(`site data: bun app/scripts/site-data.ts ${ref.id}${o.keepAudio ? ' --keep-audio' : ''}`);
    run(['bun', 'app/scripts/site-data.ts', ref.id, ...(o.keepAudio ? ['--keep-audio'] : [])], 'site-data');
  }
  for (const f of releaseFilesOf(ref)) {
    if (!existsSync(f.file)) throw new CliError({ rule: 'publish', message: `no ${path.relative(ROOT, f.file)}`, fix: `run bun run site:data -- ${ref.id}` });
    const local = sha256(f.file);
    if (local !== f.sha) throw new CliError({ rule: 'publish', message: `${path.relative(ROOT, f.file)} has SHA-256 ${local}, site/manifest.json says ${f.sha}`, fix: `run bun run site:data -- ${ref.id}` });
    o.log(`site: ${path.relative(ROOT, f.file)} matches site/manifest.json`);
    if (o.upload) {
      o.log(`site: gh release upload ${f.release} ${f.name} --clobber`);
      run(['gh', 'release', 'upload', f.release, f.file, '--clobber'], 'gh release upload');
    }
    // the asset that the CI downloads, downloaded again: its hash must be the hash of the manifest
    const dir = path.join(ROOT, 'out/cache/publish');
    mkdirSync(dir, { recursive: true });
    run(['gh', 'release', 'download', f.release, '--pattern', f.name, '--dir', dir, '--clobber'], `gh release download ${f.release} ${f.name}`);
    const remote = sha256(path.join(dir, f.name));
    if (remote !== f.sha) throw new CliError({ rule: 'publish', message: `the release asset ${f.release}/${f.name} has SHA-256 ${remote}, site/manifest.json says ${f.sha}`, fix: 'publish with --upload' });
    o.log(`site: the release asset ${f.release}/${f.name} matches site/manifest.json`);
  }

  const dirty = changedPaths(ROOT, ['.']);
  if (dirty.length) o.log(`note: ${dirty.length} changed file(s) are not in HEAD and not in the squash commit: ${dirty.slice(0, 8).join(', ')}${dirty.length > 8 ? ' ...' : ''}`);
  run(['git', 'fetch', 'origin', o.base], `git fetch origin ${o.base}`);
  const parent = run(['git', 'rev-parse', `origin/${o.base}`], 'git rev-parse');
  const tree = run(['git', 'rev-parse', 'HEAD^{tree}'], 'git rev-parse');
  const msgDir = path.join(ROOT, '.scratch');
  mkdirSync(msgDir, { recursive: true });
  const msgFile = path.join(msgDir, `publish_${Date.now().toString(36)}.tmp`);
  writeFileSync(msgFile, `${o.title}\n`, 'utf8');
  let commit: string;
  try {
    commit = run(['git', 'commit-tree', tree, '-p', parent, '-F', msgFile], 'git commit-tree');
  } finally {
    unlinkSync(msgFile);
  }
  const files = run(['git', 'diff', '--name-only', parent, commit], 'git diff').split('\n').filter(Boolean);
  o.log(`squash commit ${commit.slice(0, 7)} on origin/${o.base}: ${files.length} file(s) change`);
  if (!o.push && !o.pr) {
    o.log(`not pushed (--push pushes it to ${o.branch}, --pr also opens the pull request)`);
    return { commit };
  }
  run(['git', 'push', ...(o.force ? ['--force'] : []), 'origin', `${commit}:refs/heads/${o.branch}`], `git push origin ${o.branch}`);
  o.log(`pushed ${commit.slice(0, 7)} to origin/${o.branch}`);
  if (!o.pr) return { commit };
  const url = run(['gh', 'pr', 'create', '--base', o.base, '--head', o.branch, '--title', o.title, '--body', `One commit: the tree of the working branch on ${o.base} (pve publish -p ${ref.id}).`], 'gh pr create');
  o.log(`pull request: ${url}`);
  return { commit, pr: url };
}
