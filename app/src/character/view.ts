// The picture of the character page: which cells a layout has, where they go on the 1920x1080 frame, and how a cell
// frames the character.
import type { RigFigure, RigIssue, RigProbe, RigValue } from '@pve/engine/rig';
import type { Place } from './frame';

export const W = 1920, H = 1080;

export type Layout = 'one' | 'turn' | 'faces' | 'poses';
export type Framing = 'body' | 'upper' | 'face';

/** One drawing of the character: the settings it puts over those of the page, or another pose. */
export interface Cell { label: string; set?: [string, RigValue][]; pose?: string }
export interface Box { x: number; y: number; w: number; h: number }

const TURNS: readonly [string, number][] = [['Front', 0], ['Three-quarter', 0.5], ['Side', 1], ['Back three-quarter', 1.5], ['Back', 2]];

/** The cells of a layout. A character without the setting that the layout varies gets one cell. */
export function cellsOf(layout: Layout, fig: Pick<RigFigure, 'params' | 'poses'>): Cell[] {
  if (layout === 'turn' && fig.params.yaw) return TURNS.map(([label, yaw]) => ({ label, set: [['yaw', yaw]] }));
  if (layout === 'poses') return Object.keys(fig.poses).map((pose) => ({ label: pose, pose }));
  const expr = fig.params.expr;
  if (layout === 'faces' && expr && 'choices' in expr) return expr.choices.map((v) => ({ label: v, set: [['expr', v]] }));
  return [{ label: '' }];
}

/** The part of the character's height that a framing shows, and the width of that part against its height. */
const SHOWN: Record<Framing, { tall: number; wide: number }> = {
  body: { tall: 1 / 0.86, wide: 0.5 }, upper: { tall: 0.62, wide: 0.9 }, face: { tall: 0.4, wide: 1 },
};

/** `n` equal boxes in `area`, in the grid that draws the character largest. */
export function grid(n: number, area: Box, framing: Framing): Box[] {
  const { wide } = SHOWN[framing];
  let cols = 1, best = 0;
  for (let k = 1; k <= n; k++) {
    const size = Math.min(area.h / Math.ceil(n / k), area.w / k / wide);
    if (size > best + 1e-6) [cols, best] = [k, size];
  }
  const w = area.w / cols, h = area.h / Math.ceil(n / cols);
  return Array.from({ length: n }, (_, i) => ({ x: area.x + (i % cols) * w, y: area.y + Math.floor(i / cols) * h, w, h }));
}

/** The areas of the versions that are shown at once: one character side by side, a sheet one over the other. */
export function versionAreas(n: number, cells: number): Box[] {
  return Array.from({ length: n }, (_, i) => (cells === 1
    ? { x: (i * W) / n, y: 0, w: W / n, h: H }
    : { x: 0, y: (i * H) / n, w: W, h: H / n }));
}

export interface Camera { zoom: number; x: number; y: number }

/** Where a character of `height` units stands in `box`. `head`: the middle of its head (units), for the close framings.
 *  The camera moves by parts of the box height and zooms about the middle of the box. */
export function placeIn(box: Box, framing: Framing, height: number, head: readonly number[] | undefined, cam: Camera): Place {
  const { tall, wide } = SHOWN[framing];
  const fit = Math.min(box.h / (tall * height), box.w / (wide * tall * height)), scale = fit * cam.zoom;
  const [hx, hy] = [head?.[0] ?? 0, head?.[1] ?? -0.88 * height];
  // the point of the character in the middle of the box
  const mid = framing === 'body' ? [0, -0.49 * height] : [hx, hy + (framing === 'upper' ? 0.17 : 0) * height];
  return { x: box.x + box.w / 2 + cam.x * box.h - mid[0]! * scale, y: box.y + box.h / 2 + cam.y * box.h - mid[1]! * scale, scale };
}

/** The limbs and joints of a pose over its drawing, a ring round each joint that a fault names. */
export function drawBones(c: CanvasRenderingContext2D, pr: RigProbe, faults: readonly RigIssue[], p: Place, col: { bone: string; fault: string }) {
  const at = (n: string): [number, number] | null => {
    const j = pr.joints[n];
    return j ? [p.x + j[0] * p.scale, p.y + j[1] * p.scale] : null;
  };
  c.save();
  c.lineWidth = 3;
  c.strokeStyle = c.fillStyle = col.bone;
  for (const l of pr.limbs ?? []) {
    c.beginPath();
    for (const q of [at(l.root), at(l.mid), at(l.end)]) if (q) c.lineTo(...q);
    c.stroke();
  }
  for (const n of Object.keys(pr.joints)) {
    c.beginPath();
    c.arc(...at(n)!, 5, 0, 2 * Math.PI);
    c.fill();
  }
  c.strokeStyle = col.fault;
  c.lineWidth = 4;
  for (const f of faults) {
    // `where` starts with a joint or a limb: a limb shows at its end
    const name = f.where.split(/[ .]/)[0]!, q = at(name) ?? at(pr.limbs?.find((l) => l.name === name)?.end ?? '');
    if (!q) continue;
    c.beginPath();
    c.arc(...q, 20, 0, 2 * Math.PI);
    c.stroke();
  }
  c.restore();
}
