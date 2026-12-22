/* HarfBuzz configuration for the wasm of the engine (packages/engine/hb).
 * Lean like HB_TINY, but keeps what a video needs: hb-gpu, variable fonts
 * (HB_NO_VAR off), metrics, vertical layout (vert/vrt2 and vertical
 * advances for 'ttb' text) and the draw/paint pipeline. */

#define HAVE_ROUND 1
#define HB_HAS_GPU 1

#define HB_OPTIMIZE_SIZE
#define HB_NO_MT
#define HB_NO_ATEXIT
#define HB_NO_BUFFER_MESSAGE
#define HB_NO_BUFFER_SERIALIZE
#define HB_NO_BUFFER_VERIFY
#define HB_NO_BITMAP
#define HB_NO_FACE_COLLECT_UNICODES
#define HB_NO_GETENV
#define HB_NO_HINTING
#define HB_NO_LAYOUT_FEATURE_PARAMS
#define HB_NO_LAYOUT_COLLECT_GLYPHS
#define HB_NO_LAYOUT_RARELY_USED
#define HB_NO_LAYOUT_UNUSED
#define HB_NO_MATH
#define HB_NO_META
#define HB_NO_MMAP
#define HB_NO_NAME
#define HB_NO_OPEN
#define HB_NO_OT_FONT_GLYPH_NAMES
#define HB_NO_SETLOCALE
#define HB_NO_STYLE
#define HB_NO_SUBSET_DEPEND
#define HB_NO_AAT
#define HB_NO_LEGACY
#define HB_NO_SVG
#define HB_NO_UCD_UNASSIGNED
#define HB_DISABLE_DEPRECATED

#ifndef NDEBUG
#define NDEBUG
#endif
