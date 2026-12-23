// The transport of the studio's fullscreen overlay: seek bar, transport buttons, time, section/clip chip, live stats
// (title, resolution, fps, ms, speed), volume and mute, playback speed, resolution, fullscreen. The parts and their look
// are SoulWindow's (.daw-player-controls, timeSeek). The site player (app/site) has the same transport in its HTML.
//
// In fullscreen the controls float at the foot of the screen, hidden until hovered.
import { formatTime, TRANSPORT_ICONS as ICON } from 'soulwindow/runtime';
import { timeSeek } from 'soulwindow/vanilla';
import type { Volume } from './volume';

export interface SongSectionItem {
  name: string;
  start: number;
  end: number;
}

export interface FsControlsCallbacks {
  onTogglePlay: () => void;
  onSeek: (targetT: number) => void;
  onSeekStart: () => void;
  onPrevSection: () => void;
  onNextSection: () => void;
  onToggleLoop: () => void;
  onSpeedChange: (speed: number) => void;
  onScaleChange: (scale: number) => void;
  onToggleFullscreen: () => void;
}

export interface FsControlsUpdateState {
  time: number;
  duration: number;
  playing: boolean;
  loop?: boolean;
  sectionName?: string;
  fps?: number;
  renderMs?: number;
  speed?: number;
  projectId?: string;
}

export class NleFullscreenControls {
  readonly el: HTMLElement;
  private seek: ReturnType<typeof timeSeek>;
  private btnStart: HTMLButtonElement;
  private btnPrev: HTMLButtonElement;
  private btnPlay: HTMLButtonElement;
  private btnNext: HTMLButtonElement;
  private btnLoop: HTMLButtonElement;
  private timeNow: HTMLElement;
  private timeTotal: HTMLElement;
  private section: HTMLElement;
  private stat: HTMLElement;
  private btnMute: HTMLButtonElement;
  private vol: HTMLInputElement;
  private speedSelect: HTMLSelectElement;
  private resSelect: HTMLSelectElement;
  private btnFull: HTMLButtonElement;

  private sections: SongSectionItem[] = [];
  private duration = 0;
  private isPlaying = false;
  private shownPlaying: boolean | null = null;

  constructor(
    parent: HTMLElement,
    private cb: FsControlsCallbacks,
    private volume: Volume,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'daw-player-controls';
    this.el.id = 'fs-controls';
    this.el.innerHTML = `
      <div class="daw-transport">
        <div class="daw-transport-group">
          <button class="daw-tbtn" id="fs-btn-start" title="Go to start (Home)" aria-label="Go to start"></button>
          <button class="daw-tbtn" id="fs-btn-prev" title="Previous section (PageUp)" aria-label="Previous section"></button>
          <button class="daw-tbtn daw-tbtn-play" id="fs-btn-play" title="Play / pause (Space)" aria-label="Play"></button>
          <button class="daw-tbtn" id="fs-btn-next" title="Next section (PageDown)" aria-label="Next section"></button>
          <button class="daw-tbtn" id="fs-btn-loop" title="Loop active clip (L)" aria-label="Loop" aria-pressed="false"></button>
        </div>
        <div class="daw-player-time"><span id="fs-time-now">0:00</span> <span class="sw-muted">/</span> <span id="fs-time-total">0:00</span></div>
        <div class="daw-chip" id="fs-chip-section" title="Current section / clip"><span class="sw-muted">SECTION:</span> <strong id="fs-section">—</strong></div>
        <div class="daw-player-stat" id="fs-stat" title="Video, output size, frames per second, CPU time of one frame"></div>
        <div class="daw-transport-spacer"></div>
        <div class="daw-transport-group">
          <button class="daw-tbtn" id="fs-btn-mute" title="Mute (M)" aria-label="Mute"></button>
          <input class="daw-range daw-player-vol" id="fs-vol" type="range" min="0" max="1" step="0.05" value="1" aria-label="Volume" title="Volume (Up / Down)" />
        </div>
        <label class="daw-player-field" title="Playback speed ( < and > )">
          <span class="sw-muted">SPEED:</span>
          <select class="input-field ds-select" id="fs-speed" aria-label="Playback speed">
            <option value="0.25">0.25×</option>
            <option value="0.5">0.5×</option>
            <option value="1" selected>1.0×</option>
            <option value="2">2.0×</option>
          </select>
        </label>
        <label class="daw-player-field" title="Preview resolution">
          <span class="sw-muted">RES:</span>
          <select class="input-field ds-select" id="fs-res" aria-label="Preview resolution">
            <option value="0.5">0.5×</option>
            <option value="1" selected>1.0×</option>
          </select>
        </label>
        <div class="daw-transport-group">
          <button class="daw-tbtn" id="fs-btn-full" title="Exit fullscreen (Escape / F11)" aria-label="Exit fullscreen"></button>
        </div>
      </div>
    `;
    parent.appendChild(this.el);

    this.btnStart = this.el.querySelector('#fs-btn-start')!;
    this.btnPrev = this.el.querySelector('#fs-btn-prev')!;
    this.btnPlay = this.el.querySelector('#fs-btn-play')!;
    this.btnNext = this.el.querySelector('#fs-btn-next')!;
    this.btnLoop = this.el.querySelector('#fs-btn-loop')!;
    this.timeNow = this.el.querySelector('#fs-time-now')!;
    this.timeTotal = this.el.querySelector('#fs-time-total')!;
    this.section = this.el.querySelector('#fs-section')!;
    this.stat = this.el.querySelector('#fs-stat')!;
    this.btnMute = this.el.querySelector('#fs-btn-mute')!;
    this.vol = this.el.querySelector('#fs-vol')!;
    this.speedSelect = this.el.querySelector('#fs-speed')!;
    this.resSelect = this.el.querySelector('#fs-res')!;
    this.btnFull = this.el.querySelector('#fs-btn-full')!;

    // scrubbing pauses playback and resumes it after; the bar stays shown while the pointer drags
    let resume = false;
    this.seek = timeSeek({
      id: 'fs-seek',
      ariaLabel: 'Seek',
      onSeek: (t) => this.cb.onSeek(t),
      onScrubStart: () => {
        resume = this.isPlaying;
        if (resume) this.cb.onTogglePlay();
        this.el.classList.add('is-active');
      },
      onScrubEnd: () => {
        this.el.classList.remove('is-active');
        if (resume) this.cb.onTogglePlay();
      },
    });
    this.el.prepend(this.seek);

    this.initButtons();
    this.initVolume();
    this.initSelectors();
  }

  private initButtons() {
    this.btnStart.innerHTML = ICON.start;
    this.btnPrev.innerHTML = ICON.prev;
    this.btnPlay.innerHTML = ICON.play;
    this.btnNext.innerHTML = ICON.next;
    this.btnLoop.innerHTML = ICON.loop;
    this.btnFull.innerHTML = ICON.fsOff;

    // Prevent button click from stealing focus so Space/Arrow keys stay responsive
    for (const b of this.el.querySelectorAll('button')) {
      b.addEventListener('mousedown', (e) => e.preventDefault());
    }

    this.btnStart.addEventListener('click', () => this.cb.onSeekStart());
    this.btnPrev.addEventListener('click', () => this.cb.onPrevSection());
    this.btnPlay.addEventListener('click', () => this.cb.onTogglePlay());
    this.btnNext.addEventListener('click', () => this.cb.onNextSection());
    this.btnLoop.addEventListener('click', () => this.cb.onToggleLoop());
    this.btnFull.addEventListener('click', () => this.cb.onToggleFullscreen());
  }

  private initVolume() {
    this.vol.addEventListener('input', () => this.volume.set(parseFloat(this.vol.value)));
    this.btnMute.addEventListener('click', () => this.volume.toggleMute());
    this.volume.subscribe(() => {
      const off = this.volume.silent;
      this.vol.value = String(this.volume.level);
      this.btnMute.innerHTML = off ? ICON.mute : ICON.vol;
      this.btnMute.classList.toggle('daw-on', off);
      this.btnMute.setAttribute('aria-label', off ? 'Unmute' : 'Mute');
      this.btnMute.title = off ? 'Unmute (M)' : 'Mute (M)';
    });
  }

  private initSelectors() {
    this.speedSelect.addEventListener('change', () => {
      const sp = parseFloat(this.speedSelect.value) || 1.0;
      this.cb.onSpeedChange(sp);
    });

    this.resSelect.addEventListener('change', () => {
      const sc = parseFloat(this.resSelect.value) || 1.0;
      this.cb.onScaleChange(sc);
    });
  }

  setSections(sections: SongSectionItem[], duration: number) {
    this.sections = sections;
    this.duration = duration;
    this.seek.setSong(duration, sections);
    this.timeTotal.textContent = formatTime(duration);
  }

  update(s: FsControlsUpdateState) {
    this.isPlaying = s.playing;
    if (s.duration !== this.duration) this.setSections(this.sections, s.duration);
    this.seek.setTime(s.time);

    this.timeNow.textContent = formatTime(s.time);
    this.timeTotal.textContent = formatTime(s.duration);

    if (s.sectionName !== undefined) {
      this.section.textContent = s.sectionName || '—';
    }

    if (this.shownPlaying !== s.playing) {
      this.shownPlaying = s.playing;
      this.btnPlay.innerHTML = s.playing ? ICON.pause : ICON.play;
      this.btnPlay.classList.toggle('daw-on', s.playing);
      this.btnPlay.setAttribute('aria-label', s.playing ? 'Pause' : 'Play');
      this.btnPlay.title = s.playing ? 'Pause (Space)' : 'Play (Space)';
    }

    if (s.loop !== undefined) {
      this.btnLoop.classList.toggle('daw-on', s.loop);
      this.btnLoop.setAttribute('aria-pressed', String(s.loop));
    }

    const fps = `${(s.fps ?? 60).toFixed(0)} FPS`;
    const ms = `${(s.renderMs ?? 16.6).toFixed(1)} ms`;
    const sp = s.speed && Math.abs(s.speed - 1) > 0.01 ? ` · ${s.speed}×` : '';
    this.stat.textContent = `${s.projectId ?? 'pve'} · 1920×1080 · ${fps} · ${ms}${sp}`;
  }

  setSpeed(speed: number) {
    const opts = Array.from(this.speedSelect.options);
    const closest = opts.find((o) => Math.abs(parseFloat(o.value) - speed) < 0.01);
    if (closest) {
      this.speedSelect.value = closest.value;
    }
  }

  setScale(scale: number) {
    const opts = Array.from(this.resSelect.options);
    const closest = opts.find((o) => Math.abs(parseFloat(o.value) - scale) < 0.01);
    if (closest) {
      this.resSelect.value = closest.value;
    }
  }

  setLoop(isLoop: boolean) {
    this.btnLoop.classList.toggle('daw-on', isLoop);
    this.btnLoop.setAttribute('aria-pressed', String(isLoop));
  }

  setFullscreen(isFs: boolean) {
    this.btnFull.innerHTML = isFs ? ICON.fsOff : ICON.fsOn;
    this.btnFull.setAttribute('aria-label', isFs ? 'Exit fullscreen' : 'Fullscreen');
    this.btnFull.title = isFs ? 'Exit fullscreen (Escape / F11)' : 'Fullscreen (F11)';
  }
}
