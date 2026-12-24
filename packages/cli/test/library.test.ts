import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { searchAssets, validateLibrary, idFromName, type Library } from '@pve/core/library';
import { clipParamAssets, sceneVersions } from '@pve/core/versions';
import { Assets } from '@pve/engine/assets';
import type { SceneCtx } from '@pve/engine/scene';
import { movieUrl } from '@pve/engine/swf/movie';
import { packAssets } from '../src/assets';
import { checkProject } from '../src/check';
import { adoptAssets, assetUsage, loadLibrary, registerSet, removeAsset, renameAsset, setAsset } from '../src/library';
import { makeProject, VIDEO } from './fixture';

let cleanup = () => {};
afterEach(() => cleanup());

/** A scene that names its asset through a table, as igaku's FONT_IDS. */
const NAMED = `import type * as THREE from 'three';
import { Scene, type Frame } from '@pve/engine/scene';
const IDS = { midi: 'midi' } as const;
export default class Verse extends Scene {
  async init() { await fetch(this.ctx.asset(IDS.midi)); await fetch(this.ctx.asset('glyphs', 'a.svg')); }
  render(f: Frame, out: THREE.WebGLRenderTarget) {}
}
`;

/** A project with a flat file, a font in a folder, a set folder, a code file and the engine palette. */
function project(scene = NAMED) {
  const p = makeProject(VIDEO, { verse: scene });
  cleanup = p.cleanup;
  const assets = path.join(p.dir, 'video/assets');
  mkdirSync(path.join(assets, 'type'), { recursive: true });
  mkdirSync(path.join(assets, 'glyphs'), { recursive: true });
  writeFileSync(path.join(assets, 'midi.json'), '{"notes":[]}');
  writeFileSync(path.join(assets, 'type/NotoSerifJP-wght.ttf'), 'font');
  writeFileSync(path.join(assets, 'glyphs/a.svg'), '<svg/>');
  writeFileSync(path.join(assets, 'glyphs/b.svg'), '<svg/>');
  writeFileSync(path.join(assets, 'ui.ts'), 'export const x = 1;');
  writeFileSync(path.join(assets, 'palette.json'), '{}');
  return { id: 'song', dir: p.dir };
}

describe('pve assets adopt', () => {
  test('registers files with ids from their names and a --set folder as one asset; code and engine files stay out', () => {
    const ref = project();
    const added = adoptAssets(ref, ['glyphs']);
    expect(added.map((a) => [a.id, a.kind, a.file]).sort()).toEqual([
      ['glyphs', 'set', 'glyphs'],
      ['midi', 'data', 'midi.json'],
      ['noto-serif-jp-wght', 'font', 'type/NotoSerifJP-wght.ttf'],
    ]);
    // a second run finds nothing new
    expect(adoptAssets(ref, ['glyphs'])).toEqual([]);
  });
});

describe('usage and scene versions', () => {
  test('an id named in a table counts as used by the scene and its clip; an unknown id given to asset() is reported', () => {
    const ref = project(NAMED.replace("this.ctx.asset('glyphs', 'a.svg')", "this.ctx.asset('nope')"));
    adoptAssets(ref, ['glyphs']);
    const u = assetUsage(ref, loadLibrary(ref));
    expect(u.byId.get('midi')).toMatchObject({ scenes: ['verse'], clips: ['verse'] });
    expect(u.byId.get('glyphs')!.refs).toEqual([]);
    expect(u.unknown).toEqual([{ file: 'video/scenes/verse.ts', line: 5, id: 'nope' }]);
  });

  test('a scene version changes with the assets it names, not with the others', () => {
    const ref = project();
    adoptAssets(ref, ['glyphs']);
    const v0 = sceneVersions(ref.dir, 'inputs').verse!;
    expect(v0.assets).toEqual(['glyphs', 'midi']);
    writeFileSync(path.join(ref.dir, 'video/assets/type/NotoSerifJP-wght.ttf'), 'other font');
    expect(sceneVersions(ref.dir, 'inputs').verse!.v).toBe(v0.v);
    writeFileSync(path.join(ref.dir, 'video/assets/glyphs/b.svg'), '<svg width="1"/>');
    expect(sceneVersions(ref.dir, 'inputs').verse!.v).not.toBe(v0.v);
  });
});

describe('parts', () => {
  test('a part of a used asset counts as used and goes into the version of the scene', () => {
    const ref = project();
    adoptAssets(ref, ['glyphs']);
    writeFileSync(path.join(ref.dir, 'video/assets/midi.bin'), 'channel');
    adoptAssets(ref, []);
    const lib = loadLibrary(ref);
    lib.assets.find((a) => a.file === 'midi.bin')!.partOf = 'midi';
    writeFileSync(path.join(ref.dir, 'video/library.json'), JSON.stringify(lib));
    const part = lib.assets.find((a) => a.file === 'midi.bin')!.id;
    expect(assetUsage(ref, loadLibrary(ref)).byId.get(part)).toMatchObject({ via: 'midi', clips: ['verse'] });
    const v0 = sceneVersions(ref.dir, 'inputs').verse!;
    expect(v0.assets).toContain(part);
    writeFileSync(path.join(ref.dir, 'video/assets/midi.bin'), 'channel 2');
    expect(sceneVersions(ref.dir, 'inputs').verse!.v).not.toBe(v0.v);
    // mv and rm of the parent keep a library that loads
    renameAsset(ref, 'midi', 'song-midi');
    expect(loadLibrary(ref).assets.find((a) => a.id === part)!.partOf).toBe('song-midi');
    removeAsset(ref, 'song-midi', { force: true });
    expect(loadLibrary(ref).assets.find((a) => a.id === part)!.partOf).toBeUndefined();
  });
});

describe('assets named by clip params', () => {
  test('a params value that is an id gives that clip the id and a hash of the content', () => {
    const ref = project();
    adoptAssets(ref, ['glyphs']);
    const video = { clips: [{ id: 'verse', params: { take: { file: 'noto-serif-jp-wght' } } }, { id: 'chorus', params: { n: 2 } }] };
    const a = clipParamAssets(ref.dir, video);
    expect(Object.keys(a)).toEqual(['verse']);
    expect(a.verse!.assets).toEqual(['noto-serif-jp-wght']);
    writeFileSync(path.join(ref.dir, 'video/assets/type/NotoSerifJP-wght.ttf'), 'another font');
    expect(clipParamAssets(ref.dir, video).verse!.h).not.toBe(a.verse!.h);
  });
});

describe('pve assets mv', () => {
  test('renames the id in the code, the clip params and the file whose name is the id', () => {
    const video = { ...VIDEO, clips: VIDEO.clips.map((c) => (c.id === 'verse' ? { ...c, params: { data: 'midi' } } : c)) };
    const p = makeProject(video, { verse: NAMED });
    cleanup = p.cleanup;
    const ref = { id: 'song', dir: p.dir };
    mkdirSync(path.join(p.dir, 'video/assets/glyphs'), { recursive: true });
    writeFileSync(path.join(p.dir, 'video/assets/midi.json'), '{}');
    writeFileSync(path.join(p.dir, 'video/assets/glyphs/a.svg'), '<svg/>');
    adoptAssets(ref, ['glyphs']);
    const r = renameAsset(ref, 'midi', 'song-midi');
    expect(r).toEqual({ code: ['video/scenes/verse.ts'], params: 1, file: 'song-midi.json' });
    expect(readFileSync(path.join(p.dir, 'video/scenes/verse.ts'), 'utf8')).toContain("const IDS = { midi: 'song-midi' }");
    expect(JSON.parse(readFileSync(path.join(p.dir, 'video/video.json'), 'utf8')).clips[1].params).toEqual({ data: 'song-midi' });
    expect(existsSync(path.join(p.dir, 'video/assets/song-midi.json'))).toBe(true);
    expect(loadLibrary(ref).assets.find((a) => a.id === 'song-midi')?.file).toBe('song-midi.json');
  });

  test('stops before any change when video.json holds the id outside params', () => {
    const p = makeProject({ ...VIDEO, title: 'midi' }, { verse: NAMED });
    cleanup = p.cleanup;
    const ref = { id: 'song', dir: p.dir };
    mkdirSync(path.join(p.dir, 'video/assets'), { recursive: true });
    writeFileSync(path.join(p.dir, 'video/assets/midi.json'), '{}');
    adoptAssets(ref, []);
    expect(() => renameAsset(ref, 'midi', 'song-midi')).toThrow('"midi" is in video.json 1 times, 0 of them as params values');
    expect(readFileSync(path.join(p.dir, 'video/scenes/verse.ts'), 'utf8')).toContain("midi: 'midi'");
  });
});

describe('checks on the library', () => {
  test('pve check reports a changed file and a missing one', async () => {
    const ref = project();
    adoptAssets(ref, ['glyphs']);
    writeFileSync(path.join(ref.dir, 'video/assets/midi.json'), '{"notes":[1]}');
    writeFileSync(path.join(ref.dir, 'video/assets/glyphs/a.svg'), '');
    const r = await checkProject(ref);
    expect(r.problems.filter((p) => p.rule.startsWith('asset-')).map((p) => p.rule).sort()).toEqual(['asset-changed', 'asset-changed']);
    expect(r.assets).toEqual({ assets: 3, used: 2, unused: ['noto-serif-jp-wght'] });
  });

  test('pack refuses a private asset: the release is public', () => {
    const ref = project();
    adoptAssets(ref, ['glyphs']);
    setAsset(ref, 'midi', { private: true });
    expect(() => packAssets(ref)).toThrow('private assets in video/assets/: midi');
  });
});

describe('library data', () => {
  const lib = (assets: unknown[]): unknown => ({ v: 1, bins: [{ id: 'b1', path: 'Footage/Dance' }], smart: [], assets });
  const a = (id: string, more: object = {}) => ({ id, kind: 'footage', file: `${id}.mp4`, sha256: '0'.repeat(64), size: 1, added: '2026-12-18', ...more });

  test('ids from file names split words and drop the extension', () => {
    expect(idFromName('type/NotoSerifJP-wght.ttf')).toBe('noto-serif-jp-wght');
    expect(idFromName('IMFellEnglish.ttf')).toBe('im-fell-english');
    expect(idFromName('dotgothic16.OFL.txt')).toBe('dotgothic16-ofl');
  });

  test('validation rejects duplicate ids, unknown bins and a file inside a set', () => {
    const { problems } = validateLibrary(lib([a('x'), a('x', { file: 'y.mp4' }), a('z', { bin: 'nope' }), a('s', { kind: 'set', file: 'set' }), a('t', { file: 'set/t.mp4' })]));
    expect(problems.map((p) => p.at)).toEqual(['assets[1].id', 'assets[2].bin', 'assets[4].file']);
  });

  test('search combines words, filters, numeric compares and exclusion', () => {
    const l = validateLibrary(lib([
      a('dance-01', { tags: ['dance'], bin: 'b1', media: { duration: 42, width: 1920, height: 1080, fps: [60, 1] } }),
      a('dance-02', { tags: ['dance'], flag: 'reject', media: { duration: 5, width: 3840, height: 2160, fps: [30000, 1001] } }),
      a('kick', { kind: 'audio', file: 'kick.wav', rights: { use: 'non-commercial' } }),
    ])).library as Library;
    const ids = (q: string, used?: Set<string>) => searchAssets(l, q, { used }).map((x) => x.id);
    expect(ids('dance dur:>10s')).toEqual(['dance-01']);
    expect(ids('kind:footage -flag:reject')).toEqual(['dance-01']);
    expect(ids('w:>=3840 fps:29.97')).toEqual(['dance-02']);
    expect(ids('bin:Footage')).toEqual(['dance-01']);
    expect(ids('use:nc')).toEqual(['kick']);
    expect(ids('used:no', new Set(['kick']))).toEqual(['dance-01', 'dance-02']);
  });
});

describe('Assets (the page side)', () => {
  const assets = new Assets('/p/video/assets/', {
    midi: { kind: 'data', path: 'midi.json' },
    glyphs: { kind: 'set', path: 'kanji vg', files: ['a.svg'] },
  });

  test('a set gives the URL of a file inside it; a missing file, a file of a non-set and an unknown id throw', () => {
    expect(assets.url('glyphs', 'a.svg')).toBe('/p/video/assets/kanji%20vg/a.svg');
    expect(() => assets.url('glyphs', 'b.svg')).toThrow("the set has no file 'b.svg'");
    expect(() => assets.url('glyphs')).toThrow('is a set');
    expect(() => assets.url('midi', 'x')).toThrow('not a set');
    expect(() => assets.url('nope')).toThrow('no such id');
  });

  test('with the ids that the scene code names, another id throws (the studio memo could not see it)', () => {
    expect(assets.url('midi', undefined, ['midi'])).toBe('/p/video/assets/midi.json');
    expect(() => assets.url('midi', undefined, ['glyphs'])).toThrow('is not a string in the code of this scene');
  });
});

describe('a Flash movie as an asset', () => {
  const movie = (dir: string, text: string) => {
    const folder = path.join(dir, 'video/assets/swf/clip-a');
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'movie.json'), text);
  };

  test('registerSet adds only the folder, and a second import changes the hash of the clip that plays the movie', () => {
    const ref = project();
    movie(ref.dir, '{"v":1}');
    registerSet(ref, 'swf/clip-a', 'clip-a');
    const lib = loadLibrary(ref);
    expect(lib.assets.map((a) => [a.id, a.kind, a.file])).toEqual([['clip-a', 'set', 'swf/clip-a']]);
    const before = lib.assets[0]!.sha256;
    movie(ref.dir, '{"v":2,"x":1}');
    registerSet(ref, 'swf/clip-a', 'clip-a');
    const after = loadLibrary(ref);
    expect(after.assets).toHaveLength(1);
    expect(after.assets[0]!.sha256).not.toBe(before);
  });

  test('movieUrl gives the folder, and names the fix when the movie is no asset', () => {
    const assets = new Assets('/a/', { 'clip-a': { kind: 'set', path: 'swf/clip-a', files: ['movie.json'] } });
    const ctx = { asset: (id: string, file?: string) => assets.url(id, file) } as unknown as SceneCtx;
    expect(movieUrl(ctx, 'clip-a')).toBe('/a/swf/clip-a/');
    expect(() => movieUrl(ctx, 'old')).toThrow('pve assets adopt --set swf/old');
  });
});
