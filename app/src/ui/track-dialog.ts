// app/src/ui/track-dialog.ts
// The Track dialog of the Library pane: bake a footage asset into a motion track (`pve track`). It shows the frame at
// the start of the range with the people that the detector finds there (GET .../assets/people), numbered left to right
// as `--person` counts them: a click on a box picks that person. The fields are the options of the bake. Track puts
// the job in the line of the asset jobs (POST .../assets/jobs/track); its progress shows in the pane's status line.
import type { Asset } from '@pve/core/library';
import { apiUrl } from './api';

/** The answer of the people route (packages/cli/src/track.ts TrackPeople). */
interface People {
  t: number;
  size: [number, number];
  boxes: [number, number, number, number, number][];
  png: string;
  choices: { body: { id: string; use: string }[]; face: { id: string; use: string }[]; rigs: string[]; defaults: { body: string; face: string } };
}

/** The data of a track job (app/scripts/api-assetjobs.ts AssetJobData). */
export interface TrackJob {
  id: string;
  name: string;
  from: number;
  to?: number;
  person: 'largest' | number;
  offset: number;
  body: string;
  face: string;
  rigs: string[];
}

type Modal = <T>(title: string, body: HTMLElement, buttons: { text: string; value: T; primary?: boolean }[], focus?: HTMLElement) => Promise<T | undefined>;

/** A track name: lower-case letters, digits and single dashes (the asset id of the header). */
const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** A labelled field of the dialog. */
function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  const box = h('label', 'nle-lib-modal-field');
  box.append(h('span', '', label), control);
  if (hint) box.append(h('span', 'nle-trk-hint', hint));
  return box;
}

function numberInput(value: string, placeholder = ''): HTMLInputElement {
  const i = h('input', 'input-field');
  i.type = 'number';
  i.min = '0';
  i.step = '0.01';
  i.value = value;
  i.placeholder = placeholder;
  return i;
}

/**
 * Opens the dialog for footage asset `a`. `taken`: the asset ids of the library (the default name is free). Resolves
 * with the job to start, or undefined (canceled).
 */
export async function trackDialog(projectId: string, a: Asset, taken: ReadonlySet<string>, modal: Modal): Promise<TrackJob | undefined> {
  const body = h('div', 'nle-trk');
  let name0 = `${a.id}-track`;
  for (let k = 2; taken.has(name0); k++) name0 = `${a.id}-track-${k}`;
  const name = h('input', 'input-field');
  name.value = name0;
  name.spellcheck = false;
  const dur = a.media?.duration;
  const from = numberInput('0'), to = numberInput('', dur ? `${dur.toFixed(2)} (the end)` : 'the end'), offset = numberInput('0');
  const bodySel = h('select', 'input-field ds-select'), faceSel = h('select', 'input-field ds-select');
  const rigsBox = h('div', 'nle-trk-rigs');
  // the frame and its people
  const stage = h('div', 'nle-trk-stage');
  const img = h('img', 'nle-trk-frame');
  img.alt = 'The footage frame at the start of the range';
  const boxes = h('div', 'nle-trk-boxes');
  stage.append(img, boxes);
  const who = h('div', 'nle-trk-who');
  const largest = h('button', 'win-button ds-btn-xs', 'Largest');
  largest.type = 'button';
  const whoText = h('span', 'nle-trk-hint');
  who.append(largest, whoText);
  let person: 'largest' | number = 'largest';
  let people: People | undefined;
  const pick = (p: 'largest' | number) => {
    person = p;
    largest.classList.toggle('nle-trk-largest--on', p === 'largest');
    largest.setAttribute('aria-pressed', String(p === 'largest'));
    for (const b of boxes.querySelectorAll<HTMLButtonElement>('button')) b.classList.toggle('nle-trk-box--on', Number(b.dataset.n) === p);
    whoText.textContent = p === 'largest' ? 'The largest person of the first frame with people.' : `Person ${p} from the left.`;
  };
  largest.addEventListener('click', () => pick('largest'));

  const load = async () => {
    whoText.textContent = 'Finding the people of the frame...';
    boxes.replaceChildren();
    try {
      const res = await fetch(apiUrl(projectId, `assets/people?asset=${encodeURIComponent(a.id)}&at=${Number(from.value) || 0}`));
      const got = (await res.json()) as People & { error?: string };
      if (!res.ok || got.error) throw new Error(got.error ?? `HTTP ${res.status}`);
      const first = !people;
      people = got;
      img.src = `data:image/png;base64,${got.png}`;
      const [W, H] = got.size;
      got.boxes.forEach((b, i) => {
        const el = h('button', 'nle-trk-box', String(i + 1));
        el.type = 'button';
        el.dataset.n = String(i + 1);
        el.title = `Person ${i + 1} (score ${b[4].toFixed(2)})`;
        Object.assign(el.style, { left: `${(b[0] / W) * 100}%`, top: `${(b[1] / H) * 100}%`, width: `${((b[2] - b[0]) / W) * 100}%`, height: `${((b[3] - b[1]) / H) * 100}%` });
        el.addEventListener('click', () => pick(i + 1));
        boxes.append(el);
      });
      if (first) {
        fillChoices(got.choices);
        valid();
      }
      pick(typeof person === 'number' && person > got.boxes.length ? 'largest' : person);
      if (!got.boxes.length) whoText.textContent = `No people at ${got.t.toFixed(2)} s: the bake starts at the first frame with people.`;
    } catch (e) {
      whoText.textContent = `People: ${(e as Error).message}`;
    }
  };
  const fillChoices = (c: People['choices']) => {
    for (const [sel, list, def] of [[bodySel, c.body, c.defaults.body], [faceSel, c.face, c.defaults.face]] as const) {
      sel.replaceChildren(...list.map((m) => {
        const o = h('option', '', m.use === 'commercial-ok' ? m.id : `${m.id} (${m.use})`);
        o.value = m.id;
        o.selected = m.id === def;
        return o;
      }));
    }
    rigsBox.replaceChildren(...c.rigs.map((r) => {
      const l = h('label', 'nle-trk-rig');
      const cb = h('input');
      cb.type = 'checkbox';
      cb.value = r;
      cb.checked = true;
      l.append(cb, document.createTextNode(` ${r}`));
      return l;
    }));
  };
  from.addEventListener('change', () => void load());

  const row = (...els: HTMLElement[]) => {
    const r = h('div', 'nle-trk-row');
    r.append(...els);
    return r;
  };
  body.append(
    stage, who,
    field('Name', name, 'The asset id of the track header: lower-case letters, digits, dashes.'),
    row(field('From (footage s)', from), field('To (footage s)', to), field('Offset (song s)', offset)),
    row(field('3D body', bodySel), field('Face', faceSel)),
    field('Rigs', rigsBox),
  );
  const done = modal(`Track ${a.name ?? a.id}`, body, [{ text: 'Cancel', value: false }, { text: 'Track', value: true, primary: true }], name);
  body.closest('.ds-modal-window')?.classList.add('nle-trk-modal');
  const go = body.closest('.ds-modal-window')?.querySelector<HTMLButtonElement>('.ds-modal-footer .primary');
  const valid = () => {
    const ok = NAME_RE.test(name.value.trim()) && (to.value === '' || Number(to.value) > (Number(from.value) || 0))
      && bodySel.value !== '' && rigsBox.querySelector('input:checked') !== null;
    if (go) go.disabled = !ok;
  };
  body.addEventListener('input', valid);
  body.addEventListener('change', valid);
  valid();
  void load();
  if ((await done) !== true) return undefined;
  return {
    id: a.id, name: name.value.trim(), from: Number(from.value) || 0, ...(to.value !== '' ? { to: Number(to.value) } : {}), person,
    offset: Number(offset.value) || 0, body: bodySel.value, face: faceSel.value,
    rigs: [...rigsBox.querySelectorAll<HTMLInputElement>('input:checked')].map((c) => c.value),
  };
}
