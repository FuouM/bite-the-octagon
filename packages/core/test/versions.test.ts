import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sceneVersions } from '../src/versions';

const dir = mkdtempSync(path.join(tmpdir(), 'pve-versions-'));
afterAll(() => rmSync(dir, { recursive: true }));
const write = (f: string, text: string) => {
  const file = path.join(dir, f);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};

test('a scene that shows the cuts of the audio editor has a new version when they change', () => {
  write('video/scenes/base.ts', "import { PaeScene } from '@pve/engine/pae/scene';\nexport class Base extends PaeScene {}\n");
  write('video/scenes/cuts.ts', "import { Base } from './base';\nexport default class Cuts extends Base {}\n");
  write('video/scenes/other.ts', "// not '@pve/engine/pae/scene'\nexport default class Other {}\n");
  const versions = () => sceneVersions(dir, 'inputs', ['cuts', 'other']);
  const none = versions();
  write('pae/cuts.json', '{"revision":1}');
  const one = versions();
  write('pae/cuts.json', '{"revision":2, "more":true}');
  const two = versions();
  expect(new Set([none.cuts!.v, one.cuts!.v, two.cuts!.v]).size).toBe(3);
  expect(one.other).toEqual(none.other!);
  expect(two.other).toEqual(none.other!);
});
