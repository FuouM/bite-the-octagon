// Reads the marked noise of a shader (../bake.ts) as numbers, so that effects.c can work it out: `fbm(at, n)` or `snoise(at)`, where `at` is a place that
// grows with x and y of the pixel, such as `p * 0.03 + vec2(s * 1.7, 3.1)`. Everything else stays with the shader. The numbers round to 32 bits at each step,
// as in the shader: 1500 px along the noise, a last bit more or less moves the edge of a print by a pixel here and there.

/** One axis of a place: ((pixel * a) + c) + d. */
export interface NoiseAxis { a: number; c: number; d: number }
/** One noise. `octaves` 0: one `snoise`. */
export interface NoisePart { x: NoiseAxis; y: NoiseAxis; octaves: number }

/** A float: the pixel (of axis 0 or 1) times `a`, then the numbers of `add` one after the other. No axis: the number add[0]. */
interface Float { axis: 0 | 1 | null; a: number; add: number[] }
type Value = Float | [Float, Float];
class Unknown extends Error {}
const f32 = Math.fround;
const num = (v: number): Float => ({ axis: null, a: 0, add: [f32(v)] });
const isNum = (f: Float) => f.axis === null;

function plus(u: Float, v: Float, sign: 1 | -1): Float {
  if (isNum(u) && isNum(v)) return num(u.add[0]! + sign * v.add[0]!);
  if (isNum(v)) return { ...u, add: [...u.add, sign * v.add[0]!] };
  if (isNum(u) && sign === 1) return plus(v, u, 1);
  throw new Unknown();
}
function times(u: Float, v: Float): Float {
  if (isNum(u) && isNum(v)) return num(u.add[0]! * v.add[0]!);
  if (isNum(u)) return times(v, u);
  if (!isNum(v) || u.a !== 1 || u.add.length) throw new Unknown();
  return { ...u, a: v.add[0]! };
}
const both = (u: Value, v: Value, f: (u: Float, v: Float) => Float): Value =>
  !Array.isArray(u) && !Array.isArray(v) ? f(u, v) : [f(Array.isArray(u) ? u[0] : u, Array.isArray(v) ? v[0] : v), f(Array.isArray(u) ? u[1] : u, Array.isArray(v) ? v[1] : v)];

/** The value of a GLSL expression of numbers, + - *, vec2(), .x, .y, the pixel `p` and the names in `env`. Throws Unknown at anything else. */
function evaluate(src: string, p: string, env: Record<string, number>): Value {
  const list = src.match(/\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|[A-Za-z_]\w*|\S/g) ?? [];
  let i = 0;
  const take = (t: string) => { if (list[i++] !== t) throw new Unknown(); };
  const atom = (): Value => {
    const t = list[i++];
    let v: Value;
    if (t === '(') { v = sum(); take(')'); }
    else if (t === 'vec2') {
      take('(');
      const x = sum();
      let y = x;
      if (list[i] === ',') { i++; y = sum(); }
      take(')');
      if (Array.isArray(x) || Array.isArray(y)) throw new Unknown();
      v = [x, y];
    } else if (t !== undefined && /^\.?\d/.test(t)) v = num(Number(t));
    else if (t === p) v = [{ axis: 0, a: 1, add: [] }, { axis: 1, a: 1, add: [] }];
    else if (t !== undefined && Object.hasOwn(env, t)) v = num(env[t]!);
    else throw new Unknown();
    while (list[i] === '.') {
      const c = list[i + 1];
      if (!Array.isArray(v) || (c !== 'x' && c !== 'y')) throw new Unknown();
      v = v[c === 'x' ? 0 : 1];
      i += 2;
    }
    return v;
  };
  const product = (): Value => {
    let v = atom();
    while (list[i] === '*') { i++; v = both(v, atom(), times); }
    return v;
  };
  const sum = (): Value => {
    let v = product();
    while (list[i] === '+' || list[i] === '-') {
      const sign = list[i++] === '+' ? 1 : -1;
      v = both(v, product(), (a, b) => plus(a, b, sign));
    }
    return v;
  };
  const v = sum();
  if (i !== list.length) throw new Unknown();
  return v;
}

/** The noise that `expr` asks for, or null. `p` is the name of the pixel, `env` the values of the other names. */
export function noisePart(expr: string, p: string, env: Record<string, number>): NoisePart | null {
  const m = /^\s*(?:fbm\s*\(([\s\S]*),\s*([1-8])\s*\)|snoise\s*\(([\s\S]*)\))\s*$/.exec(expr);
  if (!m) return null;
  try {
    const at = evaluate(m[1] ?? m[3]!, p, env);
    if (!Array.isArray(at)) return null;
    const axis = (f: Float, is: 0 | 1): NoiseAxis => {
      if (f.axis !== is || f.add.length > 2) throw new Unknown();
      return { a: f.a, c: f.add[0] ?? 0, d: f.add[1] ?? 0 };
    };
    return { x: axis(at[0], 0), y: axis(at[1], 1), octaves: m[2] ? Number(m[2]) : 0 };
  } catch (e) {
    if (e instanceof Unknown) return null;
    throw e;
  }
}
