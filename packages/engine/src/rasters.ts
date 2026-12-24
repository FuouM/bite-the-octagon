// Pictures made of pixels, in the sizes they exist in. The output resolution decides which size is on the page. Text and
// shapes need none of this: Canvas2D draws them at the resolution of the output.
// The sizes are loaded in the order in which the song shows them from where it is now, the files of the next ones
// already on their way. How many at once depends on the room there is (room): all the device has while nothing plays,
// and no more than one at a time while the song plays and the picture does not keep up.
import {SCALE} from './scale';

export type Size={
  /** The largest output that this size suits. An output above the last one still gets the last one. */
  upTo:number;
  /** Fetches and decodes. The result puts the picture on the page, in one step between two frames. */
  load():Promise<()=>void>;
  /** Starts the download alone, so that the file is there when its turn to decode comes. */
  fetch?():void;
};
/**
 * `sizes` go from small to large, `now` is the one on the page (-1 for a stand-in). `at` is the song time of its first
 * use, which orders pictures whose times on screen are not known (showsAt). `light` ones cost little to load (a still
 * image): they have turns of their own and do not wait for the clips.
 */
export type Raster={name:string; at:number; sizes:Size[]; now:number; light?:boolean};

export const mobile=()=>matchMedia('(pointer: coarse)').matches || /iPhone|iPad|iPod|Android/.test(navigator.userAgent);

/**
 * `revision` changes when a picture is replaced, so a paused player draws again. The player keeps the rest: `time` is the
 * song time, `playing` whether the song runs, and `fps` the pictures it draws a second (0 until it has played a moment).
 */
export const stream={revision:0,time:0,playing:false,fps:0};
/**
 * The room for loading: 2 while nothing plays, 1 while the song plays and the picture keeps up, 0 while it plays and does
 * not. Decoding takes processor time from the picture, and a visitor notices a slow picture more than a late sharp one.
 */
export const room=()=>!stream.playing?2:stream.fps>=50?1:0;
/** A line in the browser's performance timeline for each picture that reaches the page: `picture:<name>:<size>`, -1 for a stand-in. */
export const noted=(name:string,size:number)=>{try{performance.mark('picture:'+name+':'+size)}catch{ /* An old browser without marks. */ }};

/**
 * A size that did not load is tried again after these pauses (ms): a phone on a train loses the network for a moment, and
 * the picture would stay small for the rest of the song. After the last one it waits for the network or the visitor.
 */
export const retryAfter=[4000,15000,60000];
/** The seconds of song ahead that decide whose turn it is. */
const AHEAD=12;

type Kept=Raster&{failed?:number; tries?:number; retryAt?:number; error?:string; busy?:boolean; fetched?:number};
const rasters:Kept[]=[];
const shown=new Map<string,[number,number][]>();
let output=SCALE, started=false, crashed=false, watched=false, large=false, outside=0;
/** The clips still load their first sizes (clips.ts does that itself, two at a time), and how many seconds one has taken lately. */
let firsts=true, pace=1.5;
let retry:ReturnType<typeof setTimeout>|undefined, look:ReturnType<typeof setTimeout>|undefined;

export function addRaster(raster:Raster){
  const i=rasters.findIndex(r=>r.at>raster.at);
  rasters.splice(i<0?rasters.length:i,0,raster);
  pump();
}
/** The song shows the picture `name` from `from` to `to` (seconds). A scene tells this for every picture it draws. */
export function showsAt(name:string,from:number,to:number){
  const spans=shown.get(name)??[];
  shown.set(name,spans);
  const last=spans.at(-1);
  if(last && from>=last[0] && from<=last[1]+.3)last[1]=Math.max(last[1],to);
  else spans.push([from,to]);
}
/** Playback is ready: from here on, sizes that do not suit the output are replaced. */
export function startRasters(){
  if(started)return;
  started=true;
  watch();
  // The network is back: every size that failed gets its tries again, now.
  addEventListener('online',()=>{
    forget();
    pump();
  });
  pump();
}
/** Every clip is on the page in a first size: the decoders are free for the other sizes. */
export function clipsLoaded(){
  firsts=false;
  pump();
}
/** How many clips and how many stills may load at once now. With no room it is one picture of either kind, as before the song could be sharpened early. */
function turns():[clips:number,stills:number,all:number]{
  const r=room();
  if(!r)return firsts?[0,0,0]:[1,1,1];
  if(firsts)return [1,1,2];
  if(r===1)return [mobile()?1:2,2,4];
  return [mobile()?2:3,3,6];
}
/** The visitor chose another output resolution. */
export function fitRasters(scale:number){
  output=scale;
  crashed=false;
  forget();
  pump();
}
function forget(){
  for(const r of rasters)r.failed=r.tries=r.retryAt=undefined;
}

// The output decides on every device: 0.5x is for a device that struggles, so it also gets the pictures that cost less.
// ?clips=full asks for the sizes of 1x at any output.
const full=()=>new URLSearchParams(location.search).get('clips')==='full';
const least=()=>full()?1:0;
const want=()=>crashed?0:Math.max(output,least());
/** The output asks for the sizes above 0.5x now. A picture that is not on the page yet loads in that size at once. */
export function wantsLarge(){
  watch();
  return want()>.5;
}
/** A large size starts (1) or ends (-1) loading outside of the turns here: the first size of a clip (see the mark below). */
export function largeLoads(change:number){
  outside+=change;
  if(outside>0)mark(large=true);
}
function suits({sizes}:Raster){
  const w=want(), i=sizes.findIndex(s=>w<=s.upTo);
  return i<0?sizes.length-1:i;
}
/** The size that suits `r` failed, and its next try is not due. */
const held=(r:Kept)=>r.failed===suits(r) && performance.now()<(r.retryAt??Infinity);

// Whose turn: the picture that the song shows first, counted from the moment a load that starts now could be ready.
// One that is on screen at that moment comes before all others, the one that stays longest first. A picture that
// would only be ready after its time on screen waits for the next round of the song.
type Timed={name:string;at:number};
const spansOf=(r:Timed)=>shown.get(r.name)??[[r.at,r.at+4] as [number,number]];
function onScreen(r:Timed,from:number,to:number){
  let seconds=0;
  for(const [a,b] of spansOf(r))seconds+=Math.max(0,Math.min(b,to)-Math.max(a,from));
  return seconds;
}
function until(r:Timed,from:number,length:number){
  let least=Infinity;
  for(const [a,b] of spansOf(r))least=Math.min(least,b>from?Math.max(0,a-from):a+length-from);
  return least;
}
/** `list` in the order of its turns. Also for pictures that are not on the page in any size yet (the first loads of the clips). */
export function inTurn<T extends Timed>(list:T[]):T[]{
  const from=stream.time+pace;
  let length=1;
  for(const r of rasters)for(const [,b] of spansOf(r))length=Math.max(length,b);
  const key=new Map(list.map(r=>[r,[onScreen(r,from,from+AHEAD),until(r,from,length)] as const]));
  // (sort keeps the order of the film for equal ones)
  return [...list].sort((a,b)=>{
    const [seenA,waitA]=key.get(a)!,[seenB,waitB]=key.get(b)!;
    return Number(!seenA)-Number(!seenB) || waitA-waitB || seenB-seenA;
  });
}

async function run(r:Kept){
  const size=suits(r), began=performance.now();
  r.busy=true;
  if(size>0)mark(true);
  try{
    const put=await r.sizes[size]!.load();
    // The visitor can have chosen again in between. A size that is no longer wanted never shows.
    if(suits(r)===size){
      put();
      r.now=size;
      noted(r.name,size);
      r.failed=r.tries=r.retryAt=undefined;
      stream.revision++;
      if(!r.light)pace=Math.min(5,.6*pace+.4*(performance.now()-began)/1000);
    }
  }catch(e){
    const wait=retryAfter[r.tries??0];
    r.failed=size;
    r.error=String(e).slice(0,90);
    r.tries=(r.tries??0)+1;
    r.retryAt=wait===undefined?Infinity:performance.now()+wait;
    console.warn('Keeping the present size of '+r.name+(wait===undefined?'':', next try in '+wait/1000+' s'),e);
  }
  r.busy=false;
  pump();
}
/** Gives every free turn to the picture that needs it most, and starts the downloads of the next ones. */
function pump(){
  if(!started)return;
  clearTimeout(retry);
  clearTimeout(look);
  const busy=rasters.filter(r=>r.busy),[clips,stills,all]=turns();
  let light=busy.filter(r=>r.light).length, heavy=busy.length-light, fetches=0, left=0;
  for(const r of inTurn(rasters.filter(r=>!r.busy && r.now!==suits(r) && !held(r)))){
    if(light+heavy<all && (r.light ? light<stills : heavy<clips)){
      if(r.light)light++;
      else heavy++;
      void run(r);
      continue;
    }
    left++;
    if(!r.light && fetches++<Math.max(1,clips) && r.fetched!==suits(r)){
      r.fetched=suits(r);
      r.sizes[r.fetched]!.fetch?.();
    }
  }
  // The room changes when the song starts, stops or runs better. Look again while pictures wait for a turn.
  if(left)look=setTimeout(pump,500);
  const data=document.documentElement.dataset, working=rasters.some(r=>r.busy);
  // The others did not wait for one that failed. Come back for it when its pause is over.
  const waiting=rasters.filter(r=>!r.busy && r.now!==suits(r) && Number.isFinite(r.retryAt??Infinity));
  if(waiting.length){
    const due=Math.min(...waiting.map(r=>r.retryAt!));
    retry=setTimeout(pump,Math.max(0,due-performance.now())+1);
  }
  if(!working)mark(large=outside>0 || rasters.some(r=>r.now>0));
  data.rastersWaiting=String(waiting.length);
  data.rastersLarge=String(rasters.filter(r=>r.now===r.sizes.length-1).length);
  // For ?debug=pictures of the player.
  data.rastersTotal=String(rasters.length);
  data.rastersGuard=crashed?'held':'';
  data.rastersFailed=rasters.filter(r=>r.failed!==undefined).map(r=>r.name+' ('+r.error+')').join(', ');
  data.rasters=working?'working':'done';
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
  if(watched)return;
  watched=true;
  if(!mobile())return;
  try{crashed=sessionStorage.getItem(MARK)!==null}catch{ /* As above. */ }
  if(crashed)console.warn('Keeping the small pictures: the page ended early with the large ones');
  mark(false);
  addEventListener('pagehide',()=>mark(false));
  document.addEventListener('visibilitychange',()=>mark(large&&!document.hidden));
}
