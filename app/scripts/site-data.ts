// Snapshot of a project for the static site: `bun app/scripts/site-data.ts <project> [--keep-audio]`.
// Writes projects/<id>/site/: inputs.json (what /api/project answers), subtitles.json (scripts/subtitles.ts),
// thumbnail.jpg (from out/thumbnail.png, when that exists), manifest.json (hashes of the sources, checked by
// vite.site.config.ts) and <id>.mp3 (the mix; git ignores it). Needs Lyric-Sync and ffmpeg: run it when the
// video.json, the lyrics, the lyric map, the timing or the mix change, commit the JSON files and the thumbnail,
// and upload the MP3 to the release `site-audio` (the CI downloads it): `gh release upload site-audio <file> --clobber`.
// Footage that the clips use gets a web pack: footage/<asset>.json (the index, commit it) and <id>.<asset>.h264 (git ignores
// it: upload it to the same release).
// --keep-audio does not encode the mix again: it keeps the MP3 and the audio entry of the manifest (the file must
// still be the one the manifest names), so the release asset stays valid.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { SubtitleStyle } from '@pve/engine/options';
import { projectInputs } from './inputs';
import { projectDir } from '@pve/core/projects';
import { packName, siteDir, sourceHashes, type SiteFootage, type SiteManifest } from './site-sources';
import { buildSubtitles } from './subtitles';
import { makeSitePack, SITE_RECIPE, siteSizes } from '../../packages/cli/src/intra';
import { assetUsage, loadLibrary } from '../../packages/cli/src/library';

/** Tag of the release that holds the audio and the footage of the site. */
const AUDIO_RELEASE = 'site-audio';

const id = process.argv[2];
const keepAudio = process.argv.includes('--keep-audio');
if (!id || id.startsWith('--')) {
  console.error('usage: bun app/scripts/site-data.ts <project> [--keep-audio]');
  process.exit(2);
}
const dir = projectDir(id);
// the site is public: it never gets private footage (it can show private people), and linked footage has no public source
const lib = loadLibrary({ id, dir });
const usage = assetUsage({ id, dir }, lib);
const footage = lib.assets.filter((a) => a.kind === 'footage' && usage.byId.get(a.id)?.clips.length);
const kept = footage.filter((a) => a.rights?.private || a.linked);
if (kept.length) {
  for (const a of kept) console.error(`footage asset ${a.id} is used by clip ${usage.byId.get(a.id)!.clips.join(', ')}, but it is ${a.linked ? 'linked' : 'private'}: the public site cannot show it`);
  process.exit(1);
}
const out = siteDir(dir);
mkdirSync(out, { recursive: true });
const audioFile = `${id}.mp3`;
const sha = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');

let mixPath = '';
const inputs = await projectInputs(id, dir, {
  mix: (song) => {
    mixPath = path.isAbsolute(song.prompt.mixPath) ? song.prompt.mixPath : path.resolve(dir, song.prompt.mixPath);
    return `data/${id}/audio.mp3`;
  },
  font: (rel) => {
    throw new Error(`video/assets/fonts/${rel}: the site snapshot does not carry project fonts yet`);
  },
});

const audio = path.join(out, audioFile);
const manifestFile = path.join(out, 'manifest.json');

// the web packs: a pack stays when its footage and the encode are the same, so that its release asset stays valid
const before = existsSync(manifestFile) ? ((JSON.parse(readFileSync(manifestFile, 'utf8')) as SiteManifest).footage ?? []) : [];
const indexFile = (f: Pick<SiteFootage, 'id' | 'size'>) => path.join(out, 'footage', `${packName(f)}.json`);
const packs: SiteFootage[] = footage.flatMap((a) => siteSizes(a).map((size) => {
  const pack = { id: a.id, size }, file = `${id}.${packName(pack)}.h264`, stream = path.join(out, file);
  const old = before.find((f) => f.id === a.id && f.size === size);
  if (!old || old.source !== a.sha256 || old.recipe !== SITE_RECIPE || !existsSync(indexFile(pack)) || !existsSync(stream) || sha(stream) !== old.sha256) {
    mkdirSync(path.dirname(indexFile(pack)), { recursive: true });
    writeFileSync(indexFile(pack), JSON.stringify(makeSitePack({ id, dir }, a, stream, size)) + '\n');
  }
  return { ...pack, file, sha256: sha(stream), release: AUDIO_RELEASE, source: a.sha256, recipe: SITE_RECIPE };
}));
for (const f of before) if (!packs.some((p) => packName(p) === packName(f))) rmSync(indexFile(f), { force: true });
const packUrls = (p: SiteFootage) => {
  const url = `data/${id}/footage/${packName(p)}`, v = `?v=${p.sha256.slice(0, 12)}`;
  return { index: `${url}.json${v}`, stream: `${url}.h264${v}`, web: true };
};
for (const p of packs.filter((x) => x.size === 'large')) {
  const entry = inputs.library[p.id], small = packs.find((x) => x.id === p.id && x.size === 'small');
  if (entry) entry.intra = { ...packUrls(p), ...(small ? { small: packUrls(small) } : {}) };
}
let audioEntry: SiteManifest['audio'];
if (keepAudio) {
  if (!existsSync(audio) || !existsSync(manifestFile)) {
    console.error(`--keep-audio: ${audio} or the manifest is missing`);
    process.exit(1);
  }
  audioEntry = (JSON.parse(readFileSync(manifestFile, 'utf8')) as SiteManifest).audio;
  if (sha(audio) !== audioEntry.sha256) {
    console.error(`--keep-audio: ${audio} is not the file the manifest names (SHA-256 differs)`);
    process.exit(1);
  }
} else {
  const ff = Bun.spawnSync(['ffmpeg', '-y', '-v', 'error', '-i', mixPath, '-vn', '-c:a', 'libmp3lame', '-b:a', '192k', audio]);
  if (ff.exitCode !== 0) {
    console.error(`ffmpeg failed on ${mixPath}:\n${ff.stderr.toString()}`);
    process.exit(1);
  }
  audioEntry = { file: audioFile, duration: inputs.timing.duration, sha256: sha(audio), release: AUDIO_RELEASE };
}

writeFileSync(path.join(out, 'inputs.json'), JSON.stringify(inputs));
// the project's own subtitle look (video/player.ts) can ask for Japanese tokens by word. The project is chosen on the
// command line, so its module can only be imported at run time.
interface PlayerModule { subtitles?: SubtitleStyle }
const playerFile = path.join(dir, 'video/player.ts');
const playerMod: PlayerModule | null = existsSync(playerFile) ? await import(pathToFileURL(playerFile).href) : null;
const jaWords = playerMod?.subtitles?.jaWords === true;
writeFileSync(path.join(out, 'subtitles.json'), JSON.stringify(buildSubtitles(inputs.lines, { jaWords })));

// the cover: the PNG of the project's thumbnail scene (pve board, or video/make-thumbnail.ts), as a 1280x720 JPEG
const cover = path.join(dir, 'out/thumbnail.png');
if (existsSync(cover)) {
  const ff = Bun.spawnSync(['ffmpeg', '-y', '-v', 'error', '-i', cover, '-vf', 'scale=1280:720:flags=lanczos', '-q:v', '3', path.join(out, 'thumbnail.jpg')]);
  if (ff.exitCode !== 0) {
    console.error(`ffmpeg failed on ${cover}:\n${ff.stderr.toString()}`);
    process.exit(1);
  }
} else if (!existsSync(path.join(out, 'thumbnail.jpg'))) {
  console.warn(`no ${path.relative(process.cwd(), cover)}: the site shows no cover for ${id}`);
}

const manifest: SiteManifest = { project: id, sources: sourceHashes(dir), audio: audioEntry, ...(packs.length ? { footage: packs } : {}) };
writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');

const kb = (f: string) => (statSync(path.join(out, f)).size / 1024).toFixed(0);
console.log(`projects/${id}/site: inputs.json ${kb('inputs.json')} kB, subtitles.json ${kb('subtitles.json')} kB, ${audioFile} ${(statSync(audio).size / 1048576).toFixed(2)} MB${keepAudio ? ' (kept)' : ''}, ${Object.keys(manifest.sources).length} sources hashed`);
for (const p of packs) console.log(`footage ${p.id} (${p.size}): site/${p.file} ${(statSync(path.join(out, p.file)).size / 1048576).toFixed(1)} MB (upload it to the release ${p.release})`);
