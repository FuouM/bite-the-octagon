// Canvases for pictures that are put together from several frames (the singing puppet).

/** `read`: in main memory, for pixels that the page writes or reads. Without it the browser can draw on the GPU. */
export function surface(w:number,h:number,read=true){
  const c=document.createElement('canvas');c.width=w;c.height=h
  const a=c.getContext('2d',{willReadFrequently:read})
  if(!a)throw Error('Not enough canvas memory')
  return a
}
