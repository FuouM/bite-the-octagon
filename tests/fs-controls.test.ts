import { describe, expect, it } from 'bun:test';
import { NleFullscreenControls } from '../app/src/ui/fs-controls';
import { Volume } from '../app/src/ui/volume';

// Minimal mock DOM node for testing UI logic in headless node/bun environment
class MockClassList {
  private classes = new Set<string>();
  constructor(initial = '') {
    if (initial) initial.split(/\s+/).filter(Boolean).forEach((c) => this.classes.add(c));
  }
  add(c: string) { this.classes.add(c); }
  remove(c: string) { this.classes.delete(c); }
  contains(c: string) { return this.classes.has(c); }
  toggle(c: string, force?: boolean) {
    const next = force !== undefined ? force : !this.classes.has(c);
    if (next) this.classes.add(c); else this.classes.delete(c);
    return next;
  }
  toString() { return Array.from(this.classes).join(' '); }
}

class MockElement {
  id = '';
  className = '';
  classList: MockClassList;
  style: Record<string, string> = {};
  title = '';
  value = '';
  textContent = '';
  options: Array<{ value: string; selected?: boolean }> = [];
  children: MockElement[] = [];
  listeners: Record<string, ((ev: unknown) => void)[]> = {};
  attrs: Record<string, string> = {};

  constructor(public tagName: string) {
    this.classList = new MockClassList();
  }

  set innerHTML(html: string) {
    this.children = [];
    const idMatches = html.matchAll(/id="([^"]+)"/g);
    for (const m of idMatches) {
      const child = new MockElement('div');
      child.id = m[1]!;
      if (child.id === 'fs-vol') child.value = '1';
      if (child.id === 'fs-speed') {
        child.options = [{ value: '0.25' }, { value: '0.5' }, { value: '1' }, { value: '2' }];
        child.value = '1';
      }
      if (child.id === 'fs-res') {
        child.options = [{ value: '0.5' }, { value: '1' }];
        child.value = '1';
      }
      this.children.push(child);
    }
  }

  parentNode: MockElement | null = null;
  tabIndex = 0;

  appendChild(child: MockElement) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  prepend(child: MockElement) {
    child.parentNode = this;
    this.children.unshift(child);
  }

  insertBefore(child: MockElement, ref: MockElement | null) {
    const i = ref ? this.children.indexOf(ref) : -1;
    child.parentNode = this;
    if (i < 0) this.children.push(child);
    else this.children.splice(i, 0, child);
    return child;
  }

  removeChild(child: MockElement) {
    this.children = this.children.filter((c) => c !== child);
    child.parentNode = null;
    return child;
  }

  querySelector(sel: string): MockElement | null {
    if (sel.startsWith('#')) {
      const id = sel.slice(1);
      if (this.id === id) return this;
      for (const c of this.children) {
        const found = c.querySelector(sel);
        if (found) return found;
      }
    }
    return null;
  }

  querySelectorAll(sel: string): MockElement[] {
    const res: MockElement[] = [];
    if (sel === 'button') {
      for (const c of this.children) {
        if (c.id.includes('btn')) res.push(c);
      }
    }
    return res;
  }

  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  getAttribute(k: string) { return this.attrs[k]; }
  removeAttribute(k: string) { delete this.attrs[k]; }

  addEventListener(type: string, fn: (ev: unknown) => void) {
    this.listeners[type] ??= [];
    this.listeners[type]!.push(fn);
  }

  dispatchEvent(ev: unknown) {
    const type = ev && typeof ev === 'object' && 'type' in ev && typeof ev.type === 'string' ? ev.type : '';
    for (const fn of this.listeners[type] ?? []) fn(ev);
  }

  click() {
    this.dispatchEvent({ type: 'click' });
  }

  private captured = new Set<number>();
  setPointerCapture(id: number) { this.captured.add(id); }
  hasPointerCapture(id: number) { return this.captured.has(id); }
  releasePointerCapture(id: number) { this.captured.delete(id); }
  focused = false;
  focus() { this.focused = true; }
  blur() { this.focused = false; }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 1000, height: 20, right: 1000, bottom: 20 };
  }
}

interface LocalStorageMock {
  storage: Record<string, string>;
  getItem: (k: string) => string | null;
  setItem: (k: string, v: string) => void;
}

const mockStorage: LocalStorageMock = {
  storage: {},
  getItem(k: string) { return this.storage[k] ?? null; },
  setItem(k: string, v: string) { this.storage[k] = v; },
};

interface TestGlobal {
  document: { createElement: (tag: string) => MockElement };
  localStorage: LocalStorageMock;
}

const testGlobal = globalThis as unknown as TestGlobal;
testGlobal.document = {
  createElement: (tag: string) => new MockElement(tag),
};
testGlobal.localStorage = mockStorage;

describe('NleFullscreenControls', () => {
  it('mounts into DOM and wires up buttons and controls', () => {
    const containerMock = new MockElement('div');
    const container = containerMock as unknown as HTMLElement;

    let played = false;
    let seekStartCalled = false;
    let prevCalled = false;
    let nextCalled = false;
    let loopToggled = false;
    let fsToggled = false;
    let seekT: number | null = null;
    let currentSpeed = 1;
    let currentScale = 1;

    const volume = new Volume();
    const fsControls = new NleFullscreenControls(container, {
      onTogglePlay: () => { played = !played; },
      onSeek: (t) => { seekT = t; },
      onSeekStart: () => { seekStartCalled = true; },
      onPrevSection: () => { prevCalled = true; },
      onNextSection: () => { nextCalled = true; },
      onToggleLoop: () => { loopToggled = true; },
      onSpeedChange: (s) => { currentSpeed = s; },
      onScaleChange: (sc) => { currentScale = sc; },
      onToggleFullscreen: () => { fsToggled = true; },
    }, volume);

    expect(fsControls.el).toBeDefined();
    const rootEl = fsControls.el as unknown as MockElement;

    // The length of the song is minutes and seconds, also from an hour on
    for (const [duration, text] of [[0, '0:00'], [5, '0:05'], [65, '1:05'], [3600, '60:00']] as const) {
      fsControls.setSections([], duration);
      expect(rootEl.querySelector('#fs-time-total')!.textContent).toBe(text);
    }

    // Sections: each start after the first is a mark on the seek bar
    fsControls.setSections([
      { name: 'Intro', start: 0, end: 10 },
      { name: 'Verse', start: 10, end: 30 },
      { name: 'Chorus', start: 30, end: 60 },
    ], 60);
    const marks = rootEl.querySelector('#fs-seek')!.children.filter((c) => c.className === 'daw-seek-mark');
    expect(marks.map((m) => m.attrs.title)).toEqual(['Verse', 'Chorus']);

    // Verify button clicks
    const btnPlay = rootEl.querySelector('#fs-btn-play')!;
    btnPlay.click();
    expect(played).toBe(true);

    const btnStart = rootEl.querySelector('#fs-btn-start')!;
    btnStart.click();
    expect(seekStartCalled).toBe(true);

    const btnPrev = rootEl.querySelector('#fs-btn-prev')!;
    btnPrev.click();
    expect(prevCalled).toBe(true);

    const btnNext = rootEl.querySelector('#fs-btn-next')!;
    btnNext.click();
    expect(nextCalled).toBe(true);

    const btnLoop = rootEl.querySelector('#fs-btn-loop')!;
    btnLoop.click();
    expect(loopToggled).toBe(true);

    const btnFull = rootEl.querySelector('#fs-btn-full')!;
    btnFull.click();
    expect(fsToggled).toBe(true);

    // Verify state update
    fsControls.update({
      time: 15,
      duration: 60,
      playing: true,
      loop: true,
      sectionName: 'Verse',
      fps: 59.8,
      renderMs: 12.3,
      speed: 1.0,
      projectId: 'test_project',
    });

    const timeNow = rootEl.querySelector('#fs-time-now')!;
    const timeTotal = rootEl.querySelector('#fs-time-total')!;
    const section = rootEl.querySelector('#fs-section')!;
    const stat = rootEl.querySelector('#fs-stat')!;

    expect(timeNow.textContent).toBe('0:15');
    expect(timeTotal.textContent).toBe('1:00');
    expect(section.textContent).toBe('Verse');
    expect(stat.textContent).toContain('test_project · 1920×1080 · 60 FPS · 12.3 ms');

    // Verify speed selector change
    const speedSelect = rootEl.querySelector('#fs-speed')!;
    speedSelect.value = '0.5';
    speedSelect.dispatchEvent({ type: 'change' });
    expect(currentSpeed).toBe(0.5);

    // Verify resolution selector change
    const resSelect = rootEl.querySelector('#fs-res')!;
    resSelect.value = '0.5';
    resSelect.dispatchEvent({ type: 'change' });
    expect(currentScale).toBe(0.5);

    // Verify volume and mute
    rootEl.querySelector('#fs-btn-mute')!.click();
    expect(volume.muted).toBe(true);
    expect(volume.effective).toBe(0);
    rootEl.querySelector('#fs-btn-mute')!.click();
    expect(volume.muted).toBe(false);

    const slider = rootEl.querySelector('#fs-vol')!;
    slider.value = '0.8';
    slider.dispatchEvent({ type: 'input' });
    expect(volume.effective).toBeCloseTo(0.8, 5);

    // Verify fullscreen toggle icon
    fsControls.setFullscreen(true);
    expect(btnFull.title).toContain('Exit fullscreen');
    fsControls.setFullscreen(false);
    expect(btnFull.title).toContain('Fullscreen');

    // Seek through the SoulWindow bar (positions are deciseconds: 60 s → max 600).
    // A drag pauses playback (update() said playing), seeks, and on release resumes and gives the focus back.
    const seek = rootEl.querySelector('#fs-seek')!;
    expect(seek.className).toContain('daw-seek');
    seek.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 300, pointerId: 1, preventDefault() {}, stopPropagation() {} });
    expect(seekT ?? 0).toBeCloseTo(18, 5);
    expect(played).toBe(false);
    expect(rootEl.classList.contains('is-active')).toBe(true);
    seek.dispatchEvent({ type: 'pointermove', clientX: 500, pointerId: 1 });
    expect(seekT ?? 0).toBeCloseTo(30, 5);
    seek.dispatchEvent({ type: 'pointerup', pointerId: 1 });
    expect(played).toBe(true);
    expect(rootEl.classList.contains('is-active')).toBe(false);
    expect(seek.focused).toBe(false);

    // keyboard path: End jumps to the last position
    seek.dispatchEvent({ type: 'keydown', key: 'End', preventDefault() {}, stopPropagation() {} });
    expect(seekT ?? 0).toBeCloseTo(60, 5);
  });
});

describe('Volume', () => {
  it('keeps level and mute across a reload, and a raise ends the mute', () => {
    mockStorage.storage = {};
    const v = new Volume();
    expect(v.effective).toBe(1);
    v.set(0.4);
    v.toggleMute();
    const reloaded = new Volume();
    expect(reloaded.level).toBeCloseTo(0.4, 5);
    expect(reloaded.muted).toBe(true);
    expect(reloaded.effective).toBe(0);
    reloaded.step(0.05);
    expect(reloaded.muted).toBe(false);
    expect(new Volume().level).toBeCloseTo(0.45, 5);
  });

  it('restores level 0 instead of resetting it to full', () => {
    mockStorage.storage = { 'pve.player.vol': '0' };
    expect(new Volume().level).toBe(0);
  });
});
