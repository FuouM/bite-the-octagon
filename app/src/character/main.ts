// The character page (app/character.html): one character of a project, drawn large, that changes on the screen each time
// its code is saved. Nothing reloads the page: the pose, the time, the zoom and the settings stay.
//   A saved file   the dev server says which characters its code reaches (scripts/api-character.ts). The page loads the
//                  new version in a hidden frame (frame.ts) while the old one stays on the screen, then swaps them.
//   An error       the last good version stays, with the message over it. The next save tries again.
//   Compare        the version before the last save, a pinned version, or another character, side by side. Hold B to see it
//                  in place of the current one.
// ?c=<project>/<board> opens a character. ?scale=2 draws at 3840x2160.
import '../ui/soulwindow';
import { readTokens, TRANSPORT_ICONS as ICON } from 'soulwindow/runtime';
import { segmented, timeSeek } from 'soulwindow/vanilla';
import type { RigValue } from '@pve/engine/rig';
import { onTheme, themeMenu } from '../ui/soulwindow';
import { boardKey, type CharacterBoard, type CharacterEvent } from './api';
import type { CharacterHandle, PoseAt } from './frame';
import { settingsPanel } from './settings';
import { cellsOf, drawBones, grid, H, placeIn, versionAreas, W, type Camera, type Cell, type Framing, type Layout } from './view';

/** The loop of the time bar (s). */
const LOOP = 4;
const FPS = 30;
const STORE = 'pve-character';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const select = (id: string) => $<HTMLSelectElement>(id);

interface Version { key: string; h: CharacterHandle; frame: HTMLIFrameElement; at: Date }

/** The pose and the changed settings of a character. */
interface Pose { pose: string; set: Record<string, RigValue> }

/** What the page remembers between visits, with the `Pose` of each character (`poses`). */
interface Saved {
  board: string; layout: Layout; framing: Framing; backdrop: string; bones: boolean; speed: number; t: number; cam: Camera;
}
const state: Saved = {
  board: '', layout: 'one', framing: 'body', backdrop: 'paper', bones: false, speed: 1, t: 0, cam: { zoom: 1, x: 0, y: 0 },
};
const poses = new Map<string, Pose>();
try {
  const { poses: saved, ...rest } = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Saved> & { poses?: [string, Pose][] };
  for (const [key, pose] of saved ?? []) poses.set(key, pose);
  Object.assign(state, rest);
} catch {
  // a broken entry: the defaults
}
let saveTimer = 0;
const remember = () => {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => localStorage.setItem(STORE, JSON.stringify({ ...state, poses: [...poses] })), 200);
};

let boards: CharacterBoard[] = [];
let live: Version | null = null;
let last: Version | null = null;
let pinned: Version | null = null;
let other: Version | null = null;
/** '' (off), 'last', 'pinned', or the key of another character. */
let compare = '';
let holdB = false;
let playing = false;
let dirty = true;
let failed = false;
let loads = 0;

const canvas = $<HTMLCanvasElement>('canvas'), stage = $('stage'), status = $('status'), errorBox = $('error');
const res = Number(new URLSearchParams(location.search).get('scale')) || 1;
canvas.width = W * res;
canvas.height = H * res;
const c = canvas.getContext('2d')!;
/** Takes the first draw of a new version (see reload). */
const trial = document.createElement('canvas').getContext('2d')!;
let colors = readTokens('--ch-');
onTheme(() => {
  colors = readTokens('--ch-');
  dirty = true;
});

const mine = (): Pose => {
  let p = poses.get(state.board);
  if (!p) poses.set(state.board, (p = { pose: '', set: {} }));
  return p;
};
const changed = () => {
  dirty = true;
  remember();
};

// ---------------------------------------------------------------- versions

function setStatus(text: string, tone: 'ok' | 'warn' | 'err') {
  status.textContent = text;
  status.className = `daw-chip daw-chip--${tone}`;
}

/** The message of an error, with the stack when it has the message too (the errors of a frame are of another realm). */
function errorOf(err: unknown): string {
  const { message = String(err), stack = '' } = (err ?? {}) as Partial<Error>;
  return stack.includes(message) ? stack : message;
}

function showError(text: string) {
  errorBox.textContent = text;
  errorBox.hidden = !text;
}

/** Loads the current code of a character in a new frame. */
async function loadVersion(key: string): Promise<Version> {
  const [project, board] = key.split('/') as [string, string];
  const frame = document.createElement('iframe');
  const q = new URLSearchParams({ project, board, ...(res === 1 ? {} : { scale: String(res) }) });
  frame.src = `/character-frame.html?${q}`;
  const loaded = Promise.withResolvers<void>();
  frame.addEventListener('load', () => loaded.resolve());
  $('frames').append(frame);
  try {
    await loaded.promise;
    const h = await frame.contentWindow!.__character;
    if (!h) throw new Error('the code of the frame did not load');
    return { key, h, frame, at: new Date() };
  } catch (err) {
    frame.remove();
    // the browser does not say why a module failed: the server does
    const r = await fetch(`/api/character/check?${q}`).then((x) => x.json() as Promise<{ error: string | null }>).catch(() => null);
    throw r?.error ? { message: r.error } : err;
  }
}

/** Removes the frames of versions that nothing shows any more. */
function drop(...vs: (Version | null)[]) {
  for (const v of vs) if (v && v !== live && v !== last && v !== pinned && v !== other) v.frame.remove();
}

/** Loads the open character again and puts it on the screen. A newer call wins. */
async function reload(file?: string) {
  const n = ++loads, key = state.board;
  setStatus(live ? 'Updating' : 'Loading', 'warn');
  try {
    const v = await loadVersion(key);
    if (n !== loads) return v.frame.remove();
    try {
      // a version that loads but can not draw does not replace a good one
      const at = poseOf(v, { label: '' });
      v.h.draw(trial, at, state.t, placeIn({ x: 0, y: 0, w: W, h: H }, 'body', v.h.fig.height, undefined, { zoom: 1, x: 0, y: 0 }));
    } catch (err) {
      v.frame.remove();
      throw err;
    }
    const gone = [live, last];
    last = live?.key === key ? live : null;
    live = v;
    drop(...gone);
    failed = false;
    showError('');
    setStatus('Live', 'ok');
    $('saved').textContent = `${file ? `${file.split('/').pop()} · ` : ''}${v.at.toLocaleTimeString()}`;
    syncFigure();
  } catch (err) {
    if (n !== loads) return;
    failed = true;
    setStatus(live ? 'Error, showing the last good version' : 'Error', 'err');
    showError(errorOf(err));
  }
}

async function loadOther() {
  const key = compare.includes('/') ? compare : '';
  const old = other;
  if (!key) other = null;
  else {
    try {
      const v = await loadVersion(key);
      if (compare !== key) return v.frame.remove();
      other = v;
    } catch (err) {
      showError(`${key}: ${errorOf(err)}`);
    }
  }
  drop(old);
  dirty = true;
}

/** The version that Compare names, or none. */
const compared = (): Version | null => (compare === 'last' ? last : compare === 'pinned' ? pinned : compare ? other : null);

function openBoard(key: string) {
  const gone = [live, last, pinned];
  live = last = pinned = null;
  drop(...gone);
  state.board = key;
  if (compare === key || compare === 'pinned') compare = '';
  const url = new URL(location.href);
  url.searchParams.set('c', key);
  history.replaceState(null, '', url);
  $<HTMLAnchorElement>('studio').href = `/?project=${encodeURIComponent(key.split('/')[0]!)}`;
  document.title = `${boards.find((b) => boardKey(b) === key)?.about || key} · pve`;
  syncCompare();
  remember();
  dirty = true;
  void loadOther();
  void reload();
}

// ---------------------------------------------------------------- the picture

/** The pose of `cell` in version `v` over time, with the settings that this character has. */
function poseOf(v: Version, cell: Cell): PoseAt {
  const { fig } = v.h, me = mine();
  const named = Object.entries(fig.poses), find = (name?: string) => named.find(([n]) => n === name)?.[1];
  const pose = find(cell.pose) ?? find(me.pose) ?? named[0]![1];
  const set = [...Object.entries(me.set), ...(cell.set ?? [])].filter(([k, x]) => {
    const r = fig.params[k];
    return r && (!('choices' in r) || r.choices.includes(String(x)));
  });
  return (t) => set.reduce((p, [k, x]) => fig.set(p, k, x), pose(t));
}

function draw() {
  c.setTransform(res, 0, 0, res, 0, 0);
  c.clearRect(0, 0, W, H);
  const bg = colors[state.backdrop];
  if (bg) {
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);
  }
  if (!live) return;
  const second = compared(), held = holdB ? second ?? last : null;
  const shown = held ? [held] : second ? [second, live] : [live];
  const areas = versionAreas(shown.length, cellsOf(state.layout, live.h.fig).length);
  const label = state.backdrop === 'night' || state.backdrop === 'black' ? colors.chalk! : colors.ink!;
  let faults = 0;
  shown.forEach((v, i) => {
    const cells = cellsOf(state.layout, v.h.fig), framing = state.layout === 'faces' ? 'face' : state.framing;
    grid(cells.length, areas[i]!, framing).forEach((box, k) => {
      const cell = cells[k]!, at = poseOf(v, cell);
      // framed on the pose at time 0, so the camera does not bob with a walk
      const place = placeIn(box, framing, v.h.fig.height, framing === 'body' ? undefined : v.h.probe(at, 0).joints.head, state.cam);
      c.save();
      c.beginPath();
      c.rect(box.x, box.y, box.w, box.h);
      c.clip();
      v.h.draw(c, at, state.t, place);
      if (state.bones) {
        const f = v.h.faults(at, state.t);
        if (v === live) faults += f.length;
        drawBones(c, v.h.probe(at, state.t), f, place, { bone: colors.bone!, fault: colors.fault! });
      }
      c.restore();
      c.fillStyle = label;
      c.font = '600 20px system-ui, sans-serif';
      const who = shown.length > 1 || held ? (v === live ? 'Now' : v.key !== live!.key ? v.key : v === pinned && compare === 'pinned' ? 'Pinned' : 'Last save') : '';
      c.fillText([k === 0 ? who : '', cell.label].filter(Boolean).join(' · '), box.x + 20, box.y + 34);
    });
  });
  $('bones').textContent = state.bones && faults ? `Bones (${faults} fault${faults === 1 ? '' : 's'})` : 'Bones';
}

let clock = 0, drawError = '';
function tick(now: number) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.1, (now - clock) / 1000);
  clock = now;
  if (playing) state.t = (state.t + dt * state.speed) % LOOP;
  if (!playing && !dirty) return;
  dirty = false;
  try {
    draw();
    if (drawError) showError((drawError = ''));
  } catch (err) {
    // the code loads but its draw throws: say it once, and do not run it again until something changes
    drawError = errorOf(err);
    showError(drawError);
    setStatus('Error', 'err');
    failed = true;
    setPlaying(false);
  }
  seek.setTime(state.t);
  $('time').textContent = `${state.t.toFixed(2)} s`;
}

// ---------------------------------------------------------------- controls

const panel = settingsPanel($('settings'), $<HTMLInputElement>('filter'), (key, v) => {
  if (v === undefined) delete mine().set[key];
  else mine().set[key] = v;
  showSettings();
  changed();
});

function showSettings() {
  if (!live) return;
  const { set } = mine();
  try {
    panel.show(poseOf(live, { label: '' })(state.t), set);
  } catch {
    // a pose that throws: the draw reports it
  }
  $<HTMLButtonElement>('reset').disabled = $<HTMLButtonElement>('copy').disabled = !Object.keys(set).length;
}

/** The controls that depend on what the character offers: after each load. */
function syncFigure() {
  const { fig } = live!.h, names = Object.keys(fig.poses);
  if (!names.includes(mine().pose)) mine().pose = names[0]!;
  select('pose').replaceChildren(...names.map((n) => new Option(n, n)));
  select('pose').value = mine().pose;
  panel.build(fig.params);
  showSettings();
  syncCompare();
  dirty = true;
}

function syncCompare() {
  const s = select('compare');
  const lastOpt = new Option('Last save', 'last'), pinOpt = new Option('Pinned version', 'pinned');
  lastOpt.disabled = !last;
  pinOpt.disabled = !pinned;
  s.replaceChildren(new Option('Nothing', ''), lastOpt, pinOpt, ...boards.map(boardKey).filter((k) => k !== state.board).map((k) => new Option(k, k)));
  s.value = compare;
}

function syncBoards() {
  select('board').replaceChildren(...boards.map((b) => new Option(b.about ? `${b.about} (${boardKey(b)})` : boardKey(b), boardKey(b))));
  select('board').value = state.board;
}

function setPlaying(on: boolean) {
  playing = on;
  $('play').innerHTML = on ? ICON.pause : ICON.play;
  $('play').setAttribute('aria-label', on ? 'Pause' : 'Play');
  if (!on) {
    showSettings();
    remember();
  }
}

const seek = timeSeek({ id: 'seek', ariaLabel: 'Seek', onSeek: (t) => { state.t = t; showSettings(); changed(); } });
seek.setSong(LOOP, []);
$('controls').prepend(seek);

$('layout').append(segmented<Layout>({
  value: state.layout, ariaLabel: 'Layout',
  options: [{ value: 'one', text: 'One' }, { value: 'turn', text: 'Turnaround' }, { value: 'faces', text: 'Faces' }, { value: 'poses', text: 'Poses' }],
  onChange: (v) => { state.layout = v; changed(); },
}));
$('frame').append(segmented<Framing>({
  value: state.framing, ariaLabel: 'Framing',
  options: [{ value: 'body', text: 'Body' }, { value: 'upper', text: 'Upper' }, { value: 'face', text: 'Face' }],
  onChange: (v) => { state.framing = v; state.cam = { zoom: 1, x: 0, y: 0 }; changed(); },
}));
select('board').addEventListener('change', () => openBoard(select('board').value));
select('compare').addEventListener('change', () => { compare = select('compare').value; dirty = true; void loadOther(); });
select('pose').addEventListener('change', () => { mine().pose = select('pose').value; showSettings(); changed(); });
select('backdrop').value = state.backdrop;
select('backdrop').addEventListener('change', () => { state.backdrop = select('backdrop').value; changed(); });
select('speed').value = String(state.speed);
select('speed').addEventListener('change', () => { state.speed = Number(select('speed').value); remember(); });
$('play').addEventListener('click', () => setPlaying(!playing));
$('pin').addEventListener('click', () => {
  const old = pinned;
  pinned = live;
  drop(old);
  syncCompare();
  dirty = true;
});
const syncBones = () => $('bones').setAttribute('aria-pressed', String(state.bones));
$('bones').addEventListener('click', () => { state.bones = !state.bones; syncBones(); changed(); });
$('reset').addEventListener('click', () => { mine().set = {}; showSettings(); changed(); });
$('copy').addEventListener('click', () => {
  // the settings as the fields of a pose
  const { fig } = live!.h, pose = Object.entries(mine().set).reduce((p, [k, v]) => (fig.params[k] ? fig.set(p, k, v) : p), {} as unknown);
  const code = JSON.stringify(pose).replace(/"(\w+)":/g, ' $1: ').replace(/"/g, "'").replace(/}$/, ' }');
  void navigator.clipboard.writeText(code).then(() => { $('copy').textContent = 'Copied'; }, () => { $('copy').textContent = 'Not copied'; })
    .then(() => setTimeout(() => { $('copy').textContent = 'Copy'; }, 1200));
});
$('png').addEventListener('click', () => canvas.toBlob((b) => {
  if (!b) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(b);
  a.download = `${state.board.replace('/', '-')}-${state.layout}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}));

// ---- the stage: drag to turn, Shift or the right button to move, the wheel to zoom
/** Canvas px of the frame (1920x1080) for each page px. */
const perPx = () => W / canvas.getBoundingClientRect().width;
let drag: { x: number; y: number; move: boolean } | null = null;
/** The height of the box under the pointer: the camera moves by parts of it. */
const boxH = () => {
  if (!live) return H;
  const cells = cellsOf(state.layout, live.h.fig).length, area = versionAreas(compared() && !holdB ? 2 : 1, cells)[0]!;
  return grid(cells, area, state.layout === 'faces' ? 'face' : state.framing)[0]!.h;
};
stage.addEventListener('pointerdown', (e) => {
  stage.setPointerCapture(e.pointerId);
  drag = { x: e.clientX, y: e.clientY, move: e.shiftKey || e.button !== 0 };
});
stage.addEventListener('pointermove', (e) => {
  if (!drag || !live) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  Object.assign(drag, { x: e.clientX, y: e.clientY });
  if (drag.move || !live.h.fig.params.yaw) {
    const k = perPx() / boxH();
    state.cam.x += dx * k;
    state.cam.y += dy * k;
  } else {
    // yaw goes round: 2 is the back, and -2 is the same
    const { set } = mine(), now = typeof set.yaw === 'number' ? set.yaw : Number((poseOf(live, { label: '' })(state.t) as { yaw?: number }).yaw ?? 0);
    set.yaw = Math.round((((now + (dx * perPx()) / 400 + 2) % 4 + 4) % 4 - 2) * 1000) / 1000;
    showSettings();
  }
  changed();
});
for (const ev of ['pointerup', 'pointercancel']) stage.addEventListener(ev, () => { drag = null; });
stage.addEventListener('contextmenu', (e) => e.preventDefault());
stage.addEventListener('dblclick', () => { state.cam = { zoom: 1, x: 0, y: 0 }; changed(); });
stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  const k = Math.exp(-e.deltaY * 0.0015), zoom = Math.min(20, Math.max(0.2, state.cam.zoom * k)), f = zoom / state.cam.zoom;
  // with one character the point under the pointer stays; a sheet zooms about the middle of each cell
  const one = !!live && cellsOf(state.layout, live.h.fig).length === 1 && !compared(), r = canvas.getBoundingClientRect();
  const px = one ? ((e.clientX - r.left) * perPx() - W / 2) / H : 0, py = one ? ((e.clientY - r.top) * perPx() - H / 2) / H : 0;
  state.cam = { zoom, x: px + (state.cam.x - px) * f, y: py + (state.cam.y - py) * f };
  changed();
}, { passive: false });

const typing = (e: KeyboardEvent) => (e.target as HTMLElement).matches('input:not([type=range]), select, textarea');
addEventListener('keydown', (e) => {
  if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'Space' && !(e.target as HTMLElement).matches('button')) {
    e.preventDefault();
    setPlaying(!playing);
  } else if (e.code === 'KeyB' && !holdB) {
    holdB = dirty = true;
  } else if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && !(e.target as HTMLElement).matches('input, [role=slider]')) {
    e.preventDefault();
    state.t = (state.t + (e.code === 'ArrowLeft' ? -1 : 1) / FPS + LOOP) % LOOP;
    showSettings();
    changed();
  }
});
const release = () => { if (holdB) { holdB = false; dirty = true; } };
addEventListener('keyup', (e) => { if (e.code === 'KeyB') release(); });
addEventListener('blur', release);

// ---------------------------------------------------------------- start

$('menu-right').append(themeMenu());
syncBones();
setPlaying(false);
requestAnimationFrame(tick);

async function fetchBoards() {
  boards = await fetch('/api/character').then((r) => r.json() as Promise<CharacterBoard[]>);
  syncBoards();
  syncCompare();
}

let reloadTimer = 0, first = true;
/** A file is often saved a few times in a row: one load for the burst. */
const reloadSoon = (file?: string) => {
  clearTimeout(reloadTimer);
  reloadTimer = window.setTimeout(() => void reload(file), 80);
};
function listen() {
  const es = new EventSource('/api/character/events');
  es.onerror = () => setStatus('No dev server, waiting', 'err');
  es.onmessage = (m) => {
    const e = JSON.parse(m.data as string) as CharacterEvent;
    if (e.type === 'hello') {
      // the server came back: files can have changed while it was away
      if (!first) reloadSoon();
      first = false;
    } else if (e.type === 'list') {
      void fetchBoards();
      if (failed) reloadSoon();
    } else {
      if (failed || e.boards.includes(state.board)) reloadSoon(e.file);
      if (compare.includes('/') && e.boards.includes(compare)) void loadOther();
    }
  };
}

await fetchBoards();
const keys = boards.map(boardKey), wanted = new URLSearchParams(location.search).get('c');
const start = [wanted, state.board, ...keys].find((k): k is string => !!k && keys.includes(k));
listen();
if (start) {
  openBoard(start);
  syncBoards();
} else {
  setStatus('No character', 'err');
  showError('No scene file default-exports rigBoard(...). See "The character page" in docs/ENGINE.md.');
}
