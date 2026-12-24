import { useClips } from '@pve/engine/clips';
import { fitRasters, stream } from '@pve/engine/rasters';
// The real-time player of the static site: the engine draws each frame in the visitor's browser, the
// audio clock (Web Audio) sets the song time. Controls: play/pause, seek bar with section ticks, section
// jumps, volume, loop, speed, video, subtitles (language, word highlight), the options of the project
// (projects/<id>/video/player.ts), resolution (0.5x, 1x, 2x), fullscreen, the Theme menu and keyboard shortcuts. The look
// is SoulWindow (./player.css); the transport and its seek bar are shared with the studio (../src/ui/fs-controls.ts).
// Resolution changes reuse the current project. Changing projects loads a new page.
import { Engine, type AdaptiveSampling } from '@pve/engine/engine';
import type { PlayerOption, SubtitleStyle } from '@pve/engine/options';
import { PW, PH, SCALE } from '@pve/engine/gl';
import { DATA, fetchInputs, projectId, siteProjects, type SiteProject } from '../src/inputs';
import { loadProject, project } from '../src/project';
import { lineAt, type SubLine, type SubTrack, type Subtitles } from '../src/subtitles';
import { Loader } from '../src/ui/loader';
import { StudioAudioEngine } from '../src/ui/audio';
import { ICON, fmtTime as fmt, timeSeek } from '../src/ui/fs-controls';
import { mountThemeMenu } from '../src/ui/theme-menu';
import { DOWNLOAD, failedUrls } from './failure';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const frame = $('frame');
const canvas = $<HTMLCanvasElement>('c');
const splash = $('splash');
const splashPlay = $<HTMLButtonElement>('splash-play');
const splashStatus = $('splash-status');

/** Output scales the player offers: the engine renders 1920x1080 times the scale. */
const RESOLUTIONS = [0.5, 1, 2] as const;
/** Playback speeds. The audio plays faster or slower with its pitch (the audio engine's varispeed). */
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
/** Motion blur: 4 or 12 sub-frames (the sets of the engine's adaptive mode); the clips' own caps still apply. */
const BLUR: Record<string, AdaptiveSampling> = {
  4: { min: 4, max: 4, tol: 3, refine: 'frame' },
  12: { min: 12, max: 12, tol: 3, refine: 'frame' },
};
const STORE = 'pve.player.';

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const store = {
  get: (k: string) => { try { return localStorage.getItem(STORE + k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(STORE + k, v); } catch { /* private mode: the choice lasts until the page closes */ } },
};

/** Page URL of video `id` at the same output scale. */
function videoUrl(id: string): string {
  const u = new URL(location.href);
  u.search = '';
  u.searchParams.set('project', id);
  if (SCALE !== 1) u.searchParams.set('scale', String(SCALE));
  return u.toString();
}

// the PVE PLAYER mark leads to the page that lists the videos, at the same output scale
{
  const u = new URL(location.href);
  u.search = SCALE !== 1 ? `?scale=${SCALE}` : '';
  $<HTMLAnchorElement>('home').href = u.toString();
}

// the Theme menu sits before the Fullscreen item at the right of the menu bar
{
  const right = $('menu-right');
  mountThemeMenu(right);
  right.append($('menu-fullscreen'));
}

// the seek bar is in place from the first moment (inert until the song is known); main() connects it
let scrub: { seek: (t: number) => void; start: () => void; end: () => void } | null = null;
const seek = timeSeek({ id: 'seek', onSeek: (t) => scrub?.seek(t), onScrubStart: () => scrub?.start(), onScrubEnd: () => scrub?.end() });
$('controls').prepend(seek.el);

// the loading screen is up from the first moment; main() fills it
let loader: Loader | null = null;

const recording = './bite-the-octagon.webm?v=f0cef38205';
const videoOnly = document.querySelector<HTMLAnchorElement>('a[href="./watch.html"]')!;

// Before Play the native controls are a last resort for a device that
// can't initialize this project. Do not wait on another WebGL reload.
function recordedPlayer(time: number) {
  const video = document.createElement('video');
  if (!video.canPlayType('video/webm; codecs="vp9, opus"')) return false;
  video.controls = video.playsInline = true;
  video.style.cssText = 'width:100%;height:100%;object-fit:contain;background:#000';
  video.addEventListener('loadedmetadata', () => {
    if (time > 0 && Number.isFinite(time)) video.currentTime = Math.min(time, video.duration);
  }, { once: true });
  video.addEventListener('error', () => {
    const link = document.createElement('a');
    link.href = location.href;
    link.textContent = 'Video unavailable. Retry live playback';
    frame.replaceChildren(link);
  });
  loader?.dispose();
  loader = null;
  frame.replaceChildren(video);
  $('mon-res').textContent = 'Video only';
  $('menu-fullscreen').hidden = true;
  video.src = recording;
  window.pveLoadDone();
  return true;
}

function fail(message: string) {
  loader?.fail(message);
  splashStatus.textContent = loader ? '' : message;
  splashStatus.classList.add('error');
  splashPlay.textContent = 'Unavailable';
}

/**
 * Files did not download: the load stops, and the page tells why (pveLoadFailure in index.html: a new deploy or an
 * error answer reloads, a refused request shows the help about blockers).
 */
function loadFailed(urls: string[]) {
  fail('Some files of this video could not be downloaded.');
  void window.pveLoadFailure(urls);
}

/** The cards of the videos in the start dialog (only with more than one). */
function showVideos(videos: SiteProject[], current: string, always = false) {
  const el = $('videos');
  el.hidden = !always && videos.length < 2;
  el.innerHTML = videos
    .map((v) => `<a class="pl-card${v.id === current ? ' current' : ''}" href="${esc(videoUrl(v.id))}" title="${esc(v.title)}">${v.thumbnail ? `<img src="${DATA}${v.id}/thumbnail.jpg" alt="" loading="lazy" />` : '<span class="pl-card-blank"></span>'}<span>${esc(v.title)}</span></a>`)
    .join('');
}

async function main() {
  if (DATA === undefined) throw new Error('The player needs the site build (vite.site.config.ts): it has no data folder.');
  canvas.width = PW;
  canvas.height = PH;
  $('mon-res').textContent = `[16:9 \u00b7 ${PW}\u00d7${PH}]`;

  const id = projectId();
  const videos = await siteProjects();
  if (!id) {
    // nothing loads until the visitor picks a video: no scenes, no audio, no palette
    frame.classList.add('choose');
    $('dlg-title').textContent = 'Choose a video';
    $('splash-foot').hidden = true;
    showVideos(videos, '', true);
    splash.firstElementChild!.classList.remove('loading');
    return;
  }
  const me = videos.find((v) => v.id === id);
  if (!me) throw new Error(`There is no video "${id}".`);
  document.title = me.title;
  $('title').textContent = me.title;
  $('dlg-title').textContent = me.title;
  showVideos(videos, id);
  const cover = $<HTMLImageElement>('cover');
  if (me.thumbnail) {
    cover.src = `${DATA}${id}/thumbnail.jpg`;
    cover.hidden = false;
  }
  loader = new Loader($('loader-host'), { title: me.title, steps: ['data', 'fonts', 'scenes', 'audio'], diag: `${PW}\u00d7${PH} \u00b7 WebGL2` });
  loader.step('data', 'run', 0.3);

  // the song downloads while the scenes load
  const inputs = await fetchInputs();
  const startAt = Math.max(0, parseFloat(new URLSearchParams(location.search).get('t') ?? '') || 0);
  let engine: Engine;
  try {
    engine = new Engine(canvas, loadProject);
  } catch (e) {
    console.error(e);
    if (recordedPlayer(startAt)) return;
    return fail('This browser cannot start WebGL2. Try a recent Chrome, Edge, Firefox or Safari.');
  }
  let ended: () => void = () => {};
  // Touch devices use the media playback channel and its clock, including on iOS.
  const mode = new URLSearchParams(location.search).get('audio');
  const nativeMedia = mode === 'native' || (mode !== 'web' &&
    (matchMedia('(pointer: coarse)').matches || /iPhone|iPad|iPod|Android/.test(navigator.userAgent)));
  const appleTouch = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let guardHD = appleTouch && SCALE >= 1;
  const audio = new StudioAudioEngine(inputs.mix, undefined, () => ended(), (f) => loader?.audio(f), nativeMedia, 8000, appleTouch);
  void audio.ready.then(() => loader?.audio(1, true));
  if (new URLSearchParams(location.search).get('debug') === 'audio') {
    const box = document.body.appendChild(document.createElement('pre')), lines: string[] = [];
    box.style.cssText = 'position:fixed;left:0;right:0;bottom:0;margin:0;padding:6px;z-index:9999;background:#000c;color:#fff;font:11px/1.4 monospace;white-space:pre-wrap;pointer-events:none';
    // Keep the start. After that, show only the latest time update.
    audio.trace((line) => {
      if (line.includes('timeupdate') && lines.at(-1)?.includes('timeupdate')) lines.pop();
      if (lines.length < 24) lines.push(line);
      box.textContent = lines.join('\n');
    });
  }

  // ?debug=pictures: what this device shows, for phones without a console. A screen can have fewer pixels than the output.
  if (new URLSearchParams(location.search).get('debug') === 'pictures') {
    const box = document.body.appendChild(document.createElement('pre'));
    box.style.cssText = 'position:fixed;left:0;right:0;top:0;margin:0;padding:6px;z-index:9999;background:#000c;color:#fff;font:11px/1.4 monospace;white-space:pre-wrap;pointer-events:none';
    window.setInterval(() => {
      const d = document.documentElement.dataset, r = canvas.getBoundingClientRect();
      const wide = Math.round(Math.min(r.width, r.height * 16 / 9) * devicePixelRatio);
      box.textContent = [
        `output ${canvas.width}x${canvas.height}`,
        `on screen ${wide}x${Math.round(wide * 9 / 16)} screen pixels: ${wide < canvas.width ? `the screen shows ${Math.round(100 * wide / canvas.width)}% of the output's detail` : 'every pixel of the output shows'}`,
        `pictures ${d.rastersLarge ?? '?'} of ${d.rastersTotal ?? '?'} at their largest size (${d.rasters ?? 'not started'}), ${d.rastersWaiting ?? 0} waiting for another try${d.rastersGuard ? ', kept small: the page ended early with the large ones' : ''}`,
        `failed: ${d.rastersFailed || 'none'}`,
        `decoder: ${typeof VideoDecoder === 'undefined' ? 'video element only, clips cannot change size' : 'WebCodecs'}`,
      ].join('\n');
    }, 500);
  }

  // the options of the project (a remembered choice takes effect before the first scene loads) and the look of its subtitles
  const playerModules = import.meta.glob<{ options: PlayerOption[]; subtitles?: SubtitleStyle; motionBlur?: boolean }>('../../projects/*/video/player.ts');
  const playerModule = playerModules[`../../projects/${id}/video/player.ts`];
  const playerMod = playerModule ? await playerModule() : null;
  const options = playerMod ? playerMod.options : [];
  const subStyle = playerMod?.subtitles;
  const assetsUrl = `${DATA}${id}/assets/`;
  const chosen = new Map<string, string>();
  for (const o of options) {
    const saved = store.get(`${id}.${o.id}`);
    const v = o.values.some((x) => x.id === saved) ? saved! : o.default;
    chosen.set(o.id, v);
    if (v !== o.default) await o.apply(v, assetsUrl);
  }

  // This scene brings its own lettering. Skip the studio's type library.
  await Promise.all([engine.init(undefined, (p) => loader?.engine(p), false, false), audio.ready]);
  if (engine.errors.length) console.error(engine.errors.join('\n\n'));
  if (audio.loadError) console.warn('Using media element audio', audio.loadError);
  const failed = engine.errors.filter((e) => DOWNLOAD.test(e));
  if (engine.errors.length && useClips() && recordedPlayer(startAt)) {
    audio.dispose();
    return;
  }
  if (failed.length) return loadFailed(failed.flatMap((e) => failedUrls(e)));
  if(useClips() && engine.errors.length)return fail('A scene could not load. Reload to retry.');
  document.title = project.title;
  $('title').textContent = project.title;
  $('dlg-title').textContent = project.title;

  const duration = engine.duration;
  const sections = inputs.timing.sections;
  let t = clamp(startAt, 0, duration - 0.001);
  let dirty = true; // draw even if t did not change (first frame, after a seek)
  if (t > 0) audio.seek(t); // ?t= (a resolution change reloads the page at the same time)

  // ---------------------------------------------------------------- transport
  const btnPlay = $('btn-play'), btnLoop = $('btn-loop'), btnMute = $('btn-mute'), btnFull = $('btn-full');
  const vol = $<HTMLInputElement>('vol');
  let looping = false;
  const loopEnd = () => (audio.duration > 0 ? Math.min(duration, audio.duration) : duration);
  const applyLoop = () => {
    audio.setLoop(looping ? [0, loopEnd()] : null);
    btnLoop.classList.toggle('daw-on', looping);
    btnLoop.setAttribute('aria-pressed', String(looping));
  };
  const seekTo = (x: number) => {
    t = clamp(x, 0, duration - 0.001);
    audio.seek(t);
    dirty = true;
  };
  videoOnly.addEventListener('click', () => {
    const url = new URL(videoOnly.href);
    url.searchParams.set('t', t.toFixed(2));
    videoOnly.href = url.href;
    // The browser's own Back button returns here as well.
    const here = new URL(location.href);
    here.searchParams.set('t', t.toFixed(2));
    history.replaceState(history.state, '', here);
  });
  function audioError(error: unknown) {
    console.error(error);
    const url = new URL(location.href);
    url.searchParams.set('audio', nativeMedia ? 'web' : 'native');
    url.searchParams.set('t', t.toFixed(2));
    const retry = document.createElement('a');
    retry.href = url.href;
    retry.textContent = 'Switch audio player';
    const backup = document.createElement('a');
    backup.href = './watch.html?t=' + t.toFixed(2);
    backup.textContent = 'Play video only';
    splashStatus.replaceChildren('Audio interrupted. Tap Play to retry. ', retry, ' · ', backup);
    splash.hidden = false;
  }
  audio.onPlaybackError = audioError;
  const play = async () => {
    if (audio.playing) return;
    applyLoop();
    if (t >= duration - 0.05) seekTo(0);
    splash.hidden = true;
    try {
      await audio.play();
    } catch (error) {
      audioError(error);
    }
  };
  const toggle = () => {
    if(audio.playing)audio.pause();
    else void play();
  };
  ended = () => {
    t = 0;
    dirty = true;
  };
  const sectionAt = (x: number) => {
    let i = -1;
    for (let k = 0; k < sections.length; k++) if (sections[k]!.start <= x) i = k;
    return i;
  };
  const prevSection = () => {
    const i = sectionAt(t);
    const cur = sections[i];
    seekTo(cur && t - cur.start > 2 ? cur.start : (sections[i - 1]?.start ?? 0));
  };
  const nextSection = () => {
    const n = sections.find((s) => s.start > t + 0.01);
    if (n) seekTo(n.start);
  };

  // ---------------------------------------------------------------- buttons
  $('btn-start').innerHTML = ICON.start;
  $('btn-prev').innerHTML = ICON.prev;
  $('btn-next').innerHTML = ICON.next;
  btnLoop.innerHTML = ICON.loop;
  $('time-total').textContent = fmt(duration);
  // a click on a button must not move the keyboard focus: Space and the arrows belong to the player
  for (const b of document.querySelectorAll('button')) b.addEventListener('mousedown', (e) => e.preventDefault());
  btnPlay.addEventListener('click', toggle);
  $('btn-start').addEventListener('click', () => seekTo(0));
  $('btn-prev').addEventListener('click', prevSection);
  $('btn-next').addEventListener('click', nextSection);
  btnLoop.addEventListener('click', () => {
    looping = !looping;
    applyLoop();
  });

  // volume
  let volume = 1, muted = false;
  const applyVolume = () => {
    audio.setVolume(muted ? 0 : volume);
    vol.value = String(muted ? 0 : volume);
    const off = muted || volume === 0;
    btnMute.innerHTML = off ? ICON.mute : ICON.vol;
    btnMute.classList.toggle('daw-on', off);
    btnMute.setAttribute('aria-label', off ? 'Unmute' : 'Mute');
  };
  const setVolume = (v: number) => {
    volume = clamp(v, 0, 1);
    muted = false;
    applyVolume();
  };
  vol.addEventListener('input', () => setVolume(Number(vol.value)));
  vol.addEventListener('change', () => vol.blur());
  btnMute.addEventListener('click', () => {
    muted = !muted;
    applyVolume();
  });
  applyVolume();

  // speed
  const speedSel = $<HTMLSelectElement>('speed');
  speedSel.innerHTML = SPEEDS.map((s) => `<option value="${s}"${s === 1 ? ' selected' : ''}>${s}\u00d7</option>`).join('');
  const setSpeed = (i: number) => {
    const k = clamp(i, 0, SPEEDS.length - 1);
    speedSel.value = String(SPEEDS[k]);
    audio.setPlaybackRate(SPEEDS[k]!);
  };
  speedSel.addEventListener('change', () => {
    audio.setPlaybackRate(Number(speedSel.value));
    speedSel.blur();
  });
  const stepSpeed = (d: number) => setSpeed(SPEEDS.indexOf(Number(speedSel.value) as (typeof SPEEDS)[number]) + d);

  // motion blur: the film's own, with 4 sub-frames. A clip or transition that video.json caps at 1 sample stays sharp
  // and costs one. The shutter is that of a frame of the film (its fps), not of the screen's refresh. A project whose
  // player.ts sets `motionBlur` false has no blur and no BLUR list.
  const blurSel = $<HTMLSelectElement>('blur');
  const blurAllowed = playerMod?.motionBlur !== false;
  $('field-blur').hidden = !blurAllowed;
  let blur: AdaptiveSampling | null = blurAllowed ? BLUR[store.get('blur') ?? ''] ?? null : null;
  const frameDt = 1 / project.fps;
  blurSel.innerHTML = `<option value="off">Off</option>${Object.keys(BLUR).map((k) => `<option value="${k}">${k} samples</option>`).join('')}`;
  blurSel.value = Object.keys(BLUR).find((k) => BLUR[k] === blur) ?? 'off';
  blurSel.addEventListener('change', () => {
    blur = BLUR[blurSel.value] ?? null;
    store.set('blur', blurSel.value);
    dirty = true;
    blurSel.blur();
  });

  // video: another project loads the page again
  const videoSel = $<HTMLSelectElement>('video');
  $('field-video').hidden = videos.length < 2;
  videoSel.innerHTML = videos.map((v) => `<option value="${esc(v.id)}"${v.id === id ? ' selected' : ''}>${esc(v.title)}</option>`).join('');
  videoSel.addEventListener('change', () => location.assign(videoUrl(videoSel.value)));

  // the options of the project
  const optionsEl = $('options');
  const optionSelects = new Map<string, HTMLSelectElement>();
  optionsEl.innerHTML = options
    .map((o) => `<label class="pl-field"><span class="pl-muted">${esc(o.label)}:</span><select class="input-field ds-select pl-select" data-option="${esc(o.id)}" aria-label="${esc(o.label)}">${o.values.map((v) => `<option value="${esc(v.id)}"${v.id === chosen.get(o.id) ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>`)
    .join('');
  for (const sel of optionsEl.querySelectorAll<HTMLSelectElement>('select')) {
    const o = options.find((x) => x.id === sel.dataset.option)!;
    optionSelects.set(o.id, sel);
    sel.addEventListener('change', async () => {
      // the scenes that took the old choice load again; each draws until its new self is ready
      sel.disabled = true;
      sel.blur();
      try {
        const scenes = new Set(await o.apply(sel.value, assetsUrl));
        for (const e of engine.timeline) if (e.scene && scenes.has(e.scene)) await engine.reload(e.id);
        chosen.set(o.id, sel.value);
        store.set(`${id}.${o.id}`, sel.value);
        dirty = true;
      } catch (e) {
        console.error(e);
        sel.value = chosen.get(o.id)!;
      } finally {
        sel.disabled = false;
      }
    });
  }

  // fullscreen takes the frame (picture and transport). Safari on iPhone has no element fullscreen: there the frame
  // fills the window instead (.pl-fill in styles/controls.css). Beside the menu and the transport a phone's picture
  // gets about as many screen pixels as 0.5x has, so this is where 1x shows, with the phone turned sideways.
  const canFull = typeof frame.requestFullscreen === 'function';
  const bar = $('controls');
  let filled = false, barTimer = 0;
  const showFull = () => {
    const on = filled || !!document.fullscreenElement;
    btnFull.innerHTML = on ? ICON.fsOff : ICON.fsOn;
    btnFull.setAttribute('aria-label', on ? 'Exit fullscreen' : 'Fullscreen');
  };
  /** Nothing hovers on a touch screen: in the filled window the transport shows while the song is paused, and for a moment after a touch. */
  const wakeBar = () => {
    if (!filled) return;
    bar.classList.add('is-shown');
    clearTimeout(barTimer);
    barTimer = window.setTimeout(() => {
      if (audio.playing) bar.classList.remove('is-shown');
    }, 3000);
  };
  const setFill = (on: boolean) => {
    filled = on;
    frame.classList.toggle('pl-fill', on);
    document.documentElement.classList.toggle('pl-filled', on);
    clearTimeout(barTimer);
    bar.classList.remove('is-shown');
    wakeBar();
    showFull();
  };
  const toggleFull = () => {
    if (!canFull) return setFill(!filled);
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frame.requestFullscreen();
  };
  btnFull.addEventListener('click', toggleFull);
  $('menu-fullscreen').addEventListener('click', toggleFull);
  document.addEventListener('fullscreenchange', showFull);
  frame.addEventListener('pointerdown', wakeBar);
  showFull();

  // a click on the picture plays or pauses, a double click toggles fullscreen
  let clickTimer = 0;
  canvas.addEventListener('click', () => {
    if (!splash.hidden) return;
    clearTimeout(clickTimer);
    clickTimer = window.setTimeout(toggle, 220);
  });
  canvas.addEventListener('dblclick', () => {
    clearTimeout(clickTimer);
    toggleFull();
  });

  // Resize in place so iOS retains the original user gesture and media clock.
  const res = $<HTMLSelectElement>('res');
  res.innerHTML = RESOLUTIONS.map((s) => `<option value="${s}"${s === SCALE ? ' selected' : ''}>${s}\u00d7  ${1920 * s}\u00d7${1080 * s}</option>`).join('');
  res.addEventListener('change', () => {
    const u = new URL(location.href);
    u.searchParams.set('project', id);
    u.searchParams.set('scale', res.value);
    u.searchParams.set('t', t.toFixed(2));
    const scale = Number(res.value);
    clearFences();
    engine.resizePlayer(scale);
    fitRasters(scale);
    guardHD = appleTouch && scale >= 1;
    nextDraw = retryAt = retryDraw = lastPaint = errors = 0;
    dirty = true;
    $('mon-res').textContent = `[16:9 · ${canvas.width}×${canvas.height}]`;
    res.blur();
    history.replaceState(history.state, '', u);
  });

  // ---------------------------------------------------------------- subtitles
  const subsEl = $('subs');
  const subGroup = $('sub-group'), btnSub = $('btn-sub'), subLang = $<HTMLSelectElement>('sub-lang');
  let tracks: SubTrack[] = [];
  let subTrack: SubTrack | null = null;
  // a project that styles its subtitles draws no line of its own: its subtitles have their own on/off, on by default
  const subKey = subStyle ? `sub.on.${id}` : 'sub';
  const subSaved = store.get(subKey);
  let subOn = subSaved === null ? subStyle?.on === true : subSaved === 'on';
  let subLine: SubLine | null = null;
  let subSpans: HTMLElement[] = [];
  let subState: number[] = [];
  if (subStyle) {
    // sizes are pixels of a 360 px high frame: 1 px = 100/360 cqh of the picture
    const px = (n: number) => `${(n * 100) / 360}cqh`;
    for (const f of subStyle.fonts) {
      void new FontFace(f.family, `url(${assetsUrl}${f.file})`).load().then((face) => document.fonts.add(face), (e: unknown) => console.error(e));
    }
    subsEl.classList.add('styled');
    const vars: Record<string, string> = {
      '--sub-family': subStyle.family, '--sub-size': px(subStyle.size), '--sub-row': px(subStyle.row), '--sub-bottom': px(subStyle.bottom),
      '--sub-pad': px(2), '--sub-edge-w': px(1), '--sub-case': subStyle.upper ? 'uppercase' : 'none',
      '--sub-ink': subStyle.ink, '--sub-edge': subStyle.edge, '--sub-back': subStyle.back,
    };
    for (const [k, v] of Object.entries(vars)) subsEl.style.setProperty(k, v);
  }
  const applySub = () => {
    btnSub.classList.toggle('daw-on', subOn);
    btnSub.setAttribute('aria-pressed', String(subOn));
    subLine = null; // build the line again
    subsEl.hidden = true;
  };
  btnSub.addEventListener('click', () => {
    subOn = !subOn;
    store.set(subKey, subOn ? 'on' : 'off');
    applySub();
  });
  subLang.addEventListener('change', () => {
    subTrack = tracks.find((x) => x.id === subLang.value) ?? tracks[0]!;
    store.set(`sub.${id}`, subTrack.id);
    subLang.blur();
    applySub();
  });
  fetch(`${DATA}${id}/subtitles.json`)
    .then((r) => (r.ok ? (r.json() as Promise<Subtitles>) : null))
    .then((s) => {
      if (!s?.tracks.length) return;
      tracks = s.tracks;
      subTrack = tracks.find((x) => x.id === store.get(`sub.${id}`)) ?? tracks[0]!;
      subLang.innerHTML = tracks.map((x) => `<option value="${x.id}"${x === subTrack ? ' selected' : ''}>${esc(x.label)}</option>`).join('');
      subLang.hidden = tracks.length < 2;
      subGroup.hidden = false;
      applySub();
    })
    .catch(() => {});
  /** The line at `now`, each token marked as to come, sung now or sung. Builds the line's markup only when the line changes. */
  const drawSubs = (now: number) => {
    const line = subOn && subTrack ? lineAt(subTrack, now) : null;
    if (line !== subLine) {
      subLine = line;
      subsEl.hidden = !line;
      if (line) {
        const join = subTrack!.joiner;
        // a styled line keeps the joiner inside each token, so the strips of two tokens meet
        subsEl.innerHTML = subStyle
          ? line.tokens.map((k, i) => `<span class="tk">${esc(i + 1 < line.tokens.length ? k[0] + join : k[0])}</span>`).join('')
          : line.tokens.map((k) => `<span class="tk">${esc(k[0])}</span>`).join(join);
        subSpans = [...subsEl.querySelectorAll<HTMLElement>('.tk')];
        subState = subSpans.map(() => -1);
      }
    }
    if (!line) return;
    line.tokens.forEach((k, i) => {
      const s = now >= k[2] ? 2 : now >= k[1] ? 1 : 0;
      if (s !== subState[i]) {
        subState[i] = s;
        subSpans[i]!.className = `tk s${s}`;
      }
    });
  };

  // ---------------------------------------------------------------- seek bar
  // positions are deciseconds (SEEK_RES); a drag pauses the song and plays it again after
  seek.setSong(duration, sections);
  let resume = false;
  scrub = {
    seek: seekTo,
    start: () => {
      resume = audio.playing;
      if (resume) audio.pause();
      $('controls').classList.add('is-active'); // the transport stays shown in fullscreen while the pointer drags
    },
    end: () => {
      $('controls').classList.remove('is-active');
      if (resume) void play();
    },
  };

  // ---------------------------------------------------------------- keyboard
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'SELECT' || tag === 'INPUT') return; // the control keeps its own keys
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const step = (dt: number) => seekTo(t + dt);
    if (k === ' ' || k === 'k') toggle();
    else if (k === 'ArrowLeft') step(-5);
    else if (k === 'ArrowRight') step(5);
    else if (k === 'j') step(-10);
    else if (k === 'PageUp') prevSection();
    else if (k === 'PageDown') nextSection();
    else if (k === 'Home') seekTo(0);
    else if (k === 'End') seekTo(duration - 0.5);
    else if (k === 'ArrowUp') setVolume(volume + 0.1);
    else if (k === 'ArrowDown') setVolume(volume - 0.1);
    else if (k === 'm') btnMute.click();
    else if (k === 'f') toggleFull();
    else if (k === 'l') btnLoop.click();
    else if (k === 'c') btnSub.click();
    else if (k === '<') stepSpeed(-1);
    else if (k === '>') stepSpeed(1);
    else if (k >= '0' && k <= '9') seekTo((Number(k) / 10) * duration);
    else return;
    e.preventDefault();
  });

  // ---------------------------------------------------------------- draw loop
  const timeNow = $('time-now'), sectionEl = $('section'), monFps = $('mon-fps'), monMs = $('mon-ms'), stat = $('stat');
  let lastDrawn = -1, shownPlaying: boolean | null = null, renderMs = 0, frameMs = 16.7, lastStats = 0;
  let revision=-1, nextDraw=0, lastPaint=0, playingSince=0;
  // Track outstanding work at every output scale, including desktop and
  // 4K. The GPU can be behind even when submitting a frame took <1 ms.
  const live = useClips();
  const gl = engine.renderer.getContext() as WebGL2RenderingContext;
  // One frame in flight halves the rate as soon as a frame takes longer than one refresh to finish. Two keep the
  // GPU busy and still bound the delay. Safari's stall guards were tuned with one.
  const inFlight = appleTouch ? 1 : 2;
  let fences: { sync: WebGLSync; at: number }[] = [], retryAt = 0;
  let visibleLayer: HTMLCanvasElement | null = null;
  let errors = 0, retryDraw = 0;
  let movie: HTMLVideoElement | undefined;
  function present(layer: HTMLCanvasElement | null) {
    if (visibleLayer === layer) return;
    visibleLayer?.remove();
    visibleLayer = layer;
    if (layer) {
      layer.style.pointerEvents = 'none';
      layer.dataset.liveRecovery = '';
      canvas.after(layer);
    }
  }
  function clearFences() {
    if (!gl.isContextLost()) for (const { sync } of fences) gl.deleteSync(sync);
    fences = [];
  }
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    fences = [];
    dirty = true;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    fences = [];
    retryAt = nextDraw = retryDraw = 0;
    dirty = true;
  });
  // Only if both renderers throw repeatedly. The movie never owns the
  // audio clock. Keep trying live output at the current song position.
  function syncBackup() {
    if (!movie) {
      present(null);
      movie = document.createElement('video');
      movie.muted = movie.playsInline = true;
      movie.dataset.playbackBackup = '';
      movie.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none';
      movie.src = recording;
      canvas.after(movie);
    }
    if (movie.error) return;
    if (movie.readyState >= 1 && !movie.seeking &&
        Math.abs(movie.currentTime - t) > (audio.playing ? .18 : .025)) movie.currentTime = t;
    if (movie.playbackRate !== audio.playbackRate) movie.playbackRate = audio.playbackRate;
    if (!audio.playing) movie.pause();
    else if (movie.paused && !movie.dataset.blocked) {
      const pending = movie;
      void pending.play().catch(e => {
        if (e.name === 'NotAllowedError') pending.dataset.blocked = 'true';
      });
    }
  }
  function stopBackup() {
    if (!movie) return;
    movie.pause();
    movie.removeAttribute('src');
    movie.load();
    movie.remove();
    movie = undefined;
  }
  function drawFrame(now: number) {
    let recovery = live && (gl.isContextLost() || now < retryAt);
    while (live && !recovery && fences.length) {
      const { sync, at } = fences[0]!, state = gl.clientWaitSync(sync, 0, 0);
      if (state === gl.TIMEOUT_EXPIRED) {
        if (fences.length < inFlight) break;
        if (now - at < 350 && !visibleLayer) return false;
        recovery = true;
      } else if (state === gl.WAIT_FAILED) {
        clearFences();
        retryAt = now + 2000;
        recovery = true;
      } else {
        gl.deleteSync(sync);
        fences.shift();
      }
    }
    // Single opaque layers can use the original post shader directly.
    // Motion blur and overlapping scenes still need the full compositor.
    const layer = live && (!blur || recovery) ? engine.liveLayer(t, recovery) : null;
    if (guardHD && layer?.getContext('2d')?.isContextLost?.()) throw Error('Scene canvas lost');
    if (recovery && layer) {
      present(layer);
      return true;
    }
    if (!layer) {
      if (blur) engine.render(t, frameDt, true, blur, 0.5);
      else engine.render(t, 1 / 60);
    }
    if (live && !recovery) {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (sync) fences.push({ sync, at: performance.now() });
      else if (layer) {
        retryAt = now + 2000;
        present(layer);
        return true;
      }
    }
    present(null);
    return true;
  }
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden){dirty=true;nextDraw=0;lastPaint=0}
  });
  const update = (now: number) => {
    if (audio.playing) {
      t = audio.frameTime(now);
      // the film ends before the file does (the export cuts the audio there): stop on the last frame as the studio does
      if (!looping && t >= duration) {
        audio.pause();
        t = 0;
        audio.seek(0);
        dirty = true;
      }
    }
    // Audio owns the timeline. Skip overdue draws, never queue stale frames.
    const playing=audio.playing;
    // For the loader: the pictures that the song shows next come first, and it takes less while the picture struggles.
    stream.time = t;
    stream.playing = playing;
    if (!playing) playingSince = 0;
    else playingSince ||= now;
    stream.fps = playing && now - playingSince > 1500 ? 1000 / frameMs : 0;
    if (movie) syncBackup();
    // A paused player does not need repeated UI/layout updates. Seek,
    // subtitles and option changes mark the frame dirty.
    if (!playing && shownPlaying === false && !dirty && !movie && !visibleLayer && !subTrack &&
        t === lastDrawn && (revision === stream.revision || !splash.hidden)) return;
    // Publish the transport before doing potentially expensive graphics work.
    if (shownPlaying !== audio.playing) {
      shownPlaying = audio.playing;
      btnPlay.innerHTML = shownPlaying ? ICON.pause : ICON.play;
      btnPlay.classList.toggle('daw-on', shownPlaying);
      btnPlay.setAttribute('aria-label', shownPlaying ? 'Pause' : 'Play');
      wakeBar();
    }
    const label = fmt(t);
    if (timeNow.textContent !== label) timeNow.textContent = label;
    seek.setTime(t);
    const section = sections[sectionAt(t)]?.name ?? '—';
    if (sectionEl.textContent !== section) sectionEl.textContent = section;
    drawSubs(t);
    const redraw = dirty || (visibleLayer && !gl.isContextLost() && now >= retryAt && !playing)
      || (playing ? now >= nextDraw - 1 : t !== lastDrawn || (splash.hidden && revision !== stream.revision));
    if (redraw && now >= retryDraw) {
      const t0 = performance.now();
      try {
        if (drawFrame(now)) {
          stopBackup();
          errors = 0;
          const elapsed = performance.now() - t0;
          renderMs = renderMs * .9 + elapsed * .1;
          if (playing && lastPaint) frameMs = frameMs * .9 + (now - lastPaint) * .1;
          lastPaint = playing ? now : 0;
          nextDraw = now + 1000 / 60;
          revision = stream.revision;
          lastDrawn = t;
          dirty = false;
        }
      } catch (err) {
        if (!errors) console.error(`Frame failed at ${t.toFixed(2)} s`, err);
        errors++;
        retryAt = now + 1000;
        dirty = true;
        if (errors >= 3) {
          retryDraw = now + 500;
          syncBackup();
        }
      }
    }
    if(!playing){nextDraw=0;lastPaint=0}

    if (now - lastStats > 500) {
      lastStats = now;
      const fps = `${(1000 / frameMs).toFixed(0)} FPS`, ms = `${renderMs.toFixed(1)} ms`;
      monFps.textContent = fps;
      monMs.textContent = ms;
      // the group box title is not on the screen in fullscreen: the bar carries the same numbers
      stat.textContent = `${project.title} \u00b7 ${canvas.width}\u00d7${canvas.height} \u00b7 ${fps} \u00b7 ${ms}${audio.playbackRate !== 1 ? ` \u00b7 ${audio.playbackRate}\u00d7` : ''}`;
    }
  };
  // A stalled display callback must not strand the transport. Use the same
  // time base and frame budget in both paths, with only one rAF outstanding.
  let lastTick = performance.now();
  const tick = (now: number) => {
    requestAnimationFrame(tick);
    if (!guardHD) return update(now);
    try { update(performance.now()); }
    finally { lastTick = performance.now(); }
  };
  requestAnimationFrame(tick);
  if (appleTouch) {
    window.setInterval(() => {
      if (document.hidden || (!audio.playing && !shownPlaying && !dirty)) return;
      const now = performance.now();
      if (now - lastTick > 180) update(now);
    }, 100);
  }

  // ---------------------------------------------------------------- start
  loader?.dispose();
  window.pveLoadDone();
  splash.firstElementChild!.classList.remove('loading');
  loader = null;
  splashStatus.textContent = engine.errors.length ? `${engine.errors.length} scene(s) failed to load, see the console` : startAt > 0 ? `Resumes at ${fmt(t)}` : '';
  splashPlay.disabled = false;
  splashPlay.textContent = startAt > 0 ? 'Resume' : 'Play';
  splashPlay.addEventListener('click', () => {
    splash.hidden = true;
    void play();
  });
  splashPlay.focus();
}

main().catch((e) => {
  console.error(e);
  const params = new URLSearchParams(location.search);
  if (params.get('project') === 'octagon' && recordedPlayer(Number(params.get('t')))) return;
  const error = String(e);
  if (DOWNLOAD.test(error)) loadFailed(failedUrls(error));
  else fail(`Could not load: ${String((e as Error)?.message ?? e)}`);
});
