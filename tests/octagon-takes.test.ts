// Bite the Octagon: the score runs on a canvas that only takes notes. Every picture that it draws must be a frame of a
// take (video/assets/takes.json), a held background or a still: a missing take fails here, before a render or a publish.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Frame } from '@pve/engine/scene';
import type { Library } from '../projects/octagon/video/scenes/cabaret';
import { draw } from '../projects/octagon/video/scenes/_score';

const project = path.resolve(import.meta.dir, '../projects/octagon');
// (JSON files of the project: the snapshot of the site, the cell tables and the take table)
const read = (file: string) => JSON.parse(readFileSync(path.join(project, file), 'utf8'));
type Take = { frames: number; cells?: number[]; sequence?: string[]; rect?: number[] };
type Clip = { id: string; at: number | string };
const inputs = read('site/inputs.json') as { video: { clips: Clip[]; markers: Record<string, { at: number }> }; timing: { downbeats: number[]; duration: number } };
const takes = read('video/assets/takes.json') as Record<string, Take>;
const library = read('video/library.json') as { assets: { id: string; kind: string; file: string; media?: { duration?: number; fps?: [number, number] } }[] };

/** The song time of a clip start: seconds, a marker (`@word`) or a bar (`bar 3`). */
const at = (v: number | string): number => (typeof v === 'number' ? v : v.startsWith('@') ? inputs.video.markers[v.slice(1)]!.at : inputs.timing.downbeats[Number(v.slice(4)) - 1]!);
const clips = inputs.video.clips.map((c, i, all) => ({ id: c.id, start: at(c.at), end: all[i + 1] ? at(all[i + 1]!.at) : inputs.timing.duration }));

/** A library whose pictures are their names, and a canvas that notes each picture that the score draws. */
function recorder() {
  const still = (image: string) => ({ image, at: [0, 0, 1, 1] });
  const db: Record<string, { src?: string; frame?: () => unknown }[]> = {}, frames: Record<string, unknown> = {};
  const ims: Record<string, string> = { 'peek.png': 'still', 'stop.png': 'still' };
  for (let i = 0; i < 27; i++) frames[`bg${i}.jpg`] = () => still('still');
  for (const [key, take] of Object.entries(takes)) {
    if (key === 'poses' || key === 'vox') continue;
    if (take.sequence) for (const file of take.sequence) frames[file] = () => still(key);
    else {
      const bank = key.split('-')[0]!;
      db[bank] ??= read(`video/assets/cells/${bank}.json`).map((cell: object) => ({ ...cell, src: undefined }));
      for (const n of take.cells!) db[bank]![n]!.frame = () => still(key);
    }
  }
  db.vox = read('video/assets/cells/vox.json');
  const state = { time: 0, depth: 0, misses: new Set<string>(), blinks: new Set<number>() };
  const lib = { db, ims, frames, q: read('video/assets/cues.json'), puppet: (i: number) => { if (i >= 60) state.blinks.add(Math.round(state.time * 30)); return still('vox'); } };
  const notes: Record<string | symbol, unknown> = {
    save() { state.depth++; },
    restore() { if (--state.depth < 0) throw new Error(`restore without save at ${state.time}`); },
    drawImage(src: unknown) { if (typeof src !== 'string') state.misses.add(`a picture at ${state.time.toFixed(3)} s has no take`); },
    measureText: () => ({ width: 100, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 10 }),
  };
  const canvas = new Proxy(notes, { get: (o, k) => o[k] ?? (() => ({ addColorStop() {} })) });
  const frame = (t: number) => {
    const c = clips.findLast((x) => x.start <= t) ?? clips[0]!;
    state.time = t;
    // (the score reads only the time fields of a frame, and draws only through the 2D context)
    draw(canvas as unknown as CanvasRenderingContext2D, lib as unknown as Library, { t, p: (t - c.start) / (c.end - c.start), lt: t - c.start } as Frame, c.id);
  };
  return { state, frame };
}
// (the score makes Path2D objects and only hands them back to the canvas)
(globalThis as { Path2D?: unknown }).Path2D ??= class {};

test('every take of takes.json is a footage asset with that many frames', () => {
  for (const [key, take] of Object.entries(takes)) {
    const id = `take-${key.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()}`;
    const asset = library.assets.find((a) => a.id === id);
    expect(asset?.kind, id).toBe('footage');
    const { duration, fps } = asset!.media!;
    expect(Math.round((duration! * fps![0]) / fps![1]), id).toBe(take.frames);
    expect((take.cells ?? take.sequence ?? []).length, id).toBe(key === 'poses' || key === 'vox' ? 0 : take.frames);
  }
});

test('the score draws only pictures that a take or a still holds', () => {
  const { state, frame } = recorder();
  let samples = 0;
  for (const c of clips) {
    expect(c.end, c.id).toBeGreaterThan(c.start);
    for (let t = c.start; t < c.end; t += 1 / 240, samples++) {
      frame(t);
      expect(state.depth, `canvas state at ${t}`).toBe(0);
    }
  }
  expect([...state.misses]).toEqual([]);
  expect(samples).toBeGreaterThan(9000);
});

test('the blinks hold two frames each on the 30 fps grid', () => {
  const { state, frame } = recorder();
  for (let f = 0; f < 660; f++) frame(f / 30);
  expect([...state.blinks]).toEqual([131, 132, 201, 202, 229, 230, 299, 300, 352, 353, 408, 409, 466, 467, 520, 521, 592, 593, 625, 626]);
});
