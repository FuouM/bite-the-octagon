// All effect benchmarks: the `bench` arrays of the `<module>.bench.ts` files next to the engine modules.
// Importable by `bun test`: the bench files load engine runtime code only inside setup.
import { bench as blendcam } from '../blendcam.bench';
import { bench as chunks } from '../chunks.bench';
import { bench as cpu } from '../cpu/cpu.bench';
import { bench as chrome2d } from '../chrome2d.bench';
import { bench as cloth } from '../cloth.bench';
import { bench as clothpaint } from '../clothpaint.bench';
import { bench as crt } from '../crt.bench';
import { bench as cursor } from '../cursor.bench';
import { bench as depthsort } from '../depthsort.bench';
import { bench as draw2d } from '../draw2d.bench';
import { bench as dom } from '../dom.bench';
import { bench as domnative } from '../domnative.bench';
import { bench as dompaint } from '../dompaint.bench';
import { bench as drape } from '../drape.bench';
import { bench as engine } from '../engine.bench';
import { bench as footage } from '../footage.bench';
import { bench as frost } from '../frost.bench';
import { bench as gl } from '../gl.bench';
import { bench as figureBake } from '../figure/bake.bench';
import { bench as figureBody } from '../figure/body.bench';
import { bench as figureCharacter } from '../figure/character.bench';
import { bench as figureDrill } from '../figure/drill.bench';
import { bench as figureFace } from '../figure/face.bench';
import { bench as figureFootwear } from '../figure/footwear.bench';
import { bench as figureGait } from '../figure/gait.bench';
import { bench as figureHexapod } from '../figure/hexapod.bench';
import { bench as figureGarment } from '../figure/garment.bench';
import { bench as figureGpu } from '../figure/gpu.bench';
import { bench as figureHair } from '../figure/hair.bench';
import { bench as figureHead } from '../figure/head.bench';
import { bench as figureHand } from '../figure/hand.bench';
import { bench as figureLegwear } from '../figure/legwear.bench';
import { bench as figureLayer } from '../figure/layer.bench';
import { bench as figureMannequin } from '../figure/mannequin.bench';
import { bench as figureMocap } from '../figure/mocap.bench';
import { bench as figurePaint2d } from '../figure/paint2d.bench';
import { bench as figureShow } from '../figure/show.bench';
import { bench as figureSleeve } from '../figure/sleeve.bench';
import { bench as figureStairs } from '../figure/stairs.bench';
import { bench as figureStride } from '../figure/stride.bench';
import { bench as figureStyle } from '../figure/style.bench';
import { bench as figureTop } from '../figure/top.bench';
import { bench as figureVolumes } from '../figure/volumes.bench';
import { bench as glslCommon } from '../glsl/common.bench';
import { bench as hbtext } from '../hbtext.bench';
import { bench as hud } from '../hud.bench';
import { bench as image } from '../image.bench';
import { bench as jpeg } from '../jpeg.bench';
import { bench as lines } from '../lines.bench';
import { bench as lit } from '../lit.bench';
import { bench as litview } from '../litview.bench';
import { bench as lyricline } from '../lyricline.bench';
import { bench as mosh } from '../mosh.bench';
import { bench as pae } from '../pae/scene.bench';
import { bench as physics } from '../physics.bench';
import { bench as post } from '../post.bench';
import { bench as glslPrint } from '../glsl/print.bench';
import { bench as print } from '../print.bench';
import { bench as puppet } from '../puppet.bench';
import { bench as radiance } from '../radiance.bench';
import { bench as readback } from '../readback.bench';
import { bench as storyboard } from '../storyboard.bench';
import { bench as strands } from '../strands.bench';
import { bench as stroke } from '../stroke.bench';
import { bench as textblock } from '../textblock.bench';
import { bench as textlayer } from '../textlayer.bench';
import { bench as textmode } from '../textmode.bench';
import { bench as swfKit } from '../swf/kit.bench';
import { bench as swfScene } from '../swf/scene.bench';
import { bench as swfShot } from '../swf/shot.bench';
import { bench as tiles } from '../tiles.bench';
import { bench as track } from '../track.bench';
import { bench as type } from '../type.bench';
import { bench as ui } from '../ui.bench';
import type { EffectBench } from './types';

export const BENCH: readonly EffectBench[] = [...post, ...cpu, ...engine, ...tiles, ...readback, ...lines, ...gl, ...stroke, ...type, ...glslCommon, ...glslPrint, ...hud, ...hbtext, ...storyboard, ...image, ...jpeg, ...physics, ...lit, ...litview, ...textblock, ...textlayer, ...track, ...ui, ...frost, ...footage, ...blendcam, ...mosh, ...textmode, ...chunks, ...crt, ...dom, ...domnative, ...dompaint, ...print, ...puppet, ...radiance, ...drape, ...cloth, ...clothpaint, ...strands, ...cursor, ...depthsort, ...figureStyle, ...figurePaint2d, ...figureGpu, ...figureBake, ...figureShow, ...figureBody, ...figureVolumes, ...figureGait, ...figureCharacter, ...figureLayer, ...figureMannequin, ...figureMocap, ...figureGarment, ...figureHand, ...figureFootwear, ...figureTop, ...figureSleeve, ...figureLegwear, ...figureHair, ...figureDrill, ...figureHead, ...figureFace, ...draw2d, ...chrome2d, ...lyricline, ...figureStride, ...figureHexapod, ...figureStairs, ...swfKit, ...swfScene, ...swfShot, ...pae];

/** Engine modules that do no GPU or draw work in a frame of a video: they need no bench file. `props` and `rig` draw
 *  only the boards of `pve props` and `pve rig` (`rigCapture` and `rigPart` are a branch each in a video frame).
 *  `pae/cuts` and `pae/movies` read a cut list and decode movies: `pae/scene.bench` draws with them.
 *  `figure/ink` holds the ink context of a figure draw (no drawing of its own), `figure/proportions` the type of the
 *  numbers of a body (no code), `figure/part` the part contract (types only). `swf/movie` finds a movie folder. `swf/symbols` draws only the board of
 *  `pve swf symbols`. The Flash player and its renderers are in the package swfkit: its benches (swfkit/bench) run
 *  here through `swf/kit.bench`. `footagepicture`, `footagepixels` and its worker make the pictures of footageFrames:
 *  `footage.picture1080` measures them. `bake` keeps noise on a software renderer (`glsl.print` and `print.pass` draw with it), `software` tells
 *  if there is one, and `cpu/noise` and `cpu/thread.worker` belong to `cpu/cpu`. */
export const NON_EFFECT_MODULES = ['assets', 'audio', 'bake', 'cpu/noise', 'cpu/thread.worker', 'domcss', 'domread', 'figure/ink', 'figure/part', 'figure/proportions', 'footagepicture', 'footagepixels', 'footagepixels.worker', 'lyrics', 'marks', 'memo', 'options', 'pae/cuts', 'pae/movies', 'palette', 'props', 'rig', 'scale', 'scene', 'skew', 'software', 'swf/movie', 'swf/symbols', 'typing', 'util'] as const;
