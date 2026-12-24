// GPU text: HarfBuzz shaping, variable fonts, outlines and glyphs that the fragment shader draws from their curves
// (hb-gpu, the Slug algorithm). Use it for type that moves, zooms or changes its axes: 1500 moving glyphs cost about
// as much as one full-screen pass. Canvas2D (type.ts) stays the default for text that is drawn once, and for small
// hinted type. docs/HARFBUZZ.md has the measurements and the limits.
//
// The wasm is HarfBuzz itself (src/harfbuzz-world.cc) plus a small C glue (packages/engine/hb/glue.cc), built by
// `bun packages/engine/hb/build.ts` into app/public/hb/pve-hb.wasm. The GLSL comes from the
// library at run time (hb_gpu_shader_source / hb_gpu_draw_shader_source), so a rebuild against a newer
// HarfBuzz updates the encoder and the shaders together.
//
// API
//   loadHb()                           -> Hb, memoized per page.
//                                      Await it before you make a GlyphAtlas or a GlyphBatch.
//   hb.font(url)                       -> HbFont, memoized per url (TTF or OTF, no woff2).
//   hb.family(F.archivo(100, 700))     -> HbFont of a family of type.ts (the engine fonts).
//   addText(batch, font, text, o)      shapes a string and adds its glyphs. Returns the advance (px).
//   font.upem                          font units per em.
//   font.shape(text, { vars, features, dir })
//                                      -> { glyphs: [{ gid, cluster, x, y, ax, ay }], advance }
//                                      font units, y up. x, y: the pen position plus the glyph offset.
//                                      cluster: the UTF-16 index of the first char of the glyph.
//                                      features: hb feature strings, comma-separated ('palt,-kern').
//                                      dir 'ttb': vertical (vert/vrt2), the pen goes down (y < 0) and
//                                      advance is the positive column length. The language is 'ja'.
//   font.outline(gid, vars?)           path commands ['M',x,y] ['L',x,y] ['Q',cx,cy,x,y]
//                                      ['C',c1x,c1y,c2x,c2y,x,y] ['Z'] in font units, y up.
//   font.contours(gid, vars?)          the same commands, one array per closed contour.
//   font.extents(gid, vars?)           ink box { x0, y0, x1, y1 } in font units, y up.
//   new GlyphAtlas(renderer?)          one RGBA16I isampler2D texture of encoded glyphs, 4096 texels
//                                      wide. The rows double when it is full (a new texture, full upload).
//                                      New glyphs upload as row ranges.
//   atlas.ref(font, gid, vars?)        -> GlyphRef { loc, x0, y0, x1, y1, upem }, memoized by font, gid
//                                      and the vars rounded to multiples of atlas.varStep (default 1).
//                                      loc < 0: an empty glyph (a space). GlyphBatch.add skips it.
//   atlas.refPath(key, cmds, upem?)    encodes any outline (font-unit-like coordinates, y up, within
//                                      +-8000, features of 1 unit or more), memoized by key.
//   atlas.encoded                      glyphs encoded so far (atlas.bytes: the texels in use, 8 bytes each).
//   new GlyphBatch(atlas, capacity)    instanced quads with hb-gpu coverage. clear(), add(ref, o), then
//                                      render(renderer, target, camera?). o: x, y (logical 1920x1080 px,
//                                      y down, the baseline origin), size (px per em), rot (radians,
//                                      clockwise on screen), color (linear rgb, may exceed 1), alpha,
//                                      skewX (x shift per unit of height above the baseline), scaleX.
//                                      Without a camera the batch maps logical px to the target.
//                                      With a camera, x, y, size are world units on the z = 0 plane, y up.
//                                      The output is premultiplied, blended 'normal' over the target.
//                                      The quads dilate by half a physical pixel (hb_gpu_dilate), so the
//                                      edges stay exact at any zoom.
import * as THREE from 'three';
import { W, H, rtScale } from './gl';
import { fontData } from './type';

export type PathCmd =
  | ['M', number, number]
  | ['L', number, number]
  | ['Q', number, number, number, number]
  | ['C', number, number, number, number, number, number]
  | ['Z'];

export interface ShapedGlyph { gid: number; cluster: number; x: number; y: number; ax: number; ay: number }
export interface ShapeOpts { vars?: Record<string, number>; features?: string; dir?: 'ltr' | 'ttb' }
export interface Extents { x0: number; y0: number; x1: number; y1: number }
export interface GlyphRef extends Extents { loc: number; upem: number }
export interface GlyphOpts {
  x: number; y: number; size: number; rot?: number;
  color: [number, number, number]; alpha?: number; skewX?: number; scaleX?: number;
  /** World batches only: the plane of the text (x, y in the plane, y up). */
  m?: THREE.Matrix4;
}

interface HbExports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  hbg_malloc(n: number): number;
  hbg_free(p: number): void;
  hbg_font_create(data: number, len: number): number;
  hbg_font_upem(font: number): number;
  hbg_font_set_variations(font: number, vars: number, n: number): void;
  hbg_shape(font: number, text: number, len: number, features: number, dir: number): number;
  hbg_shape_out(): number;
  hbg_outline(font: number, gid: number): number;
  hbg_path_out(): number;
  hbg_extents(font: number, gid: number): number;
  hbg_gpu_glyph(font: number, gid: number): number;
  hbg_gpu_path(cmds: number, n: number, scale: number): number;
  hbg_gpu_data(): number;
  hbg_gpu_extents(): number;
  hbg_shader(which: number): number;
}

/** One hb-gpu blob: RGBA16I texels and the encoded extents (font units, y up). */
interface Encoded { data: Int16Array; ext: Extents }

const OPS = { M: 0, L: 1, Q: 2, C: 3, Z: 4 } as const;

export class Hb {
  /** GLSL ES 3.00 sources from the library: shared fragment helpers, vertex helpers, draw wrapper. */
  readonly glsl: { fragment: string; vertex: string; draw: string };
  private fonts = new Map<string, Promise<HbFont>>();
  private families = new Map<string, HbFont>();
  private scratch = 0;
  private scratchLen = 0;

  constructor(readonly e: HbExports) {
    this.glsl = { fragment: this.cstr(e.hbg_shader(0)), vertex: this.cstr(e.hbg_shader(1)), draw: this.cstr(e.hbg_shader(2)) };
  }

  private cstr(p: number): string {
    const m = new Uint8Array(this.e.memory.buffer);
    let q = p;
    while (m[q]) q++;
    return new TextDecoder().decode(m.subarray(p, q));
  }

  /** A wasm buffer of at least n bytes, reused by the next call. */
  buf(n: number): number {
    if (n > this.scratchLen) {
      if (this.scratch) this.e.hbg_free(this.scratch);
      this.scratchLen = Math.max(n, 2 * this.scratchLen, 4096);
      this.scratch = this.e.hbg_malloc(this.scratchLen);
    }
    return this.scratch;
  }

  font(url: string): Promise<HbFont> {
    let f = this.fonts.get(url);
    if (!f) {
      f = (async () => {
        const r = await fetch(url);
        if (!r.ok) throw new Error(`hb font ${url}: ${r.status}`);
        return this.open(new Uint8Array(await r.arrayBuffer()));
      })();
      this.fonts.set(url, f);
    }
    return f;
  }

  /** The font of an engine family of type.ts, such as `F.serif(600)`. */
  family(name: string): HbFont {
    let f = this.families.get(name);
    if (!f) this.families.set(name, (f = this.open(new Uint8Array(fontData(name)))));
    return f;
  }

  /** A font from the bytes of a TTF or OTF file. */
  open(bytes: Uint8Array): HbFont {
    const p = this.e.hbg_malloc(bytes.length); // hb owns it from here (frees it with the face)
    new Uint8Array(this.e.memory.buffer).set(bytes, p);
    return new HbFont(this, this.e.hbg_font_create(p, bytes.length));
  }

  readExt(p: number): Extents {
    const x = new Int32Array(this.e.memory.buffer, p, 4);
    return { x0: x[0]!, y0: x[1]! + x[3]!, x1: x[0]! + x[2]!, y1: x[1]! };
  }

  /** The blob of the last gpu encode (`len` bytes). */
  blob(len: number): Encoded {
    const e = this.e, p = e.hbg_gpu_data();
    return { data: new Int16Array(len ? e.memory.buffer.slice(p, p + len) : new ArrayBuffer(0)), ext: this.readExt(e.hbg_gpu_extents()) };
  }

  /** hb-gpu encoding of a path (font-unit-like coordinates, y up). `upem` is the em of the path. */
  encodePath(cmds: readonly PathCmd[], upem: number): Encoded {
    const fl: number[] = [];
    for (const c of cmds) fl.push(OPS[c[0]], ...(c.slice(1) as number[]));
    const p = this.buf(fl.length * 4);
    new Float32Array(this.e.memory.buffer, p, fl.length).set(fl);
    return this.blob(this.e.hbg_gpu_path(p, fl.length, upem));
  }
}

let fontIds = 0;

export class HbFont {
  readonly upem: number;
  /** Unique per font in the page (atlas keys). */
  readonly id = fontIds++;
  private varsKey = '';

  constructor(private hb: Hb, readonly ptr: number) {
    this.upem = hb.e.hbg_font_upem(ptr);
  }

  /** Set the variation coordinates (axis tag -> value, missing axes take their default). */
  setVars(vars?: Record<string, number>) {
    const ks = vars ? Object.keys(vars).sort() : [];
    const key = ks.map((k) => `${k}=${vars![k]}`).join(',');
    if (key === this.varsKey) return;
    this.varsKey = key;
    const p = this.hb.buf(ks.length * 8 + 8);
    const dv = new DataView(this.hb.e.memory.buffer);
    ks.forEach((k, i) => {
      dv.setUint32(p + i * 8, ((k.charCodeAt(0) << 24) | (k.charCodeAt(1) << 16) | (k.charCodeAt(2) << 8) | k.charCodeAt(3)) >>> 0, true);
      dv.setFloat32(p + i * 8 + 4, vars![k]!, true);
    });
    this.hb.e.hbg_font_set_variations(this.ptr, p, ks.length);
  }

  shape(text: string, opts: ShapeOpts = {}): { glyphs: ShapedGlyph[]; advance: number } {
    const e = this.hb.e;
    this.setVars(opts.vars);
    const feat = opts.features ? new TextEncoder().encode(opts.features + '\0') : null;
    const fo = text.length * 2 + 2;
    const p = this.hb.buf(fo + (feat ? feat.length : 0));
    const u16 = new Uint16Array(e.memory.buffer, p, text.length);
    for (let i = 0; i < text.length; i++) u16[i] = text.charCodeAt(i);
    if (feat) new Uint8Array(e.memory.buffer).set(feat, p + fo);
    const n = e.hbg_shape(this.ptr, p, text.length, feat ? p + fo : 0, opts.dir === 'ttb' ? 1 : 0);
    const o = new Int32Array(e.memory.buffer, e.hbg_shape_out(), n * 6);
    const glyphs: ShapedGlyph[] = [];
    let px = 0, py = 0;
    for (let i = 0; i < n; i++) {
      const b = i * 6;
      glyphs.push({ gid: o[b]!, cluster: o[b + 1]!, x: px + o[b + 2]!, y: py + o[b + 3]!, ax: o[b + 4]!, ay: o[b + 5]! });
      px += o[b + 4]!;
      py += o[b + 5]!;
    }
    return { glyphs, advance: opts.dir === 'ttb' ? -py : px };
  }

  outline(gid: number, vars?: Record<string, number>): PathCmd[] {
    const e = this.hb.e;
    this.setVars(vars);
    const n = e.hbg_outline(this.ptr, gid);
    const f = new Float32Array(e.memory.buffer, e.hbg_path_out(), n);
    const out: PathCmd[] = [];
    for (let i = 0; i < n;) {
      const op = f[i]!;
      if (op === 0) { out.push(['M', f[i + 1]!, f[i + 2]!]); i += 3; }
      else if (op === 1) { out.push(['L', f[i + 1]!, f[i + 2]!]); i += 3; }
      else if (op === 2) { out.push(['Q', f[i + 1]!, f[i + 2]!, f[i + 3]!, f[i + 4]!]); i += 5; }
      else if (op === 3) { out.push(['C', f[i + 1]!, f[i + 2]!, f[i + 3]!, f[i + 4]!, f[i + 5]!, f[i + 6]!]); i += 7; }
      else { out.push(['Z']); i += 1; }
    }
    return out;
  }

  contours(gid: number, vars?: Record<string, number>): PathCmd[][] {
    const out: PathCmd[][] = [];
    for (const c of this.outline(gid, vars)) {
      if (c[0] === 'M') out.push([]);
      out[out.length - 1]!.push(c);
    }
    return out;
  }

  extents(gid: number, vars?: Record<string, number>): Extents {
    this.setVars(vars);
    return this.hb.readExt(this.hb.e.hbg_extents(this.ptr, gid));
  }

  /** hb-gpu encoding of one glyph. */
  encode(gid: number, vars?: Record<string, number>): Encoded {
    this.setVars(vars);
    return this.hb.blob(this.hb.e.hbg_gpu_glyph(this.ptr, gid));
  }
}

const hbs = new Map<string, Promise<Hb>>();
/** The loaded HarfBuzz of the page (GlyphAtlas and GlyphBatch take the encoder and the GLSL from it). */
let pageHb: Hb | null = null;

/** HarfBuzz, one instance per page and address. `url`: another build of the wasm (default: the one of the engine). */
export function loadHb(url = 'hb/pve-hb.wasm'): Promise<Hb> {
  let p = hbs.get(url);
  if (!p) {
    p = (async () => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`hb wasm: ${r.status}`);
      const { instance } = await WebAssembly.instantiate(await r.arrayBuffer(), {});
      const e = instance.exports as unknown as HbExports; // the exports of glue.cc (build.ts checks the names)
      e._initialize();
      pageHb = new Hb(e);
      return pageHb;
    })();
    hbs.set(url, p);
  }
  return p;
}

function hbOrThrow(): Hb {
  if (!pageHb) throw new Error('hbtext: await loadHb() first');
  return pageHb;
}

const ATLAS_W = 4096;

/** RGBA16I texture of hb-gpu blobs (HB_GPU_ATLAS_2D layout: texel i at (i % 4096, i / 4096)). */
export class GlyphAtlas {
  texture!: THREE.DataTexture;
  /** Texels in use. */
  used = 0;
  /** Vars are rounded to multiples of this before the cache lookup and the encode. */
  varStep = 1;
  /** Glyphs encoded so far. */
  encoded = 0;
  /** Callbacks for a new texture (the atlas grew). */
  onGrow: (() => void)[] = [];
  private data: Int16Array;
  private refs = new Map<string, GlyphRef>();
  /** The texture waits for its first full upload: new glyphs need no range. */
  private full = true;

  constructor(_renderer?: THREE.WebGLRenderer, rows = 64) {
    this.data = new Int16Array(ATLAS_W * rows * 4);
    this.makeTexture();
  }

  get rows() { return this.data.length / 4 / ATLAS_W; }
  /** Bytes in use (8 per texel). */
  get bytes() { return this.used * 8; }

  private makeTexture() {
    const t = new THREE.DataTexture(this.data, ATLAS_W, this.rows, THREE.RGBAIntegerFormat, THREE.ShortType);
    t.internalFormat = 'RGBA16I';
    t.minFilter = THREE.NearestFilter;
    t.magFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.flipY = false;
    t.unpackAlignment = 1;
    t.onUpdate = () => { this.full = false; };
    t.needsUpdate = true;
    this.full = true;
    this.texture = t;
  }

  private put(enc: Encoded, upem: number): GlyphRef {
    const n = enc.data.length / 4;
    if (n === 0) return { loc: -1, upem, ...enc.ext };
    const loc = this.used;
    if (loc + n > ATLAS_W * this.rows) {
      let rows = this.rows;
      while (loc + n > ATLAS_W * rows) rows *= 2;
      const d = new Int16Array(ATLAS_W * rows * 4);
      d.set(this.data);
      this.data = d;
      this.texture.dispose();
      this.makeTexture();
      for (const f of this.onGrow) f();
    }
    this.data.set(enc.data, loc * 4);
    this.used += n;
    if (!this.full) {
      // three uploads ranges row by row: a range must not cross a row
      for (let i = loc; i < loc + n;) {
        const e = Math.min(loc + n, (Math.floor(i / ATLAS_W) + 1) * ATLAS_W);
        this.texture.addUpdateRange(i * 4, (e - i) * 4);
        i = e;
      }
    }
    this.texture.needsUpdate = true;
    return { loc, upem, ...enc.ext };
  }

  ref(font: HbFont, gid: number, vars?: Record<string, number>): GlyphRef {
    let v: Record<string, number> | undefined;
    let vk = '';
    if (vars) {
      v = {};
      for (const k of Object.keys(vars).sort()) {
        v[k] = Math.round(vars[k]! / this.varStep) * this.varStep;
        vk += `${k}=${v[k]},`;
      }
    }
    const key = `${font.id}:${gid}:${vk}`;
    let r = this.refs.get(key);
    if (!r) {
      r = this.put(font.encode(gid, v), font.upem);
      this.encoded++;
      this.refs.set(key, r);
    }
    return r;
  }

  refPath(key: string, cmds: readonly PathCmd[], upem = 1000): GlyphRef {
    let r = this.refs.get(`path:${key}`);
    if (!r) {
      r = this.put(hbOrThrow().encodePath(cmds, upem), upem);
      this.refs.set(`path:${key}`, r);
    }
    return r;
  }
}

const VERT_MAIN = /* glsl */ `
uniform mat4 uMvp;
uniform vec2 uViewport;
uniform float uYSign;
in vec3 position;
in vec4 iPos;    // x, y, object units per font unit, rotation
in vec2 iXf;     // skewX, scaleX
in vec4 iExt;    // encoded extents x0, y0, x1, y1 (font units, y up)
in vec4 iColor;  // linear rgb, alpha
in uint iLoc;
#ifdef HB_WORLD
in vec4 iM0; in vec4 iM1; in vec4 iM2; in vec4 iM3; // the model matrix of the plane (columns): its x, y are the text's x, y
#endif
out vec2 vTex;
flat out uint vLoc;
out vec4 vColor;
void main() {
#ifdef HB_WORLD
  mat4 mvp = uMvp * mat4(iM0, iM1, iM2, iM3);
#else
  mat4 mvp = uMvp;
#endif
  vec2 c = position.xy;                      // the corner, 0 or 1
  vec2 em = mix(iExt.xy, iExt.zw, c);
  float s = iPos.z, cr = cos(iPos.w), sr = sin(iPos.w) * uYSign;
  // em -> object: scaleX and skew in em space, y flipped for a y-down target, then the rotation
  mat2 M = mat2(cr, sr, -sr, cr) * mat2(s * iXf.y, 0.0, s * iXf.x, -s * uYSign);
  mat2 Mi = inverse(M);
  vec2 pos = iPos.xy + M * em;
  // outward normal of the corner: the sum of the unit normals of its two edges (the demo's (+-1, +-1))
  mat2 Mt = transpose(Mi);
  vec2 sx = vec2(c.x > 0.5 ? 1.0 : -1.0, 0.0), sy = vec2(0.0, c.y > 0.5 ? 1.0 : -1.0);
  vec2 n = normalize(Mt * sx) + normalize(Mt * sy);
  vec2 tex = em;
  hb_gpu_dilate(pos, tex, n, vec4(Mi[0][0], Mi[1][0], Mi[0][1], Mi[1][1]), mvp, uViewport);
  gl_Position = mvp * vec4(pos, 0.0, 1.0);
  vTex = tex;
  vLoc = iLoc;
  vColor = iColor;
}`;

const FRAG_MAIN = /* glsl */ `
uniform float uStemDarken;
uniform float uGamma;
uniform vec4 uOverride; // a > 0: every glyph in this colour (rgb), e.g. type inside an X-ray band
in vec2 vTex;
flat in uint vLoc;
in vec4 vColor;
out vec4 fragColor;
void main() {
  float cov = hb_gpu_draw(vTex, vLoc);
  if (uStemDarken > 0.0) {
    // uniform branch: the ppem fwidth stays in uniform control flow
    float ppem = hb_gpu_ppem(vTex, vLoc);
    if (cov > 0.0 && cov < 1.0) cov = hb_gpu_stem_darken(cov, clamp(dot(vColor.rgb, vec3(1.0 / 3.0)), 0.0, 1.0), ppem);
  }
  if (uGamma != 1.0 && cov > 0.0 && cov < 1.0) cov = pow(cov, uGamma);
  float a = cov * vColor.a;
  if (a <= 0.0) discard;
  vec3 rgb = uOverride.a > 0.0 ? uOverride.rgb : vColor.rgb;
  fragColor = vec4(rgb * a, a);
}`;

/** Instanced glyph quads with hb-gpu coverage (see the header). */
export class GlyphBatch {
  mesh: THREE.Mesh;
  scene = new THREE.Scene();
  cam2D = new THREE.OrthographicCamera(0, W, 0, H, -1, 1);
  count = 0;
  /** Coverage knobs (off by default): hb_gpu_stem_darken (thicker small text on light colours), and
   *  coverage^gamma on edge pixels (< 1 thickens, > 1 thins). */
  stemDarken = false;
  gamma = 1;
  /** Draw every glyph in this colour (linear rgb), or null for the instance colours. */
  override: [number, number, number] | null = null;
  /** World batches: depth-test against the target (off to draw over a finished picture). */
  depth = true;
  private geo: THREE.InstancedBufferGeometry;
  private mat: THREE.RawShaderMaterial;
  private pos: Float32Array; private xf: Float32Array; private ext: Float32Array; private col: Float32Array; private loc: Uint32Array;
  private attrs: THREE.InstancedBufferAttribute[];
  private mvp = new THREE.Matrix4();
  /** World mode: the model matrix of each instance's plane (16 floats, column-major). */
  private mats: Float32Array | null = null;
  private matBuf: THREE.InstancedInterleavedBuffer | null = null;
  readonly world: boolean;

  /**
   * `world: true` draws the glyphs on planes in 3D: each `add` takes the plane's matrix `m` (its x, y axes are the text's x,
   * y, y up, one unit per world unit), and the batch depth-tests against the target's depth (it does not write depth).
   */
  constructor(readonly atlas: GlyphAtlas, readonly capacity: number, opts: { world?: boolean } = {}) {
    this.world = opts.world ?? false;
    const hb = hbOrThrow();
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.pos = new Float32Array(capacity * 4); this.xf = new Float32Array(capacity * 2);
    this.ext = new Float32Array(capacity * 4); this.col = new Float32Array(capacity * 4);
    this.loc = new Uint32Array(capacity);
    const locAttr = new THREE.InstancedBufferAttribute(this.loc, 1);
    locAttr.gpuType = THREE.IntType;
    this.attrs = [
      new THREE.InstancedBufferAttribute(this.pos, 4), new THREE.InstancedBufferAttribute(this.xf, 2),
      new THREE.InstancedBufferAttribute(this.ext, 4), new THREE.InstancedBufferAttribute(this.col, 4), locAttr,
    ];
    this.attrs.forEach((a) => a.setUsage(THREE.DynamicDrawUsage));
    (['iPos', 'iXf', 'iExt', 'iColor', 'iLoc'] as const).forEach((n, i) => this.geo.setAttribute(n, this.attrs[i]!));
    if (this.world) {
      this.mats = new Float32Array(capacity * 16);
      this.matBuf = new THREE.InstancedInterleavedBuffer(this.mats, 16, 1);
      this.matBuf.setUsage(THREE.DynamicDrawUsage);
      for (let k = 0; k < 4; k++) this.geo.setAttribute(`iM${k}`, new THREE.InterleavedBufferAttribute(this.matBuf, 4, k * 4));
    }
    const head = `precision highp float;\nprecision highp int;\n#define HB_GPU_ATLAS_2D\n${this.world ? '#define HB_WORLD\n' : ''}`;
    this.mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: `${head}${hb.glsl.vertex}\n${VERT_MAIN}`,
      fragmentShader: `${head}${hb.glsl.fragment}\n${hb.glsl.draw}\n${FRAG_MAIN}`,
      uniforms: {
        hb_gpu_atlas: { value: atlas.texture },
        hb_gpu_atlas_width: { value: ATLAS_W },
        uMvp: { value: this.mvp },
        uViewport: { value: new THREE.Vector2(W, H) },
        uYSign: { value: 1 },
        uStemDarken: { value: 0 },
        uGamma: { value: 1 },
        uOverride: { value: new THREE.Vector4(0, 0, 0, 0) },
      },
      transparent: true, depthTest: this.world, depthWrite: false, side: this.world ? THREE.DoubleSide : THREE.FrontSide,
      polygonOffset: this.world, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    atlas.onGrow.push(() => { this.mat.uniforms.hb_gpu_atlas!.value = atlas.texture; });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  clear() { this.count = 0; }

  add(ref: GlyphRef, o: GlyphOpts) {
    if (ref.loc < 0 || this.count >= this.capacity) return;
    const i = this.count++;
    this.pos[i * 4] = o.x; this.pos[i * 4 + 1] = o.y; this.pos[i * 4 + 2] = o.size / ref.upem; this.pos[i * 4 + 3] = o.rot ?? 0;
    this.xf[i * 2] = o.skewX ?? 0; this.xf[i * 2 + 1] = o.scaleX ?? 1;
    this.ext[i * 4] = ref.x0; this.ext[i * 4 + 1] = ref.y0; this.ext[i * 4 + 2] = ref.x1; this.ext[i * 4 + 3] = ref.y1;
    this.col[i * 4] = o.color[0]; this.col[i * 4 + 1] = o.color[1]; this.col[i * 4 + 2] = o.color[2]; this.col[i * 4 + 3] = o.alpha ?? 1;
    this.loc[i] = ref.loc;
    if (this.mats) {
      if (!o.m) throw new Error('GlyphBatch: a world batch needs the plane matrix `m` in every add');
      this.mats.set(o.m.elements, i * 16);
    }
  }

  /** Upload the instances and draw them over `target` (does not clear). */
  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null, camera?: THREE.Camera) {
    for (const a of this.attrs) { a.needsUpdate = true; a.clearUpdateRanges(); a.addUpdateRange(0, this.count * a.itemSize); }
    if (this.matBuf) { this.matBuf.needsUpdate = true; this.matBuf.clearUpdateRanges(); this.matBuf.addUpdateRange(0, this.count * 16); }
    this.geo.instanceCount = this.count;
    const u = this.mat.uniforms;
    u.uStemDarken!.value = this.stemDarken ? 1 : 0;
    u.uGamma!.value = this.gamma;
    this.mat.depthTest = this.world && this.depth;
    (u.uOverride!.value as THREE.Vector4).set(this.override?.[0] ?? 0, this.override?.[1] ?? 0, this.override?.[2] ?? 0, this.override ? 1 : 0);
    const s = rtScale(target);
    (u.uViewport!.value as THREE.Vector2).set(target ? target.width : W * s, target ? target.height : H * s);
    if (camera) {
      camera.updateMatrixWorld();
      this.mvp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      u.uYSign!.value = -1;
    } else {
      if (this.world) throw new Error('GlyphBatch: a world batch renders through a camera');
      this.mvp.set(2 / W, 0, 0, -1, 0, -2 / H, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1); // logical px, y down -> clip
      u.uYSign!.value = 1;
    }
    renderer.setRenderTarget(target);
    // through the real camera, so the engine's camera record (pve probe --cams, pve motion) sees the 3D camera
    renderer.render(this.scene, camera ?? this.cam2D);
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

/** `batch.gamma` for type that must weigh the same as Canvas2D type next to it (24 px and more, see docs/HARFBUZZ.md). */
export const CANVAS_GAMMA = 0.45;

export interface TextOpts extends ShapeOpts, Omit<GlyphOpts, 'm' | 'rot'> {
  /** Extra px between glyphs. */
  tracking?: number;
  /** Where (x, y) is on the line (default left). */
  align?: 'left' | 'center' | 'right';
  /** Changes a glyph before it is added, or leaves it out (false). `g.i` is the index of its first character, `g.w` its advance (px). */
  each?: (o: GlyphOpts, g: { i: number; n: number; w: number }) => boolean | void;
}

/**
 * Shapes `text` and adds its glyphs to a 2D batch (logical px, y down) with the baseline at (x, y). With `dir: 'ttb'` the
 * column runs down from (x, y). Returns the advance in px. The kerning and the ligatures are those of the font.
 */
export function addText(batch: GlyphBatch, font: HbFont, text: string, o: TextOpts): number {
  const { glyphs, advance } = font.shape(text, o), s = o.size / font.upem, track = o.tracking ?? 0, down = o.dir === 'ttb';
  const sx = o.scaleX ?? 1, len = advance * s * (down ? 1 : sx) + track * Math.max(0, glyphs.length - 1);
  const from = o.align === 'center' ? -len / 2 : o.align === 'right' ? -len : 0;
  glyphs.forEach((g, n) => {
    const run = from + n * track;
    const at: GlyphOpts = {
      x: o.x + g.x * s * sx + (down ? 0 : run), y: o.y - g.y * s + (down ? run : 0),
      size: o.size, color: o.color, alpha: o.alpha, skewX: o.skewX, scaleX: o.scaleX,
    };
    if (o.each?.(at, { i: g.cluster, n, w: Math.abs(down ? g.ay : g.ax) * s }) === false) return;
    batch.add(batch.atlas.ref(font, g.gid, o.vars), at);
  });
  return len;
}
