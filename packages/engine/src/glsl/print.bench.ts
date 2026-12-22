// Benchmark of the print chunks (glsl/print.ts): `glsl.print` prints a frame with one black plate and a spot ink, as a
// scene does that writes its own print shader with `PRINT_GLSL`.
// Engine modules load with import() in setup (bun test imports this file).
import { defineBench } from '../bench/kit';
import type { EffectBench } from '../bench/types';

const plate = defineBench({
  id: 'glsl.print',
  kind: 'pass',
  async setup() {
    const [{ FSPass, makeRT }, { PRINT_GLSL }] = await Promise.all([import('../gl'), import('./print')]);
    const a = makeRT(), b = makeRT();
    const pass = new FSPass(/* glsl */ `
uniform sampler2D src;
uniform float uSeed;
vec4 printSrc(vec2 uv) { return vec4(texture(src, uv).rgb, 1.0); }
${PRINT_GLSL}
void main() {
  vec2 px = FRAG_PX, uv = vUv + printWander(px, uSeed, 1.4) / vec2(1920.0, 1080.0);
  vec4 v = printSrc(uv), spot = printSpot(v.rgb, px);
  vec3 paper = printPaper(px), col = mix(C_INK, paper, printToneAt(uv, v, px, PRINT_CELL));
  col = mix(col, mix(paper, spot.rgb, printSpotCov(v.rgb, v.a, px, PRINT_CELL)), spot.a);
  fragColor = vec4(mix(col, C_INK, printSpeck(px, uSeed, uSeed, 1.0)), 1.0);
}`, { src: { value: a.texture }, uSeed: { value: 0 } });
    return { a, b, pass };
  },
  run({ renderer }, s) {
    s.pass.u.uSeed!.value = (s.pass.u.uSeed!.value + 1) % 97;
    s.pass.render(renderer, s.b);
  },
  dispose(_, s) {
    s.a.dispose();
    s.b.dispose();
    s.pass.dispose();
  },
});

export const bench: EffectBench[] = [plate];
