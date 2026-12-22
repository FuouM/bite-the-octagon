// Shared layout and motion of the hb-gpu test boards (hbtest-board.ts, hbtest-glyphs-board.ts, hbtest-canvas-board.ts):
// ~1500 lyric glyphs in rows, each with its own rotation, scale and wght step. Both renderers place
// the same glyphs at the same spots, so their costs compare.
import type { Lyrics } from '@pve/engine/lyrics';
import type { HbFont } from '@pve/engine/hbtext';

export const SANS_ID = 'noto-sans-jp-wght';
export const GLYPHS = 1500;
export const SIZE = 28;
const LINE_H = 40, X0 = 40, X1 = 1880, Y0 = 64;

export interface Placed {
  gid: number;
  /** The characters of the glyph's cluster (for Canvas2D). */
  ch: string;
  /** Baseline origin (logical px) and advance (px) at wght 400. */
  x: number; y: number; adv: number;
}

/** The written Japanese lines, then the English lines (the lyric map), as many rounds as fill `n` glyphs. */
export function layout(font: HbFont, lyrics: Lyrics, n = GLYPHS): Placed[] {
  const src: string[] = [];
  for (const l of lyrics.lines) if (l.written) src.push(l.written.jp);
  for (const l of lyrics.lines) if (l.written) src.push(l.written.en);
  if (!src.length) throw new Error('hbtest: the song needs user_input/lyrics.map.json');
  const s = SIZE / font.upem;
  const out: Placed[] = [];
  let x = X0, y = Y0;
  for (let k = 0; out.length < n; k++) {
    const text = src[k % src.length]!.trim();
    const { glyphs } = font.shape(text, { vars: { wght: 400 } });
    let pen = 0;
    glyphs.forEach((g, j) => {
      const off = g.x - pen;
      pen += g.ax;
      if (out.length >= n) return;
      const end = j + 1 < glyphs.length ? glyphs[j + 1]!.cluster : text.length;
      const ch = text.slice(g.cluster, end);
      const adv = g.ax * s;
      if (x + adv > X1) { x = X0; y += LINE_H; }
      if (ch.trim()) out.push({ gid: g.gid, ch, x: x + off * s, y: y - g.y * s, adv });
      x += adv;
    });
    x += SIZE; // an em between lines
  }
  return out;
}

export interface Pose { x: number; y: number; rot: number; size: number; wght: number }

/** Glyph i at test time T (0..1): rotation and scale about the glyph centre, wght in steps of 100. */
export function pose(p: Placed, i: number, T: number): Pose {
  const rot = 0.35 * Math.sin(2 * Math.PI * (0.6 * T + 0.031 * i));
  const k = 1 + 0.4 * Math.sin(2 * Math.PI * (1.1 * T + 0.047 * i));
  const ph = 1.5 * T + 0.0123 * i;
  const wght = 100 + 100 * Math.floor(9 * (ph - Math.floor(ph)));
  // centre of the em box on the baseline line, origin moved so the glyph turns about it
  const cx = p.x + p.adv / 2, cy = p.y - 0.38 * SIZE;
  const ox = -p.adv / 2 * k, oy = 0.38 * SIZE * k;
  const c = Math.cos(rot), s = Math.sin(rot);
  return { x: cx + c * ox - s * oy, y: cy + s * ox + c * oy, rot, size: SIZE * k, wght };
}
