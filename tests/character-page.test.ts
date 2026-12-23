// The character page (app/character.html): the list of characters, the pages a changed file reaches, and the layout of
// the picture.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { characterBoards, importersOf } from '../app/scripts/api-character';
import { poseValue } from '../app/src/character/settings';
import { cellsOf, grid, placeIn, versionAreas } from '../app/src/character/view';

/** A module of the graph of the dev server (the root has no `vite` to import the type from). */
type ModuleNode = Parameters<typeof importersOf>[0] extends Iterable<infer M> ? M : never;

const root = mkdtempSync(path.join(tmpdir(), 'pve-character-'));
const scenes = path.join(root, 'song/video/scenes');
beforeAll(() => {
  mkdirSync(scenes, { recursive: true });
  writeFileSync(path.join(scenes, 'rig.ts'), "// The rig of Ann for `pve rig -p song`.\nexport default rigBoard(() => ann);\n");
  writeFileSync(path.join(scenes, '_ann.ts'), '// Ann. Her board calls rigBoard.\nexport const ann = 1;\n');
  writeFileSync(path.join(scenes, 'walk.ts'), 'export default class Walk extends Scene {}\n');
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('characters', () => {
  test('the list has the scene files that default-export a rigBoard', () => {
    expect(characterBoards('song', root)).toEqual([{ project: 'song', board: 'rig', about: 'Ann' }]);
    expect(characterBoards('none', root)).toEqual([]);
  });

  test('a changed file reaches the files that import it, also in a cycle', () => {
    const node = (file: string) => ({ file, importers: new Set<ModuleNode>() }) as unknown as ModuleNode;
    const part = node('/p/_ann.ts'), rig = node('/p/rig.ts'), other = node('/p/walk.ts');
    part.importers.add(rig);
    rig.importers.add(part);
    expect([...importersOf([part])].sort()).toEqual(['/p/_ann.ts', '/p/rig.ts']);
    expect([...importersOf([other])]).toEqual(['/p/walk.ts']);
  });
});

describe('picture', () => {
  const fig = { poses: { idle: () => 0, run: () => 0 }, params: { yaw: { min: -2, max: 2, doc: '' }, expr: { choices: ['sad', 'happy'], doc: '' } } };

  test('the cells of each layout, one cell without the setting it varies', () => {
    expect(cellsOf('one', fig).length).toBe(1);
    expect(cellsOf('turn', fig).map((c) => c.set![0]![1])).toEqual([0, 0.5, 1, 1.5, 2]);
    expect(cellsOf('faces', fig).map((c) => c.label)).toEqual(['sad', 'happy']);
    expect(cellsOf('poses', fig).map((c) => c.pose)).toEqual(['idle', 'run']);
    expect(cellsOf('turn', { ...fig, params: {} })).toEqual([{ label: '' }]);
  });

  test('the grid keeps every box in the area, and bodies stand in one row', () => {
    const area = { x: 0, y: 540, w: 1920, h: 540 }, faces = grid(10, area, 'face');
    expect(new Set(grid(5, area, 'body').map((b) => b.y)).size).toBe(1);
    for (const b of faces) {
      expect(b.x + b.w).toBeLessThanOrEqual(1920.001);
      expect(b.y).toBeGreaterThanOrEqual(540);
      expect(b.y + b.h).toBeLessThanOrEqual(1080.001);
    }
    expect(versionAreas(2, 1).map((a) => a.x)).toEqual([0, 960]);
    expect(versionAreas(2, 5).map((a) => a.y)).toEqual([0, 540]);
  });

  test('the face framing puts the head in the middle of the box', () => {
    const box = { x: 100, y: 0, w: 400, h: 400 }, p = placeIn(box, 'face', 900, [30, -800, 0], { zoom: 2, x: 0, y: 0 });
    expect(p.x + 30 * p.scale).toBeCloseTo(300);
    expect(p.y - 800 * p.scale).toBeCloseTo(200);
  });

  test('the value of a setting in a pose: fields, axes, flags', () => {
    const pose = { yaw: 0.5, look: [0.1, -0.2], blush: true, reach: { x: 1 } };
    expect(['yaw', 'look.y', 'blush', 'reach', 'none', 'none.x'].map((k) => poseValue(pose, k))).toEqual([0.5, -0.2, 'on', undefined, undefined, undefined]);
  });
});
