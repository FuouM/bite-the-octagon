// app/src/ui/library.ts
// The Library pane (key A): the asset registry video/library.json of the project, read and changed through the routes
// of app/scripts/api-assets.ts. Bins and smart collections on the left, the assets in a virtual list or tile grid (only
// the rows in view are in the DOM), the inspector (Info, Usage, Rights) below. The pane changes on events only: input,
// scroll, a write, the event pve:library of the dev server. It does no work per frame.
import type { AssetMap } from '@pve/engine/assets';
import type { TimelineEntry } from '@pve/engine/engine';
import { carriedUse, searchAssets, USE_RANK, type Asset, type AssetKind, type AssetUse, type Library } from '@pve/core/library';
import { progressBar, segmented } from 'soulwindow/vanilla';
import { apiUrl } from './api';
import { trackDialog } from './track-dialog';

/** Where an asset is used (packages/cli/src/library.ts AssetUsage). */
interface AssetUsage {
  refs: { file: string; line: number }[];
  scenes: string[];
  clips: string[];
  engine?: boolean;
}

/** The answer of the routes (app/scripts/api-assets.ts LibraryState). */
interface LibraryState {
  rev: string;
  library: Library;
  usage: Record<string, AssetUsage>;
  unregistered: string[];
  missing: string[];
  /** Linked asset id -> its path on this machine. */
  links: Record<string, string>;
  /** Derived asset id -> the sources that changed since it was made. */
  stale: Record<string, string[]>;
  /** Asset id -> URLs of its current poster.webp and strip.webp. */
  previews: Record<string, { poster?: string; strip?: string }>;
  /** Footage ids with a current intra pack. */
  intra: string[];
}

/** An event of an asset job (app/scripts/api-assetjobs.ts): its kind, status and the progress of the CLI. */
interface JobEvent {
  projectId: string;
  kind: 'cache' | 'rebake' | 'relink' | 'intra' | 'track';
  status: string;
  done?: number;
  total?: number;
  id?: string;
  item?: string;
  line?: string;
  error?: string;
  reason?: string;
}
/** The last status of a job. */
const JOB_END: Record<string, true> = { done: true, error: true, aborted: true };

/** The answer of a write: the state, and what the write made. */
interface WriteReply extends LibraryState {
  imported?: { id: string; duplicate: boolean };
  smartId?: string;
}

export interface LibraryPaneOptions {
  /** The clips of the edit, for the times in the Usage tab. */
  entries: TimelineEntry[];
  /** Seeks to the clip and selects it. */
  selectClip: (clip: TimelineEntry) => void;
  /** The clips that use the selected asset (stripe on the CLIPS track), or none. */
  markClips: (clips: ReadonlySet<string> | undefined) => void;
  /** New assets of library.json: the page adds them to the map of the engine. */
  addAssets: (map: AssetMap) => void;
}

type Scope = { kind: 'all' } | { kind: 'bin'; path: string } | { kind: 'smart'; id: string };
type Sort = 'name' | 'added' | 'duration' | 'size' | 'uses';
type View = 'list' | 'tiles';
type Tab = 'info' | 'usage' | 'lineage' | 'rights';

/** Built-in smart collections: a test on the asset and the state. */
const BUILT_IN: { id: string; name: string; test: (a: Asset, s: LibraryState) => boolean }[] = [
  { id: 'unused', name: 'Unused', test: (a, s) => !isUsed(s.usage[a.id]) },
  { id: 'missing', name: 'Missing', test: (a, s) => s.missing.includes(a.id) },
  { id: 'nc', name: 'Non-commercial', test: (a) => a.rights?.use === 'non-commercial' },
  { id: 'recent', name: 'Recently added', test: (a) => Date.now() - Date.parse(a.added) < RECENT_MS },
];
/** "Recently added": in the last 7 days. */
const RECENT_MS = 7 * 86_400_000;

const ROW_H = 40;
/** The narrowest tile: the grid has as many columns as fit, and the tiles share the rest of the width. */
const TILE_W = 136;
/** The height of a tile beside its 16:9 poster: label, padding, border, gap. */
const TILE_EXTRA = 46;
/** Rows drawn above and below the view. */
const OVERSCAN = 4;
const STRIP_FRAMES = 20;
/** Kinds that have cache files (`pve assets cache`): probe, poster, strip. */
const CACHE_KINDS: Partial<Record<AssetKind, true>> = { footage: true, image: true, audio: true };
const KIND_BADGE: Record<AssetKind, string> = { footage: 'VID', image: 'IMG', audio: 'AUD', font: 'FNT', model: '3D', data: 'DAT', text: 'TXT', code: 'BIN', set: 'SET' };

const STORAGE_OPEN = 'pve.studio.library';
const STORAGE_VIEW = 'pve.studio.library.view';
const STORAGE_WIDTH = 'pve.studio.library.width';
const STORAGE_BINS = 'pve.studio.library.bins';
const STORAGE_INSPECTOR = 'pve.studio.library.inspector';

/** Names in natural order: `take 9` before `take 10`, case ignored. */
const NAMES = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const isUsed = (u: AssetUsage | undefined) => !!u && (u.refs.length > 0 || u.engine === true);

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${u[i]}`;
}

/** `m:ss.cc`. */
function clock(t: number): string {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

/** The one-line media facts: `0:42.00 1920x1080 60fps h264 · 48 kHz`. */
function mediaText(a: Asset): string {
  const m = a.media;
  if (!m) return '';
  const parts: string[] = [];
  if (m.duration !== undefined) parts.push(clock(m.duration));
  if (m.width && m.height) parts.push(`${m.width}x${m.height}`);
  if (m.fps) parts.push(`${Math.round((m.fps[0] / m.fps[1]) * 100) / 100}fps${m.vfr ? ' VFR' : ''}`);
  if (m.codec) parts.push(m.codec);
  if (m.audio) parts.push(`${m.audio.rate / 1000} kHz ${m.audio.channels}ch`);
  return parts.join(' ');
}

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

/**
 * A SoulWindow dialog (.ds-modal-*): `body` in the window, buttons in the footer. Resolves with the value of the button
 * that closed it (Escape and a click on the backdrop: undefined). Keys inside it do not reach the studio.
 */
function modal<T>(title: string, body: HTMLElement, buttons: { text: string; value: T; primary?: boolean; danger?: boolean }[], focus?: HTMLElement): Promise<T | undefined> {
  const { promise, resolve } = Promise.withResolvers<T | undefined>();
  const backdrop = h('div', 'ds-modal-backdrop');
  const win = h('div', 'ds-modal-window nle-lib-modal');
  win.setAttribute('role', 'dialog');
  win.setAttribute('aria-label', title);
  win.tabIndex = -1;
  const head = h('div', 'ds-modal-header');
  head.append(h('div', 'ds-modal-title', title));
  const bodyEl = h('div', 'ds-modal-body');
  bodyEl.append(body);
  const foot = h('div', 'ds-modal-footer');
  const close = (v: T | undefined) => {
    backdrop.remove();
    resolve(v);
  };
  for (const b of buttons) {
    const el = h('button', `win-button${b.primary ? ' primary' : ''}${b.danger ? ' ds-btn-danger' : ''}`, b.text);
    el.type = 'button';
    el.addEventListener('click', () => close(b.value));
    foot.append(el);
  }
  win.append(head, bodyEl, foot);
  backdrop.append(win);
  backdrop.addEventListener('pointerdown', (ev) => {
    if (ev.target === backdrop) close(undefined);
  });
  backdrop.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Escape') close(undefined);
  });
  document.body.append(backdrop);
  (focus ?? foot.querySelector<HTMLElement>('.primary, .ds-btn-danger') ?? win).focus();
  return promise;
}

/** A yes/no question in a SoulWindow dialog. */
async function askYes(o: { title: string; text: string; ok: string; danger?: boolean }): Promise<boolean> {
  const p = h('p', 'nle-lib-modal-text', o.text);
  return (await modal(o.title, p, [{ text: 'Cancel', value: false }, { text: o.ok, value: true, primary: !o.danger, danger: o.danger }])) === true;
}

/** One line of text in a SoulWindow dialog: the trimmed text, or undefined (canceled or empty). */
async function askText(o: { title: string; label: string; value: string; ok: string }): Promise<string | undefined> {
  const box = h('label', 'nle-lib-modal-field');
  const input = h('input', 'input-field');
  input.value = o.value;
  input.spellcheck = false;
  box.append(h('span', '', o.label), input);
  const done = modal(o.title, box, [{ text: 'Cancel', value: false }, { text: o.ok, value: true, primary: true }], input);
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') input.closest('.ds-modal-window')?.querySelector<HTMLButtonElement>('.primary')?.click();
  });
  input.select();
  return (await done) === true ? input.value.trim() || undefined : undefined;
}

export class LibraryPane {
  private pane = h('aside', 'nle-side-pane nle-lib-pane sw-hidden');
  private resizer = h('div', 'daw-splitter daw-splitter--v nle-lib-resizer sw-hidden');
  private menuBtn = document.getElementById('menu-library');
  private search = h('input', 'input-field nle-lib-search');
  private countChip = h('span', 'daw-chip', '0');
  private clipBtn = h('button', 'win-button ds-btn-xs', 'Used by clip');
  private sortSel = h('select', 'input-field ds-select nle-lib-sort');
  private bins = h('nav', 'nle-lib-bins');
  private view = h('div', 'nle-lib-view');
  private spacer = h('div', 'nle-lib-spacer');
  private inspector = h('div', 'daw-panel nle-lib-inspector');
  private tabsEl = h('div', 'daw-tabs');
  private body = h('div', 'daw-panel-body nle-lib-inspector-body');
  private footInfo = h('span', 'nle-lib-foot-info');
  private footStatus = h('span', 'nle-lib-foot-status');
  private jobBar = progressBar({ thin: true, class: 'nle-lib-job-bar sw-hidden', ariaLabel: 'Asset job' });
  private menu = h('div', 'daw-menu-pop nle-lib-menu sw-hidden');
  private viewSwitch: HTMLDivElement & { set(v: View): void };

  private enabled = false;
  private state: LibraryState | undefined;
  /** library.json changed since the last read: read it when the pane opens. */
  private stale = true;
  private loading: Promise<void> | undefined;
  private scope: Scope = { kind: 'all' };
  private sort: Sort = 'name';
  private mode: View = localStorage.getItem(STORAGE_VIEW) === 'tiles' ? 'tiles' : 'list';
  private tab: Tab = 'info';
  private shown: Asset[] = [];
  private selected: string | undefined;
  private clip: string | undefined;
  private byClip = false;
  private searchError = '';
  /** Pooled row or tile elements, by index in `shown`. */
  private items = new Map<number, HTMLElement>();
  private renderQueued = false;
  /** The asset job that runs or waits (pve:asset-job), for the buttons of the inspector. */
  private job: JobEvent | undefined;

  constructor(private projectId: string, private opts: LibraryPaneOptions) {
    this.viewSwitch = segmented<View>({
      value: this.mode,
      options: [{ value: 'list', text: 'List', title: 'List view' }, { value: 'tiles', text: 'Tiles', title: 'Tile view' }],
      onChange: (v) => this.setMode(v),
      ariaLabel: 'View',
    });
    this.build();
    this.setEnabled(localStorage.getItem(STORAGE_OPEN) === 'true');
    if (import.meta.hot) {
      import.meta.hot.on('pve:library', (d: { projectId: string; rev: string; added: AssetMap }) => {
        if (d.projectId !== this.projectId) return;
        if (Object.keys(d.added).length) this.opts.addAssets(d.added);
        if (d.rev === this.state?.rev) return;
        this.stale = true;
        if (this.enabled) void this.load();
      });
      import.meta.hot.on('pve:asset-job', (d: JobEvent) => {
        if (d.projectId === this.projectId) this.jobEvent(d);
      });
    }
  }

  get isOpen(): boolean {
    return this.enabled;
  }

  toggle() {
    this.setEnabled(!this.enabled);
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    this.pane.classList.toggle('sw-hidden', !on);
    this.resizer.classList.toggle('sw-hidden', !on);
    this.menuBtn?.setAttribute('aria-pressed', String(on));
    localStorage.setItem(STORAGE_OPEN, String(on));
    this.closeMenu();
    if (!on) {
      this.opts.markClips(undefined);
      return;
    }
    if (this.stale) void this.load();
    else {
      this.markSelected();
      this.queueRender();
    }
  }

  /** Ctrl+F: opens the pane and puts the caret in the search box. */
  focusSearch() {
    if (!this.enabled) this.setEnabled(true);
    this.search.focus();
    this.search.select();
  }

  /** F2: the display name of the selected asset. */
  renameSelected() {
    if (!this.enabled || !this.selected) return;
    this.setTab('info');
    const input = this.body.querySelector<HTMLInputElement>('input[data-field="name"]');
    input?.focus();
    input?.select();
  }

  /** The clip that the timeline selected: the 'Used by clip' filter follows it. */
  setClip(id: string | undefined) {
    this.clip = id;
    this.clipBtn.disabled = !id;
    this.clipBtn.title = id ? `Show only the assets that clip '${id}' uses` : 'Select a clip on the timeline first';
    if (!id && this.byClip) this.byClip = false;
    this.clipBtn.setAttribute('aria-pressed', String(this.byClip));
    if (this.byClip && this.enabled) this.refilter();
  }

  // ── Build ────────────────────────────────────────────────

  private build() {
    const pane = this.pane;
    pane.id = 'library-pane';
    pane.setAttribute('aria-label', 'Library');

    const header = h('div', 'nle-pane-header');
    const title = h('div', 'nle-pane-title');
    title.append(h('span', '', 'LIBRARY'), this.countChip);
    const close = h('button', 'win-button ds-btn-icon-sm', '✕');
    close.title = 'Close Library (A)';
    close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', () => this.setEnabled(false));
    header.append(title, close);

    const bar1 = h('div', 'nle-lib-bar');
    this.search.type = 'search';
    this.search.placeholder = 'Search  kind:footage tag:dance -flag:reject';
    this.search.spellcheck = false;
    this.search.addEventListener('input', () => this.refilter());
    this.search.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') this.search.blur();
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        this.view.focus();
        if (!this.selected && this.shown[0]) this.select(this.shown[0].id);
      }
    });
    bar1.append(this.search, this.viewSwitch);

    const bar2 = h('div', 'nle-lib-bar nle-lib-bar-tools');
    this.clipBtn.addEventListener('click', () => {
      if (!this.clip) return;
      this.byClip = !this.byClip;
      this.clipBtn.setAttribute('aria-pressed', String(this.byClip));
      this.refilter();
    });
    this.setClip(undefined);
    const save = h('button', 'win-button ds-btn-xs', 'Save search');
    save.title = 'Save the search as a smart collection';
    save.addEventListener('click', () => void this.saveSearch());
    for (const [v, t] of [['name', 'Name'], ['added', 'Date added'], ['duration', 'Duration'], ['size', 'Size'], ['uses', 'Use count']] as const) {
      const o = h('option', '', t);
      o.value = v;
      this.sortSel.append(o);
    }
    this.sortSel.title = 'Sort';
    this.sortSel.addEventListener('change', () => {
      this.sort = this.sortSel.value as Sort;
      this.refilter();
    });
    bar2.append(this.clipBtn, save, h('span', 'nle-lib-grow'), this.sortSel);

    const main = h('div', 'nle-lib-main');
    const binSplit = h('div', 'daw-splitter daw-splitter--v');
    const right = h('div', 'nle-lib-right');
    this.view.tabIndex = 0;
    this.view.setAttribute('role', 'listbox');
    this.view.setAttribute('aria-label', 'Assets');
    this.view.append(this.spacer);
    const inspSplit = h('div', 'daw-splitter');
    this.tabsEl.setAttribute('role', 'tablist');
    this.inspector.append(this.tabsEl, this.body);
    right.append(this.view, inspSplit, this.inspector);
    main.append(this.bins, binSplit, right);

    const footer = h('div', 'nle-pane-footer');
    footer.append(this.footInfo, this.jobBar, this.footStatus);
    pane.append(header, bar1, bar2, main, footer);
    document.body.append(this.menu);

    const row = document.querySelector('.nle-stage-row')!;
    row.prepend(pane, this.resizer);

    // sizes
    const width = Number(localStorage.getItem(STORAGE_WIDTH)) || 520;
    pane.style.flexBasis = `${width}px`;
    this.bins.style.flexBasis = `${Number(localStorage.getItem(STORAGE_BINS)) || 132}px`;
    this.inspector.style.flexBasis = `${Number(localStorage.getItem(STORAGE_INSPECTOR)) || 220}px`;
    this.drag(this.resizer, 'x', () => pane.getBoundingClientRect().width, (v) => {
      pane.style.flexBasis = `${Math.max(320, Math.min(window.innerWidth * 0.6, v))}px`;
    }, () => localStorage.setItem(STORAGE_WIDTH, String(Math.round(pane.getBoundingClientRect().width))));
    this.drag(binSplit, 'x', () => this.bins.getBoundingClientRect().width, (v) => {
      this.bins.style.flexBasis = `${Math.max(80, Math.min(260, v))}px`;
    }, () => localStorage.setItem(STORAGE_BINS, String(Math.round(this.bins.getBoundingClientRect().width))));
    this.drag(inspSplit, 'y', () => -this.inspector.getBoundingClientRect().height, (v) => {
      this.inspector.style.flexBasis = `${Math.max(120, Math.min(600, -v))}px`;
    }, () => localStorage.setItem(STORAGE_INSPECTOR, String(Math.round(this.inspector.getBoundingClientRect().height))));

    // list events: one listener each on the view, not per row
    this.view.addEventListener('scroll', () => {
      this.closeMenu();
      this.queueRender();
    }, { passive: true });
    new ResizeObserver(() => this.queueRender()).observe(this.view);
    this.view.addEventListener('click', (ev) => {
      const id = this.itemId(ev.target);
      if (id) this.select(id);
    });
    this.view.addEventListener('contextmenu', (ev) => {
      const id = this.itemId(ev.target);
      if (!id) return;
      ev.preventDefault();
      this.select(id);
      this.openMenu(id, ev.clientX, ev.clientY);
    });
    this.view.addEventListener('keydown', (ev) => this.listKey(ev));
    this.view.addEventListener('dragstart', (ev) => {
      const id = this.itemId(ev.target);
      if (!id || !ev.dataTransfer) return;
      ev.dataTransfer.setData('application/x-pve-asset', id);
      ev.dataTransfer.setData('text/plain', `ctx.asset('${id}')`);
      ev.dataTransfer.effectAllowed = 'copyMove';
    });
    this.view.addEventListener('pointermove', (ev) => this.scrub(ev));
    this.view.addEventListener('pointerout', (ev) => {
      const tile = (ev.target as HTMLElement).closest<HTMLElement>('.nle-lib-tile');
      if (tile && !tile.contains(ev.relatedTarget as Node)) this.unscrub(tile);
    });

    // bins tree
    this.bins.addEventListener('click', (ev) => {
      const t = ev.target as HTMLElement;
      const del = t.closest<HTMLElement>('[data-del-smart]');
      if (del) {
        void this.deleteSmart(del.dataset.delSmart!);
        return;
      }
      if (t.closest('[data-new-bin]')) {
        void this.newBin();
        return;
      }
      const node = t.closest<HTMLElement>('[data-scope]');
      if (!node) return;
      const [kind, ...rest] = node.dataset.scope!.split(':');
      const v = rest.join(':');
      this.scope = kind === 'bin' ? { kind: 'bin', path: v } : kind === 'smart' ? { kind: 'smart', id: v } : { kind: 'all' };
      this.renderBins();
      this.refilter();
    });
    this.bins.addEventListener('dragover', (ev) => {
      const node = (ev.target as HTMLElement).closest<HTMLElement>('[data-scope^="bin:"], [data-scope="all"]');
      if (!node || !ev.dataTransfer?.types.includes('application/x-pve-asset')) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'move';
    });
    this.bins.addEventListener('drop', (ev) => {
      const node = (ev.target as HTMLElement).closest<HTMLElement>('[data-scope^="bin:"], [data-scope="all"]');
      const id = ev.dataTransfer?.getData('application/x-pve-asset');
      if (!node || !id) return;
      ev.preventDefault();
      ev.stopPropagation();
      const scope = node.dataset.scope!;
      void this.patch(id, { set: { bin: scope === 'all' ? '' : scope.slice(4) } });
    });

    // inspector tabs
    for (const [t, label] of [['info', 'Info'], ['usage', 'Usage'], ['lineage', 'Lineage'], ['rights', 'Rights']] as const) {
      const b = h('button', 'daw-tab', label);
      b.type = 'button';
      b.dataset.tab = t;
      b.setAttribute('role', 'tab');
      b.addEventListener('click', () => this.setTab(t));
      this.tabsEl.append(b);
    }

    // import by drop on the pane
    let depth = 0;
    const files = (ev: DragEvent) => !!ev.dataTransfer?.types.includes('Files');
    pane.addEventListener('dragenter', (ev) => {
      if (!files(ev)) return;
      depth++;
      pane.classList.add('ds-drop-active');
    });
    pane.addEventListener('dragleave', (ev) => {
      if (!files(ev)) return;
      if (--depth <= 0) {
        depth = 0;
        pane.classList.remove('ds-drop-active');
      }
    });
    pane.addEventListener('dragover', (ev) => {
      if (!files(ev)) return;
      ev.preventDefault();
      ev.dataTransfer!.dropEffect = 'copy';
    });
    pane.addEventListener('drop', (ev) => {
      if (!files(ev)) return;
      ev.preventDefault();
      depth = 0;
      pane.classList.remove('ds-drop-active');
      void this.importFiles([...ev.dataTransfer!.files]);
    });

    // context menu
    this.menu.setAttribute('role', 'menu');
    this.menu.addEventListener('click', (ev) => {
      const item = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-act]');
      if (!item) return;
      const id = this.menu.dataset.asset!;
      this.closeMenu();
      if (item.dataset.act === 'copy') void this.copyRef(id);
      else if (item.dataset.act === 'usage') {
        this.select(id);
        this.setTab('usage');
      } else if (item.dataset.act === 'remove') void this.remove(id);
    });
    window.addEventListener('pointerdown', (ev) => {
      if (!this.menu.contains(ev.target as Node)) this.closeMenu();
    });
    window.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') this.closeMenu();
    });
  }

  /** A splitter: `get` the size at the start, `set` with the size plus the pointer travel, `done` at the end. */
  private drag(el: HTMLElement, axis: 'x' | 'y', get: () => number, set: (v: number) => void, done: () => void) {
    el.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      el.setPointerCapture(ev.pointerId);
      el.classList.add('is-dragging');
      const start = axis === 'x' ? ev.clientX : ev.clientY, base = get();
      const move = (e: PointerEvent) => set(base + (axis === 'x' ? e.clientX : e.clientY) - start);
      const up = () => {
        el.classList.remove('is-dragging');
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        done();
        this.queueRender();
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
    });
  }

  // ── Data ─────────────────────────────────────────────────

  private load(): Promise<void> {
    this.loading ??= (async () => {
      try {
        const first = !this.state;
        const res = await fetch(apiUrl(this.projectId, 'assets'));
        const body = (await res.json()) as LibraryState & { error?: string };
        if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
        this.stale = false;
        this.apply(body);
        if (first) {
          // a job that started before this page: its events come later, its state now
          const jobs = (await (await fetch(apiUrl(this.projectId, 'assets/jobs'))).json()) as { job: { project: string; kind: JobEvent['kind']; status: Record<string, unknown> } | null };
          if (jobs.job?.project === this.projectId) this.jobEvent({ ...jobs.job.status, status: String(jobs.job.status.status ?? 'running'), projectId: this.projectId, kind: jobs.job.kind });
        }
      } catch (e) {
        this.status((e as Error).message, true);
      } finally {
        this.loading = undefined;
      }
    })();
    return this.loading;
  }

  private apply(s: LibraryState) {
    this.state = s;
    if (this.selected && !s.library.assets.some((a) => a.id === this.selected)) this.selected = undefined;
    const scope = this.scope;
    if (scope.kind === 'smart' && !BUILT_IN.some((b) => b.id === scope.id) && !s.library.smart.some((x) => x.id === scope.id)) this.scope = { kind: 'all' };
    this.renderBins();
    this.refilter();
  }

  /**
   * Sends a write. Every write carries the rev of the library the pane read: 409 means library.json changed since
   * (an agent edited it), and the pane reads it again.
   */
  private async write(sub: string, init: RequestInit): Promise<WriteReply | undefined> {
    try {
      const res = await fetch(apiUrl(this.projectId, `assets/${sub}`), init);
      const body = (await res.json()) as WriteReply & { error?: string };
      if (res.status === 409) {
        this.status('library.json changed outside the pane: read it again, try once more', true);
        this.stale = true;
        await this.load();
        return undefined;
      }
      if (!res.ok) {
        this.status(body.error ?? `HTTP ${res.status}`, true);
        return undefined;
      }
      this.apply(body);
      return body;
    } catch (e) {
      this.status((e as Error).message, true);
      return undefined;
    }
  }

  private sendJson(sub: string, method: string, body: Record<string, unknown>) {
    return this.write(sub, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rev: this.state?.rev, ...body }) });
  }

  private patch(id: string, body: { set?: Record<string, unknown>; tags?: string[] }) {
    return this.sendJson(`item/${encodeURIComponent(id)}`, 'PATCH', body);
  }

  private async saveSearch() {
    const query = this.search.value.trim();
    if (!query) {
      this.status('Type a search first', true);
      return;
    }
    const name = await askText({ title: 'Save search', label: 'Name of the smart collection', value: query, ok: 'Save' });
    if (!name) return;
    const r = await this.sendJson('smart', 'POST', { name, query });
    if (r && typeof r.smartId === 'string') {
      this.scope = { kind: 'smart', id: r.smartId };
      this.search.value = '';
      this.renderBins();
      this.refilter();
    }
  }

  private async deleteSmart(id: string) {
    const s = this.state?.library.smart.find((x) => x.id === id);
    if (!s || !(await askYes({ title: 'Remove smart collection', text: `Remove the smart collection '${s.name}'? The assets stay.`, ok: 'Remove', danger: true }))) return;
    await this.write(`smart/${encodeURIComponent(id)}?rev=${this.state!.rev}`, { method: 'DELETE' });
  }

  private async newBin() {
    const base = this.scope.kind === 'bin' ? `${this.scope.path}/` : '';
    const p = await askText({ title: 'New bin', label: 'Bin path (a / makes a bin inside a bin)', value: base, ok: 'Make bin' });
    if (p) await this.sendJson('bins', 'POST', { path: p });
  }

  private async remove(id: string) {
    const u = this.state?.usage[id];
    const used = isUsed(u);
    const where = used ? `\n\nIt is used: ${u!.clips.length ? `clips ${u!.clips.join(', ')}` : u!.refs.map((r) => `${r.file}:${r.line}`).join(', ') || 'by the engine'}. Scenes that ask for it will fail.` : '';
    if (!(await askYes({ title: 'Remove asset', text: `Remove '${id}' from the library? The file stays in video/assets/.${where}`, ok: 'Remove', danger: true }))) return;
    if (await this.sendJson(`item/${encodeURIComponent(id)}/remove`, 'POST', { force: used })) this.status(`Removed '${id}'`);
  }

  private async copyRef(id: string) {
    const ref = `ctx.asset('${id}')`;
    try {
      await navigator.clipboard.writeText(ref);
      this.status(`Copied ${ref}`);
    } catch (e) {
      this.status(`Cannot copy: ${(e as Error).message}`, true);
    }
  }

  /** Uploads files one by one to the import route. A file with the SHA-256 of an asset adds the tags and bin to it. */
  private async importFiles(files: File[]) {
    if (!files.length) return;
    if (this.stale || !this.state) await this.load();
    const bin = this.scope.kind === 'bin' ? this.scope.path : '';
    let last: string | undefined;
    for (const [i, f] of files.entries()) {
      this.status(`Importing ${i + 1}/${files.length}: ${f.name} (${bytes(f.size)})`);
      const q = new URLSearchParams({ name: f.name, rev: this.state?.rev ?? '', ...(bin ? { bin } : {}) });
      const r = await this.write(`import?${q}`, { method: 'POST', body: f });
      if (!r) return;
      const imp = r.imported;
      if (!imp) return;
      last = imp.id;
      if (imp.duplicate) this.status(`${f.name} has the content of '${imp.id}': no new file${bin ? `, moved to ${bin}` : ''}`);
      else this.status(`Imported ${f.name} as '${imp.id}'`);
    }
    if (last) {
      this.select(last);
      this.reveal(last);
    }
  }

  // ── Filter and views ─────────────────────────────────────

  private refilter() {
    const s = this.state;
    if (!s) return;
    const used = new Set(Object.entries(s.usage).filter(([, u]) => isUsed(u)).map(([id]) => id));
    let query = this.search.value;
    let test: ((a: Asset) => boolean) | undefined;
    const scope = this.scope;
    if (scope.kind === 'smart') {
      const b = BUILT_IN.find((x) => x.id === scope.id);
      if (b) test = (a) => b.test(a, s);
      else query = `${s.library.smart.find((x) => x.id === scope.id)?.query ?? ''} ${query}`;
    } else if (scope.kind === 'bin') {
      const ids = new Set(s.library.bins.filter((b) => b.path === scope.path || b.path.startsWith(`${scope.path}/`)).map((b) => b.id));
      test = (a) => a.bin !== undefined && ids.has(a.bin);
    }
    let list: Asset[];
    try {
      list = searchAssets(s.library, query, { used });
      this.searchError = '';
    } catch (e) {
      list = [];
      this.searchError = (e as Error).message;
    }
    this.search.classList.toggle('is-invalid', !!this.searchError);
    if (test) list = list.filter(test);
    if (this.byClip && this.clip) {
      const clip = this.clip;
      list = list.filter((a) => s.usage[a.id]?.clips.includes(clip));
    }
    const byName = (a: Asset, b: Asset) => NAMES.compare(a.name ?? a.id, b.name ?? b.id);
    const uses = (a: Asset) => s.usage[a.id]?.clips.length ?? 0;
    const cmp: Record<Sort, (a: Asset, b: Asset) => number> = {
      name: byName,
      added: (a, b) => b.added.localeCompare(a.added) || byName(a, b),
      duration: (a, b) => (b.media?.duration ?? -1) - (a.media?.duration ?? -1),
      size: (a, b) => b.size - a.size,
      uses: (a, b) => uses(b) - uses(a) || byName(a, b),
    };
    this.shown = list.sort(cmp[this.sort]);
    this.countChip.textContent = `${this.shown.length}/${s.library.assets.length}`;
    this.clearItems();
    this.updateFooter();
    this.renderInspector();
    this.markSelected();
    this.queueRender();
  }

  private updateFooter() {
    const s = this.state!;
    const total = s.library.assets.reduce((n, a) => n + a.size, 0);
    const parts = [`${s.library.assets.length} assets`, bytes(total)];
    if (s.unregistered.length) parts.push(`${s.unregistered.length} unregistered`);
    if (s.missing.length) parts.push(`${s.missing.length} missing`);
    this.footInfo.textContent = parts.join(' · ');
    this.footInfo.title = s.unregistered.length ? `Files with no asset (pve assets adopt):\n${s.unregistered.join('\n')}` : '';
    if (this.searchError) this.status(this.searchError, true);
  }

  private status(text: string, error = false) {
    this.footStatus.textContent = text;
    this.footStatus.title = text;
    this.footStatus.dataset.tone = error ? 'err' : '';
  }

  private setMode(v: View) {
    this.mode = v;
    this.viewSwitch.set(v);
    localStorage.setItem(STORAGE_VIEW, v);
    this.clearItems();
    this.queueRender();
  }

  private renderBins() {
    const s = this.state;
    if (!s) return;
    const scopeKey = this.scope.kind === 'all' ? 'all' : this.scope.kind === 'bin' ? `bin:${this.scope.path}` : `smart:${this.scope.id}`;
    const frag = document.createDocumentFragment();
    const node = (key: string, label: string, count: number, depth = 0, del?: string) => {
      const b = h('div', 'nle-lib-node');
      b.dataset.scope = key;
      b.style.paddingInlineStart = `${6 + depth * 12}px`;
      b.setAttribute('role', 'treeitem');
      b.setAttribute('aria-selected', String(key === scopeKey));
      b.append(h('span', 'nle-lib-node-name', label), h('span', 'nle-lib-node-count', String(count)));
      if (del) {
        const x = h('button', 'win-button ds-btn-icon-sm nle-lib-node-del', '✕');
        x.dataset.delSmart = del;
        x.title = 'Remove this smart collection';
        b.append(x);
      }
      frag.append(b);
    };
    node('all', 'All assets', s.library.assets.length);
    // the bin tree: every path and the folders above it, assets counted with the bins below
    const binPath = new Map(s.library.bins.map((b) => [b.id, b.path]));
    const counts = new Map<string, number>();
    for (const b of s.library.bins) {
      const segs = b.path.split('/');
      for (let i = 1; i <= segs.length; i++) counts.set(segs.slice(0, i).join('/'), counts.get(segs.slice(0, i).join('/')) ?? 0);
    }
    for (const a of s.library.assets) {
      const p = a.bin ? binPath.get(a.bin) : undefined;
      if (!p) continue;
      const segs = p.split('/');
      for (let i = 1; i <= segs.length; i++) {
        const k = segs.slice(0, i).join('/');
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    }
    const head = (text: string, action?: HTMLElement) => {
      const d = h('div', 'nle-lib-node-head', text);
      if (action) d.append(action);
      frag.append(d);
    };
    const add = h('button', 'win-button ds-btn-icon-sm', '+');
    add.dataset.newBin = '1';
    add.title = 'New bin';
    head('Bins', add);
    for (const p of [...counts.keys()].sort((a, b) => a.localeCompare(b))) {
      const segs = p.split('/');
      node(`bin:${p}`, segs.at(-1)!, counts.get(p)!, segs.length - 1);
    }
    head('Smart');
    for (const b of BUILT_IN) node(`smart:${b.id}`, b.name, s.library.assets.filter((a) => b.test(a, s)).length);
    for (const x of s.library.smart) {
      let n = 0;
      try {
        n = searchAssets(s.library, x.query, { used: new Set(Object.entries(s.usage).filter(([, u]) => isUsed(u)).map(([id]) => id)) }).length;
      } catch {
        n = 0;
      }
      node(`smart:${x.id}`, x.name, n, 0, x.id);
    }
    this.bins.replaceChildren(frag);
  }

  private queueRender() {
    if (this.renderQueued || !this.enabled) return;
    this.renderQueued = true;
    requestAnimationFrame(() => {
      this.renderQueued = false;
      this.renderItems();
    });
  }

  private clearItems() {
    for (const el of this.items.values()) el.remove();
    this.items.clear();
  }

  /** Columns, column width and row height of the view. */
  private grid(): { cols: number; cw: number; rh: number } {
    const w = this.view.clientWidth;
    if (this.mode !== 'tiles') return { cols: 1, cw: w, rh: ROW_H };
    const cols = Math.max(1, Math.floor(w / TILE_W));
    const cw = Math.floor(w / cols);
    // the poster is the tile width less margin, padding and border (14 px), at 16:9
    return { cols, cw, rh: Math.round(((cw - 14) * 9) / 16) + TILE_EXTRA };
  }

  /** The rows (or tile rows) in view: makes the ones that came into view and removes the ones that left. */
  private renderItems() {
    const n = this.shown.length;
    const vh = this.view.clientHeight, top = this.view.scrollTop;
    const tiles = this.mode === 'tiles';
    const { cols, cw, rh } = this.grid();
    const layout = `${cols}x${cw}`;
    const rows = Math.ceil(n / cols);
    this.spacer.style.height = `${rows * rh}px`;
    this.view.classList.toggle('is-tiles', tiles);
    const r0 = Math.max(0, Math.floor(top / rh) - OVERSCAN), r1 = Math.min(rows, Math.ceil((top + vh) / rh) + OVERSCAN);
    const i0 = r0 * cols, i1 = Math.min(n, r1 * cols);
    for (const [i, el] of this.items) {
      if (i < i0 || i >= i1 || el.dataset.layout !== layout) {
        el.remove();
        this.items.delete(i);
      }
    }
    for (let i = i0; i < i1; i++) {
      if (this.items.has(i)) continue;
      const a = this.shown[i]!;
      const el = tiles ? this.tile(a) : this.row(a);
      el.dataset.layout = layout;
      el.style.transform = `translate(${(i % cols) * cw}px, ${Math.floor(i / cols) * rh}px)`;
      if (tiles) {
        el.style.width = `${cw - 6}px`;
        el.style.height = `${rh - 6}px`;
      }
      this.items.set(i, el);
      this.view.append(el);
    }
    if (!n) {
      const empty = this.state?.library.assets.length ? 'No asset matches.' : 'No assets. Drop files here, or run pve assets adopt.';
      this.spacer.dataset.empty = empty;
    } else delete this.spacer.dataset.empty;
  }

  /** The poster of `a` (poster.webp of the asset cache, when it is current), else its kind badge. */
  private thumb(a: Asset, cls: string): HTMLElement {
    const box = h('div', cls);
    const badge = h('span', 'nle-lib-kind', KIND_BADGE[a.kind]);
    badge.dataset.kind = a.kind;
    box.append(badge);
    const url = this.state?.previews[a.id]?.poster;
    if (url) {
      const img = h('img');
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      img.addEventListener('load', () => box.classList.add('has-poster'));
      img.src = url;
      box.append(img);
    }
    return box;
  }

  /** Chips of an asset: missing, rights, flag, rating. */
  private chips(a: Asset): HTMLElement {
    const s = this.state!;
    const c = h('span', 'nle-lib-chips');
    const chip = (text: string, tone?: string, title?: string) => {
      const e = h('span', `daw-chip${tone ? ` daw-chip--${tone}` : ''}`, text);
      if (title) e.title = title;
      c.append(e);
    };
    if (s.missing.includes(a.id)) chip('MISSING', 'err', a.linked ? 'linked: no file on this machine (Relink)' : `no file video/assets/${a.file}`);
    if (s.stale[a.id]) chip('STALE', 'warn', `made from ${s.stale[a.id]!.join(', ')}, which changed since (Rebake)`);
    if (a.linked) chip('LINK', undefined, s.links[a.id] ? `linked to ${s.links[a.id]}` : 'linked, no path on this machine');
    if (a.rights?.use === 'non-commercial') chip('NC', 'warn', 'Non-commercial');
    if (a.rights?.private) chip('PRIVATE', 'warn');
    if (a.flag === 'pick') chip('PICK', 'ok');
    if (a.flag === 'reject') chip('REJECT', 'err');
    if (a.rating) chip('★'.repeat(a.rating), 'accent', `Rating ${a.rating}`);
    return c;
  }

  private row(a: Asset): HTMLElement {
    const s = this.state!;
    const el = h('div', 'ds-item nle-lib-row');
    el.dataset.id = a.id;
    el.setAttribute('role', 'option');
    el.draggable = true;
    if (a.id === this.selected) el.classList.add('selected');
    const fill = h('div', 'nle-lib-row-fill');
    const t = h('div', 'nle-lib-row-title');
    t.append(h('span', 'nle-lib-name', a.name ?? a.id), this.chips(a));
    const u = s.usage[a.id];
    const meta = [a.name ? a.id : '', a.kind, mediaText(a), bytes(a.size), u?.engine ? 'engine' : `used ${u?.clips.length ?? 0}`].filter(Boolean).join(' · ');
    fill.append(t, h('div', 'nle-lib-row-meta', meta));
    el.append(this.thumb(a, 'nle-lib-thumb'), fill);
    el.title = `${a.id}\nvideo/assets/${a.file}${a.tags?.length ? `\ntags: ${a.tags.join(', ')}` : ''}`;
    return el;
  }

  private tile(a: Asset): HTMLElement {
    const el = h('div', 'ds-item nle-lib-tile');
    el.dataset.id = a.id;
    el.setAttribute('role', 'option');
    el.draggable = true;
    if (a.id === this.selected) el.classList.add('selected');
    const label = h('div', 'nle-lib-tile-label');
    label.append(h('span', 'nle-lib-name', a.name ?? a.id), h('span', 'nle-lib-row-meta', [a.kind, mediaText(a).split(' ')[0] ?? '', bytes(a.size)].filter(Boolean).join(' · ')));
    const poster = this.thumb(a, 'nle-lib-poster');
    poster.append(this.chips(a));
    el.append(poster, label);
    el.title = `${a.id}\nvideo/assets/${a.file}`;
    return el;
  }

  /** Hover scrub on a tile: the frame of strip.webp under the pointer. */
  private scrub(ev: PointerEvent) {
    if (this.mode !== 'tiles') return;
    const poster = (ev.target as HTMLElement).closest<HTMLElement>('.nle-lib-poster');
    const tile = poster?.closest<HTMLElement>('.nle-lib-tile');
    if (!poster || !tile) return;
    const a = this.state?.library.assets.find((x) => x.id === tile.dataset.id);
    if (!a) return;
    if (!poster.dataset.strip) {
      const url = this.state?.previews[a.id]?.strip;
      if (!url) return;
      poster.dataset.strip = 'loading';
      const img = new Image();
      img.addEventListener('load', () => {
        poster.dataset.strip = 'ready';
        poster.style.setProperty('--strip', `url("${url}")`);
      });
      img.addEventListener('error', () => {
        poster.dataset.strip = 'none';
      });
      img.src = url;
      return;
    }
    if (poster.dataset.strip !== 'ready') return;
    const r = poster.getBoundingClientRect();
    const f = Math.max(0, Math.min(STRIP_FRAMES - 1, Math.floor(((ev.clientX - r.left) / r.width) * STRIP_FRAMES)));
    poster.classList.add('is-scrub');
    poster.style.backgroundPosition = `${(f / (STRIP_FRAMES - 1)) * 100}% 0`;
  }

  private unscrub(tile: HTMLElement) {
    tile.querySelector('.nle-lib-poster')?.classList.remove('is-scrub');
  }

  private itemId(target: EventTarget | null): string | undefined {
    return (target as HTMLElement | null)?.closest<HTMLElement>('[data-id]')?.dataset.id;
  }

  // ── Selection and keys ───────────────────────────────────

  private select(id: string | undefined) {
    if (id === this.selected) return;
    this.selected = id;
    for (const el of this.items.values()) el.classList.toggle('selected', el.dataset.id === id);
    this.renderInspector();
    this.markSelected();
  }

  /** The stripe on the CLIPS track for the selected asset. */
  private markSelected() {
    const u = this.selected ? this.state?.usage[this.selected] : undefined;
    this.opts.markClips(u ? new Set(u.clips) : undefined);
  }

  /** Scrolls the asset into view. */
  private reveal(id: string) {
    const i = this.shown.findIndex((a) => a.id === id);
    if (i < 0) return;
    const { cols, rh } = this.grid();
    const y = Math.floor(i / cols) * rh;
    if (y < this.view.scrollTop) this.view.scrollTop = y;
    else if (y + rh > this.view.scrollTop + this.view.clientHeight) this.view.scrollTop = y + rh - this.view.clientHeight;
    this.queueRender();
  }

  /** Keys in the list: arrows move, Enter shows the inspector, Delete removes. Space stays play and pause. */
  private listKey(ev: KeyboardEvent) {
    const { cols } = this.grid();
    const step: Record<string, number> = { ArrowDown: cols, ArrowUp: -cols, ...(cols > 1 ? { ArrowRight: 1, ArrowLeft: -1 } : {}) };
    if (Object.hasOwn(step, ev.key) && !ev.altKey) {
      ev.preventDefault();
      ev.stopPropagation();
      const i = this.shown.findIndex((a) => a.id === this.selected);
      const next = this.shown[Math.max(0, Math.min(this.shown.length - 1, (i < 0 ? 0 : i + step[ev.key]!)))];
      if (next) {
        this.select(next.id);
        this.reveal(next.id);
      }
    } else if (ev.key === 'Enter' && this.selected) {
      ev.preventDefault();
      ev.stopPropagation();
      this.setTab('info');
    } else if (ev.key === 'Delete' && this.selected) {
      ev.preventDefault();
      ev.stopPropagation();
      void this.remove(this.selected);
    }
  }

  private openMenu(id: string, x: number, y: number) {
    const items: [string, string][] = [['copy', 'Copy reference'], ['usage', 'Show usage'], ['remove', 'Remove…']];
    this.menu.replaceChildren(...items.map(([act, label]) => {
      const b = h('button', 'daw-menu-item');
      b.type = 'button';
      b.dataset.act = act;
      b.setAttribute('role', 'menuitem');
      b.append(h('span'), h('span', '', label), h('span', 'daw-menu-shortcut', act === 'remove' ? 'Del' : ''));
      return b;
    }));
    this.menu.dataset.asset = id;
    this.menu.classList.remove('sw-hidden');
    const r = this.menu.getBoundingClientRect();
    this.menu.style.left = `${Math.min(x, window.innerWidth - r.width - 4)}px`;
    this.menu.style.top = `${Math.min(y, window.innerHeight - r.height - 4)}px`;
  }

  private closeMenu() {
    this.menu.classList.add('sw-hidden');
  }

  // ── Inspector ────────────────────────────────────────────

  private setTab(t: Tab) {
    this.tab = t;
    this.renderInspector();
  }

  private renderInspector() {
    for (const b of this.tabsEl.querySelectorAll<HTMLElement>('.daw-tab')) {
      const on = b.dataset.tab === this.tab;
      b.classList.toggle('daw-tab--active', on);
      b.setAttribute('aria-selected', String(on));
    }
    const s = this.state;
    const a = s && this.selected ? s.library.assets.find((x) => x.id === this.selected) : undefined;
    if (!s || !a) {
      this.body.replaceChildren(h('p', 'nle-lib-empty', 'Select an asset.'));
      return;
    }
    if (this.tab === 'info') this.body.replaceChildren(this.info(a, s));
    else if (this.tab === 'usage') this.body.replaceChildren(this.usage(a, s));
    else if (this.tab === 'lineage') this.body.replaceChildren(this.lineage(a, s));
    else this.body.replaceChildren(this.rights(a));
  }

  /** The URL of the file of `a`: under video/assets/, or the route of a linked file. */
  private fileUrl(a: Asset): string {
    if (a.linked) return apiUrl(this.projectId, `assets/linked/${encodeURIComponent(a.id)}`);
    return `/projects/${encodeURIComponent(this.projectId)}/video/assets/${encodePath(a.file)}`;
  }

  // ── Jobs ─────────────────────────────────────────────────

  /** Starts an asset job (app/scripts/api-assetjobs.ts). Its progress comes as pve:asset-job events. */
  private async startJob(kind: JobEvent['kind'], data: Record<string, unknown>) {
    try {
      const res = await fetch(apiUrl(this.projectId, `assets/jobs/${kind}`), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        this.status(body.error ?? `HTTP ${res.status}`, true);
      }
    } catch (e) {
      this.status((e as Error).message, true);
    }
  }

  /** A pve:asset-job event: the status line and its bar. At the end of a job the pane reads the state again (new posters, links, packs). */
  private jobEvent(d: JobEvent) {
    const end = Object.hasOwn(JOB_END, d.status);
    const started = !this.job && !end;
    this.job = end ? undefined : d;
    const what = `${d.kind}${d.id ? ` ${d.id}` : ''}`;
    let text: string;
    if (d.status === 'queued') text = `${d.kind}: queued`;
    else if (d.status === 'waiting') text = `${d.kind}: waits, ${d.reason ?? 'another job runs'}`;
    else if (d.status === 'paused') text = `${d.kind}: paused, ${d.reason ?? 'a render runs'}`;
    else if (d.status === 'error') text = `${d.kind} failed: ${d.error ?? ''}`;
    else if (d.status === 'aborted') text = `${d.kind}: canceled`;
    else if (d.status === 'done') text = `${d.kind}: done`;
    else if (d.total) text = `${d.kind} ${d.done ?? 0}/${d.total}${d.id ? ` · ${d.id}` : ''}${d.item ? ` ${d.item}` : ''}`;
    else text = `${what}: ${d.line ?? d.status}`;
    this.status(text, d.status === 'error');
    this.jobBar.classList.toggle('sw-hidden', end);
    this.jobBar.set(d.total ? (d.done ?? 0) / d.total : undefined);
    if (end) {
      this.stale = true;
      if (this.enabled) void this.load();
    } else if (started) this.renderInspector(); // the job buttons are disabled now
  }

  /** The job buttons of an asset: previews and intra pack (`which: 'make'`), or rebake. A job that runs or waits disables them. */
  private jobButtons(a: Asset, s: LibraryState, which: 'make' | 'rebake'): HTMLElement | undefined {
    const bar = h('div', 'nle-lib-actions');
    const add = (label: string, title: string, run: () => void) => {
      const b = h('button', 'win-button ds-btn-xs', label);
      b.type = 'button';
      b.title = title;
      b.disabled = !!this.job || s.missing.includes(a.id);
      b.addEventListener('click', run);
      bar.append(b);
    };
    if (which === 'rebake') {
      if (a.derived) add('Rebake', `Run the recipe again: ${a.derived.command.join(' ')}`, () => void this.startJob('rebake', { id: a.id }));
      return bar.childElementCount ? bar : undefined;
    }
    if (CACHE_KINDS[a.kind]) add('Make previews', 'pve assets cache: probe, poster, filmstrip (and a proxy when the footage needs one)', () => void this.startJob('cache', { ids: [a.id] }));
    if (a.kind === 'footage') {
      const current = s.intra.includes(a.id);
      add(current ? 'Intra pack ✓' : 'Make intra pack', current ? 'The intra pack is current: make it again' : 'pve assets intra: the all-intra stream that footage scenes read frame by frame', () => void this.startJob('intra', { ids: [a.id] }));
      add('Track…', 'pve track: bake the motion of one person of the footage into a track for the figures', () => void this.track(a, s));
    }
    return bar.childElementCount ? bar : undefined;
  }

  /** The Track dialog of footage `a`, then the track job. */
  private async track(a: Asset, s: LibraryState) {
    const job = await trackDialog(this.projectId, a, new Set(s.library.assets.map((x) => x.id)), modal);
    if (job) await this.startJob('track', { ...job });
  }

  /** Relink of the linked assets whose file is missing: folders to search, one per line. */
  private relinkBox(): HTMLElement {
    const box = h('div', 'nle-lib-relink');
    const area = h('textarea', 'input-field nle-lib-notes');
    area.rows = 2;
    area.placeholder = 'Folders to search below, one per line';
    area.spellcheck = false;
    const go = h('button', 'win-button ds-btn-xs', 'Relink');
    go.type = 'button';
    go.title = 'pve assets relink: find the files by size, then SHA-256';
    go.disabled = !!this.job;
    go.addEventListener('click', () => {
      const search = area.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      if (!search.length) this.status('Type a folder to search', true);
      else void this.startJob('relink', { search });
    });
    box.append(area, go);
    return box;
  }

  /** The Lineage tab: what the asset was made from (a tree), its recipe and models, the use they carry, and what was made from it. */
  private lineage(a: Asset, s: LibraryState): HTMLElement {
    const root = h('div', 'nle-lib-lineage');
    const lib = s.library;
    const byId = new Map(lib.assets.map((x) => [x.id, x]));
    const stale = s.stale[a.id];
    if (a.derived) {
      const head = h('div', 'nle-lib-subhead', 'Made from');
      if (stale) {
        const chip = h('span', 'daw-chip daw-chip--warn', 'STALE');
        chip.title = `${stale.join(', ')} changed since ${a.derived.made}`;
        head.append(' ', chip);
      }
      root.append(head);
      // the sources and their sources, as an indented tree (a cycle stops at the asset that repeats)
      const tree = h('div', 'nle-lib-tree');
      const walk = (id: string, depth: number, seen: Set<string>) => {
        const x = byId.get(id);
        const node = h('div', 'nle-lib-tree-node');
        node.style.paddingInlineStart = `${depth * 14}px`;
        const name = h('button', 'nle-lib-link', id);
        name.type = 'button';
        name.title = x ? `${x.kind} · video/assets/${x.file}` : 'not in the library';
        if (x) name.addEventListener('click', () => this.select(id));
        node.append(h('span', 'nle-lib-tree-mark', depth ? '└' : '•'), name);
        if (!x) node.append(h('span', 'daw-chip daw-chip--err', 'UNKNOWN'));
        else {
          node.append(h('span', 'nle-lib-row-meta', ` ${x.kind}${x.derived ? ` · ${x.derived.tool}` : ''}`));
          if (a.derived!.from.includes(id) && stale?.includes(id)) node.append(h('span', 'daw-chip daw-chip--warn', 'CHANGED'));
        }
        tree.append(node);
        if (x?.derived && !seen.has(id)) for (const f of x.derived.from) walk(f, depth + 1, new Set([...seen, id]));
      };
      for (const f of a.derived.from) walk(f, 0, new Set([a.id]));
      root.append(tree);
      const grid = h('dl', 'nle-lib-fields');
      const field = (label: string, value: HTMLElement | string) => {
        grid.append(h('dt', '', label));
        const dd = h('dd');
        dd.append(value);
        grid.append(dd);
      };
      field('Tool', `${a.derived.tool} ${a.derived.version}`);
      field('Command', h('code', 'nle-lib-code', a.derived.command.join(' ')));
      if (Object.keys(a.derived.params).length) field('Params', h('code', 'nle-lib-code', JSON.stringify(a.derived.params)));
      for (const m of a.derived.models ?? []) field('Model', `${m.id} · ${m.licence} · ${m.sha256.slice(0, 12)}`);
      field('Made', a.derived.made.replace('T', ' ').slice(0, 19));
      const carried = carriedUse(lib, a);
      if (carried) {
        const use = a.rights?.use ?? 'unknown';
        const text = `at most ${carried.use} (from ${carried.by.join(', ')})`;
        // the rule asset-licence of pve check: the asset claims a freer use than its sources allow
        field('Use', USE_RANK[use] < USE_RANK[carried.use] ? `${text}: the asset says ${use}` : text);
      }
      root.append(grid);
    } else root.append(h('p', 'nle-lib-empty', 'Not derived: no recipe (pve assets derive records one).'));
    const children = lib.assets.filter((x) => x.derived?.from.includes(a.id));
    if (children.length) {
      root.append(h('div', 'nle-lib-subhead', `Made into (${children.length})`));
      for (const c of children) {
        const b = h('button', 'nle-lib-link', c.id);
        b.type = 'button';
        b.addEventListener('click', () => this.select(c.id));
        const row = h('div', 'nle-lib-tree-node');
        row.append(b, h('span', 'nle-lib-row-meta', ` ${c.derived!.tool}${s.stale[c.id] ? ' · stale' : ''}`));
        root.append(row);
      }
    }
    const rebake = this.jobButtons(a, s, 'rebake');
    if (rebake) root.append(rebake);
    return root;
  }

  /** The preview of the Info tab: the picture, the player of a sound or video, a font sample. */
  private preview(a: Asset, missing: boolean): HTMLElement | undefined {
    if (missing) return undefined;
    const box = h('div', 'nle-lib-preview');
    if (a.kind === 'image') {
      const img = h('img');
      img.alt = a.name ?? a.id;
      img.src = this.fileUrl(a);
      box.append(img);
    } else if (a.kind === 'footage' || a.kind === 'audio') {
      const m = h(a.kind === 'footage' ? 'video' : 'audio');
      m.controls = true;
      m.preload = 'metadata';
      // its own play button (Space stays play and pause of the song)
      m.src = this.fileUrl(a);
      box.append(m);
    } else if (a.kind === 'font') {
      const family = `pve-lib-${a.id}`;
      const sample = h('div', 'nle-lib-font', 'Aa Gg 0123 あア漢');
      sample.style.fontFamily = `"${family}"`;
      new FontFace(family, `url("${this.fileUrl(a)}")`).load().then((f) => document.fonts.add(f), () => sample.classList.add('is-error'));
      box.append(sample);
    } else return undefined;
    return box;
  }

  private info(a: Asset, s: LibraryState): HTMLElement {
    const root = h('div', 'nle-lib-info');
    const missing = s.missing.includes(a.id);
    const pv = this.preview(a, missing);
    if (pv) root.append(pv);
    const jobs = this.jobButtons(a, s, 'make');
    if (jobs) root.append(jobs);
    if (a.linked && missing) {
      root.append(h('p', 'nle-lib-note', 'The linked file is not on this machine. Relink searches folders for it.'), this.relinkBox());
    }
    const grid = h('dl', 'nle-lib-fields');
    const field = (label: string, value: HTMLElement | string) => {
      grid.append(h('dt', '', label));
      const dd = h('dd');
      dd.append(value);
      grid.append(dd);
    };
    const name = h('input', 'input-field nle-lib-input');
    name.dataset.field = 'name';
    name.value = a.name ?? '';
    name.placeholder = a.id;
    name.title = 'Display name (F2). Scenes use the id.';
    const saveName = () => {
      if (name.value.trim() !== (a.name ?? '')) void this.patch(a.id, { set: { name: name.value.trim() } });
    };
    name.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') saveName();
      if (ev.key === 'Escape') {
        name.value = a.name ?? '';
        this.view.focus();
      }
    });
    name.addEventListener('change', saveName);
    field('Name', name);
    const idBox = h('span', 'nle-lib-id');
    const copy = h('button', 'win-button ds-btn-xs', 'Copy ref');
    copy.title = `Copy ctx.asset('${a.id}')`;
    copy.addEventListener('click', () => void this.copyRef(a.id));
    idBox.append(h('code', '', a.id), copy);
    field('Id', idBox);
    field('Kind', a.kind);
    if (a.linked) field('Linked', s.links[a.id] ?? 'no file on this machine');
    else field('File', `video/assets/${a.file}${missing ? ' (missing)' : ''}`);
    field('Size', bytes(a.size));
    if (a.media) field('Media', mediaText(a));
    if (a.original) field('Original', a.original);
    field('Added', a.added);

    // bin: a path, made when it is new
    const bin = h('input', 'input-field nle-lib-input');
    const listId = 'nle-lib-bin-list';
    bin.setAttribute('list', listId);
    const dl = h('datalist');
    dl.id = listId;
    for (const b of s.library.bins) {
      const o = h('option');
      o.value = b.path;
      dl.append(o);
    }
    bin.value = s.library.bins.find((b) => b.id === a.bin)?.path ?? '';
    bin.placeholder = 'no bin';
    bin.addEventListener('change', () => void this.patch(a.id, { set: { bin: bin.value.trim() } }));
    const binBox = h('span');
    binBox.append(bin, dl);
    field('Bin', binBox);

    // tags
    const tags = h('span', 'nle-lib-tags');
    for (const t of a.tags ?? []) {
      const chip = h('span', 'daw-chip nle-lib-tag', t);
      const x = h('button', 'nle-lib-tag-x', '✕');
      x.title = `Remove tag ${t}`;
      x.addEventListener('click', () => void this.patch(a.id, { tags: [`-${t}`] }));
      chip.append(x);
      tags.append(chip);
    }
    const addTag = h('input', 'input-field nle-lib-input nle-lib-tag-input');
    addTag.placeholder = '+ tag';
    addTag.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter') return;
      const v = addTag.value.split(/[\s,]+/).filter(Boolean);
      if (v.length) void this.patch(a.id, { tags: v.map((t) => `+${t}`) });
    });
    tags.append(addTag);
    field('Tags', tags);

    // rating: click the same star again to clear
    const stars = h('span', 'nle-lib-stars');
    for (let r = 1; r <= 5; r++) {
      const b = h('button', `nle-lib-star${(a.rating ?? 0) >= r ? ' is-on' : ''}`, '★');
      b.type = 'button';
      b.title = `Rating ${r}`;
      b.addEventListener('click', () => void this.patch(a.id, { set: { rating: a.rating === r ? 0 : r } }));
      stars.append(b);
    }
    field('Rating', stars);
    const flag = segmented<'none' | 'pick' | 'reject'>({
      value: a.flag ?? 'none',
      options: [{ value: 'none', text: '—', title: 'No flag' }, { value: 'pick', text: 'Pick' }, { value: 'reject', text: 'Reject' }],
      onChange: (v) => void this.patch(a.id, { set: { flag: v } }),
      ariaLabel: 'Flag',
    });
    field('Flag', flag);

    const notes = h('textarea', 'input-field nle-lib-notes');
    notes.value = a.notes ?? '';
    notes.rows = 2;
    notes.placeholder = 'Notes';
    notes.addEventListener('change', () => void this.patch(a.id, { set: { notes: notes.value } }));
    field('Notes', notes);
    if (a.derived) field('Made from', `${a.derived.from.join(', ')} · ${a.derived.tool} ${a.derived.version}${s.stale[a.id] ? ' · STALE' : ''} (Lineage)`);
    root.append(grid);
    return root;
  }

  private usage(a: Asset, s: LibraryState): HTMLElement {
    const root = h('div', 'nle-lib-usage');
    const u = s.usage[a.id];
    if (!isUsed(u)) {
      root.append(h('p', 'nle-lib-empty', 'No clip, scene or code uses this asset.'));
      return root;
    }
    if (u!.engine) root.append(h('p', 'nle-lib-note', 'The engine reads it for every scene.'));
    if (u!.clips.length) {
      root.append(h('div', 'nle-lib-subhead', `Clips (${u!.clips.length})`));
      for (const id of u!.clips) {
        const e = this.opts.entries.find((x) => x.id === id);
        const item = h('div', 'ds-item nle-lib-use');
        item.setAttribute('role', 'button');
        item.tabIndex = 0;
        item.append(h('span', 'nle-lib-name', id), h('span', 'nle-lib-row-meta', e ? `${clock(e.start)} – ${clock(e.end)}${e.scene ? ` · ${e.scene}.ts` : ''}${e.over ? ' · over' : ''}` : 'not on the timeline'));
        if (e) {
          item.title = 'Seek to the clip and select it';
          item.addEventListener('click', () => this.opts.selectClip(e));
        }
        root.append(item);
      }
    }
    if (u!.refs.length) {
      root.append(h('div', 'nle-lib-subhead', `Code (${u!.refs.length})`));
      for (const r of u!.refs) root.append(h('div', 'nle-lib-ref', r.line ? `${r.file}:${r.line}` : r.file));
    }
    if (u!.scenes.length) root.append(h('p', 'nle-lib-note', `Scenes: ${u!.scenes.join(', ')}`));
    return root;
  }

  private rights(a: Asset): HTMLElement {
    const root = h('div', 'nle-lib-info');
    const grid = h('dl', 'nle-lib-fields');
    const field = (label: string, value: HTMLElement) => {
      grid.append(h('dt', '', label));
      const dd = h('dd');
      dd.append(value);
      grid.append(dd);
    };
    const r = a.rights;
    const use = h('select', 'input-field ds-select nle-lib-input');
    for (const [v, t] of [['unknown', 'Unknown'], ['commercial-ok', 'Commercial use OK'], ['non-commercial', 'Non-commercial only']] as [AssetUse, string][]) {
      const o = h('option', '', t);
      o.value = v;
      use.append(o);
    }
    use.value = r?.use ?? 'unknown';
    use.addEventListener('change', () => void this.patch(a.id, { set: { use: use.value } }));
    field('Use', use);
    for (const [k, label, title] of [['private', 'Private', 'Never a release asset: pve assets pack refuses it'], ['people', 'Real people', 'Shows real people']] as const) {
      const box = h('label', 'nle-lib-check');
      const c = h('input');
      c.type = 'checkbox';
      c.checked = r?.[k] === true;
      c.addEventListener('change', () => void this.patch(a.id, { set: { [k]: c.checked } }));
      box.append(c, h('span', '', title));
      field(label, box);
    }
    for (const [k, label] of [['source', 'Source'], ['author', 'Author'], ['licence', 'Licence']] as const) {
      const i = h('input', 'input-field nle-lib-input');
      i.value = r?.[k] ?? '';
      i.addEventListener('change', () => void this.patch(a.id, { set: { [k]: i.value.trim() } }));
      field(label, i);
    }
    root.append(grid);
    return root;
  }
}
