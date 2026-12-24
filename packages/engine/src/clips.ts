// The static player uses the actual VP9 takes. The studio keeps full-resolution
// source cells for exports. The scene still chooses the cell on every draw.
import {addRaster,clipsLoaded,inTurn,largeLoads,mobile,noted,room,showsAt,startRasters,stream,wantsLarge} from './rasters';
import {packets,matte,cut,deadline,type Clip,type Cutout,type Decoded,type Job,type Matte,type Packet,type Reply,type SheetSize} from './clip-frames';

export type Atlas = {canvas:HTMLCanvasElement; getFrame?:FramePool; bytes?:number; cols:number; w:number; h:number};
export const useClips = () => document.documentElement.hasAttribute('data-webm-clips') &&
  new URLSearchParams(location.search).get('clips') !== 'original';

// Each clip as it is loaded for a small and for a large output. Opaque takes have one file: small ones become a reduced
// sheet, large ones stay in their decoded planes, which take less than half the memory of RGBA.
const sizes=(clip:Clip):[Clip,Clip]|[Clip]=>clip.mobile ? [{...clip,...clip.mobile},clip]
  : clip.packed||clip.planar ? [clip] : [clip,{...clip,planar:true}];

type Paint=(frame:CanvasImageSource,i:number)=>void;

// Decoding, colour conversion and matting happen in a worker. A browser without WebCodecs there, or with a decoder
// that hangs, seeks a <video> on the page instead. Do not pay for another timeout on every later clip.
// Several workers share the clips, so that their colour and opacity work uses more than one core. `pool` is null once
// the decoder of this browser is known to hang.
let pool:Worker[]|null=[];
/** The most workers at once. A phone keeps its cores for the picture and the sound: one, which takes two clips at a time. */
let most=mobile()?1:Math.min(4,Math.max(2,(navigator.hardwareConcurrency||4)>>1));
const waiting=new Map<number,{resolve:(d:Decoded)=>void;reject:(e:Error)=>void;worker:Worker}>();
let jobs=0;
const webCodecs=()=>pool!==null && typeof VideoDecoder!=='undefined' && !location.search.includes('decoder=native');
const BUSY='VP9 decoder busy';
/** The worker with the least to do, a new one while there may be more: all of them while nothing plays, one while the picture does not keep up. */
function hire(){
  const load=(w:Worker)=>{let n=0;for(const job of waiting.values())if(job.worker===w)n++;return n};
  const use=pool!.slice(0,Math.min(most,[1,2,most][room()]!));
  const free=use.find(w=>!load(w));
  if(free)return free;
  if(use.length && pool!.length>=Math.min(most,[1,2,most][room()]!))return use.reduce((a,b)=>load(a)<=load(b)?a:b);
  const worker=new Worker(new URL('./clip-worker.ts',import.meta.url),{type:'module'});
  worker.onmessage=({data}:MessageEvent<Reply>)=>{
    const job=waiting.get(data.id);
    waiting.delete(data.id);
    if(data.error)job?.reject(Error(data.error));
    else job?.resolve(data);
    if(data.stalled)stopWorkers(false);
  };
  worker.onerror=()=>stopWorkers(true);
  pool!.push(worker);
  return worker;
}
function startWorker(){
  if(webCodecs() && !pool!.length)hire();
}
/** The next clip starts new ones. */
function restWorker(){
  if(!pool||waiting.size)return; // A late original of the opening keeps them.
  for(const w of pool)w.terminate();
  pool=[];
}
/**
 * A decoder hung, or a worker failed. With other clips decoding at the same time it may only have been short of
 * processor time: then the clips go one worker at a time and try again. One that hangs alone is broken.
 */
function stopWorkers(failed:boolean){
  const shared=!failed && most>1 && waiting.size>0;
  for(const w of pool??[])w.terminate();
  pool=shared?[]:null;
  if(shared)most=1;
  for(const {reject} of waiting.values())reject(Error(shared?BUSY:failed?'Clip worker failed':'VP9 decoder stalled'));
  waiting.clear();
}
function decoded(clip:Clip,data:Uint8Array<ArrayBuffer>,sheet?:SheetSize){
  return new Promise<Decoded>((resolve,reject)=>{
    const id=jobs++,worker=hire();
    waiting.set(id,{resolve,reject,worker});
    // The packets are copied: the page still needs them if this decoder fails.
    worker.postMessage({id,clip,data:data.buffer,sheet} satisfies Job);
  });
}

// For browsers with native VP9 but no VideoDecoder, wrap the original
// packets as a single color or matte track. Seeking is confined to loading.
function track(list:Packet[],plane:'color'|'mask',clip:Clip){
  const bytes=(...n:number[])=>new Uint8Array(n);
  const tag=(id:number[],...parts:Uint8Array[])=>{
    const n=parts.reduce((s,a)=>s+a.length,0);
    const out=bytes(...id,0x10|(n>>>24),n>>>16,n>>>8,n);
    const block=new Uint8Array(out.length+n);block.set(out);let pos=out.length;
    for(const a of parts){block.set(a,pos);pos+=a.length}
    return block;
  };
  const header=tag([0x1a,0x45,0xdf,0xa3],tag([0x42,0x82],bytes(119,101,98,109)),tag([0x42,0x87],bytes(2)),tag([0x42,0x85],bytes(2)));
  const dur=new Uint8Array(8);new DataView(dur.buffer).setFloat64(0,list.length*40);
  const info=tag([0x15,0x49,0xa9,0x66],tag([0x2a,0xd7,0xb1],bytes(15,66,64)),tag([0x44,0x89],dur));
  const video=tag([0xe0],tag([0xb0],bytes(clip.width>>8,clip.width)),tag([0xba],bytes(clip.height>>8,clip.height)));
  const tracks=tag([0x16,0x54,0xae,0x6b],tag([0xae],tag([0xd7],bytes(1)),tag([0x73,0xc5],bytes(1)),tag([0x83],bytes(1)),tag([0x86],new TextEncoder().encode('V_VP9')),video));
  const cluster=tag([0x1f,0x43,0xb6,0x75],tag([0xe7],bytes(0)),...list.map((f,i)=>{
    const v=f[plane]!;return tag([0xa3],bytes(129,i*40>>8,i*40,(v[0]!&4)?0:128),v)
  }));
  return new Blob([header,tag([0x18,0x53,0x80,0x67],info,tracks,cluster)],{type:'video/webm'});
}
async function native(list:Packet[],plane:'color'|'mask',clip:Clip,paint:Paint){
  const video=document.createElement('video'),url=URL.createObjectURL(track(list,plane,clip));
  video.muted=true;video.playsInline=true;video.preload='auto';
  // Detached videos can report readyState 4 and successful seeks in WebKit
  // yet draw nothing. Keep the muted decoder attached only while extracting.
  video.setAttribute('aria-hidden','true');
  video.style.cssText='position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none';
  document.body.append(video);
  function when(event:string,act:()=>void){
    return new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(failed,10000);
      function clean(){clearTimeout(timer);video.removeEventListener(event,done);video.removeEventListener('error',failed)}
      function done(){clean();resolve()}
      function failed(){clean();reject(Error('Cannot decode '+clip.file))}
      video.addEventListener(event,done);video.addEventListener('error',failed);act();
    });
  }
  try{
    await when('loadedmetadata',()=>{video.src=url;video.load()});
    for(let i=0;i<list.length;i++){
      await when('seeked',()=>{video.currentTime=(i+.5)*.04});
      // Both the luma mask and color tracks are opaque. Don't replace
      // usable previews with empty canvases if the decoder failed silently.
      // A one-frame clip can report the seek and show nothing. Seeking again brings its picture.
      if(i===0){
        const probe=surface(1,1);
        try{
          for(let tries=1;;tries++){
            probe.drawImage(video,0,0,1,1,0,0,1,1);
            if(probe.getImageData(0,0,1,1).data[3])break;
            if(tries>8)throw Error('Blank decode '+clip.file);
            await new Promise(resolve=>setTimeout(resolve,30));
            await when('seeked',()=>{video.currentTime=tries%2?0:.02});
          }
        }finally{probe.canvas.width=0}
      }
      paint(video,i);
    }
  }finally{video.remove();video.removeAttribute('src');video.load();URL.revokeObjectURL(url)}
}

/** `read`: in main memory, for pixels that the page writes or reads. Without it the browser can draw on the GPU. */
export function surface(w:number,h:number,read=true){
  const c=document.createElement('canvas');c.width=w;c.height=h;
  const a=c.getContext('2d',{willReadFrequently:read});
  if(!a)throw Error('Not enough canvas memory');
  return a;
}
// One draw can show several frames of a clip. With a single canvas each of them is repainted, and uploaded
// again, on every draw. A pool grows to the most frames one draw has used and repaints the one idle longest.
let drawing=0;
export const nextDraw=()=>{drawing++};
/** `copied`: the caller has finished with the picture when it asks for the next one, so its canvas is free again. */
export type FramePool=(i:number,copied?:boolean)=>HTMLCanvasElement;
export function framePool(w:number,h:number,paint:(ctx:CanvasRenderingContext2D,i:number)=>void,read=true):FramePool&{free():void}{
  type Slot={i:number;used:number;ctx:CanvasRenderingContext2D};
  const slots:Slot[]=[];
  const get=(i:number,copied=false)=>{
    let slot=slots.find(s=>s.i===i);
    if(!slot){
      slot=slots.find(s=>s.used<drawing && slots.every(o=>s.used<=o.used));
      if(!slot)slots.push(slot={i:-1,used:0,ctx:surface(w,h,read)});
      slot.i=-1;
      paint(slot.ctx,i);
      slot.i=i;
    }
    slot.used=copied?-1:drawing;
    return slot.ctx.canvas;
  };
  return Object.assign(get,{free(){for(const s of slots.splice(0))s.ctx.canvas.width=0}});
}
// A transparent HD sheet can exceed the canvas limit. Keep just the visible
// spans and restore a frame on demand. The score may revisit any frame.
function cutoutBank({width:w,height:h}:Clip,frames:Cutout[]):Atlas{
  const image=new ImageData(w,h);
  const pixels=new Uint32Array(image.data.buffer);
  const getFrame=framePool(w,h,(ctx,i)=>{
    const {runs,values}=frames[i]!;
    pixels.fill(0);
    for(let r=0,off=0;r<runs.length;r+=2){
      const l=runs[r]!,n=runs[r+1]!-l;
      pixels.set(values.subarray(off,off+n),l);off+=n;
    }
    ctx.putImageData(image,0,0);
  });
  const bytes=frames.reduce((n,f)=>n+f.runs.byteLength+f.values.byteLength,2*image.data.byteLength);
  return {canvas:getFrame(0,true),w,h,cols:1,getFrame,bytes};
}
async function nativeCutouts(clip:Clip,list:Packet[]){
  const {width:w,height:h}=clip,ctx=surface(w,h),mattes:Matte[]=[],frames:Cutout[]=[];
  const read=(v:CanvasImageSource)=>{ctx.drawImage(v,0,0,w,h);return ctx.getImageData(0,0,w,h).data};
  await native(list,'mask',clip,(v,i)=>{
    const rgba=read(v),a=new Uint8Array(w*h);
    for(let p=0;p<a.length;p++)a[p]=rgba[4*p]!;
    mattes[i]=matte(a);
  });
  await native(list,'color',clip,(v,i)=>{frames[i]=cut(mattes[i]!,read(v))});
  ctx.canvas.width=0;
  return frames;
}

async function atlas(clip:Clip,data:Uint8Array<ArrayBuffer>,swap=false):Promise<Atlas>{
  // Reduced opaque takes. A planar take only becomes a sheet when it has to be seeked.
  const divisor=clip.planar ? Math.max(1,clip.width/(mobile()?608:768)) : 4;
  const w=Math.ceil(clip.width/divisor),h=Math.ceil(clip.height/divisor);
  const cols=Math.ceil(Math.sqrt(clip.frames*h/w));
  const sheet=()=>surface(cols*w,Math.ceil(clip.frames/cols)*h);
  if(swap&&!webCodecs())throw Error('No VP9 decoder beside the page');
  for(let again=true;webCodecs();){
    try{
      const done=await decoded(clip,data,clip.packed||clip.planar?undefined:{w,h,cols});
      if(done.cutouts)return cutoutBank(clip,done.cutouts);
      if(done.planes)return videoBank(clip,done.planes);
      const target=sheet();
      target.putImageData(new ImageData(done.sheet!,target.canvas.width),0,0);
      return {canvas:target.canvas,cols,w,h};
    }catch(e){
      // The workers were only short of time (stopWorkers): once more, now one at a time.
      if(again && String(e).includes(BUSY)){again=false;continue}
      // Seeking a hidden video would interrupt playback, and the phone already has a take to keep.
      if(swap)throw e;
      console.warn('Native WebM fallback',clip.file,e);
      break;
    }
  }
  const list=packets(data,clip);
  if(clip.packed)return cutoutBank(clip,await nativeCutouts(clip,list));
  const target=sheet();
  try{
    await native(list,'color',clip,(v,i)=>target.drawImage(v,i%cols*w,Math.floor(i/cols)*h,w,h));
    return {canvas:target.canvas,cols,w,h};
  }catch(e){target.canvas.width=0;throw e}
}

// Keep opaque HD shots in compact I420, independent of the decoder's pool.
// Only the exposure selected by the score needs a drawable RGBA surface.
function videoBank(clip:Clip,frames:Uint8Array[]):Atlas{
  const {width:w,height:h}=clip;
  const layout=[{offset:0,stride:w},{offset:w*h,stride:w/2},{offset:w*h*5/4,stride:w/2}];
  let software:ImageData|undefined;
  const getFrame=framePool(w,h,(target,i)=>{
    const bytes=frames[i]!;
    if(!software){
      try{
        const v=new VideoFrame(bytes,{format:'I420',codedWidth:w,codedHeight:h,timestamp:i,layout,
          colorSpace:{matrix:'smpte170m',fullRange:false,primaries:'bt709',transfer:'bt709'}});
        try{target.drawImage(v,0,0)}finally{v.close()}
        return;
      }catch{
        // Some mobile implementations decode VP9 but cannot reconstruct
        // a VideoFrame from raw planes. Keep the exact decoded dimensions.
        software=target.createImageData(w,h);
      }
    }
    const dst=software.data, size=w*h;
    for(let y=0,p=0;y<h;y++)for(let x=0;x<w;x++,p++){
      const uv=(y>>1)*(w>>1)+(x>>1);
      const l=1.16438356*(bytes[p]!-16);
      const u=bytes[size+uv]!-128, v=bytes[size+size/4+uv]!-128;
      dst[4*p]=l+1.596027*v;
      dst[4*p+1]=l-.391762*u-.812968*v;
      dst[4*p+2]=l+2.017232*u;
      dst[4*p+3]=255;
    }
    target.putImageData(software,0,0);
  });
  return {canvas:getFrame(0,true),getFrame,cols:1,w,h,bytes:w*h*(4+frames.length*1.5)};
}

const base=()=>new URL('./clips/',document.baseURI);
const inFlight=new Map<string,Promise<ArrayBuffer>>();
function request(file:string){
  if(!inFlight.has(file)){
    const job=(async()=>{
      for(let attempt=0;;attempt++){
        try{
          const controller=new AbortController();
          const timer=setTimeout(()=>controller.abort(),30000);
          try{
            const response=await fetch(new URL(file,base()),{signal:controller.signal});
            if(!response.ok)throw Error('HTTP '+response.status);
            return await response.arrayBuffer();
          }finally{clearTimeout(timer)}
        }catch(e){
          if(attempt===1)throw Error('WebM '+file+' failed: '+String(e));
        }
      }
    })();
    inFlight.set(file,job);
    void job.catch(()=>{}); // report prefetch errors when this take is due
  }
  return inFlight.get(file)!;
}
type Entry=[key:string,sizes:Clip[],at:number];
/** A clip that is not on the page yet loads in the size the output asks for at that moment, on a phone too. */
const first=([,list]:Entry)=>wantsLarge()?list.at(-1)!:list[0]!;
let plan:Promise<Entry[]>|undefined;
let preview:HTMLImageElement|undefined;
function image(file:string){
  const img=new Image();
  img.fetchPriority='high';
  img.src=new URL(file,base()).href;
  return img;
}
async function readImage(img:HTMLImageElement){
  await deadline(img.decode(),12000,img.src);
  if(!img.naturalWidth)throw Error('Empty image: '+img.src);
  return img;
}
// Lossless copy of the opening WebM's decoded mobile atlas. This takes
// the 46 native video seeks out of the critical path on iOS.
type Opening={sheet:Atlas;original?:Promise<Atlas>};
async function opening(clip:Clip,small:boolean):Promise<Opening>{
  async function cached(){
    const img=await readImage(image('live/stage/opening.webp'));
    if(img.naturalWidth!==1500||img.naturalHeight!==1300||clip.frames!==46)
      throw Error('Unexpected opening atlas');
    const ctx=surface(1500,1300);
    ctx.drawImage(img,0,0);
    return {canvas:ctx.canvas,cols:5,w:300,h:130};
  }
  const webm=async()=>atlas(clip,new Uint8Array(await request(clip.file)));
  if(small && (typeof VideoDecoder==='undefined'||location.search.includes('decoder=native')))
    return {sheet:await cached().catch(webm)};
  // Do not make Play wait for a stalled fetch or flush.
  let timer:number|undefined;
  const first=webm();
  const backup=new Promise<Opening>((resolve,reject)=>{
    let started=false;
    function start(){
      if(started)return;
      started=true;
      cached().then(sheet=>resolve(small?{sheet}:{sheet,original:first}),reject);
    }
    timer=window.setTimeout(start,1500);
    void first.catch(start);
  });
  // On desktop the safety sheet only bridges a late first take. A
  // successfully decoded original still supersedes it at full resolution.
  try{
    return await Promise.any([first.then(sheet=>({sheet})),backup]);
  }finally{clearTimeout(timer)}
}
export function primeClips(){
  startWorker();
  if(!plan)preview=image('live/stage/perform.webp');
  if(!plan)plan=request('live/stage/perform.json?v=street').then(data=>{
    const index:Record<string,Clip>=JSON.parse(new TextDecoder().decode(data));
    const list=Object.entries(index).sort((a,b)=>a[1].at-b[1].at).map(([key,clip]):Entry=>[key,sizes(clip),clip.at]);
    // The cue of each clip is its first moment on screen. A scene adds the others (a short one can fall between its samples).
    for(const [key,,at] of list)showsAt(key,at,at+.5);
    if(!mobile() || (typeof VideoDecoder!=='undefined' && !location.search.includes('decoder=native')))
      void request(first(list[0]!).file);
    return list;
  });
  return plan;
}
export async function loadClips(accept:(key:string,clip:Clip,atlas:Atlas)=>void){
  const entries=await primeClips();
  const status=document.getElementById('splash-status');
  const data=document.documentElement.dataset;
  let bytes=0,count=0,resting:number|undefined;
  // Populate every later take before enabling Play. These small frames use
  // the same cell IDs and anchors as their full-resolution replacements.
  async function previews(){
    const img=await readImage(preview??image('live/stage/perform.webp'))
      .catch(()=>readImage(image('live/stage/perform.webp?retry=1')));
    preview=undefined;
    for(const entry of entries){
      const [key]=entry,clip=first(entry);
      if(!clip.at)continue;
      const [w,h,boxes]=clip.preview!;
      if(boxes.length!==clip.frames)throw Error('Incomplete preview '+key);
      if(clip.sequence){
        const cols=Math.ceil(Math.sqrt(clip.frames*h/w));
        const ctx=surface(w*cols,h*Math.ceil(clip.frames/cols));
        boxes.forEach(([x,y],i)=>ctx.drawImage(img,x,y,w,h,i%cols*w,Math.floor(i/cols)*h,w,h));
        accept(key,clip,{canvas:ctx.canvas,w,h,cols});
      }else{
        const getFrame=framePool(w,h,(ctx,i)=>{
          const [x,y]=boxes[i]!;
          ctx.clearRect(0,0,w,h);
          ctx.drawImage(img,x,y,w,h,0,0,w,h);
        });
        accept(key,clip,{canvas:getFrame(0,true),w,h,cols:1,getFrame});
      }
    }
  }
  function offer([key,list,at]:Entry,now:number){
    if(!webCodecs())return; // Seeking a video for another size would interrupt playback.
    addRaster({name:key,at,now,sizes:list.map((size,k)=>({
      upTo:k<list.length-1?.5:Infinity,
      fetch(){void request(size.file)},
      async load(){
        try{
          const sheet=await atlas(size,new Uint8Array(await request(size.file)),true);
          return ()=>accept(key,size,sheet);
        }finally{
          inFlight.delete(size.file);
          clearTimeout(resting);
          resting=window.setTimeout(restWorker,2000);
        }
      }
    }))});
  }
  async function upgrade(entry:Entry){
    const [key,list]=entry,clip=first(entry),big=list.indexOf(clip)>0;
    let now=-1,late:Promise<unknown>|undefined;
    if(big)largeLoads(1);
    try{
      // The cached sheet of the opening is the small size of a phone: that is all a phone at 0.5x needs of it.
      const {sheet,original}:Opening=key==='in'
        ? await opening(clip,mobile()&&!big)
        : {sheet:await atlas(clip,new Uint8Array(await request(clip.file)))};
      const size=sheet.bytes??sheet.canvas.width*sheet.canvas.height*4;
      accept(key,clip,sheet);
      bytes+=size;
      if(!original)now=list.indexOf(clip);
      noted(key,now);
      if(original)late=original.then(full=>{
        accept(key,clip,full);
        now=list.indexOf(clip);
        noted(key,now);
        bytes+=(full.bytes??full.canvas.width*full.canvas.height*4)-size;
        data.clipBytes=String(bytes);
        stream.revision++;
      }).catch(e=>{data.previewFallback='true';console.warn('Keeping cached opening',e)});
      count+=clip.frames;
      data.clipFrames=String(count);
      data.clipBytes=String(bytes);
      stream.revision++;
    }finally{
      inFlight.delete(clip.file);
      // A late original of the opening would cover a size that was chosen in the meantime.
      const done=()=>{offer(entry,now);if(big)largeLoads(-1)};
      if(late)void late.then(done);
      else done();
    }
  }
  if(status)status.textContent='Preparing playback';
  const [hasPreview]=await Promise.all([
    previews().then(()=>true,e=>{console.warn('Loading original WebMs without preview',e);return false}),
    upgrade(entries[0]!)
  ]);
  data.openingFrames=String(count);
  // Play is possible. A size that the output does not ask for is traded now, one clip at a time beside the first loads.
  startRasters();
  // The first sizes of the other clips, in the order of their turns from where the song is: from the start that is
  // the order of the film, and a page that opens in the middle of the song begins there.
  const left=entries.slice(1).map(entry=>({name:entry[0],at:entry[2],entry}));
  async function ahead(){
    while(left.length){
      const turns=inTurn(left),{entry}=turns[0]!;
      left.splice(left.indexOf(turns[0]!),1);
      for(const v of turns.slice(0,3))void request(first(v.entry).file);
      await new Promise(resolve=>setTimeout(resolve,4));
      try{await upgrade(entry)}
      catch(e){if(!hasPreview)throw e;data.previewFallback='true';console.warn('Keeping preview for '+entry[0],e)}
    }
  }
  // Native seeking uses a video element per plane. Avoid contending for
  // hardware decoder slots on phones, but keep parallel network prefetch.
  const serial=mobile() && (typeof VideoDecoder==='undefined'||location.search.includes('decoder=native'));
  const loading=Promise.all(serial?[ahead()]:[ahead(),ahead()]).then(()=>{
    data.clipsReady='true';
    restWorker();
    clipsLoaded();
  });
  if(!hasPreview)await loading;
}
