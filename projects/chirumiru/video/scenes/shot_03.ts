// Ejected by `pve swf eject shot_03` from the movie chirumiru, root frames 496..816. This is plain scene code now:
// edit the layers and keys, or override layersAt() / drawOver() (see SwfShot in @pve/engine/swf/shot). Layers sit at their
// Flash depths; sprites play their own timelines from `age`. `pve swf eject --force` writes over this file.
import { SwfShot, type ShotLayer } from '@pve/engine/swf/shot';

export default class Shot03 extends SwfShot {
  movie = 'chirumiru';
  frames = 321;
  layers: ShotLayer[] = [
    {
      sym: 1, // shape
      depth: 1, in: 0, out: 320,
      at: [[0, { x: 0, y: -64, sy: 1.3333 }], [320, { x: 0, y: -64, sy: 1.3333 }]],
    },
    {
      sym: 71, // text
      depth: 123, in: 0, out: 320,
      at: [[0, { x: 208.75, y: 338 }], [320, { x: 208.75, y: 338 }]],
    },
    {
      sym: 2, // shape
      depth: 124, in: 0, out: 320,
      at: [[0, { x: 0, y: 0 }], [320, { x: 0, y: 0 }]],
      alpha: [[0, 1], [320, 1]],
    },
    {
      sym: 111, // sprite
      depth: 125, in: 0, out: 320, age: 0,
      at: [[0, { x: 256, y: 192 }], [320, { x: 256, y: 192 }]],
      alpha: [[0, 0.5], [320, 0.5]],
    },
    {
      sym: 112, // morph
      depth: 127, in: 0, out: 319,
      at: [[0, { x: 0, y: 0 }], [319, { x: 0, y: 0 }]],
      ratio: [[0, 0], [319, 0.9969]],
    },
    {
      sym: 140, // shape
      depth: 127, in: 320, out: 320,
      at: [[320, { x: 0, y: 0 }]],
    },
    {
      sym: 114, // sprite
      depth: 128, in: 0, out: 320, age: 0,
      at: [[0, { x: 0, y: 0 }], [4, { x: 0, y: 0, sx: 0.3759, sy: 0.3759 }], [320, { x: 0, y: 0, sx: 0.451, sy: 0.451 }]],
    },
    {
      sym: 127, // text
      depth: 130, in: 4, out: 63,
      at: [[4, { x: 231.9, y: 130 }], [63, { x: 231.9, y: 130 }]],
      filters: [[4, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 131, // text
      depth: 130, in: 84, out: 135,
      at: [[84, { x: 231.9, y: 120 }], [135, { x: 231.9, y: 120 }]],
      filters: [[84, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 136, // text
      depth: 130, in: 164, out: 231,
      at: [[164, { x: 226.85, y: 170 }], [231, { x: 226.85, y: 170 }]],
      filters: [[164, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 139, // sprite
      depth: 130, in: 240, out: 320, age: 0,
      at: [[240, { x: 0, y: 0 }], [320, { x: 0, y: 0 }]],
      filters: [[240, [{"type":"dropShadow","color":[0,0,0,255],"blurX":4,"blurY":4,"angle":1.5707855224609375,"distance":2,"strength":0.5,"inner":false,"knockout":false,"hideObject":false,"passes":1}]]],
    },
    {
      sym: 128, // text
      depth: 131, in: 8, out: 67,
      at: [[8, { x: 219.9, y: 150 }], [67, { x: 219.9, y: 150 }]],
      filters: [[8, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 132, // text
      depth: 131, in: 88, out: 139,
      at: [[88, { x: 219.9, y: 140 }], [139, { x: 219.9, y: 140 }]],
      filters: [[88, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 137, // text
      depth: 131, in: 168, out: 235,
      at: [[168, { x: 219.9, y: 190 }], [235, { x: 219.9, y: 190 }]],
      filters: [[168, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 126, // sprite
      depth: 132, in: 0, out: 11, age: 0,
      at: [[0, { x: 256, y: 152 }], [11, { x: 256, y: 152 }]],
      filters: [[0, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 129, // text
      depth: 132, in: 12, out: 71,
      at: [[12, { x: 231.9, y: 210 }], [71, { x: 231.9, y: 210 }]],
      filters: [[12, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 126, // sprite
      depth: 132, in: 80, out: 91, age: 0,
      at: [[80, { x: 256, y: 137 }], [91, { x: 256, y: 137 }]],
      filters: [[80, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 133, // text
      depth: 132, in: 92, out: 143,
      at: [[92, { x: 226.85, y: 175.95 }], [143, { x: 226.85, y: 175.95 }]],
      filters: [[92, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 126, // sprite
      depth: 132, in: 160, out: 171, age: 0,
      at: [[160, { x: 256, y: 192 }], [171, { x: 256, y: 192 }]],
      filters: [[160, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 126, // sprite
      depth: 132, in: 228, out: 239, age: 0,
      at: [[228, { x: 256, y: 192 }], [239, { x: 256, y: 192 }]],
      filters: [[228, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 130, // text
      depth: 133, in: 16, out: 75,
      at: [[16, { x: 219.9, y: 230 }], [75, { x: 219.9, y: 230 }]],
      filters: [[16, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 134, // text
      depth: 133, in: 96, out: 147,
      at: [[96, { x: 219.9, y: 195.95 }], [147, { x: 219.9, y: 195.95 }]],
      filters: [[96, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 126, // sprite
      depth: 134, in: 60, out: 71, age: 0,
      at: [[60, { x: 256, y: 152 }], [71, { x: 256, y: 152 }]],
      filters: [[60, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 135, // text
      depth: 134, in: 100, out: 151,
      at: [[100, { x: 231, y: 234 }], [151, { x: 231, y: 234 }]],
      filters: [[100, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 132, // text
      depth: 135, in: 104, out: 155,
      at: [[104, { x: 219.9, y: 254 }], [155, { x: 219.9, y: 254 }]],
      filters: [[104, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 280, out: 280,
      at: [[280, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[280, 0]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 281, out: 281,
      at: [[281, { x: 256, y: 192 }]],
      alpha: [[281, 0.0391]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 282, out: 282,
      at: [[282, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[282, 0.0898]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 283, out: 283,
      at: [[283, { x: 256, y: 192 }]],
      alpha: [[283, 0.1406]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 284, out: 284,
      at: [[284, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[284, 0.1914]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 285, out: 285,
      at: [[285, { x: 256, y: 192 }]],
      alpha: [[285, 0.2305]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 286, out: 286,
      at: [[286, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[286, 0.2813]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 287, out: 287,
      at: [[287, { x: 256, y: 192 }]],
      alpha: [[287, 0.3281]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 288, out: 288,
      at: [[288, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[288, 0.3789]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 289, out: 289,
      at: [[289, { x: 256, y: 192 }]],
      alpha: [[289, 0.4219]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 290, out: 290,
      at: [[290, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[290, 0.4688]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 291, out: 291,
      at: [[291, { x: 256, y: 192 }]],
      alpha: [[291, 0.5195]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 292, out: 292,
      at: [[292, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[292, 0.5703]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 293, out: 293,
      at: [[293, { x: 256, y: 192 }]],
      alpha: [[293, 0.6094]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 294, out: 294,
      at: [[294, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[294, 0.6602]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 295, out: 295,
      at: [[295, { x: 256, y: 192 }]],
      alpha: [[295, 0.7109]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 296, out: 296,
      at: [[296, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[296, 0.7617]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 297, out: 297,
      at: [[297, { x: 256, y: 192 }]],
      alpha: [[297, 0.8008]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 298, out: 298,
      at: [[298, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[298, 0.8516]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 299, out: 299,
      at: [[299, { x: 256, y: 192 }]],
      alpha: [[299, 0.8984]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 300, out: 300,
      at: [[300, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[300, 0.9492]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 301, out: 301,
      at: [[301, { x: 256, y: 192 }]],
      alpha: [[301, 1]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 302, out: 302,
      at: [[302, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[302, 0.9805]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 303, out: 303,
      at: [[303, { x: 256, y: 192 }]],
      alpha: [[303, 0.9688]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 304, out: 304,
      at: [[304, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[304, 0.9609]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 305, out: 305,
      at: [[305, { x: 256, y: 192 }]],
      alpha: [[305, 0.9492]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 306, out: 306,
      at: [[306, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[306, 0.9414]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 307, out: 307,
      at: [[307, { x: 256, y: 192 }]],
      alpha: [[307, 0.9297]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 308, out: 308,
      at: [[308, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[308, 0.9219]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 309, out: 309,
      at: [[309, { x: 256, y: 192 }]],
      alpha: [[309, 0.9102]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 310, out: 310,
      at: [[310, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[310, 0.8984]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 311, out: 311,
      at: [[311, { x: 256, y: 192 }]],
      alpha: [[311, 0.8906]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 312, out: 312,
      at: [[312, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[312, 0.8789]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 313, out: 313,
      at: [[313, { x: 256, y: 192 }]],
      alpha: [[313, 0.8711]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 314, out: 314,
      at: [[314, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[314, 0.8594]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 315, out: 315,
      at: [[315, { x: 256, y: 192 }]],
      alpha: [[315, 0.8516]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 316, out: 316,
      at: [[316, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[316, 0.8398]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 317, out: 317,
      at: [[317, { x: 256, y: 192 }]],
      alpha: [[317, 0.8281]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 318, out: 318,
      at: [[318, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[318, 0.8203]],
    },
    {
      sym: 106, // shape
      depth: 135, in: 319, out: 319,
      at: [[319, { x: 256, y: 192 }]],
      alpha: [[319, 0.8086]],
    },
    {
      sym: 1, // shape
      depth: 135, in: 320, out: 320,
      at: [[320, { x: 0, y: -64, sy: 1.3333 }]],
      alpha: [[320, 0.8008]],
    },
    {
      sym: 126, // sprite
      depth: 136, in: 132, out: 143, age: 0,
      at: [[132, { x: 256, y: 137 }], [143, { x: 256, y: 137 }]],
      filters: [[132, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 126, // sprite
      depth: 139, in: 8, out: 18, age: 0,
      at: [[8, { x: 256, y: 232 }], [18, { x: 256, y: 232 }]],
      filters: [[8, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 126, // sprite
      depth: 139, in: 88, out: 99, age: 0,
      at: [[88, { x: 256, y: 197 }], [99, { x: 256, y: 197 }]],
      filters: [[88, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 126, // sprite
      depth: 141, in: 68, out: 79, age: 0,
      at: [[68, { x: 256, y: 232 }], [79, { x: 256, y: 232 }]],
      filters: [[68, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 126, // sprite
      depth: 143, in: 140, out: 151, age: 0,
      at: [[140, { x: 256, y: 197 }], [151, { x: 256, y: 197 }]],
      filters: [[140, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 126, // sprite
      depth: 146, in: 96, out: 107, age: 0,
      at: [[96, { x: 256, y: 257 }], [107, { x: 256, y: 257 }]],
      filters: [[96, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 126, // sprite
      depth: 150, in: 148, out: 159, age: 0,
      at: [[148, { x: 256, y: 257 }], [159, { x: 256, y: 257 }]],
      filters: [[148, [{"type":"glow","color":[255,255,255,255],"blurX":4,"blurY":4,"strength":10,"inner":false,"knockout":false,"passes":1}]]],
    },
    {
      sym: 7, // shape
      depth: 255, in: 0, out: 320,
      at: [[0, { x: 0, y: 0 }], [320, { x: 0, y: 0 }]],
    },
    {
      sym: 8, // shape
      depth: 269, in: 0, out: 320,
      at: [[0, { x: 0, y: 0 }], [320, { x: 0, y: 0 }]],
    },
  ];
}
