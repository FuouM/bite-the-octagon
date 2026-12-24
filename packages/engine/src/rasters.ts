// Pictures made of pixels, in the sizes they exist in. The output resolution decides which size is on the page. Text and
// shapes need none of this: Canvas2D draws them at the resolution of the output.
import {SCALE} from './scale';

export type Size={
  /** The largest output that this size suits. An output above the last one still gets the last one. */
  upTo:number;
  /** Fetches and decodes. The result puts the picture on the page, in one step between two frames. */
  load():Promise<()=>void>;
};
/** `sizes` go from small to large, `now` is the one on the page (-1 for a stand-in), and earlier `at`s go first. */
export type Raster={name:string; at:number; sizes:Size[]; now:number};

export const mobile=()=>matchMedia('(pointer: coarse)').matches || /iPhone|iPad|iPod|Android/.test(navigator.userAgent);

/** Changes when a picture is replaced, so a paused player draws again. */
export const stream={revision:0};

const rasters:(Raster&{failed?:number})[]=[];
let output=SCALE, started=false, working=false, crashed=false, large=false;

export function addRaster(raster:Raster){
  const i=rasters.findIndex(r=>r.at>raster.at);
  rasters.splice(i<0?rasters.length:i,0,raster);
  if(started)void fit();
}
/** Playback is ready: from here on, sizes that do not suit the output are replaced. */
export function startRasters(){
  started=true;
  watch();
  void fit();
}
/** The visitor chose another output resolution. */
export function fitRasters(scale:number){
  output=scale;
  crashed=false;
  for(const r of rasters)r.failed=undefined;
  if(started)void fit();
}

// A large screen shows the difference even at 0.5x, so only phones go below the sizes for 1x. ?clips=full lifts that.
const least=()=>!mobile() || new URLSearchParams(location.search).get('clips')==='full' ? 1 : 0;
function suits({sizes}:Raster){
  const want=crashed?0:Math.max(output,least()), i=sizes.findIndex(s=>want<=s.upTo);
  return i<0?sizes.length-1:i;
}
async function fit(){
  if(working)return;
  working=true;
  const data=document.documentElement.dataset;
  data.rasters='working';
  for(;;){
    // One at a time, and chosen again each time: the output can change in between.
    const r=rasters.find(r=>r.now!==suits(r) && r.failed!==suits(r));
    if(!r)break;
    const size=suits(r);
    if(size>0)mark(true);
    try{
      (await r.sizes[size]!.load())();
      r.now=size;
      stream.revision++;
    }catch(e){
      r.failed=size;
      console.warn('Keeping the present size of '+r.name,e);
    }
  }
  mark(large=rasters.some(r=>r.now>0));
  data.rasters='done';
  data.rastersLarge=String(rasters.filter(r=>r.now===r.sizes.length-1).length);
  working=false;
}

// Safari ends a page that takes too much memory and loads it again. Large pictures would end it again, so then wait for
// the visitor to choose. The mark is only still there after such an end: a page that is left or hidden takes it away.
const MARK='pve.rasters.large';
function mark(on:boolean){
  if(!mobile())return;
  try{
    if(on)sessionStorage.setItem(MARK,'1');
    else sessionStorage.removeItem(MARK);
  }catch{ /* No storage, no protection. */ }
}
function watch(){
  if(!mobile())return;
  try{crashed=sessionStorage.getItem(MARK)!==null}catch{ /* As above. */ }
  if(crashed)console.warn('Keeping the small pictures: the page ended early with the large ones');
  mark(false);
  addEventListener('pagehide',()=>mark(false));
  document.addEventListener('visibilitychange',()=>mark(large&&!document.hidden));
}
