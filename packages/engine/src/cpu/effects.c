// Effects of the engine for a computer without a graphics card: the film pass with its bloom (post.ts) and the JPEG re-save (jpeg.ts).
// The same steps as the shaders, written for a CPU with SIMD. build.sh compiles it to effects.wasm. cpu.ts runs it.
//
// All rows go bottom to top, as WebGL holds a picture. A job is a list of steps. A step is a list of bands of rows that do not need each
// other, so any thread takes the next band. One memory is shared by all threads.
#include <stdint.h>

typedef float vf __attribute__((vector_size(16), aligned(4)));
typedef int32_t vi __attribute__((vector_size(16), aligned(4)));
typedef uint16_t vh __attribute__((vector_size(8), aligned(2)));
#define API __attribute__((visibility("default")))
#define INLINE static inline __attribute__((always_inline))

enum { W = 1920, H = 1080, PAD = 16, PW = W + 2 * PAD, PH = H + 2 * PAD, BAND = 16 };

// ---------------------------------------------------------------- pictures that the page writes and reads

/** The picture in: half floats, RGBA. */
API uint16_t input[W * H * 4] __attribute__((aligned(64)));
/** The HUD: sRGB bytes, RGBA. */
API uint8_t hud[W * H * 4] __attribute__((aligned(64)));
/** The film picture out: sRGB bytes, RGBA. */
API uint8_t film[W * H * 4] __attribute__((aligned(64)));
/** The JPEG picture out: half floats, RGBA. */
API uint16_t resaved[W * H * 4] __attribute__((aligned(64)));

/** The numbers of a film job. The names and the order are in cpu.ts. */
API struct {
  float exposure, bloom, halation, ca, grain, vignette, hud, fade, flash, time, zoom, invert, tone, shakeX, shakeY;
  float threshold, knee, radius, boneR, boneG, boneB, hasBloom, hasHud;
} P;
/** The numbers of a JPEG job: the grid offset, the scale of the tables, is it the first save, is it the last. */
API struct { float offX, offY, q, first, last; } J;

// ---------------------------------------------------------------- numbers

INLINE vf all(float x) { return x - (vf){0}; }
INLINE vf pick(vi m, vf a, vf b) { return (vf)(((vi)a & m) | ((vi)b & ~m)); }
INLINE vf vmin(vf a, vf b) { return pick(b < a, b, a); }
INLINE vf vmax(vf a, vf b) { return pick(a < b, b, a); }
INLINE vf clamp01(vf x) { return vmin(vmax(x, all(0)), all(1)); }
#ifdef __wasm_simd128__
#include <wasm_simd128.h>
INLINE vf vsqrt(vf x) { return (vf)wasm_f32x4_sqrt((v128_t)x); }
INLINE vf vfloor(vf x) { return (vf)wasm_f32x4_floor((v128_t)x); }
INLINE int any(vi m) { return wasm_v128_any_true((v128_t)m); }
#else
#include <smmintrin.h>
INLINE vf vsqrt(vf x) { return (vf)_mm_sqrt_ps((__m128)x); }
INLINE vf vfloor(vf x) { return (vf)_mm_floor_ps((__m128)x); }
INLINE int any(vi m) { return _mm_movemask_epi8((__m128i)m) != 0; }
#endif
INLINE float ffloor(float x) { return __builtin_floorf(x); }
INLINE vf fract(vf x) { return x - vfloor(x); }
INLINE vf mix(vf a, vf b, vf k) { return a * (1.0f - k) + b * k; }

/** e^x for x from -80 to 0, error under 3e-6 of the value. */
INLINE vf vexp(vf x) {
  x = vmax(x, all(-80)) * 1.44269504f;
  vf t = x + 12582912.0f; // (rounds to a whole number)
  vi n = (vi)t - 0x4B400000;
  vf f = x - (t - 12582912.0f);
  vf p = 1.0f + f * (0.69314718f + f * (0.24022651f + f * (0.05550411f + f * (0.00961813f + f * (0.00133336f + f * 0.000154f)))));
  return (vf)((vi)p + (n << 23));
}

/** 0..1 linear to sRGB. The powers are the polynomials of glsl/common.ts (SOFT_GL). */
INLINE vf encode(vf c) {
  const vf s = vsqrt(vsqrt(c));
  const vf p = (((((((0.116879769f * s - 0.642523944f) * s + 1.55738115f) * s - 2.21193361f) * s + 2.09177375f) * s - 1.50177312f) * s + 1.49037492f) * s + 0.102194205f) * s - 0.00237287511f;
  return pick(c < 0.0031308f, 12.92f * c, 1.055f * p - 0.055f);
}
INLINE vf decode(vf c) {
  const vf u = (c + 0.055f) / 1.055f, s = vsqrt(u);
  const vf p = (((((((-0.202523485f * s + 1.18512428f) * s - 3.05443954f) * s + 4.57597494f) * s - 4.44588375f) * s + 2.99662924f) * s - 1.55547631f) * s + 1.47565711f) * s + 0.0249375217f;
  return pick(c < 0.04045f, c / 12.92f, u * u * p);
}

// (small numbers go another way: as floats without a leading one they would take a core 100 cycles and more each)
INLINE vf fromHalf(const uint16_t *p) {
  const vi h = __builtin_convertvector(*(const vh *)p, vi), m = h & 0x7fff;
  const vf v = pick(m < 0x400, __builtin_convertvector(m, vf) * 5.9604644775390625e-8f, (vf)((m << 13) + (112 << 23)));
  return (vf)((vi)v | (h & 0x8000) << 16);
}
/** To half floats, 0 to 60000, to the nearest. */
INLINE vi toHalf(vf x) {
  x = vmin(vmax(x, all(0)), all(60000));
  const vi low = __builtin_convertvector(vmin(x, all(1)) * 16777216.0f + 0.5f, vi);
  return (vi)pick(x < 6.103515625e-5f, (vf)low, (vf)((((vi)x + 0x1000) >> 13) - (112 << 10)));
}
/** The value that a half float target would keep. */
INLINE vf half(vf x) {
  const vf t = x * 8193.0f;
  return t - (t - x);
}

/** 4 vectors with r, g, b, a of a pixel each <-> the vectors of r, g, b and a. */
#define TURN(a, b, c, d) do { \
  const vf t0 = __builtin_shufflevector(a, b, 0, 4, 1, 5), t1 = __builtin_shufflevector(c, d, 0, 4, 1, 5); \
  const vf t2 = __builtin_shufflevector(a, b, 2, 6, 3, 7), t3 = __builtin_shufflevector(c, d, 2, 6, 3, 7); \
  a = __builtin_shufflevector(t0, t1, 0, 1, 4, 5); b = __builtin_shufflevector(t0, t1, 2, 3, 6, 7); \
  c = __builtin_shufflevector(t2, t3, 0, 1, 4, 5); d = __builtin_shufflevector(t2, t3, 2, 3, 6, 7); } while (0)

/** A place on an axis of `n` texels between the texels a and a + 1 (clamped), as a linear texture read finds it. */
typedef struct { int a, b; float f; } At;
INLINE At place(float texel, int n) {
  const float x = texel - 0.5f, fl = ffloor(x);
  int a = (int)fl, b = a + 1;
  if (a < 0) a = 0; else if (a > n - 1) a = n - 1;
  if (b < 0) b = 0; else if (b > n - 1) b = n - 1;
  return (At){a, b, x - fl};
}

// ---------------------------------------------------------------- film: the picture as floats, and the bloom

enum { MIPS = 7 };
static float pic[W * H * 4] __attribute__((aligned(64)));
static const int mw[MIPS] = {960, 480, 240, 120, 60, 30, 15}, mh[MIPS] = {540, 270, 135, 67, 33, 16, 8};
enum { TEXELS = 960 * 540 + 480 * 270 + 240 * 135 + 120 * 67 + 60 * 33 + 30 * 16 + 15 * 8 };
static float mipStore[TEXELS * 4] __attribute__((aligned(64))), upStore[TEXELS * 4] __attribute__((aligned(64)));
static float haloLuma[120 * 67];
static float *mip(int i) { float *p = mipStore; for (int k = 0; k < i; k++) p += mw[k] * mh[k] * 4; return p; }
static float *up(int i) { float *p = upStore; for (int k = 0; k < i; k++) p += mw[k] * mh[k] * 4; return p; }

static void toFloats(int y0, int y1) {
  for (int i = y0 * W * 4; i < y1 * W * 4; i += 4) *(vf *)(pic + i) = fromHalf(input + i);
}

/** The first level: the mean of 4 x 4 px, and only what is over the threshold. */
static void prefilter(int y0, int y1) {
  float *out = mip(0) + y0 * 960 * 4;
  const float knee = P.knee, lo = P.threshold - knee;
  for (int y = y0; y < y1; y++) {
    const float *r[4];
    for (int k = 0; k < 4; k++) { int q = 2 * y - 1 + k; r[k] = pic + (q < 0 ? 0 : q > H - 1 ? H - 1 : q) * W * 4; }
#define COL(x) (*(const vf *)(r[0] + (x) * 4) + *(const vf *)(r[1] + (x) * 4) + *(const vf *)(r[2] + (x) * 4) + *(const vf *)(r[3] + (x) * 4))
    vf a = COL(0), b = a;
    for (int x = 0; x < 960; x++, out += 4) {
      const vf c = COL(2 * x + 1), d = x == 959 ? c : COL(2 * x + 2);
      vf m = vmin((a + b + c + d) * 0.0625f, all(40));
      a = c; b = d;
      float l = m[0] > m[1] ? m[0] : m[1];
      if (m[2] > l) l = m[2];
      float rq = l - lo;
      if (rq <= 0) { *(vf *)out = all(0); continue; }
      if (rq > 2 * knee) rq = 2 * knee;
      rq = rq * rq / (4 * knee + 1e-5f);
      const float over = l - P.threshold;
      *(vf *)out = half(m * ((rq > over ? rq : over) / (l > 1e-5f ? l : 1e-5f)));
    }
#undef COL
  }
}

/** Level i from level i - 1: 13 reads (Jimenez 2014). */
static void down(int i, int y0, int y1) {
  const int w = mw[i], h = mh[i], sw = mw[i - 1], sh = mh[i - 1];
  const float *src = mip(i - 1);
  float *out = mip(i) + y0 * w * 4;
  At col[960 / 2][5];
  for (int x = 0; x < w; x++) for (int k = 0; k < 5; k++) col[x][k] = place((x + 0.5f) / w * sw + (k - 2), sw);
  static const float weight[5][5] = { // the reads of the shader with their weights, by row and column
    {0.03125f, 0, 0.0625f, 0, 0.03125f}, {0, 0.125f, 0, 0.125f, 0}, {0.0625f, 0, 0.125f, 0, 0.0625f}, {0, 0.125f, 0, 0.125f, 0}, {0.03125f, 0, 0.0625f, 0, 0.03125f}};
  for (int y = y0; y < y1; y++) for (int x = 0; x < w; x++, out += 4) {
    vf sum = all(0);
    for (int j = 0; j < 5; j++) {
      const At v = place((y + 0.5f) / h * sh + (j - 2), sh);
      const float *r0 = src + v.a * sw * 4, *r1 = src + v.b * sw * 4;
      for (int k = j & 1; k < 5; k += 2) {
        const At u = col[x][k];
        const vf a = *(const vf *)(r0 + u.a * 4), b = *(const vf *)(r0 + u.b * 4), c = *(const vf *)(r1 + u.a * 4), d = *(const vf *)(r1 + u.b * 4);
        const vf t = a + (b - a) * u.f, s = c + (d - c) * u.f;
        sum += (t + (s - t) * v.f) * weight[j][k];
      }
    }
    *(vf *)out = half(sum);
  }
}

/** Sum level i: its own level, and the level under it through a tent of 9 reads (the reads split into rows and columns). */
static void upward(int i, int y0, int y1) {
  const int w = mw[i], h = mh[i], sw = mw[i + 1], sh = mh[i + 1];
  const float *src = i == MIPS - 2 ? mip(MIPS - 1) : up(i + 1), *own = mip(i) + y0 * w * 4;
  float *out = up(i) + y0 * w * 4, line[480 * 4];
  At col[960][3];
  for (int x = 0; x < w; x++) for (int k = 0; k < 3; k++) col[x][k] = place((x + 0.5f) / w * sw + (k - 1) * P.radius, sw);
  for (int y = y0; y < y1; y++) {
    At v[3];
    for (int k = 0; k < 3; k++) v[k] = place((y + 0.5f) / h * sh + (k - 1) * P.radius, sh);
    for (int x = 0; x < sw * 4; x += 4) {
      vf s = all(0);
      for (int k = 0; k < 3; k++) {
        const vf a = *(const vf *)(src + v[k].a * sw * 4 + x), b = *(const vf *)(src + v[k].b * sw * 4 + x);
        s += (a + (b - a) * v[k].f) * (k == 1 ? 0.5f : 0.25f);
      }
      *(vf *)(line + x) = s;
    }
    for (int x = 0; x < w; x++, out += 4, own += 4) {
      vf s = all(0);
      for (int k = 0; k < 3; k++) {
        const At u = col[x][k];
        const vf a = *(const vf *)(line + u.a * 4), b = *(const vf *)(line + u.b * 4);
        s += (a + (b - a) * u.f) * (k == 1 ? 0.5f : 0.25f);
      }
      *(vf *)out = half(*(const vf *)own + s);
    }
  }
}

static void halo(void) {
  const float *s = up(3);
  for (int i = 0; i < 120 * 67; i++) haloLuma[i] = s[i * 4] * 0.2126f + s[i * 4 + 1] * 0.7152f + s[i * 4 + 2] * 0.0722f;
}

// ---------------------------------------------------------------- film: the last pass

static float linearOf[256];
static void tables(void) {
  for (int i = 0; i < 256; i++) linearOf[i] = decode(all(i / 255.0f))[0];
}

INLINE vf hash12(vf x, vf y) {
  vf a = fract(x * 0.1031f), b = fract(y * 0.1031f), c = a;
  const vf d = a * (b + 33.33f) + b * (c + 33.33f) + c * (a + 33.33f);
  a += d; b += d; c += d;
  return fract((a + b) * c);
}

INLINE void shoulder(vf *r, vf *g, vf *b) {
  const float k = 0.72f;
  const vf top = vmax(vmax(*r, *g), *b);
  if (!any(top >= k)) return;
#define BEND(x) x = pick(x >= k, k + (1 - k) * (1.0f - vexp(-(x - k) / (1 - k))), x)
  BEND(*r); BEND(*g); BEND(*b);
#undef BEND
  if (!any(top > 2.0f)) return;
  vf t = clamp01((top - 2.0f) / 10.0f);
  t = t * t * (3.0f - 2.0f * t) * 0.85f;
  *r = mix(*r, all(1), t); *g = mix(*g, all(1), t); *b = mix(*b, all(1), t);
}

static float fractf(float x) { return x - ffloor(x); }

/** One channel of the picture at 4 places. */
INLINE vf read4(int ch, vf tx, vf ty) {
  const vf x = tx - 0.5f, y = ty - 0.5f, fx = vfloor(x), fy = vfloor(y);
  const vf hx = all(W - 1), hy = all(H - 1), z = all(0);
  const vi x0 = __builtin_convertvector(vmin(vmax(fx, z), hx), vi), x1 = __builtin_convertvector(vmin(vmax(fx + 1.0f, z), hx), vi);
  const vi y0 = __builtin_convertvector(vmin(vmax(fy, z), hy), vi) * W, y1 = __builtin_convertvector(vmin(vmax(fy + 1.0f, z), hy), vi) * W;
  const vi ia = (y0 + x0) * 4 + ch, ib = (y0 + x1) * 4 + ch, ic = (y1 + x0) * 4 + ch, id = (y1 + x1) * 4 + ch;
#define GET(i) ((vf){pic[i[0]], pic[i[1]], pic[i[2]], pic[i[3]]})
  const vf a = GET(ia), b = GET(ib), c = GET(ic), d = GET(id), u = x - fx;
#undef GET
  const vf t = a + (b - a) * u, s = c + (d - c) * u;
  return t + (s - t) * (y - fy);
}

static void finish(int y0, int y1) {
  const vf ramp = {0.5f, 1.5f, 2.5f, 3.5f};
  // the picture lies on the pixels when the frame does not move
  const int still = P.zoom == 1 && P.shakeX == 0 && P.shakeY == 0;
  const int fringe = P.ca != 0, bloom = P.hasBloom != 0, grain = P.grain != 0, vign = P.vignette != 0, hasHud = P.hasHud != 0;
  At bx[W], hx[W], sx[W];
  for (int x = 0; x < W; x++) {
    const float u = ((x + 0.5f) / W - 0.5f) / P.zoom + 0.5f - P.shakeX / W;
    bx[x] = place(u * 960, 960); hx[x] = place(u * 120, 120); sx[x] = place(u * W, W);
  }
  float glow[960 * 4], ha[120];
  const float g1x = fractf(P.time * 13.37f) * 1000, g2x = fractf(P.time * 7.13f) * 1000, light = 1 - P.fade;
  for (int y = y0; y < y1; y++) {
    uint32_t *out = (uint32_t *)film + y * W;
    const float vy = ((y + 0.5f) / H - 0.5f) / P.zoom + 0.5f - P.shakeY / H, dy = vy - 0.5f;
    const At sy = place(vy * H, H);
    if (bloom) {
      const At by = place(vy * 540, 540), hy = place(vy * 67, 67);
      const float *a = up(0) + by.a * 960 * 4, *b = up(0) + by.b * 960 * 4;
      for (int x = 0; x < 960 * 4; x += 4) *(vf *)(glow + x) = (*(const vf *)(a + x) + (*(const vf *)(b + x) - *(const vf *)(a + x)) * by.f) * P.bloom;
      for (int x = 0; x < 120; x++) ha[x] = (haloLuma[hy.a * 120 + x] + (haloLuma[hy.b * 120 + x] - haloLuma[hy.a * 120 + x]) * hy.f) * P.halation;
    }
    const float *row = pic + y * W * 4, *sa = pic + sy.a * W * 4, *sb = pic + sy.b * W * 4;
    for (int x = 0; x < W; x += 4) {
      vf r, g, b, a;
      if (still) { r = *(const vf *)(row + x * 4); g = *(const vf *)(row + x * 4 + 4); b = *(const vf *)(row + x * 4 + 8); a = *(const vf *)(row + x * 4 + 12); }
      else {
        vf v[4];
        for (int k = 0; k < 4; k++) {
          const At u = sx[x + k];
          const vf p = *(const vf *)(sa + u.a * 4), q = *(const vf *)(sa + u.b * 4), m = *(const vf *)(sb + u.a * 4), n = *(const vf *)(sb + u.b * 4);
          const vf t = p + (q - p) * u.f, s = m + (n - m) * u.f;
          v[k] = t + (s - t) * sy.f;
        }
        r = v[0]; g = v[1]; b = v[2]; a = v[3];
      }
      TURN(r, g, b, a);
      const vf fx = (float)x + ramp, dx = (fx / W - 0.5f) / P.zoom - P.shakeX / W;
      if (fringe) {
        const vf ax = dx * ((float)W / H), r2 = ax * ax + dy * dy, k = r2 * P.ca / (float)W * 4.0f;
        const vf ox = dx * k * (float)W, oy = dy * k * (float)H, tx = (dx + 0.5f) * (float)W, ty = all(vy * H);
        r = read4(0, tx + ox, ty + oy);
        b = read4(2, tx - ox, ty - oy);
      }
      if (bloom) {
        vf v[4], h;
        for (int k = 0; k < 4; k++) {
          const At u = bx[x + k], q = hx[x + k];
          const vf p = *(const vf *)(glow + u.a * 4);
          v[k] = p + (*(const vf *)(glow + u.b * 4) - p) * u.f;
          h[k] = ha[q.a] + (ha[q.b] - ha[q.a]) * q.f;
        }
        TURN(v[0], v[1], v[2], v[3]);
        r += v[0] + h; g += v[1] + 0.18f * h; b += v[2] + 0.04f * h;
      }
      r *= P.exposure; g *= P.exposure; b *= P.exposure;
      if (hasHud) {
        const uint8_t *h = hud + (y * W + x) * 4;
        if (h[3] | h[7] | h[11] | h[15] | h[0] | h[4] | h[8] | h[12]) {
          vf hr, hg, hb, ha4;
          for (int k = 0; k < 4; k++) { hr[k] = linearOf[h[k * 4]]; hg[k] = linearOf[h[k * 4 + 1]]; hb[k] = linearOf[h[k * 4 + 2]]; ha4[k] = h[k * 4 + 3] / 255.0f; }
          const vf over = 1.0f / vmax(ha4, all(1e-4f)), k = ha4 * P.hud;
          r = mix(r, hr * over, k); g = mix(g, hg * over, k); b = mix(b, hb * over, k);
        }
      }
      if (P.tone >= 1) shoulder(&r, &g, &b);
      else {
        vf r1 = r, g1 = g, b1 = b;
        shoulder(&r1, &g1, &b1);
        r = mix(r, r1, all(P.tone)); g = mix(g, g1, all(P.tone)); b = mix(b, b1, all(P.tone));
      }
      if (P.invert != 0) { const vf k = all(P.invert); r = mix(r, 0.8515f - r * 0.84f, k); g = mix(g, 0.8515f - g * 0.84f, k); b = mix(b, 0.8515f - b * 0.84f, k); }
      r += P.boneR * P.flash; g += P.boneG * P.flash; b += P.boneB * P.flash;
      if (vign) {
        const vf t = clamp01((vsqrt(dx * dx + dy * dy * 0.64f) - 0.95f) / (0.25f - 0.95f)), v = 1.0f + (t * t * (3.0f - 2.0f * t) - 1.0f) * P.vignette;
        r *= v; g *= v; b *= v;
      }
      r = encode(clamp01(r * light)); g = encode(clamp01(g * light)); b = encode(clamp01(b * light));
      const vf fy = all(y + 0.5f);
      if (grain) {
        const vf g1 = hash12(fx + g1x, fy + g1x) - 0.5f, g2 = hash12(vfloor(fx * 0.5f) + g2x, vfloor(fy * 0.5f) + g2x) - 0.5f;
        const vf lm = r * 0.2126f + g * 0.7152f + b * 0.0722f, n = (g1 * 0.6f + g2 * 0.4f) * (P.grain * (0.55f + 1.2f * lm * (1.0f - lm)));
        r += n; g += n; b += n;
      }
      const vf d = (hash12(fx * 1.37f + P.time, fy * 1.37f + P.time) - 0.5f) / 255.0f;
#define BYTE(v) __builtin_convertvector(clamp01(v + d) * 255.0f + 0.5f, vi)
      *(vi *)(out + x) = BYTE(r) | BYTE(g) << 8 | BYTE(b) << 16 | (int)0xff000000;
#undef BYTE
    }
  }
}

// ---------------------------------------------------------------- JPEG

/** The padded picture, linear, as planes: what a save reads and writes. */
static float plane[3][PW * PH] __attribute__((aligned(64)));
// the blocks: the luma, and the two chroma at half the size, in whole blocks of 16. A grid with an offset starts before the picture
enum { YW = PW + 16, YH = PH + 24, CW = YW / 2, CH = YH / 2 };
static float luma[YW * YH] __attribute__((aligned(64))), chroma[2][CW * CH] __attribute__((aligned(64)));
static const uint8_t QL[64] = {16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99};
static const uint8_t QC[32] = {17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99};
static float ql[64], qc[64];

static void quants(void) {
  for (int i = 0; i < 64; i++) {
    const float a = ffloor(QL[i] * J.q + 0.5f), b = ffloor((i < 32 ? QC[i] : 99) * J.q + 0.5f);
    ql[i] = a < 1 ? 1 : a; qc[i] = b < 1 ? 1 : b;
  }
}

/** The input with its edge pixels repeated PAD px to each side. */
static void padded(int y0, int y1) {
  for (int y = y0; y < y1; y++) {
    const int sy = y < PAD ? 0 : y > H + PAD - 1 ? H - 1 : y - PAD;
    const uint16_t *in = input + sy * W * 4;
    float *r = plane[0] + y * PW, *g = plane[1] + y * PW, *b = plane[2] + y * PW;
    for (int x = 0; x < W; x += 4) {
      vf p = fromHalf(in + x * 4), q = fromHalf(in + x * 4 + 4), s = fromHalf(in + x * 4 + 8), t = fromHalf(in + x * 4 + 12);
      TURN(p, q, s, t);
      *(vf *)(r + PAD + x) = p; *(vf *)(g + PAD + x) = q; *(vf *)(b + PAD + x) = s;
    }
    for (int x = 0; x < PAD; x++) {
      r[x] = r[PAD]; g[x] = g[PAD]; b[x] = b[PAD];
      r[PAD + W + x] = r[PAD + W - 1]; g[PAD + W + x] = g[PAD + W - 1]; b[PAD + W + x] = b[PAD + W - 1];
    }
  }
}

INLINE int hold(int v, int n) { return v < 0 ? 0 : v > n - 1 ? n - 1 : v; }

// cos((2 x + 1) k pi / 16) / 2, and the first row / sqrt(2): the even and the odd half of an 8 point DCT
#define C1 0.490392640f
#define C2 0.461939766f
#define C3 0.415734806f
#define C4 0.353553391f
#define C5 0.277785117f
#define C6 0.191341716f
#define C7 0.097545161f
INLINE void dct(vf *v) {
  const vf s0 = v[0] + v[7], s1 = v[1] + v[6], s2 = v[2] + v[5], s3 = v[3] + v[4], d0 = v[0] - v[7], d1 = v[1] - v[6], d2 = v[2] - v[5], d3 = v[3] - v[4];
  const vf a = s0 + s3, b = s1 + s2, c = s0 - s3, d = s1 - s2;
  v[0] = (a + b) * C4; v[4] = (a - b) * C4; v[2] = c * C2 + d * C6; v[6] = c * C6 - d * C2;
  v[1] = d0 * C1 + d1 * C3 + d2 * C5 + d3 * C7;
  v[3] = d0 * C3 - d1 * C7 - d2 * C1 - d3 * C5;
  v[5] = d0 * C5 - d1 * C1 + d2 * C7 + d3 * C3;
  v[7] = d0 * C7 - d1 * C5 + d2 * C3 - d3 * C1;
}
INLINE void idct(vf *v) {
  const vf a = (v[0] + v[4]) * C4, b = (v[0] - v[4]) * C4, c = v[2] * C2 + v[6] * C6, d = v[2] * C6 - v[6] * C2;
  const vf e0 = a + c, e3 = a - c, e1 = b + d, e2 = b - d;
  const vf o0 = v[1] * C1 + v[3] * C3 + v[5] * C5 + v[7] * C7, o1 = v[1] * C3 - v[3] * C7 - v[5] * C1 - v[7] * C5;
  const vf o2 = v[1] * C5 - v[3] * C1 + v[5] * C7 + v[7] * C3, o3 = v[1] * C7 - v[3] * C5 + v[5] * C3 - v[7] * C1;
  v[0] = e0 + o0; v[7] = e0 - o0; v[1] = e1 + o1; v[6] = e1 - o1; v[2] = e2 + o2; v[5] = e2 - o2; v[3] = e3 + o3; v[4] = e3 - o3;
}
/** v[row] and v[row + 8] are the left and the right half of a row: rows <-> columns. */
INLINE void turn8(vf *v) {
  TURN(v[0], v[1], v[2], v[3]); TURN(v[4], v[5], v[6], v[7]); TURN(v[8], v[9], v[10], v[11]); TURN(v[12], v[13], v[14], v[15]);
  for (int i = 0; i < 4; i++) { const vf t = v[4 + i]; v[4 + i] = v[8 + i]; v[8 + i] = t; }
}
INLINE void keep(vf *v) { for (int i = 0; i < 16; i++) v[i] = half(v[i]); }

/** A block through the DCT, the table and back. The steps between round to half floats, as the targets of the shaders do. */
static void block(float *p, int stride, const float *q) {
  vf v[16];
  for (int y = 0; y < 8; y++) { v[y] = *(vf *)(p + y * stride); v[y + 8] = *(vf *)(p + y * stride + 4); }
  turn8(v); dct(v); dct(v + 8); keep(v); // along the rows: v[k] holds coefficient k of the rows 0 to 3
  turn8(v); dct(v); dct(v + 8);          // along the columns: v[l] holds the coefficients (0 to 3, l)
  for (int l = 0; l < 8; l++) {
    const vf a = *(const vf *)(q + l * 8), b = *(const vf *)(q + l * 8 + 4);
    v[l] = vfloor(v[l] / a + 0.5f) * a; v[l + 8] = vfloor(v[l + 8] / b + 0.5f) * b;
  }
  keep(v); idct(v); idct(v + 8); keep(v);
  turn8(v); idct(v); idct(v + 8); turn8(v);
  for (int y = 0; y < 8; y++) { *(vf *)(p + y * stride) = v[y]; *(vf *)(p + y * stride + 4) = v[y + 8]; }
}

/** Rows y0 to y1 (whole blocks of 16) of the grid: the planes, then their blocks. The grid starts at (offX, offY) - 16 px of the picture. */
static void encodeRows(int y0, int y1) {
  const int ox = (int)J.offX - 16, oy = (int)J.offY - 16;
  float line[3][YW + 8];
  for (int y = y0; y < y1; y += 2) {
    float sum[3][YW + 8];
    for (int k = 0; k < 2; k++) {
      const int sy = hold(y + k + oy, PH) * PW;
      for (int c = 0; c < 3; c++) {
        const float *s = plane[c] + sy;
        float *l = line[c];
        const int from = -ox, to = PW - ox < YW ? PW - ox : YW;
        for (int x = 0; x < from; x++) l[x] = s[0];
        for (int x = from; x < to; x++) l[x] = s[x + ox];
        for (int x = to; x < YW; x++) l[x] = s[PW - 1];
        if (k) for (int x = 0; x < YW; x += 4) *(vf *)(sum[c] + x) += *(vf *)(l + x);
        else for (int x = 0; x < YW; x += 4) *(vf *)(sum[c] + x) = *(vf *)(l + x);
      }
      float *Y = luma + (y + k) * YW;
      for (int x = 0; x < YW; x += 4)
        *(vf *)(Y + x) = (encode(clamp01(*(vf *)(line[0] + x))) * 0.299f + encode(clamp01(*(vf *)(line[1] + x))) * 0.587f + encode(clamp01(*(vf *)(line[2] + x))) * 0.114f) * 255.0f - 128.0f;
    }
    float *B = chroma[0] + (y >> 1) * CW, *R = chroma[1] + (y >> 1) * CW;
    for (int x = 0; x < CW; x += 4) {
      vf m[3];
      for (int c = 0; c < 3; c++) {
        const vf a = *(vf *)(sum[c] + 2 * x), b = *(vf *)(sum[c] + 2 * x + 4);
        m[c] = encode(clamp01((__builtin_shufflevector(a, b, 0, 2, 4, 6) + __builtin_shufflevector(a, b, 1, 3, 5, 7)) * 0.25f)) * 255.0f;
      }
      *(vf *)(B + x) = m[0] * -0.168736f + m[1] * -0.331264f + m[2] * 0.5f;
      *(vf *)(R + x) = m[0] * 0.5f + m[1] * -0.418688f + m[2] * -0.081312f;
    }
  }
  for (int y = y0; y < y1; y += 8) for (int x = 0; x < YW; x += 8) block(luma + y * YW + x, YW, ql);
  for (int y = y0 >> 1; y < y1 >> 1; y += 8) for (int x = 0; x < CW; x += 8) { block(chroma[0] + y * CW + x, CW, qc); block(chroma[1] + y * CW + x, CW, qc); }
}

/** Rows y0 to y1 of the padded picture (or of the frame, the last time) from the blocks. */
static void decodeRows(int y0, int y1) {
  const int ox = (int)J.offX - 16, oy = (int)J.offY - 16, last = J.last != 0, w = last ? W : PW, in = last ? PAD : 0;
  for (int y = y0; y < y1; y++) {
    const int gy = y + in - oy, gx = in - ox;
    const float *Y = luma + gy * YW + gx, *B = chroma[0] + (gy >> 1) * CW, *R = chroma[1] + (gy >> 1) * CW;
    for (int x = 0; x < w; x += 4) {
      const int a = (gx + x) >> 1, b = (gx + x + 1) >> 1, c = (gx + x + 2) >> 1, d = (gx + x + 3) >> 1;
      const vf l = *(const vf *)(Y + x) + 128.0f, u = {B[a], B[b], B[c], B[d]}, v = {R[a], R[b], R[c], R[d]};
      vf r = half(decode(clamp01((l + 1.402f * v) / 255.0f))), g = half(decode(clamp01((l - 0.344136f * u - 0.714136f * v) / 255.0f))), e = half(decode(clamp01((l + 1.772f * u) / 255.0f)));
      if (last) {
        vf one = all(1);
        TURN(r, g, e, one);
        const vi t[4] = {toHalf(r), toHalf(g), toHalf(e), toHalf(one)};
        uint16_t *out = resaved + (y * W + x) * 4;
        for (int k = 0; k < 4; k++) *(vh *)(out + k * 4) = __builtin_convertvector(t[k], vh);
      } else {
        *(vf *)(plane[0] + y * PW + x) = r; *(vf *)(plane[1] + y * PW + x) = g; *(vf *)(plane[2] + y * PW + x) = e;
      }
    }
  }
}

// ---------------------------------------------------------------- noise

/** One to four noises for each pixel: `snoise` or `fbm` of glsl/common.ts. N[0]: how many. Then for each: a, c and d of x, those of y (the place is ((px * a) + c) + d), octaves (0: one snoise). */
API float N[1 + 4 * 7];
/** The numbers out: one, two or four floats for a pixel. */
API float noise[W * H * 4] __attribute__((aligned(64)));
// the shader works its gradients out from a hash of the cell. All of them fit in tables
static int hashOf[600], hashed;
static float gradX[600], gradY[600];

static void noiseTables(void) {
  // (as the shader rounds it: a multiple of 289 can give 289 and not 0)
  for (int i = 0; i < 600; i++) { const float v = (i * 34.0f + 10.0f) * i; hashOf[i] = (int)(v - ffloor(v * (1 / 289.0f)) * 289.0f); }
  for (int i = 0; i < 600; i++) {
    const float x = 2 * fractf(hashOf[i] * 0.024390243902439f) - 1, h = (x < 0 ? -x : x) - 0.5f, a = x - ffloor(x + 0.5f);
    const float n = 1.79284291400159f - 0.85373472095314f * (a * a + h * h);
    gradX[i] = a * n; gradY[i] = h * n;
  }
}

INLINE vf corner(vf x, vf y, vf gx, vf gy) {
  vf m = vmax(0.5f - (x * x + y * y), all(0));
  m = m * m;
  return m * m * (gx * x + gy * y);
}

/** Simplex noise at 4 places. */
INLINE vf snoise(vf x, vf y) {
  const float F = 0.366025403784439f, G = 0.211324865405187f, G2 = -0.577350269189626f;
  const vf skew = x * F + y * F;
  const vf ix = vfloor(x + skew), iy = vfloor(y + skew), back = ix * G + iy * G, x0 = x - ix + back, y0 = y - iy + back;
  const vi right = x0 > y0;
  const vi cx = __builtin_convertvector(ix - vfloor(ix * (1 / 289.0f)) * 289.0f, vi), cy = __builtin_convertvector(iy - vfloor(iy * (1 / 289.0f)) * 289.0f, vi);
  vf ax, ay, bx, by, dx, dy;
#define CELL(k) \
    const int X = cx[k], Y = cy[k], R = -right[k]; \
    const int a = hashOf[Y] + X, b = hashOf[Y + 1 - R] + X + R, d = hashOf[Y + 1] + X + 1;
  if (!any((cx ^ cx[0]) | (cy ^ cy[0]) | (right ^ right[0]))) {
    CELL(0)
    ax = all(gradX[a]); ay = all(gradY[a]); bx = all(gradX[b]); by = all(gradY[b]); dx = all(gradX[d]); dy = all(gradY[d]);
  } else for (int k = 0; k < 4; k++) {
    CELL(k)
    ax[k] = gradX[a]; ay[k] = gradY[a]; bx[k] = gradX[b]; by[k] = gradY[b]; dx[k] = gradX[d]; dy[k] = gradY[d];
  }
#undef CELL
  const vf one = all(1), zero = all(0);
  return 130.0f * (corner(x0, y0, ax, ay) + corner(x0 + G - pick(right, one, zero), y0 + G - pick(right, zero, one), bx, by) + corner(x0 + G2, y0 + G2, dx, dy));
}

static void noiseRows(int y0, int y1) {
  const int n = (int)N[0], c = n == 3 ? 4 : n;
  const float cs = 0.825335614909678f, sn = 0.564642473395035f; // (rot2(0.6))
  for (int k = 0; k < c; k++) {
    const float *q = N + 1 + k * 7;
    for (int y = y0; y < y1; y++) {
      float *out = noise + y * W * c + k;
      if (k >= n) { for (int x = 0; x < W; x++) out[x * c] = 0; continue; }
      const vf py = all((y + 0.5f) * q[3] + q[4] + q[5]);
      for (int x = 0; x < W; x += 4) {
        vf u = ((float)x + (vf){0.5f, 1.5f, 2.5f, 3.5f}) * q[0] + q[1] + q[2], v = py, sum = all(0);
        if (q[6] == 0) sum = snoise(u, v);
        else {
          float a = 0.5f;
          for (int o = 0; o < (int)q[6]; o++) {
            sum += a * snoise(u, v);
            const vf t = (cs * u + sn * v) * 2.03f + 11.7f;
            v = (cs * v - sn * u) * 2.03f + 11.7f; u = t;
            a *= 0.5f;
          }
        }
        for (int i = 0; i < 4; i++) out[(x + i) * c] = sum[i];
      }
    }
  }
}

// ---------------------------------------------------------------- jobs

enum { FLOATS, PREFILTER, DOWN, UP, FINISH, PADDED, ENCODE, DECODE, NOISE };
static int step, level, rows, per;
static int next = 1 << 30, done, total, inside;
/** Goes up with each step: a thread that waits on it wakes. */
API int32_t bell;
/** 1: the threads end. */
API int32_t closing;

static void band(int k) {
  const int y0 = k * per, y1 = y0 + per < rows ? y0 + per : rows;
  switch (step) {
    case FLOATS: toFloats(y0, y1); break;
    case PREFILTER: prefilter(y0, y1); break;
    case DOWN: down(level, y0, y1); break;
    case UP: upward(level, y0, y1); break;
    case FINISH: finish(y0, y1); break;
    case PADDED: padded(y0, y1); break;
    case ENCODE: encodeRows(y0, y1); break;
    case DECODE: decodeRows(y0, y1); break;
    case NOISE: noiseRows(y0, y1); break;
  }
}

/** Takes bands until none is left. */
static void take(void) {
  for (;;) {
    const int k = __atomic_fetch_add(&next, 1, __ATOMIC_SEQ_CST);
    if (k >= __atomic_load_n(&total, __ATOMIC_SEQ_CST) || k >= 1 << 29) return;
    band(k);
    __atomic_fetch_add(&done, 1, __ATOMIC_SEQ_CST);
  }
}

/** One step on all threads. The caller works too, and returns when the step is complete. */
static void run(int s, int lv, int n, int h) {
  // (no thread may be inside from the step before: then nobody reads what changes here)
  while (__atomic_load_n(&inside, __ATOMIC_SEQ_CST)) {}
  step = s; level = lv; rows = n; per = h; done = 0;
  __atomic_store_n(&total, (n + h - 1) / h, __ATOMIC_SEQ_CST);
  __atomic_store_n(&next, 0, __ATOMIC_SEQ_CST);
#ifdef __wasm__
  __atomic_fetch_add(&bell, 1, __ATOMIC_SEQ_CST);
  __builtin_wasm_memory_atomic_notify(&bell, 64);
#endif
  take();
  while (__atomic_load_n(&done, __ATOMIC_SEQ_CST) < total) {}
  __atomic_store_n(&next, 1 << 30, __ATOMIC_SEQ_CST);
}

#ifdef __wasm__
/** The loop of a thread. It returns when `closing` is 1. */
API void serve(void) {
  int seen = 0;
  while (!__atomic_load_n(&closing, __ATOMIC_SEQ_CST)) {
    __atomic_fetch_add(&inside, 1, __ATOMIC_SEQ_CST);
    take();
    __atomic_fetch_sub(&inside, 1, __ATOMIC_SEQ_CST);
    // the steps of a job follow each other at once: look for the next one for a moment before the thread sleeps
    int now = seen;
    for (int i = 0; i < 20000 && now == seen; i++) now = __atomic_load_n(&bell, __ATOMIC_SEQ_CST);
    if (now == seen) { __builtin_wasm_memory_atomic_wait32(&bell, seen, -1); now = __atomic_load_n(&bell, __ATOMIC_SEQ_CST); }
    seen = now;
  }
}
#endif

/** `input`, `hud` and P to `film`. */
API void drawFilm(void) {
  if (!linearOf[255]) tables();
  run(FLOATS, 0, H, BAND);
  if (P.hasBloom != 0) {
    run(PREFILTER, 0, 540, BAND);
    for (int i = 1; i < MIPS; i++) run(DOWN, i, mh[i], i < 3 ? BAND : 1 << 20);
    for (int i = MIPS - 2; i >= 0; i--) run(UP, i, mh[i], i < 3 ? BAND : 1 << 20);
    halo();
  }
  run(FINISH, 0, H, BAND);
}

/** N to `noise`. */
API void drawNoise(void) {
  if (!hashed) { noiseTables(); hashed = 1; }
  run(NOISE, 0, H, BAND);
}

/** One save of the padded picture: from `input` the first time, to `resaved` the last time. */
API void saveJpeg(void) {
  quants();
  if (J.first != 0) run(PADDED, 0, PH, BAND);
  run(ENCODE, 0, YH, BAND);
  run(DECODE, 0, J.last != 0 ? H : PH, BAND);
}
