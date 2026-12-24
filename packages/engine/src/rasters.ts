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

/**
 * A size that did not load is tried again after these pauses (ms): a phone on a train loses the network for a moment, and
 * the picture would stay small for the rest of the song. After the last one it waits for the network or the visitor.
 */
export const retryAfter=[4000,15000,60000];

type Kept=Raster&{failed?:number; tries?:number; retryAt?:number; error?:string};
const rasters:Kept[]=[];
let output=SCALE, started=false, working=false, crashed=false, large=false;
let retry:ReturnType<typeof setTimeout>|undefined;

export function addRaster(raster:Raster){
  const i=rasters.findIndex(r=>r.at>raster.at);
  rasters.splice(i<0?rasters.length:i,0,raster);
  if(started)void fit();
}
/** Playback is ready: from here on, sizes that do not suit the output are replaced. */
export function startRasters(){
  started=true;
  watch();
  // The network is back: every size that failed gets its tries again, now.
  addEventListener('online',()=>{
    forget();
    void fit();
  });
  void fit();
}
/** The visitor chose another output resolution. */
export function fitRasters(scale:number){
  output=scale;
  crashed=false;
  forget();
  if(started)void fit();
}
function forget(){
  for(const r of rasters)r.failed=r.tries=r.retryAt=undefined;
}

// The output decides on every device: 0.5x is for a device that struggles, so it also gets the pictures that cost less.
// ?clips=full asks for the sizes of 1x at any output.
const full=()=>new URLSearchParams(location.search).get('clips')==='full';
const least=()=>full()?1:0;
/** The page loads the small sizes first: a phone always (it trades up once playback is ready), other devices at a small output. */
export const startSmall=()=>mobile() || (SCALE<=.5 && !full());
function suits({sizes}:Raster){
  const want=crashed?0:Math.max(output,least()), i=sizes.findIndex(s=>want<=s.upTo);
  return i<0?sizes.length-1:i;
}
/** The size that suits `r` failed, and its next try is not due. */
const held=(r:Kept)=>r.failed===suits(r) && performance.now()<(r.retryAt??Infinity);
async function fit(){
  if(working)return;
  working=true;
  clearTimeout(retry);
  const data=document.documentElement.dataset;
  data.rasters='working';
  for(;;){
    // One at a time, and chosen again each time: the output can change in between.
    const r=rasters.find(r=>r.now!==suits(r) && !held(r));
    if(!r)break;
    const size=suits(r);
    if(size>0)mark(true);
    try{
      (await r.sizes[size]!.load())();
      r.now=size;
      r.failed=r.tries=r.retryAt=undefined;
      stream.revision++;
    }catch(e){
      const wait=retryAfter[r.tries??0];
      r.failed=size;
      r.error=String(e).slice(0,90);
      r.tries=(r.tries??0)+1;
      r.retryAt=wait===undefined?Infinity:performance.now()+wait;
      console.warn('Keeping the present size of '+r.name+(wait===undefined?'':', next try in '+wait/1000+' s'),e);
    }
  }
  // The others did not wait for the one that failed. Come back for it when its pause is over.
  const waiting=rasters.filter(r=>r.now!==suits(r) && Number.isFinite(r.retryAt??Infinity));
  if(waiting.length){
    const due=Math.min(...waiting.map(r=>r.retryAt!));
    retry=setTimeout(()=>void fit(),Math.max(0,due-performance.now())+1);
  }
  data.rastersWaiting=String(waiting.length);
  mark(large=rasters.some(r=>r.now>0));
  data.rasters='done';
  data.rastersLarge=String(rasters.filter(r=>r.now===r.sizes.length-1).length);
  // For ?debug=pictures of the player.
  data.rastersTotal=String(rasters.length);
  data.rastersGuard=crashed?'held':'';
  data.rastersFailed=rasters.filter(r=>r.failed!==undefined).map(r=>r.name+' ('+r.error+')').join(', ');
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
