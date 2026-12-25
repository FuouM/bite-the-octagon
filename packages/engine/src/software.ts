// Is WebGL drawn by the CPU here (no graphics card, or its driver is blocked)? Some work that a GPU does for free is then the most of a
// frame, so the engine takes other ways to the same picture: noise that stays (bake.ts), cheaper sRGB curves (glsl/common.ts), and effects
// written for the CPU (cpu/). A real GPU never takes them.

const NAMES = /swiftshader|llvmpipe|softpipe|swrast|software|basic render/i;

/** True for the renderer name of a WebGL that runs on the CPU. */
export const isSoftwareName = (name: string) => NAMES.test(name);

/** `?software=0` draws as a GPU does, to compare. `?software=1` takes the ways of the CPU on a GPU too, to test them. `?software=shaders` as 1, without cpu/. */
const FORCED = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('software');

let on = false, slow = false;
/** Engine: reads the renderer of `gl`, before the first pass is made. */
export function detectSoftwareGl(gl: WebGL2RenderingContext) {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  on = FORCED ? FORCED !== '0' : isSoftwareName(name);
  slow = /swiftshader/i.test(name);
}
/** True when the passes made from now on are for a CPU. */
export function softwareGl() { return on; }
/** True when effects written for the CPU may draw (cpu/cpu.ts). */
export function cpuAllowed() { return on && FORCED !== 'shaders'; }
/**
 * True for SwiftShader, the renderer inside Chrome. It works on 4 numbers at once. Mesa llvmpipe works on 8 or 16, and draws the film pass
 * and the noise about as fast as cpu/effects.c: only the JPEG effect is faster there on the CPU.
 */
export function slowSoftwareGl() { return slow; }
