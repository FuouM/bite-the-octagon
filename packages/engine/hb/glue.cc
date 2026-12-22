/* C glue between HarfBuzz (harfbuzz-world.cc) and packages/engine/src/hbtext.ts.
 *
 * Every export works on wasm memory: JS writes inputs with hbg_malloc and
 * reads results from the pointers that the functions return. Results live
 * in one buffer per kind and stay valid until the next call of that kind.
 *
 * Path command stream (outline output and gpu path input), floats:
 *   0 x y        move to
 *   1 x y        line to
 *   2 cx cy x y  quadratic to
 *   3 c1x c1y c2x c2y x y  cubic to
 *   4            close path
 */

#include "hb.h"
#include "hb-gpu.h"
#include <stdlib.h>
#include <string.h>

#define EXPORT(name) extern "C" __attribute__ ((export_name (#name), used))

struct fbuf_t
{
  float *v = nullptr;
  unsigned n = 0, cap = 0;
  void push (float x)
  {
    if (n == cap)
    {
      cap = cap ? cap * 2 : 1024;
      v = (float *) realloc (v, cap * sizeof (float));
    }
    v[n++] = x;
  }
};

static fbuf_t g_path;
static hb_buffer_t *g_buf;
static int32_t *g_shape_out;
static unsigned g_shape_cap;
static hb_gpu_draw_t *g_gpu;
static hb_blob_t *g_gpu_blob;
static int32_t g_ext[4];

EXPORT (hbg_malloc) void *hbg_malloc (unsigned n) { return malloc (n); }
EXPORT (hbg_free) void hbg_free (void *p) { free (p); }

/* Font from bytes. The data must stay alive: hb keeps a pointer to it and
 * frees it with the face. */
EXPORT (hbg_font_create) hb_font_t *
hbg_font_create (char *data, unsigned len)
{
  hb_blob_t *blob = hb_blob_create (data, len, HB_MEMORY_MODE_READONLY, data, free);
  hb_face_t *face = hb_face_create (blob, 0);
  hb_blob_destroy (blob);
  hb_font_t *font = hb_font_create (face);
  hb_face_destroy (face);
  return font;
}

EXPORT (hbg_font_upem) unsigned
hbg_font_upem (hb_font_t *font)
{
  return hb_face_get_upem (hb_font_get_face (font));
}

/* vars: n pairs of (uint32 tag, float value), the hb_variation_t layout. */
EXPORT (hbg_font_set_variations) void
hbg_font_set_variations (hb_font_t *font, const hb_variation_t *vars, unsigned n)
{
  hb_font_set_variations (font, vars, n);
}

/* Shape UTF-16 text. features: comma-separated hb feature strings or null.
 * dir: 0 ltr, 1 ttb. Returns the glyph count; hbg_shape_out holds
 * 6 int32 per glyph: gid, cluster, x_offset, y_offset, x_advance, y_advance. */
EXPORT (hbg_shape) unsigned
hbg_shape (hb_font_t *font, const uint16_t *text, unsigned len, const char *features, int dir)
{
  if (!g_buf) g_buf = hb_buffer_create ();
  hb_buffer_clear_contents (g_buf);
  hb_buffer_add_utf16 (g_buf, text, len, 0, len);
  hb_buffer_set_language (g_buf, hb_language_from_string ("ja", -1));
  hb_buffer_guess_segment_properties (g_buf);
  if (dir == 1) hb_buffer_set_direction (g_buf, HB_DIRECTION_TTB);

  hb_feature_t feats[32];
  unsigned nf = 0;
  if (features)
  {
    const char *p = features;
    while (*p && nf < 32)
    {
      const char *e = strchr (p, ',');
      int l = e ? (int) (e - p) : (int) strlen (p);
      if (l > 0 && hb_feature_from_string (p, l, &feats[nf])) nf++;
      if (!e) break;
      p = e + 1;
    }
  }
  hb_shape (font, g_buf, feats, nf);

  unsigned n;
  hb_glyph_info_t *info = hb_buffer_get_glyph_infos (g_buf, &n);
  hb_glyph_position_t *pos = hb_buffer_get_glyph_positions (g_buf, nullptr);
  if (n * 6 > g_shape_cap)
  {
    g_shape_cap = n * 6;
    g_shape_out = (int32_t *) realloc (g_shape_out, g_shape_cap * sizeof (int32_t));
  }
  for (unsigned i = 0; i < n; i++)
  {
    int32_t *o = g_shape_out + i * 6;
    o[0] = info[i].codepoint;
    o[1] = info[i].cluster;
    o[2] = pos[i].x_offset;
    o[3] = pos[i].y_offset;
    o[4] = pos[i].x_advance;
    o[5] = pos[i].y_advance;
  }
  return n;
}

EXPORT (hbg_shape_out) int32_t *hbg_shape_out () { return g_shape_out; }

/* Outline into the path command stream. */
static void p_move (hb_draw_funcs_t *, void *d, hb_draw_state_t *, float x, float y, void *)
{ fbuf_t *b = (fbuf_t *) d; b->push (0); b->push (x); b->push (y); }
static void p_line (hb_draw_funcs_t *, void *d, hb_draw_state_t *, float x, float y, void *)
{ fbuf_t *b = (fbuf_t *) d; b->push (1); b->push (x); b->push (y); }
static void p_quad (hb_draw_funcs_t *, void *d, hb_draw_state_t *, float cx, float cy, float x, float y, void *)
{ fbuf_t *b = (fbuf_t *) d; b->push (2); b->push (cx); b->push (cy); b->push (x); b->push (y); }
static void p_cubic (hb_draw_funcs_t *, void *d, hb_draw_state_t *, float c1x, float c1y, float c2x, float c2y, float x, float y, void *)
{ fbuf_t *b = (fbuf_t *) d; b->push (3); b->push (c1x); b->push (c1y); b->push (c2x); b->push (c2y); b->push (x); b->push (y); }
static void p_close (hb_draw_funcs_t *, void *d, hb_draw_state_t *, void *)
{ ((fbuf_t *) d)->push (4); }

static hb_draw_funcs_t *path_funcs ()
{
  static hb_draw_funcs_t *f;
  if (!f)
  {
    f = hb_draw_funcs_create ();
    hb_draw_funcs_set_move_to_func (f, p_move, nullptr, nullptr);
    hb_draw_funcs_set_line_to_func (f, p_line, nullptr, nullptr);
    hb_draw_funcs_set_quadratic_to_func (f, p_quad, nullptr, nullptr);
    hb_draw_funcs_set_cubic_to_func (f, p_cubic, nullptr, nullptr);
    hb_draw_funcs_set_close_path_func (f, p_close, nullptr, nullptr);
    hb_draw_funcs_make_immutable (f);
  }
  return f;
}

/* Returns the float count; hbg_path_out holds the stream. */
EXPORT (hbg_outline) unsigned
hbg_outline (hb_font_t *font, unsigned gid)
{
  g_path.n = 0;
  hb_font_draw_glyph (font, gid, path_funcs (), &g_path);
  return g_path.n;
}

EXPORT (hbg_path_out) float *hbg_path_out () { return g_path.v; }

/* Ink extents as x_bearing, y_bearing, width, height (height < 0). */
EXPORT (hbg_extents) int32_t *
hbg_extents (hb_font_t *font, unsigned gid)
{
  hb_glyph_extents_t e = {};
  hb_font_get_glyph_extents (font, gid, &e);
  g_ext[0] = e.x_bearing; g_ext[1] = e.y_bearing; g_ext[2] = e.width; g_ext[3] = e.height;
  return g_ext;
}

static hb_gpu_draw_t *gpu ()
{
  if (!g_gpu) g_gpu = hb_gpu_draw_create_or_fail ();
  if (g_gpu_blob) { hb_gpu_draw_recycle_blob (g_gpu, g_gpu_blob); g_gpu_blob = nullptr; }
  hb_gpu_draw_clear (g_gpu);
  return g_gpu;
}

static unsigned gpu_finish ()
{
  hb_glyph_extents_t e = {};
  g_gpu_blob = hb_gpu_draw_encode (g_gpu, &e);
  g_ext[0] = e.x_bearing; g_ext[1] = e.y_bearing; g_ext[2] = e.width; g_ext[3] = e.height;
  return g_gpu_blob ? hb_blob_get_length (g_gpu_blob) : 0;
}

/* Encode one glyph for the GPU. Returns the blob byte length (0 = empty
 * glyph); hbg_gpu_data holds the RGBA16I texels, hbg_gpu_extents the
 * encoded extents (same layout as hbg_extents). */
EXPORT (hbg_gpu_glyph) unsigned
hbg_gpu_glyph (hb_font_t *font, unsigned gid)
{
  hb_gpu_draw_glyph (gpu (), font, gid);
  return gpu_finish ();
}

/* Encode a path command stream (n floats) with the given em scale. */
EXPORT (hbg_gpu_path) unsigned
hbg_gpu_path (const float *c, unsigned n, int scale)
{
  hb_gpu_draw_t *d = gpu ();
  hb_gpu_draw_set_scale (d, scale, scale);
  hb_draw_funcs_t *f = hb_gpu_draw_get_funcs (d);
  hb_draw_state_t st = HB_DRAW_STATE_DEFAULT;
  unsigned i = 0;
  while (i < n)
  {
    switch ((int) c[i])
    {
      case 0: hb_draw_move_to (f, d, &st, c[i + 1], c[i + 2]); i += 3; break;
      case 1: hb_draw_line_to (f, d, &st, c[i + 1], c[i + 2]); i += 3; break;
      case 2: hb_draw_quadratic_to (f, d, &st, c[i + 1], c[i + 2], c[i + 3], c[i + 4]); i += 5; break;
      case 3: hb_draw_cubic_to (f, d, &st, c[i + 1], c[i + 2], c[i + 3], c[i + 4], c[i + 5], c[i + 6]); i += 7; break;
      default: hb_draw_close_path (f, d, &st); i += 1; break;
    }
  }
  return gpu_finish ();
}

EXPORT (hbg_gpu_data) const char *
hbg_gpu_data ()
{
  return g_gpu_blob ? hb_blob_get_data (g_gpu_blob, nullptr) : nullptr;
}

EXPORT (hbg_gpu_extents) int32_t *hbg_gpu_extents () { return g_ext; }

/* Shader sources from the library: 0 shared fragment helpers,
 * 1 vertex helpers (hb_gpu_dilate), 2 draw fragment wrapper. */
EXPORT (hbg_shader) const char *
hbg_shader (int which)
{
  switch (which)
  {
    case 0: return hb_gpu_shader_source (HB_GPU_SHADER_STAGE_FRAGMENT, HB_GPU_SHADER_LANG_GLSL);
    case 1: return hb_gpu_shader_source (HB_GPU_SHADER_STAGE_VERTEX, HB_GPU_SHADER_LANG_GLSL);
    default: return hb_gpu_draw_shader_source (HB_GPU_SHADER_STAGE_FRAGMENT, HB_GPU_SHADER_LANG_GLSL);
  }
}
