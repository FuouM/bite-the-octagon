// 2D global illumination: `Radiance` lights a flat picture with its own bright shapes. Shapes send out coloured light,
// solid shapes stop it, and the shadows are soft where the lamp is wide. The method is a sweep, after "Radiance Sweeping"
// by Jason McGhee (https://jason.today/radiance-sweeping-post): light crosses the picture column by column, and each
// column reads what left the column before it, so no pixel marches a ray through the whole picture.
//
// WebGL2 has no compute shader, and one draw for each column is slow. Here a draw moves the light BLOCK columns on: it
// marches the few cells inside the block and reads the light that entered the block. The blocks stay in two textures
// (even and odd, because a draw cannot read its own target), so one last draw lights every pixel. Fewer reads between
// rows also blur the light less: see `docs/ENGINE.md` for the measured error against a brute-force march.
//
// The result is a pure function of the inputs: no frame before it, no noise.
import * as THREE from 'three';
import { FSPass, H, W, makeRT } from './gl';

/** The default number of directions in each of the eight 45 degree fans. */
export const RADIANCE_DIRS = 16;
/** The default number of columns that one draw moves the light on. */
export const RADIANCE_BLOCK = 8;

export interface RadianceOpts {
  /** Logical px of a side of one light cell (default 4: a grid of 480x270). 2 gives sharper shadows for about 4 times the work. */
  cell?: number;
  /** Directions in each 45 degree fan (default 16, so 128 in all). More directions remove the last rays round a small lamp. */
  dirs?: number;
  /** Columns that one draw moves the light on (default 8). */
  block?: number;
  /** How much light leaks to the next direction for each column (default 0.03). It hides the rays of a small lamp. 0 is off. */
  spread?: number;
}

export interface RadianceInput {
  /** The shapes that shine: linear colour, alpha is the cover. A `Layer2D` texture or the texture of a render target. */
  emit: THREE.Texture;
  /** Multiplies the light of `emit` (default 1). */
  gain?: number;
  /** Only light above this value shines (default 0: all of it). Use it when `emit` is a finished picture. */
  threshold?: number;
  /** How much the alpha of `emit` stops light, 0..1 (default 1). Use 0 when `emit` is a finished picture: its alpha is 1 all over. */
  solid?: number;
  /** Multiply the colour of `emit` by its alpha (default true, as `Compositor.draw`). False for a premultiplied target. */
  premult?: boolean;
  /** The walls: alpha stops light (1 is solid, 0.4 is smoked glass). Their colour is not read. */
  walls?: THREE.Texture | null;
  /** Light that comes in over the edges of the frame, linear (default none). */
  sky?: readonly [number, number, number];
}

export interface RadianceLook {
  /** Light that is everywhere (default 0): the part of the picture that shows with no lamp. */
  ambient?: number;
  /** How much the light shows on the picture (default 1). */
  amount?: number;
  /** How much the light shows in the air, added over the picture (default 0). */
  haze?: number;
}

/** The directions of one 45 degree fan: the slope (rows for each column), the path through one column, the part of the fan. */
export interface Fan { slope: Float32Array; path: Float32Array; weight: Float32Array }

/** `n` directions from 0 to 45 degrees, closer together at both ends (a cosine spacing), so that two fans meet without a seam. */
export function fan(n: number): Fan {
  const at = (i: number) => 0.5 - 0.5 * Math.cos((Math.PI * i) / n);
  const slope = new Float32Array(n), path = new Float32Array(n), weight = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const m = Math.tan((at(i + 0.5) * Math.PI) / 4);
    slope[i] = m;
    path[i] = Math.hypot(1, m);
    weight[i] = at(i + 1) - at(i);
  }
  return { slope, path, weight };
}

/** The size of the block textures of one axis: `cols` columns and `rows` rows of cells. */
export function blockAtlas(cols: number, rows: number, dirs: number, block: number) {
  // the first block has no state: only the sky enters it
  const states = Math.ceil(cols / block) - 1;
  return { states, w: rows, h: Math.max(1, Math.ceil(states / 2)) * 4 * dirs };
}

/** The picture and the walls taken down to the cells: premultiplied light in rgb, cover in alpha. */
const CELLS_FRAG = /* glsl */ `
uniform sampler2D emit, walls;
uniform bool uWalls, uPremult;
uniform float uGain, uThreshold, uSolid;
uniform vec2 uGrid;
void main() {
  vec4 e = vec4(0.0);
  float w = 0.0;
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    vec2 uv = vUv + (vec2(i, j) - 1.5) * 0.25 / uGrid;
    vec4 c = texture(emit, uv);
    if (uPremult) c.rgb *= c.a;
    float l = max(c.r, max(c.g, c.b));
    c.rgb *= max(0.0, l - uThreshold) / max(l, 1e-5);
    e += c;
    if (uWalls) w += texture(walls, uv).a;
  }
  float open = (1.0 - sat(e.a / 16.0) * uSolid) * (1.0 - sat(w / 16.0));
  fragColor = vec4(clamp(e.rgb / 16.0 * uGain, 0.0, 4000.0), 1.0 - open);
}`;

/** The march that both sweep shaders share. An axis is 0 (columns run along x) or 1 (along y). A fan group is 0..3:
 *  bit 0 runs the columns backwards, bit 1 mirrors the slope. */
function sweepGlsl(dirs: number, block: number) {
  return /* glsl */ `
#define DIRS ${dirs}
#define BLOCK ${block}
uniform sampler2D cells;
uniform float slope[DIRS], path[DIRS];
uniform vec3 uSky;
uniform ivec2 uGrid;
ivec2 span(int axis) { return axis == 0 ? uGrid : uGrid.yx; }
// 1 inside the picture, down to 0 half a cell outside: what a read between two rows gives when nothing lies outside
float inside(float row, float rows) { return sat(min(row, rows - row) + 0.5); }
vec4 cellAt(int axis, int back, int col, float row) {
  ivec2 n = span(axis);
  float c = float(back == 1 ? n.x - 1 - col : col) + 0.5;
  vec2 p = axis == 0 ? vec2(c, row) : vec2(row, c);
  return texture(cells, p / vec2(uGrid)) * inside(row, float(n.y));
}
// a slanted path through a cell is longer: the factor on the light and the cover of the cell, (1 - (1 - a)^len) / a.
// The polynomial is within 1.3 % of it for the lengths 1 to 1.42, with no pow.
float slant(float a, float len) { return len + (1.0 - len) * a * (0.5 + 0.5 * a); }
vec4 through(vec4 cell, float len) { return cell * slant(cell.a, len); }
// the light that entered block b (b > 0): state b - 1 lies in the texture of its parity
vec3 entered(sampler2D states, int axis, int b, int g, int k, float row) {
  ivec2 n = span(axis);
  float y = float(((b - 1) / 2) * 4 * DIRS + g * DIRS + k) + 0.5;
  vec3 v = texture(states, vec2(row / float(n.y), y / float(textureSize(states, 0).y))).rgb;
  return mix(uSky, v, inside(row, float(n.y)));
}
// the light that arrives at a cell from direction k of group g
vec3 arrive(sampler2D even, sampler2D odd, int axis, int g, int k, int col, float row) {
  int back = g & 1, b = col / BLOCK, s = col - b * BLOCK;
  float m = (g & 2) == 0 ? slope[k] : -slope[k], open = 1.0;
  vec3 light = vec3(0.0);
  for (int q = 1; q <= s; q++) {
    vec4 c = through(cellAt(axis, back, col - q, row + m * float(q)), path[k]);
    light += open * c.rgb;
    open *= 1.0 - c.a;
  }
  float r = row + m * float(s + 1);
  vec3 far = uSky;
  if (b > 0) far = ((b - 1) & 1) == 0 ? entered(even, axis, b, g, k, r) : entered(odd, axis, b, g, k, r);
  return light + open * far;
}`;
}

/** One block: the light that leaves its last column, for every row, group and direction. */
const stateFrag = (dirs: number, block: number) => /* glsl */ `
${sweepGlsl(dirs, block)}
uniform sampler2D before;
uniform int uAxis, uBlock;
uniform float weight[DIRS], uSpread;
vec3 leave(int g, int k, int col, float row) {
  vec3 light = arrive(before, before, uAxis, g, k, col, row);
  vec4 c = through(cellAt(uAxis, g & 1, col, row), path[k]);
  return c.rgb + (1.0 - c.a) * light;
}
void main() {
  int y = int(gl_FragCoord.y) % (4 * DIRS), g = y / DIRS, k = y - g * DIRS;
  int col = (uBlock + 1) * BLOCK - 1;
  float row = gl_FragCoord.x;
  vec3 v = leave(g, k, col, row);
  if (uSpread > 0.0) {
    // light leaks to the directions next to it, by the width that they share
    float f = uSpread * 0.125 * float(DIRS);
    vec3 a = v;
    if (k > 0) v += f * (weight[k - 1] + weight[k]) * (leave(g, k - 1, col, row) - a);
    if (k < DIRS - 1) v += f * (weight[k + 1] + weight[k]) * (leave(g, k + 1, col, row) - a);
  }
  fragColor = vec4(v, 1.0);
}`;

/** The mean of the light that arrives at each cell, over all directions of both axes. */
const lightFrag = (dirs: number, block: number) => /* glsl */ `
${sweepGlsl(dirs, block)}
uniform sampler2D evenX, oddX, evenY, oddY;
uniform float weight[DIRS];
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 sum = vec3(0.0);
  for (int g = 0; g < 4; g++) {
    ivec2 col = (g & 1) == 1 ? uGrid - 1 - p : p;
    for (int k = 0; k < DIRS; k++) {
      sum += weight[k] * arrive(evenX, oddX, 0, g, k, col.x, gl_FragCoord.y);
      sum += weight[k] * arrive(evenY, oddY, 1, g, k, col.y, gl_FragCoord.x);
    }
  }
  fragColor = vec4(sum / 8.0, 1.0);
}`;

const LOOK_FRAG = /* glsl */ `
uniform sampler2D picture, light;
uniform float uAmbient, uAmount, uHaze;
void main() {
  vec4 p = texture(picture, vUv);
  vec3 l = texture(light, vUv).rgb;
  fragColor = vec4(p.rgb * (uAmbient + uAmount * l) + uHaze * l, p.a);
}`;

/** Lights a flat picture with its own shapes. Make one in `init`, call `solve` and then `apply` (or read `light`) in `render`. */
export class Radiance {
  /** The light that arrives at each cell, linear, mean over all directions. Read it with `vUv`: it filters smoothly. */
  readonly light: THREE.WebGLRenderTarget;
  /** The shapes on the cells, as the sweep reads them: light in rgb, cover in alpha. */
  readonly shapes: THREE.WebGLRenderTarget;
  private readonly states: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget][];
  private readonly count: number[];
  private readonly cells: FSPass;
  private readonly state: FSPass;
  private readonly sum: FSPass;
  private readonly look: FSPass;
  private readonly rows: number;

  constructor(o: RadianceOpts = {}) {
    const { cell = 4, dirs = RADIANCE_DIRS, block = RADIANCE_BLOCK, spread = 0.03 } = o;
    if (!(cell >= 1)) throw new Error(`Radiance: cell must be 1 px or more, got ${cell}`);
    if (!Number.isInteger(dirs) || dirs < 2 || dirs > 64) throw new Error(`Radiance: dirs must be a whole number from 2 to 64, got ${dirs}`);
    if (!Number.isInteger(block) || block < 1 || block > 32) throw new Error(`Radiance: block must be a whole number from 1 to 32, got ${block}`);
    const gw = Math.round(W / cell), gh = Math.round(H / cell);
    const flat = { pxScale: 1, depthBuffer: false } as const;
    this.rows = 4 * dirs;
    this.shapes = makeRT(gw, gh, flat);
    this.light = makeRT(gw, gh, flat);
    this.states = []; this.count = [];
    for (const [cols, rows] of [[gw, gh], [gh, gw]] as const) {
      const a = blockAtlas(cols, rows, dirs, block);
      this.count.push(a.states);
      this.states.push([makeRT(a.w, a.h, flat), makeRT(a.w, a.h, flat)]);
    }
    const f = fan(dirs), grid = new THREE.Vector2(gw, gh);
    const shared = {
      cells: { value: this.shapes.texture }, slope: { value: f.slope }, path: { value: f.path }, weight: { value: f.weight },
      uSky: { value: new THREE.Vector3() }, uGrid: { value: grid },
    };
    this.cells = new FSPass(CELLS_FRAG, {
      emit: { value: null }, walls: { value: null }, uWalls: { value: false }, uPremult: { value: true }, uGain: { value: 1 },
      uThreshold: { value: 0 }, uSolid: { value: 1 }, uGrid: { value: grid },
    });
    this.state = new FSPass(stateFrag(dirs, block), { ...shared, before: { value: null }, uAxis: { value: 0 }, uBlock: { value: 0 }, uSpread: { value: 1 - (1 - spread) ** block } });
    const [x, y] = this.states as [[THREE.WebGLRenderTarget, THREE.WebGLRenderTarget], [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget]];
    this.sum = new FSPass(lightFrag(dirs, block), {
      ...shared, evenX: { value: x[0].texture }, oddX: { value: x[1].texture }, evenY: { value: y[0].texture }, oddY: { value: y[1].texture },
    });
    this.look = new FSPass(LOOK_FRAG, { picture: { value: null }, light: { value: this.light.texture }, uAmbient: { value: 0 }, uAmount: { value: 1 }, uHaze: { value: 0 } });
  }

  /** Works out the light of the shapes in `i`. Returns the texture of `light`. */
  solve(renderer: THREE.WebGLRenderer, i: RadianceInput): THREE.Texture {
    const c = this.cells.u;
    c.emit!.value = i.emit;
    c.walls!.value = i.walls ?? null;
    c.uWalls!.value = !!i.walls;
    c.uPremult!.value = i.premult ?? true;
    c.uGain!.value = i.gain ?? 1;
    c.uThreshold!.value = i.threshold ?? 0;
    c.uSolid!.value = i.solid ?? 1;
    (this.sum.u.uSky!.value as THREE.Vector3).set(...(i.sky ?? [0, 0, 0]));
    this.cells.render(renderer, this.shapes);
    const s = this.state.u;
    for (let axis = 0; axis < 2; axis++) {
      s.uAxis!.value = axis;
      const pair = this.states[axis]!, n = this.count[axis]!;
      for (let b = 0; b < n; b++) {
        const out = pair[b & 1]!;
        s.uBlock!.value = b;
        s.before!.value = pair[(b + 1) & 1]!.texture;
        // only the rows of this block: the blocks before it stay
        this.state.render(renderer, out, false, { x: 0, y: (b >> 1) * this.rows, w: out.width, h: this.rows });
      }
    }
    this.sum.render(renderer, this.light);
    return this.light.texture;
  }

  /** Draws `picture` into `out` under the light of the last `solve`. Overwrites `out`. */
  apply(renderer: THREE.WebGLRenderer, picture: THREE.Texture, out: THREE.WebGLRenderTarget | null, o: RadianceLook = {}) {
    const u = this.look.u;
    u.picture!.value = picture;
    u.uAmbient!.value = o.ambient ?? 0;
    u.uAmount!.value = o.amount ?? 1;
    u.uHaze!.value = o.haze ?? 0;
    this.look.render(renderer, out);
  }

  dispose() {
    for (const p of [this.cells, this.state, this.sum, this.look]) p.dispose();
    for (const rt of [this.shapes, this.light, ...this.states.flat()]) rt.dispose();
  }
}
