// The Chrome launch options (PVE_CHROME), the identity of the render server, and the four launch sites that use them.
import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromeId, chromeLaunch, launchExcerpt } from '../src/chrome';
import { angleOf, serveMatches, type ServeState } from '../src/browser';

const SRC = path.join(import.meta.dir, '../src');
let dirs: string[] = [];
afterEach(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); dirs = []; });

/** An executable file `name` in a new temp folder `folder`. */
function fakeChrome(folder = 'chrome', name = process.platform === 'win32' ? 'chrome.exe' : 'chrome'): string {
  const root = mkdtempSync(path.join(tmpdir(), 'pve-chrome-'));
  dirs.push(root);
  const dir = path.join(root, folder);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  writeFileSync(file, '#!/bin/sh\nexit 0\n');
  chmodSync(file, 0o755);
  return file;
}

describe('chromeLaunch', () => {
  test('unset or empty PVE_CHROME: the chrome channel', () => {
    expect(chromeLaunch({})).toEqual({ channel: 'chrome' });
    expect(chromeLaunch({ PVE_CHROME: '' })).toEqual({ channel: 'chrome' });
    expect(chromeId({})).toBe('chrome');
  });

  test('PVE_CHROME set: executablePath, never the channel', () => {
    const file = fakeChrome();
    expect(chromeLaunch({ PVE_CHROME: file })).toEqual({ executablePath: file });
    expect(chromeId({ PVE_CHROME: file })).toBe(file);
  });

  test('a path with spaces is kept whole', () => {
    const file = fakeChrome('Google Chrome for Testing/my build');
    expect(chromeLaunch({ PVE_CHROME: file })).toEqual({ executablePath: file });
  });

  test('a relative path is made absolute from the current folder', () => {
    const file = fakeChrome();
    expect(chromeLaunch({ PVE_CHROME: path.relative(process.cwd(), file) })).toEqual({ executablePath: file });
  });

  test('a missing file fails early with an error that names the path', () => {
    const missing = path.join(tmpdir(), 'pve no such dir', 'chrome');
    expect(() => chromeLaunch({ PVE_CHROME: missing })).toThrow(`PVE_CHROME is "${missing}"`);
    expect(() => chromeLaunch({ PVE_CHROME: missing })).toThrow('does not exist (ENOENT)');
    expect(() => chromeId({ PVE_CHROME: missing })).toThrow(missing);
  });

  test('a folder is not an executable', () => {
    const dir = path.dirname(fakeChrome());
    expect(() => chromeLaunch({ PVE_CHROME: dir })).toThrow(`${dir} is not a file`);
  });

  test.skipIf(process.platform === 'win32')('a file without the execute permission fails early', () => {
    const file = fakeChrome();
    chmodSync(file, 0o644);
    expect(() => chromeLaunch({ PVE_CHROME: file })).toThrow(`${file} is not executable`);
  });
});

describe('render server identity', () => {
  const saved = process.env.PVE_CHROME;
  afterEach(() => { if (saved === undefined) delete process.env.PVE_CHROME; else process.env.PVE_CHROME = saved; });
  const state = (chrome?: string): ServeState => ({ pid: 1, url: 'http://localhost:1', cdp: 'http://127.0.0.1:2', angle: angleOf(), chrome, profile: 'chrome-profile', since: '', idleMin: 30 });

  test('a server is reused only with the same Chrome binary', () => {
    const file = fakeChrome();
    delete process.env.PVE_CHROME;
    expect(serveMatches(state('chrome'))).toBe(true);
    expect(serveMatches(state(undefined))).toBe(true); // a state file of an older server: the chrome channel
    expect(serveMatches(state(file))).toBe(false);
    process.env.PVE_CHROME = file;
    expect(serveMatches(state(file))).toBe(true);
    expect(serveMatches(state('chrome'))).toBe(false);
    expect(serveMatches(state(undefined))).toBe(false);
  });

  test('a server is reused only with the same ANGLE backend', () => {
    delete process.env.PVE_CHROME;
    expect(serveMatches({ ...state('chrome'), angle: `${angleOf()}-other` })).toBe(false);
  });
});

describe('launch sites', () => {
  test('browser, doctor, live and serve launch Chrome with chromeLaunch()', () => {
    const files = ['browser.ts', 'doctor.ts', 'live.ts', 'serve.ts'];
    for (const f of files) {
      const src = readFileSync(path.join(SRC, f), 'utf8');
      const launches = [...src.matchAll(/chromium\.launch(?:PersistentContext)?\(/g)];
      expect({ f, launches: launches.length }).toEqual({ f, launches: 1 });
      // the options of the call spread chromeLaunch(), or a `launch` that holds chromeLaunch()
      const options = src.slice(launches[0]!.index, src.indexOf('headless', launches[0]!.index));
      const spread = options.includes('...chromeLaunch()') || (options.includes('...launch,') && /\blaunch = chromeLaunch\(\)/.test(src));
      expect({ f, spread }).toEqual({ f, spread: true });
    }
  });

  test('no other file of the CLI launches Chrome or names the channel', () => {
    for (const f of readdirSync(SRC).filter((n) => n.endsWith('.ts'))) {
      const src = readFileSync(path.join(SRC, f), 'utf8');
      if (f !== 'chrome.ts') expect({ f, channel: /channel:\s*'chrome'/.test(src) }).toEqual({ f, channel: false });
      if (!['browser.ts', 'doctor.ts', 'live.ts', 'serve.ts'].includes(f)) expect({ f, launch: /chromium\.launch/.test(src) }).toEqual({ f, launch: false });
    }
  });
});

describe('launchExcerpt', () => {
  test('keeps the first line and the stderr of the browser, not the launch command', () => {
    const msg = [
      'launch: Target page, context or browser has been closed',
      'Browser logs:',
      '',
      '<launching> /x/chrome --disable-field-trial-config --headless',
      '<launched> pid=7',
      '[pid=7][err] chrome: error while loading shared libraries: libnss3.so',
      '[pid=7] <process did exit: exitCode=127, signal=null>',
      '[pid=7] starting temporary directories cleanup',
      'Call log:',
      '\u001b[2m  - [pid=7][err] chrome: error while loading shared libraries: libnss3.so\u001b[22m',
    ].join('\n');
    expect(launchExcerpt(msg)).toBe('launch: Target page, context or browser has been closed | chrome: error while loading shared libraries: libnss3.so | process did exit: exitCode=127, signal=null');
  });

  test('a one-line message stays as it is', () => {
    expect(launchExcerpt("launch: Chromium distribution 'chrome' is not found")).toBe("launch: Chromium distribution 'chrome' is not found");
  });
});
