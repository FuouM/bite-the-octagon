// Canvases for pictures that a draw puts together from several frames (the singing puppet).

/** `read`: in main memory, for pixels that the page writes or reads. Without it the browser can draw on the GPU. */
export function surface(w:number,h:number,read=true){
  const c=document.createElement('canvas');c.width=w;c.height=h
  const a=c.getContext('2d',{willReadFrequently:read})
  if(!a)throw Error('Not enough canvas memory')
  return a
}
// One draw can show several frames of a figure. With a single canvas each of them is repainted, and uploaded
// again, on every draw. A pool grows to the most frames one draw has used and repaints the one idle longest.
let drawing=0
/** Call once before each draw of the scene. */
export const nextDraw=()=>{drawing++}
export type FramePool=(i:number)=>HTMLCanvasElement
export function framePool(w:number,h:number,paint:(ctx:CanvasRenderingContext2D,i:number)=>void,read=true):FramePool{
  type Slot={i:number;used:number;ctx:CanvasRenderingContext2D}
  const slots:Slot[]=[]
  return i=>{
    let slot=slots.find(s=>s.i===i)
    if(!slot){
      slot=slots.find(s=>s.used<drawing && slots.every(o=>s.used<=o.used))
      if(!slot)slots.push(slot={i:-1,used:0,ctx:surface(w,h,read)})
      slot.i=-1
      paint(slot.ctx,i)
      slot.i=i
    }
    slot.used=drawing
    return slot.ctx.canvas
  }
}
