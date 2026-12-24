// Static build of the real-time player for GitHub Pages: `bun run site:build`. The site plays every project that
// has a snapshot (projects/<id>/site/manifest.json); PVE_SITE_PROJECTS (comma list) picks others, the first of the
// list is the video the page opens with (default: breaked_neuro first, then the rest by name). The page runs the engine
// in the visitor's browser, so the build only bundles the engine and the projects' scenes. The inputs come from a
// committed snapshot per project (scripts/site-data.ts) because the build has no Lyric-Sync; the build fails when a
// source file changed after its snapshot.
// The audio and the web packs of footage are not in git. The audio is the release asset named in the manifest: the CI downloads each one into a folder and
// sets PVE_SITE_AUDIO_DIR to it (default: the local copy in projects/<id>/site/). The build checks its SHA-256.
// A release asset cannot be fetched from the page (no CORS headers), so the build copies it to the site.
//
// Output: out/site/ (index.html, assets/, fonts/, data/projects.json, and per project data/<id>/: inputs.json,
// subtitles.json, audio.mp3, thumbnail.jpg, assets/ = the project's video/assets/, footage/ = the web packs of its footage).
// PVE_SITE_BASE sets the URL path of the site (default ./: works under any path, e.g. /<repo>/).
import { defineConfig, type Plugin } from 'vite';
import { soulwindow } from 'soulwindow/vite';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { REPO, listProjects, projectDir } from '@pve/core/projects';
import { publicAssetFiles } from '@pve/core/versions';
import { packName, releaseFiles, siteDir, staleSources, type SiteManifest } from './scripts/site-sources';
import { PLAYER_OPTIONS } from './src/ui/soulwindow-options';

const FIRST = 'breaked_neuro';

/** The ids of the videos of the site, in the order of the list on the page. */
function projectIds(): string[] {
  const env = process.env.PVE_SITE_PROJECTS;
  if (env) return env.split(',').map((s) => s.trim()).filter(Boolean);
  const all = listProjects().filter((id) => existsSync(path.join(siteDir(projectDir(id)), 'manifest.json')));
  return all.includes(FIRST) ? [FIRST, ...all.filter((i) => i !== FIRST)] : all;
}

function files(root: string, rel = ''): string[] {
  return readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(root, `${rel}${e.name}/`) : [`${rel}${e.name}`]));
}

/** The release file `f` of the snapshot `snap`. Throws when it is missing or is not the file of the manifest. */
function releaseFile(snap: string, f: { file: string; sha256: string; release: string }): Buffer {
  const at = path.join(process.env.PVE_SITE_AUDIO_DIR ?? snap, f.file);
  if (!existsSync(at)) throw new Error(`no file at ${at}: download ${f.file} from the release ${f.release}, or set PVE_SITE_AUDIO_DIR`);
  const buf = readFileSync(at);
  const sha = createHash('sha256').update(buf).digest('hex');
  if (sha !== f.sha256) throw new Error(`${at} is not the file of the snapshot (SHA-256 ${sha}, manifest ${f.sha256}): upload the file site-data.ts wrote`);
  return buf;
}

/** Emits each project's snapshot as data/<id>/ and the list data/projects.json, after checking that each snapshot is current. */
function siteData(ids: string[]): Plugin {
  return {
    name: 'pve-site-data',
    buildStart() {
      if (!ids.length) this.error('no project has a snapshot: run bun app/scripts/site-data.ts <project>');
      for (const id of ids) {
        const dir = projectDir(id);
        const snap = siteDir(dir);
        const manifestFile = path.join(snap, 'manifest.json');
        if (!existsSync(manifestFile)) this.error(`projects/${id}/site/ has no snapshot: run bun app/scripts/site-data.ts ${id}`);
        const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as SiteManifest;
        const stale = staleSources(dir, manifest);
        if (stale.length) this.error(`projects/${id}/site/ is older than: ${stale.join(', ')}\nRun bun app/scripts/site-data.ts ${id} and commit projects/${id}/site/.`);
        for (const f of ['inputs.json', 'subtitles.json']) if (!existsSync(path.join(snap, f))) this.error(`projects/${id}/site/${f} is missing: run bun app/scripts/site-data.ts ${id}`);

        for (const f of manifest.footage ?? []) if (!existsSync(path.join(snap, 'footage', `${packName(f)}.json`))) this.error(`projects/${id}/site/footage/${packName(f)}.json is missing: run bun app/scripts/site-data.ts ${id}`);
        for (const f of releaseFiles(manifest)) {
          try {
            releaseFile(snap, f);
          } catch (e) {
            this.error((e as Error).message);
          }
        }
      }
    },
    generateBundle() {
      const list = ids.map((id) => {
        const dir = projectDir(id);
        const snap = siteDir(dir);
        const emit = (name: string, source: Buffer | string) => this.emitFile({ type: 'asset', fileName: `data/${id}/${name}`, source });
        const manifest = JSON.parse(readFileSync(path.join(snap, 'manifest.json'), 'utf8')) as SiteManifest;
        // the URL of the mix carries its hash: a browser or a CDN that kept the old mix asks for the new one
        const inputs = JSON.parse(readFileSync(path.join(snap, 'inputs.json'), 'utf8')) as { mix: string };
        inputs.mix = `${inputs.mix}?v=${manifest.audio.sha256.slice(0, 12)}`;
        emit('inputs.json', JSON.stringify(inputs));
        emit('subtitles.json', readFileSync(path.join(snap, 'subtitles.json')));
        emit('audio.mp3', releaseFile(snap, manifest.audio));
        for (const f of manifest.footage ?? []) {
          emit(`footage/${packName(f)}.json`, readFileSync(path.join(snap, 'footage', `${packName(f)}.json`)));
          emit(`footage/${packName(f)}.h264`, releaseFile(snap, f));
        }
        const cover = existsSync(path.join(snap, 'thumbnail.jpg'));
        if (cover) emit('thumbnail.jpg', readFileSync(path.join(snap, 'thumbnail.jpg')));
        // what the scenes fetch at run time: the public files of the library (never a private or linked asset)
        const assets = path.join(dir, 'video/assets');
        for (const f of publicAssetFiles(dir)) emit(`assets/${f}`, readFileSync(path.join(assets, f)));
        const video = JSON.parse(readFileSync(path.join(dir, 'video/video.json'), 'utf8')) as { title?: string };
        return { id, title: video.title ?? id, duration: manifest.audio.duration, thumbnail: cover };
      });
      this.emitFile({ type: 'asset', fileName: 'data/projects.json', source: JSON.stringify(list) });
    },
  };
}

export default defineConfig({
  root: path.join(import.meta.dirname, 'site'),
  base: process.env.PVE_SITE_BASE ?? './',
  publicDir: path.join(import.meta.dirname, 'public'),
  plugins: [siteData(projectIds()), soulwindow(PLAYER_OPTIONS)],
  define: { 'import.meta.env.VITE_PVE_DATA': JSON.stringify('data/') },
  server: { fs: { allow: [REPO] } },
  build: { target: 'esnext', assetsInlineLimit: 0, outDir: path.join(REPO, 'out/site'), emptyOutDir: true },
});
