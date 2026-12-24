import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readLinks } from '@pve/core/links';
import { packAssets } from '../src/assets';
import { assetCacheDir, cacheAssets, cachePlan, pruneCache, readRecipe, RECIPES } from '../src/assetcache';
import { addAssets, deriveAsset, libraryProblems, loadLibrary, rebakeAsset, refreshAssets, relinkAssets, removeAsset, renameAsset, setAsset } from '../src/library';
import { makeProject } from './fixture';

/** Tiny test media made once: 64x36, 1 s. */
let media = '';
const ff = (...args: string[]) => {
  const r = Bun.spawnSync(['ffmpeg', '-hide_banner', '-v', 'error', '-y', ...args]);
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
};
beforeAll(() => {
  media = mkdtempSync(path.join(tmpdir(), 'pve-media-'));
  ff('-f', 'lavfi', '-i', 'testsrc=size=64x36:rate=25:duration=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(media, 'clip.mp4'));
  ff('-f', 'lavfi', '-i', 'testsrc=size=64x36:rate=25:duration=1', '-c:v', 'mpeg4', path.join(media, 'old.avi'));
  ff('-f', 'lavfi', '-i', 'sine=frequency=220:duration=1', path.join(media, 'tone.wav'));
  ff('-f', 'lavfi', '-i', 'testsrc=size=64x36', '-frames:v', '1', path.join(media, 'card.png'));
});
afterAll(() => rmSync(media, { recursive: true, force: true }));

let cleanup = () => {};
afterEach(() => cleanup());

function project() {
  const p = makeProject();
  cleanup = p.cleanup;
  return { id: 'song', dir: p.dir };
}

const m = (f: string) => path.join(media, f);

describe('pve assets cache', () => {
  test('makes the items of each kind in a folder keyed by SHA-256; a rename keeps it, a new recipe makes the file again', async () => {
    const ref = project();
    addAssets(ref, [m('clip.mp4'), m('tone.wav'), m('card.png')], {});
    const r = await cacheAssets(ref);
    expect(r.failed).toEqual([]);
    const lib = loadLibrary(ref);
    const sha = (id: string) => lib.assets.find((a) => a.id === id)!.sha256;
    const clip = assetCacheDir(ref, sha('clip'));
    expect(clip).toEndWith(path.join('out/cache/assets', sha('clip').slice(0, 2), sha('clip')));
    for (const f of ['probe.json', 'poster.webp', 'strip.webp']) expect(existsSync(path.join(clip, f))).toBe(true);
    // a 64x36 H.264 clip needs no proxy
    expect(existsSync(path.join(clip, 'proxy.mp4'))).toBe(false);
    expect(JSON.parse(readFileSync(path.join(clip, 'probe.json'), 'utf8')).format.duration).toBeDefined();
    expect(existsSync(path.join(assetCacheDir(ref, sha('card')), 'poster.webp'))).toBe(true);
    expect(existsSync(path.join(assetCacheDir(ref, sha('tone')), 'probe.json'))).toBe(true);
    // the strip is one sprite of 20 frames at 160 px
    const probe = Bun.spawnSync(['ffprobe', '-v', 'error', '-show_entries', 'stream=width', '-of', 'csv=p=0', path.join(clip, 'strip.webp')]);
    expect(probe.stdout.toString().trim()).toBe(String(20 * 160));

    renameAsset(ref, 'clip', 'dance');
    expect(cachePlan(ref, loadLibrary(ref)).jobs).toEqual([]);

    const again = await cacheAssets(ref, { recipes: { ...RECIPES, 'poster.webp': RECIPES['poster.webp'] + 1 } });
    expect(again.made.map((x) => `${x.id} ${x.item}`).sort()).toEqual(['card poster.webp', 'dance poster.webp']);
    expect(readRecipe(clip)['poster.webp']).toBe(RECIPES['poster.webp'] + 1);
  });

  test('footage in a codec that Chrome cannot play gets a 540p-or-less H.264 proxy', async () => {
    const ref = project();
    addAssets(ref, [m('old.avi')], {});
    const r = await cacheAssets(ref, { ids: ['old'] });
    expect(r.failed).toEqual([]);
    expect(r.made.map((x) => x.item)).toContain('proxy.mp4');
    const proxy = path.join(assetCacheDir(ref, loadLibrary(ref).assets[0]!.sha256), 'proxy.mp4');
    const p = Bun.spawnSync(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,height', '-of', 'csv=p=0', proxy]);
    expect(p.stdout.toString().trim()).toBe('h264,36');
  });

  test('--prune removes the folders of content that no asset has and keeps the others', async () => {
    const ref = project();
    addAssets(ref, [m('card.png'), m('tone.wav')], {});
    await cacheAssets(ref);
    const lib = loadLibrary(ref);
    const card = lib.assets.find((a) => a.id === 'card')!.sha256, tone = lib.assets.find((a) => a.id === 'tone')!.sha256;
    removeAsset(ref, 'tone', { deleteFile: true });
    expect(pruneCache(ref)).toEqual([tone]);
    expect(existsSync(assetCacheDir(ref, tone))).toBe(false);
    expect(existsSync(path.join(assetCacheDir(ref, card), 'poster.webp'))).toBe(true);
  });
});

describe('linked assets', () => {
  test('relink takes the file of the same size and SHA-256, not the other file of the same name; check reports a missing link', () => {
    const ref = project();
    const drive = mkdtempSync(path.join(tmpdir(), 'pve-drive-'));
    try {
      mkdirSync(path.join(drive, 'old'));
      writeFileSync(path.join(drive, 'old/take.mov'), 'AAAA');
      const r = addAssets(ref, [path.join(drive, 'old/take.mov')], { link: true });
      expect(r.added[0]).toMatchObject({ id: 'take', linked: true, size: 4, original: 'take.mov' });
      expect(existsSync(path.join(ref.dir, 'video/assets/take.mov'))).toBe(false);
      expect(readFileSync(path.join(ref.dir, 'video/library.json'), 'utf8')).not.toContain(drive.replaceAll('\\', '\\\\'));
      // the drive moves: two files of the same name and size, only one with the content
      mkdirSync(path.join(drive, 'a/b'), { recursive: true });
      mkdirSync(path.join(drive, 'c'));
      writeFileSync(path.join(drive, 'a/b/take.mov'), 'BBBB');
      writeFileSync(path.join(drive, 'c/take.mov'), 'AAAA');
      rmSync(path.join(drive, 'old'), { recursive: true });
      expect(libraryProblems(ref).problems.find((p) => p.rule === 'asset-missing')?.fix).toContain('pve assets relink');
      const rl = relinkAssets(ref, [path.join(drive, 'a'), path.join(drive, 'c')]);
      expect(rl).toEqual({ relinked: [{ id: 'take', path: path.join(drive, 'c/take.mov') }], missing: [] });
      expect(readLinks(ref.dir).take).toBe(path.join(drive, 'c/take.mov'));
      expect(libraryProblems(ref).problems.filter((p) => p.rule.startsWith('asset-') && p.rule !== 'asset-unregistered')).toEqual([]);
    } finally {
      rmSync(drive, { recursive: true, force: true });
    }
  });

  test('pack leaves linked assets out of the release manifest', () => {
    const ref = project();
    addAssets(ref, [m('card.png')], {});
    addAssets(ref, [m('clip.mp4')], { link: true });
    // a stray copy with the name of the linked asset stays out too
    cpSync(m('clip.mp4'), path.join(ref.dir, 'video/assets/clip.mp4'));
    expect(packAssets(ref).manifest.assets.map((a) => a.path)).toEqual(['card.png']);
  });
});

describe('derived assets', () => {
  test('a changed source makes the asset stale, rebake runs the recipe and clears it; a looser use than a source warns', async () => {
    const ref = project();
    const tmp = mkdtempSync(path.join(tmpdir(), 'pve-derive-'));
    try {
      writeFileSync(path.join(tmp, 'lyrics.txt'), 'hello');
      writeFileSync(path.join(tmp, 'shout.txt'), 'HELLO');
      addAssets(ref, [path.join(tmp, 'lyrics.txt'), path.join(tmp, 'shout.txt')], {});
      const src = path.join(ref.dir, 'video/assets/lyrics.txt'), dst = path.join(ref.dir, 'video/assets/shout.txt');
      const command = ['bun', '-e', `const fs = require('fs'); fs.writeFileSync(${JSON.stringify(dst)}, fs.readFileSync(${JSON.stringify(src)}, 'utf8').toUpperCase())`];
      deriveAsset(ref, 'shout', { from: ['lyrics'], tool: 'upper', version: '1', command });
      const rules = () => libraryProblems(ref).problems.map((p) => p.rule).filter((r) => r !== 'asset-unregistered');
      // a source with no rights is unknown: the derived asset may not claim more
      setAsset(ref, 'shout', { use: 'commercial-ok' });
      expect(rules()).toEqual(['asset-licence']);
      setAsset(ref, 'lyrics', { use: 'non-commercial' });
      setAsset(ref, 'shout', { use: 'non-commercial' });
      expect(rules()).toEqual([]);

      writeFileSync(src, 'goodbye');
      // refresh is how the library takes a meant change of a source
      expect(rules()).toEqual(['asset-changed', 'asset-stale']);
      refreshAssets(ref, ['lyrics']);
      expect(rules()).toEqual(['asset-stale']);
      const a = await rebakeAsset(ref, 'shout');
      expect(readFileSync(dst, 'utf8')).toBe('GOODBYE');
      expect(a.size).toBe(7);
      expect(rules()).toEqual([]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
