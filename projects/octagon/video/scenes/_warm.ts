// Chrome compiles a program at the first use of each kind of drawing on a GPU canvas, and the picture stops for 65 to 170 ms.
// The engine cannot warm a clip with footage before Play (Engine.warmNext). So the load draws each kind once: the run of the
// score that only takes notes (cabaret.ts) also finds the first frame with each kind, and `Warm.draw` draws these frames.

type State = Record<string, unknown>
const START: State = { fillStyle: '#000000', strokeStyle: '#000000', globalAlpha: 1, globalCompositeOperation: 'source-over', filter: 'none', shadowColor: '', shadowBlur: 0, lineCap: 'butt', lineJoin: 'miter' }
const PATH = ['lineTo', 'bezierCurveTo', 'quadraticCurveTo', 'arc', 'arcTo', 'ellipse', 'rect', 'roundRect', 'closePath']

/** A 2D context that draws nothing. `seen` gets each picture of a `drawImage`. */
export class Notes {
  readonly context: CanvasRenderingContext2D
  private kinds = new Set<string>()
  private frame = new Set<string>()
  /** The frame has a path. Chrome draws such a frame with smooth edges (MSAA), and compiles other programs for it. */
  private smooth = false
  private state = { ...START }
  private stack: State[] = []
  private path = new Map<string, number>()

  constructor(seen: (picture: unknown) => void) {
    const gradient = (type: string) => () => ({ type, stops: 0, addColorStop() { this.stops++ } })
    const calls: Record<string | symbol, unknown> = {
      save: () => { this.stack.push(this.state); this.state = { ...this.state } },
      restore: () => { this.state = this.stack.pop() ?? this.state },
      beginPath: () => this.path.clear(),
      rotate: (a: number) => { if (a) this.state.turned = true },
      setLineDash: (d: number[]) => { this.state.dash = d.length > 0 },
      clip: () => { this.add('clip'); this.state.clipped = true },
      createLinearGradient: gradient('linear'),
      // (a radial gradient from a point has a program of its own)
      createRadialGradient: (x0: number, y0: number, r0: number, x1: number, y1: number) => gradient(r0 === 0 && x0 === x1 && y0 === y1 ? 'radial' : 'conical')(),
      createConicGradient: gradient('conic'),
      measureText: () => ({ width: 100, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 10 }),
      drawImage: (src: unknown) => { seen(src); this.add('image') },
    }
    for (const n of PATH) calls[n] = () => this.path.set(n, Math.min(3, (this.path.get(n) ?? 0) + 1))
    for (const n of ['fill', 'stroke', 'fillRect', 'strokeRect', 'fillText', 'strokeText']) calls[n] = () => this.add(n)
    this.context = new Proxy(calls, {
      get: (o, k) => o[k] ?? this.state[k as string] ?? (() => {}),
      set: (_, k, v) => { this.state[k as string] = v; return true },
    }) as unknown as CanvasRenderingContext2D
  }

  /** Call it before each frame. */
  begin() {
    this.frame.clear()
    this.smooth = false
    this.state = { ...START }
    this.stack = []
    this.path.clear()
  }

  /** Call it after each frame: whether the frame has a kind of drawing that no frame before had. */
  end(): boolean {
    const n = this.kinds.size
    for (const kind of this.frame) this.kinds.add(`${this.smooth} ${kind}`)
    return this.kinds.size > n
  }

  private add(what: string) {
    const s = this.state, line = what.startsWith('stroke'), style = line ? s.strokeStyle : s.fillStyle
    const key = [what, s.globalCompositeOperation, (s.globalAlpha as number) < 1, s.turned, s.clipped, s.shadowColor !== '' && s.shadowColor !== 'transparent']
    if (what === 'image') key.push(s.filter)
    else if (what !== 'clip') key.push(typeof style === 'string' ? style.length > 7 : JSON.stringify(style))
    if (line) key.push(s.lineCap, s.lineJoin, s.dash)
    if (what === 'fill' || what === 'stroke' || what === 'clip') {
      key.push(...[...this.path].flat())
      this.smooth = true
    }
    this.frame.add(key.join(' '))
  }
}

/** `c`, with one small picture in place of every picture (the pictures of the song are not loaded yet). */
export function standIn(c: CanvasRenderingContext2D, picture: ImageBitmap): CanvasRenderingContext2D {
  const drawImage = (_: unknown, ...a: number[]) => {
    if (a.length === 8) c.drawImage(picture, 8, 8, picture.width - 16, picture.height - 16, a[4]!, a[5]!, a[6]!, a[7]!)
    else if (a.length === 4) c.drawImage(picture, a[0]!, a[1]!, a[2]!, a[3]!)
    else c.drawImage(picture, a[0]!, a[1]!)
  }
  return new Proxy(c, {
    get(o, k) {
      if (k === 'drawImage') return drawImage
      const v: unknown = Reflect.get(o, k, o)
      return typeof v === 'function' ? v.bind(o) : v
    },
    set: (o, k, v) => Reflect.set(o, k, v, o),
  })
}
