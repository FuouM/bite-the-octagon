// One version of one character, in a hidden frame of the character page (character-frame.html?project=<id>&board=<file>).
// The page makes a new frame for each saved version and removes the old one: a removed frame frees its code, canvases and
// WebGL context, which a page can not do with modules it imported. The frame draws nothing by itself: it gives the page a
// `CharacterHandle`, and the page calls it with its own canvas.
import type { RigFigure, RigIssue, RigProbe, RigRenderer } from '@pve/engine/rig';
import type { SceneClass, SceneCtx } from '@pve/engine/scene';

/** Where to draw: the feet at (x, y) of the 1920x1080 frame, `scale` px a unit. */
export interface Place { x: number; y: number; scale: number }
export type PoseAt = (t: number) => unknown;

export interface CharacterHandle {
  /** The character as its rig module describes it: height, poses, settings. */
  fig: RigFigure;
  /** Draws the pose at time t on `c` (1920x1080 units). */
  draw(c: CanvasRenderingContext2D, at: PoseAt, t: number, p: Place): void;
  probe(at: PoseAt, t: number): RigProbe;
  /** The faults of the pose at time t (`pve rig check` lists the same kinds). */
  faults(at: PoseAt, t: number): RigIssue[];
}

declare global {
  /** Set by the frame while it loads: the page waits for it. */
  interface Window { __character?: Promise<CharacterHandle> }
}

async function load(): Promise<CharacterHandle> {
  const q = new URLSearchParams(location.search), project = q.get('project')!, board = q.get('board')!;
  // the palette goes in before the engine modules load, as in boot.ts
  const { fetchInputs } = await import('../inputs');
  const inputs = await fetchInputs().catch((e: unknown) => e as Error);
  if (!(inputs instanceof Error) && inputs.assets.palette) (await import('@pve/engine/palette')).setPalette(inputs.assets.palette);
  const [THREE, gl, rig, mod, song] = await Promise.all([
    import('three'), import('@pve/engine/gl'), import('@pve/engine/rig'),
    import(/* @vite-ignore */ `/projects/${project}/video/scenes/${board}.ts`) as Promise<{ default: SceneClass }>,
    // a character that reads no song also shows when the song folder can not be read
    import('../project').then((m) => m.loadProject()).catch((e: unknown) => e as Error),
  ]);

  let renderer: InstanceType<typeof THREE.WebGLRenderer> | null = null;
  const glRenderer = () => {
    if (!renderer) {
      renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
      renderer.setPixelRatio(1);
      renderer.setSize(gl.PW, gl.PH, false);
      renderer.autoClear = false;
    }
    return renderer;
  };
  const fromSong = () => {
    if (song instanceof Error) throw song;
    return song;
  };
  const none = (what: string) => () => {
    throw new Error(`the character page has no ${what}: a rig must not use it`);
  };
  const ctx: SceneCtx = {
    get renderer() { return glRenderer(); },
    get audio() { return fromSong().audio; },
    get lyrics() { return fromSong().lyrics; },
    comp: new gl.Compositor(),
    W: gl.W, H: gl.H, id: 'character', params: {}, fps: 30, projectUrl: `/projects/${project}/`, start: 0, end: 1e9,
    asset: (id, file) => fromSong().assets.url(id, file),
    assetInfo: (id) => fromSong().assets.info(id),
    beforeFrame: () => {}, mapTileMask: () => {}, slice: () => {},
    ensureClip: none('clips'), renderClip: none('clips'),
    memo: async (_name, compute) => compute(),
  };

  const scene = new mod.default(ctx);
  await scene.init();
  // the figure that the module gave to rigBoard: the board keeps it as `fig`
  const fig = Reflect.get(scene, 'fig') as RigFigure | undefined;
  if (!fig?.draw) throw new Error(`video/scenes/${board}.ts: its default export is not a rigBoard() of @pve/engine/rig`);
  const main: RigRenderer | undefined = fig.renderers?.[0];
  const drawFig = main?.draw ?? fig.draw, surface = main?.surface ?? fig.surface;

  let screen: { out: ReturnType<typeof gl.makeRT>; pass: InstanceType<typeof gl.FSPass> } | null = null;
  return {
    fig,
    draw(c, at, t, p) {
      if (!surface) return drawFig(c, p.x, p.y, p.scale, at(t), t, at);
      // a figure that draws on the GPU: its own surface, then the picture over what is on `c`
      const r = glRenderer();
      screen ??= {
        out: gl.makeRT(),
        pass: new gl.FSPass('uniform sampler2D src; void main() { vec4 v = texture(src, vUv); fragColor = vec4(toSRGB(clamp(v.rgb, 0.0, 1.0)), v.a); }', { src: { value: null } }),
      };
      drawFig(surface.begin(), p.x, p.y, p.scale, at(t), t, at);
      surface.end(screen.out, t);
      screen.pass.u.src!.value = screen.out.texture;
      screen.pass.render(r, null);
      c.drawImage(r.domElement, 0, 0, gl.W, gl.H);
    },
    probe: (at, t) => fig.probe(at(t), t, at),
    faults: (at, t) => rig.poseIssues(fig.probe(at(t), t, at), t),
  };
}

window.__character = load();
// the page reports the error: without this the browser also logs it as unhandled
window.__character.catch(() => {});
