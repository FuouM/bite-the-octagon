// Type on the stage: set any text with HarfBuzz. A plate draws the set glyphs.
// Positions are logical px, y down, baseline at y. Each set glyph knows the part (such as a written Japanese glyph of
// the lyric map) it belongs to, so a plate times every glyph from its own syllables.
import type { HbFont } from '@pve/engine/hbtext';

export interface SetGlyph {
  gid: number;
  /** Pen position of the glyph (logical px, baseline). */
  x: number;
  y: number;
  /** Advance in px. */
  adv: number;
  /** Index of the written unit (or of the char run) the glyph belongs to; -1 when none. */
  unit: number;
  /** Index of the glyph in the run. */
  k: number;
}

export interface SetRun {
  gs: SetGlyph[];
  width: number;
  size: number;
  font: HbFont;
  vars?: Record<string, number>;
}

/**
 * Shape `text` at `size` px per em with its pen at (x, y). `parts` splits the text into runs (the written units of a
 * lyric line): each glyph gets the index of the part its cluster falls in. `tracking` adds px after each glyph.
 */
export function setText(
  font: HbFont,
  text: string,
  size: number,
  x: number,
  y: number,
  o: { vars?: Record<string, number>; tracking?: number; parts?: string[]; features?: string } = {},
): SetRun {
  const sh = font.shape(text, { vars: o.vars, features: o.features });
  const s = size / font.upem;
  const tr = o.tracking ?? 0;
  // part start offsets in UTF-16 units
  const starts: number[] = [];
  if (o.parts) {
    let acc = 0;
    for (const p of o.parts) {
      starts.push(acc);
      acc += p.length;
    }
  }
  const partOf = (cl: number) => {
    if (!o.parts) return -1;
    let u = -1;
    for (let i = 0; i < starts.length; i++) if (cl >= starts[i]!) u = i;
    return u;
  };
  const gs: SetGlyph[] = sh.glyphs.map((g, k) => ({
    gid: g.gid,
    x: x + g.x * s + k * tr,
    y: y - g.y * s,
    adv: g.ax * s + tr,
    unit: partOf(g.cluster),
    k,
  }));
  return { gs, width: sh.advance * s + tr * Math.max(0, sh.glyphs.length - 1), size, font, vars: o.vars };
}
