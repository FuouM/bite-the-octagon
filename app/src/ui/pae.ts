// Follows the playhead of Probable Audio Editor: while `pae open` runs for the project, the studio shows the frame that the
// audio editor plays. The audio editor makes the sound, so the studio is silent. Formats: @pve/core/paelive.
import { paePosition, type PaeTransport } from '@pve/core/paelive';

const STORAGE = 'pve.studio.pae';

export class PaeFollow {
  private state: PaeTransport | null = null;
  private wanted: boolean;

  constructor(
    projectId: string,
    private button: HTMLButtonElement,
    /** The picture view (?view=picture): it has no playhead of its own. */
    private always = false,
  ) {
    this.wanted = always || localStorage.getItem(STORAGE) !== 'false';
    button.onclick = () => this.set(!this.wanted);
    // (a lost connection to the dev server: EventSource connects again by itself)
    const events = new EventSource(`/api/project/${encodeURIComponent(projectId)}/pae`);
    events.addEventListener('transport', (e) => {
      this.state = JSON.parse(e.data) as PaeTransport | null;
      this.show();
    });
    events.onerror = () => {
      this.state = null;
      this.show();
    };
    this.show();
  }

  /** The time to show now, or null when the studio runs on its own clock. */
  position(): { time: number; playing: boolean } | null {
    return this.state && this.wanted ? paePosition(this.state, Date.now()) : null;
  }

  /** The user moved or played the studio: it goes on with its own clock until the button is pressed again. */
  release() {
    if (this.state && this.wanted && !this.always) this.set(false);
  }

  private set(on: boolean) {
    this.wanted = on;
    try {
      localStorage.setItem(STORAGE, String(on));
    } catch {}
    this.show();
  }

  private show() {
    this.button.classList.toggle('sw-hidden', !this.state);
    this.button.classList.toggle('daw-on', this.wanted);
    this.button.setAttribute('aria-pressed', String(this.wanted));
  }
}
