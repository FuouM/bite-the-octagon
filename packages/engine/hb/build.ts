// Build app/public/hb/pve-hb.wasm: HarfBuzz (shaping, variations,
// outlines, hb-gpu Slug encoder and its GLSL) plus glue.cc.
//
//   bun packages/engine/hb/build.ts
//
// Needs zig from .scratch/tools/py (pip install --target .scratch/tools/py
// ziglang) and the HarfBuzz checkout in .scratch/harfbuzz. The target is a
// wasi reactor: hbtext.ts gives it no-op stubs for the few wasi imports.
import { mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const HERE = import.meta.dir;
const ROOT = resolve(HERE, '../../..');
const HB = join(ROOT, '.scratch/harfbuzz');
const OUT_DIR = join(ROOT, 'app/public/hb');
const OUT = join(OUT_DIR, 'pve-hb.wasm');
const TMP = join(ROOT, '.scratch/tmp/t');

const EXPORTS = [
  'hbg_malloc', 'hbg_free', 'hbg_font_create', 'hbg_font_upem', 'hbg_font_set_variations',
  'hbg_shape', 'hbg_shape_out', 'hbg_outline', 'hbg_path_out', 'hbg_extents',
  'hbg_gpu_glyph', 'hbg_gpu_path', 'hbg_gpu_data', 'hbg_gpu_extents', 'hbg_shader',
];

mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(TMP, { recursive: true });

const args = [
  'python', '-m', 'ziglang', 'c++',
  '-target', 'wasm32-wasi', '-mexec-model=reactor',
  '-std=c++17', '-Oz', '-flto', '-fno-exceptions', '-fno-rtti', '-fno-threadsafe-statics',
  '-DHAVE_CONFIG_H', '-DHB_GPU_ATLAS_2D',
  `-I${HERE}`, `-I${join(HB, 'src')}`,
  join(HB, 'src/harfbuzz-world.cc'), join(HERE, 'glue.cc'),
  '-Wl,--strip-all', '-Wl,--gc-sections',
  '-o', OUT,
];
const t0 = performance.now();
const p = Bun.spawnSync(args, {
  env: { ...process.env, PYTHONPATH: join(ROOT, '.scratch/tools/py'), TMP, TEMP: TMP, ZIG_GLOBAL_CACHE_DIR: join(ROOT, '.scratch/tmp/zig-global'), ZIG_LOCAL_CACHE_DIR: join(ROOT, '.scratch/tmp/zig-local') },
  stdout: 'inherit', stderr: 'inherit',
});
if (p.exitCode !== 0) throw new Error('zig c++ failed');

const mod = new WebAssembly.Module(await Bun.file(OUT).arrayBuffer());
const exp = new Set(WebAssembly.Module.exports(mod).map((e) => e.name));
const missing = EXPORTS.filter((e) => !exp.has(e));
if (missing.length) throw new Error(`missing exports: ${missing.join(', ')}`);
const imports = WebAssembly.Module.imports(mod).map((i) => `${i.module}.${i.name}`);
console.log(`built ${OUT} (${(statSync(OUT).size / 1024).toFixed(1)} KB) in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
console.log(`imports: ${imports.join(', ') || 'none'}`);
