// The real-time player of the static site: the engine draws each frame in the visitor's browser, the
// audio clock (Web Audio) sets the song time. Controls: play/pause, seek bar with section ticks, section
// jumps, volume, loop, speed, video, subtitles (language, word highlight), the options of the project
// (projects/<id>/video/player.ts), effects (Full, Light, Auto), resolution (Auto, 0.5x, 1x, 2x), fullscreen, the Theme menu and keyboard shortcuts. The look
// is SoulWindow (./player.css); so are the transport and its seek bar (.daw-player, timeSeek).
// Resolution is the engine's output SCALE, which it reads once from the page URL: a change reloads the page
// at the same song time. Auto (no scale in the URL) is 1x, and lowers and raises the quality while the song plays
// (../src/ui/auto-quality.ts), with no reload. A video is a project: the palette is baked into the engine modules, so a change of video
// loads the page again with ?project=.
import { Assets, type AssetUrl } from '@pve/engine/assets';
import { Engine, type AdaptiveSampling } from '@pve/engine/engine';
import type { PlayerOption, SubtitleStyle } from '@pve/engine/options';
import { PW, PH, SCALE, allowLightEffects, setLightEffects } from '@pve/engine/gl';
import { DATA, fetchInputs, projectId, siteProjects, type SiteProject } from '../src/inputs';
import { loadProject, project } from '../src/project';
import { lineAt, type SubLine, type SubTrack, type Subtitles } from '../src/subtitles';
import { Loader } from '../src/ui/loader';
import { StudioAudioEngine } from '../src/ui/audio';
import { AutoQuality, qualitySteps, type QualityStep } from '../src/ui/auto-quality';
import { appleAudio, appleTouch } from '../src/ui/apple-audio';
import { AutoEffects } from '../src/ui/auto-effects';
import { themeMenu } from '../src/ui/soulwindow';
import { attachPlayer, formatTime as fmt, TRANSPORT_ICONS as ICON } from 'soulwindow/runtime';
import { timeSeek } from 'soulwindow/vanilla';
import { DOWNLOAD, failedUrls } from './failure';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const frame = $('frame');
const canvas = $<HTMLCanvasElement>('c');
const splash = $('splash');
const splashPlay = $<HTMLButtonElement>('splash-play');
const splashStatus = $('splash-status');

/** Output scales the player offers: the engine renders 1920x1080 times the scale. */
const RESOLUTIONS = [0.5, 1, 2] as const;
/** The page URL names no scale: the player picks the quality itself. */
const AUTO = !new URLSearchParams(location.search).has('scale');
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
  if (!AUTO) u.searchParams.set('scale', String(SCALE));
  return u.toString();
}

// the PVE PLAYER mark leads to the page that lists the videos, at the same output scale
{
  const u = new URL(location.href);
  u.search = AUTO ? '' : `?scale=${SCALE}`;
  $<HTMLAnchorElement>('home').href = u.toString();
}

// the Theme menu sits before the Fullscreen item at the right of the menu bar
{
  $('menu-right').prepend(themeMenu());
}

// the seek bar is in place from the first moment (inert until the song is known); main() connects it
let scrub: { seek: (t: number) => void; start: () => void; end: () => void } | null = null;
const seek = timeSeek({ id: 'seek', ariaLabel: 'Seek', onSeek: (t) => scrub?.seek(t), onScrubStart: () => scrub?.start(), onScrubEnd: () => scrub?.end() });
$('controls').prepend(seek);

// the loading screen is up from the first moment; main() fills it
let loader: Loader | null = null;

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

/** The cards of the videos in the start dialog, and under the player on a phone (only with more than one). */
function showVideos(videos: SiteProject[], current: string, always = false) {
  $('videos').hidden = !always && videos.length < 2;
  $('more').hidden = !current || videos.length < 2;
  $('videos').innerHTML = $('more-videos').innerHTML = videos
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
  // the heavy effects: as the film has them, in their light form, or light only while the computer is too slow (Auto). Full makes
  // no light form, so a change of the setting loads the page again; Auto then changes the form with no reload
  const savedEffects = store.get('effects');
  const effectsMode = savedEffects === 'light' || savedEffects === 'auto' ? savedEffects : 'full';
  if (effectsMode !== 'full') allowLightEffects();
  if (effectsMode === 'light') setLightEffects(true);
  const autoEffects = effectsMode === 'auto' ? new AutoEffects() : null;
  let engine: Engine;
  try {
    engine = new Engine(canvas, loadProject, { readable: false, liveResolution: AUTO });
  } catch (e) {
    console.error(e);
    return fail('This browser cannot start WebGL2. Try a recent Chrome, Edge, Firefox or Safari.');
  }
  let ended: () => void = () => {};
  // (Bite the Octagon edition) an iPhone or an iPad plays the song with its audio element: see apple-audio.ts
  const audio = appleTouch()
    ? appleAudio(inputs.mix, undefined, () => ended(), (f) => loader?.audio(f), () => {
        splashStatus.textContent = 'The sound stopped. Tap Play to start it again.';
        splash.hidden = false;
      })
    : new StudioAudioEngine(inputs.mix, undefined, () => ended(), (f) => loader?.audio(f));
  void audio.ready.then(() => loader?.audio(1, true));

  // the options of the project (a remembered choice takes effect before the first scene loads) and the look of its subtitles
  const playerModules = import.meta.glob<{ options: PlayerOption[]; subtitles?: SubtitleStyle; motionBlur?: boolean; autoResolution?: boolean }>('../../projects/*/video/player.ts');
  const playerModule = playerModules[`../../projects/${id}/video/player.ts`];
  const playerMod = playerModule ? await playerModule() : null;
  const options = playerMod ? playerMod.options : [];
  const subStyle = playerMod?.subtitles;
  const assets = new Assets(`${DATA}${id}/assets/`, (await fetchInputs()).library);
  const asset: AssetUrl = (a, file) => assets.url(a, file);
  const chosen = new Map<string, string>();
  for (const o of options) {
    const saved = store.get(`${id}.${o.id}`);
    const v = o.values.some((x) => x.id === saved) ? saved! : o.default;
    chosen.set(o.id, v);
    if (v !== o.default) await o.apply(v, asset);
  }

  await Promise.all([engine.init(undefined, (p) => loader?.engine(p)), audio.ready]);
  if (engine.errors.length) console.error(engine.errors.join('\n\n'));
  if (audio.loadError) console.error(audio.loadError);
  const failed = engine.errors.filter((e) => DOWNLOAD.test(e));
  if (audio.loadError && DOWNLOAD.test(String(audio.loadError))) failed.push(new URL(inputs.mix, location.href).href);
  if (failed.length) return loadFailed(failed.flatMap((e) => failedUrls(e)));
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
  const play = async () => {
    if (audio.playing) return;
    applyLoop();
    if (t >= duration - 0.05) seekTo(0);
    await audio.play();
  };
  const toggle = () => (audio.playing ? audio.pause() : void play());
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
    resetQuality();
  };
  speedSel.addEventListener('change', () => {
    audio.setPlaybackRate(Number(speedSel.value));
    resetQuality();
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
    resetQuality();
    autoEffects?.reset();
    dirty = true;
    blurSel.blur();
  });

  // the automatic quality (RES: Auto). A project whose player.ts sets `autoResolution` false keeps all its pixels (pixel art).
  const filmSteps = () => qualitySteps(blur?.min ?? 1, playerMod?.autoResolution !== false);
  const quality = AUTO ? new AutoQuality(filmSteps(), project.fps) : null;
  let step: QualityStep = filmSteps()[0]!;
  const setStep = (s: QualityStep) => {
    if (s.resolution !== step.resolution) engine.setResolution(s.resolution);
    step = s;
  };
  function resetQuality() {
    quality?.reset(filmSteps(), project.fps * audio.playbackRate);
  }
  /** The clip on the screen at `x` (the last one that started). */
  const clipAt = (x: number) => {
    let c = engine.timeline[0];
    for (const e of engine.timeline) if (!e.over && e.start <= x && x < e.end && (!c || e.start >= c.start || x >= c.end)) c = e;
    return c?.id ?? '';
  };
  document.addEventListener('visibilitychange', () => quality?.pause());

  // video: another project loads the page again
  const videoSel = $<HTMLSelectElement>('video');
  $('field-video').hidden = videos.length < 2;
  videoSel.innerHTML = videos.map((v) => `<option value="${esc(v.id)}"${v.id === id ? ' selected' : ''}>${esc(v.title)}</option>`).join('');
  videoSel.addEventListener('change', () => location.assign(videoUrl(videoSel.value)));

  // the options of the project
  const optionsEl = $('options');
  const optionSelects = new Map<string, HTMLSelectElement>();
  optionsEl.innerHTML = options
    .map((o) => `<label class="daw-player-field"><span class="sw-muted">${esc(o.label)}:</span><select class="input-field ds-select" data-option="${esc(o.id)}" aria-label="${esc(o.label)}">${o.values.map((v) => `<option value="${esc(v.id)}"${v.id === chosen.get(o.id) ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>`)
    .join('');
  for (const sel of optionsEl.querySelectorAll<HTMLSelectElement>('select')) {
    const o = options.find((x) => x.id === sel.dataset.option)!;
    optionSelects.set(o.id, sel);
    sel.addEventListener('change', async () => {
      // the scenes that took the old choice load again; each draws until its new self is ready
      sel.disabled = true;
      sel.blur();
      try {
        const scenes = new Set(await o.apply(sel.value, asset));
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

  // a click or a tap on the picture, fullscreen (it takes the frame: picture and transport) and the settings sheet of a phone
  const player = attachPlayer(frame, { fullButton: btnFull, onToggle: () => { if (splash.hidden) toggle(); } });
  $('menu-fullscreen').addEventListener('click', player.toggleFull);

  // resolution: the page reloads at the same song time
  const res = $<HTMLSelectElement>('res');
  res.innerHTML = `<option value="auto"${AUTO ? ' selected' : ''}>Auto</option>` + RESOLUTIONS.map((s) => `<option value="${s}"${!AUTO && s === SCALE ? ' selected' : ''}>${s}\u00d7  ${1920 * s}\u00d7${1080 * s}</option>`).join('');
  const reloadAt = (scale: string) => {
    const u = new URL(location.href);
    u.searchParams.set('project', id);
    if (scale === 'auto') u.searchParams.delete('scale');
    else u.searchParams.set('scale', scale);
    u.searchParams.set('t', t.toFixed(2));
    if (u.href === location.href) location.reload();
    else location.assign(u);
  };
  res.addEventListener('change', () => reloadAt(res.value));

  // effects: remembered, and the page reloads at the same song time
  const effects = $<HTMLSelectElement>('effects');
  effects.value = effectsMode;
  effects.addEventListener('change', () => {
    store.set('effects', effects.value);
    reloadAt(AUTO ? 'auto' : String(SCALE));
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
      void new FontFace(f.family, `url(${assets.url(f.asset)})`).load().then((face) => document.fonts.add(face), (e: unknown) => console.error(e));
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
      $('field-lang').hidden = tracks.length < 2;
      subGroup.hidden = false;
      applySub();
    })
    .catch(() => {});
  /** The line at `now`, each token marked as to come, sung now or sung. Builds the line's markup only when the line changes. */
  const drawSubs = (now: number) => {
    const line = subOn && subTrack ? lineAt(subTrack, now, tracks) : null;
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
    else if (k === 'f') player.toggleFull();
    else if (k === 'l') btnLoop.click();
    else if (k === 'c') btnSub.click();
    else if (k === '<') stepSpeed(-1);
    else if (k === '>') stepSpeed(1);
    else if (k >= '0' && k <= '9') seekTo((Number(k) / 10) * duration);
    else return;
    e.preventDefault();
  });

  // ---------------------------------------------------------------- draw loop
  document.addEventListener('visibilitychange', () => autoEffects?.pause());
  const timeNow = $('time-now'), sectionEl = $('section'), monFps = $('mon-fps'), monMs = $('mon-ms'), stat = $('stat');
  // a new text makes the browser lay out the bar again, also when it is the same
  const setText = (el: HTMLElement, s: string) => { if (el.textContent !== s) el.textContent = s; };
  /** When the next clip may warm (page time; 0: all are warm). */
  let coldAt = 1;
  let lastDrawn = -1, lastFilmFrame = -1, drawnAt = 0, shownPlaying: boolean | null = null, renderMs = 0, frameMs = 16.7, lastFrame = performance.now(), lastStats = 0;
  const tick = (now: number) => {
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
    const live = quality !== null && audio.playing && !dirty;
    if (!live) quality?.pause();
    // a pause gets the best picture, once the playhead rests (a drag of the seek bar stays quick)
    if (!audio.playing && step.resolution < 1 && now - drawnAt > 300) {
      setStep(filmSteps()[0]!);
      dirty = true;
    }
    // a lower step draws the frames of the film only, each at its own time, as the render of the video does
    const filmFrame = Math.floor(t * project.fps + 1e-6);
    const wait = live && step.film && filmFrame === lastFilmFrame;
    const want = live && step.film ? filmFrame / project.fps : t;
    if (!audio.playing || dirty) autoEffects?.pause();
    // (the frame to draw can be a little behind the song when the visitor's computer or network is slow)
    const smear = step.samples > 1 || !live ? blur : null;
    const at = wait || !(audio.playing || dirty || t !== lastDrawn) ? null : smear ? engine.liveTime(want, frameDt, smear, 0.5) : engine.liveTime(want);
    if (at !== null) {
      if (live) setStep(quality.frame(now, clipAt(at)));
      lastFilmFrame = filmFrame;
      drawnAt = now;
      if (autoEffects) setLightEffects(audio.playing && !dirty ? autoEffects.frame(now, clipAt(at)) : autoEffects.light);
      const t0 = performance.now();
      if (smear) engine.render(at, frameDt, true, smear, 0.5);
      else engine.render(at, 1 / 60);
      renderMs = renderMs * 0.9 + (performance.now() - t0) * 0.1;
      lastDrawn = at;
      dirty = false;
      coldAt = now + 300;
    } else if (coldAt && !audio.playing && now > coldAt && !document.hidden) {
      // nothing to draw (the visitor has not pressed Play yet, or paused): the next clip gets its first frame ready
      coldAt = engine.warmNext(t) ? now + 1 : 0;
    }
    frameMs = frameMs * 0.95 + (now - lastFrame) * 0.05;
    lastFrame = now;

    if (shownPlaying !== audio.playing) {
      shownPlaying = audio.playing;
      player.setPlaying(shownPlaying);
      btnPlay.innerHTML = shownPlaying ? ICON.pause : ICON.play;
      btnPlay.classList.toggle('daw-on', shownPlaying);
      btnPlay.setAttribute('aria-label', shownPlaying ? 'Pause' : 'Play');
    }
    setText(timeNow, fmt(t));
    seek.setTime(t);
    setText(sectionEl, sections[sectionAt(t)]?.name ?? '\u2014');
    drawSubs(t);
    if (now - lastStats > 500) {
      lastStats = now;
      const fps = `${(1000 / frameMs).toFixed(0)} FPS`, ms = `${renderMs.toFixed(1)} ms${autoEffects?.light ? ' \u00b7 light effects' : ''}`;
      monFps.textContent = fps;
      monMs.textContent = ms;
      // the group box title is not on the screen in fullscreen: the bar carries the same numbers
      stat.textContent = `${project.title} \u00b7 ${Math.round(PW * step.resolution)}\u00d7${Math.round(PH * step.resolution)}${AUTO ? ' (auto)' : ''} \u00b7 ${fps} \u00b7 ${ms}${audio.playbackRate !== 1 ? ` \u00b7 ${audio.playbackRate}\u00d7` : ''}`;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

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
    frame.classList.remove('starting');
    void play();
  });
  splashPlay.focus();
}

main().catch((e) => {
  console.error(e);
  const error = String(e);
  if (DOWNLOAD.test(error)) loadFailed(failedUrls(error));
  else fail(`Could not load: ${String((e as Error)?.message ?? e)}`);
});
