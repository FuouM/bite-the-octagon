// The settings panel of the character page: one row for each setting that the rig of the character lists.
import type { RigParam, RigValue } from '@pve/engine/rig';

export interface SettingsPanel {
  /** Builds the rows for these settings (only when they differ from the rows there). */
  build(params: Record<string, RigParam>): void;
  /** Shows the values of the pose with the changed settings `set` over it. */
  show(pose: unknown, set: Readonly<Record<string, RigValue>>): void;
}

/** The value of setting `key` in a pose: a field, or an axis of a vector field (`look.x`). */
export function poseValue(pose: unknown, key: string): RigValue | undefined {
  const [name, axis] = key.split('.');
  let v = (pose as Record<string, unknown> | null)?.[name!];
  if (axis !== undefined) v = Array.isArray(v) ? v['xyz'.indexOf(axis)] : undefined;
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  return typeof v === 'number' || typeof v === 'string' ? v : undefined;
}

interface Row { el: HTMLElement; show(v: RigValue | undefined, changed: boolean): void }

export function settingsPanel(host: HTMLElement, filter: HTMLInputElement, onChange: (key: string, v: RigValue | undefined) => void): SettingsPanel {
  let rows = new Map<string, Row>(), built = '';

  const row = (key: string, r: RigParam): Row => {
    const el = document.createElement('div');
    el.className = 'ch-row';
    el.title = r.doc;
    const id = `set-${key}`, label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = key;
    const undo = document.createElement('button');
    undo.className = 'win-button ds-btn-icon-sm';
    undo.textContent = '×';
    undo.title = `Back to the ${key} of the pose`;
    undo.setAttribute('aria-label', undo.title);
    undo.addEventListener('click', () => onChange(key, undefined));
    const value = document.createElement('output');
    let input: HTMLInputElement | HTMLSelectElement;
    if ('choices' in r) {
      const s = (input = document.createElement('select'));
      s.append(new Option('(pose)', ''), ...r.choices.map((v) => new Option(v, v)));
      s.addEventListener('change', () => onChange(key, s.value || undefined));
    } else {
      const s = (input = document.createElement('input'));
      s.type = 'range';
      s.className = 'daw-range';
      s.min = String(r.min);
      s.max = String(r.max);
      s.step = r.max - r.min > 20 ? '1' : '0.01';
      s.addEventListener('input', () => onChange(key, s.valueAsNumber));
    }
    input.id = id;
    el.append(label, input, value, undo);
    return {
      el,
      show(v, changed) {
        el.classList.toggle('changed', changed);
        undo.disabled = !changed;
        if ('choices' in r) {
          input.value = changed ? String(v) : '';
          (input as HTMLSelectElement).options[0]!.text = v === undefined || changed ? '(pose)' : `${v} (pose)`;
        } else {
          const n = typeof v === 'number' ? v : Math.min(r.max, Math.max(r.min, 0));
          input.value = String(n);
          value.textContent = typeof v === 'number' ? String(Math.round(v * 100) / 100) : '';
        }
      },
    };
  };

  const applyFilter = () => {
    const q = filter.value.trim().toLowerCase();
    for (const [key, r] of rows) r.el.hidden = !`${key} ${r.el.title}`.toLowerCase().includes(q);
  };
  filter.addEventListener('input', applyFilter);

  return {
    build(params) {
      const sig = JSON.stringify(params);
      if (sig === built) return;
      built = sig;
      rows = new Map(Object.entries(params).map(([k, r]) => [k, row(k, r)]));
      host.replaceChildren(...[...rows.values()].map((r) => r.el));
      applyFilter();
    },
    show(pose, set) {
      for (const [k, r] of rows) r.show(k in set ? set[k] : poseValue(pose, k), k in set);
    },
  };
}
