// The static player uses the actual VP9 takes. The studio keeps full-resolution
// source cells for exports. The scene still chooses the cell on every draw.
type Clip = {preview?:[number,number,[number,number][]]; packed?:boolean; rect?:[number,number,number,number]; at:number; mobile?:{file:string;width:number;height:number}; planar?:boolean; sized?:boolean; file:string; width:number; height:number; frames:number; alpha:boolean; sequence?:string[]; cells?:{cell:number}[]};
type Packet = {color:Uint8Array; mask?:Uint8Array; ms:number};
export type Atlas = {canvas:HTMLCanvasElement; getFrame?:(index:number)=>HTMLCanvasElement; bytes?:number; cols:number; w:number; h:number};
export const mobile = () => matchMedia('(pointer: coarse)').matches || /iPhone|iPad|iPod|Android/.test(navigator.userAgent);
export const useClips = () => document.documentElement.hasAttribute('data-webm-clips') &&
  new URLSearchParams(location.search).get('clips') !== 'original';

// These FFmpeg WebMs contain one unlaced track, 1 ms ticks. The optional
// BlockAdditional is another VP9 stream containing opacity in its luma plane.
function packets(data:Uint8Array) {
  const result:Packet[]=[];
  let clock=0;
  function elements(start:number,end:number,visit:(id:number,p:number,q:number)=>void){
    let at=start;
    function vint(id:boolean){
      const a=data[at++]!;
      const n=Math.clz32(a)-23;
      if(!a || n>(id?4:8) || at+n-1>end)throw Error('Invalid WebM element');
      let value=id?a:a&(255>>n);
      for(let j=1;j<n;j++)value=value*256+data[at++]!;
      return value;
    }
    while(at<end){
      const id=vint(true), size=vint(false), q=at+size;
      if(q>end)throw Error('Truncated WebM');
      visit(id,at,q);at=q;
    }
  }
  function visit(id:number,p:number,q:number){
    if([0x18538067,0x1f43b675,0xa0,0x75a1,0xa6].includes(id))elements(p,q,visit);
    if(id===0xe7){clock=0;for(let i=p;i<q;i++)clock=clock*256+data[i]!}
    if(id===0xa3||id===0xa1){
      if(data[p]!==129 || (data[p+3]!&6))throw Error('Unexpected WebM track or lace');
      const delta=(data[p+1]!<<24>>16)+data[p+2]!;
      result.push({color:data.subarray(p+4,q),ms:clock+delta});
    }
    if(id===0xa5)result[result.length-1]!.mask=data.subarray(p,q);
  }
  elements(0,data.length,visit);
  return result;
}

// A few VP9 decoders resolve copyTo() but leave the tail of a packed
// plane untouched. Never install those rows as image or opacity data.
const marker = new Uint8Array([207, 19, 183, 27, 231, 34, 190, 45]);
let useCanvasCopy = false;
async function readPlanes(frame: VideoFrame, bytes: Uint8Array, layout?: PlaneLayout[]) {
  if (useCanvasCopy) return null;
  const tail = bytes.length - marker.length;
  bytes.set(marker, tail);
  const planes = await frame.copyTo(bytes, layout ? { layout } : {});
  if (!marker.every((v, i) => bytes[tail + i] === v)) return planes;
  useCanvasCopy = true;
  return null;
}

// One scratch surface, never a second bank of full-resolution RGBA frames.
let scratchFrame: CanvasRenderingContext2D | undefined;
function readCanvas(frame: VideoFrame, w: number, h: number) {
  const ctx = scratchFrame ??= surface(w, h);
  if (ctx.canvas.width !== w) ctx.canvas.width = w;
  if (ctx.canvas.height !== h) ctx.canvas.height = h;
  ctx.globalCompositeOperation = 'copy';
  ctx.drawImage(frame, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  if (!rgba[3]) throw Error('Empty VP9 frame');
  return rgba;
}

// Keep the same 4:2:0 dimensions even when the browser can only draw the
// decoded frame. Convert canvas RGB back to the bank's limited-range BT.601.
function packCanvas(frame: VideoFrame, bytes: Uint8Array, w: number, h: number) {
  const rgb = readCanvas(frame, w, h);
  const size = w * h;
  for (let y = 0, uv = size; y < h; y += 2) {
    for (let x = 0; x < w; x += 2, uv++) {
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < 4; k++) {
        const p = (y + (k >> 1)) * w + x + (k & 1);
        const R = rgb[4*p]!, G = rgb[4*p+1]!, B = rgb[4*p+2]!;
        bytes[p] = Math.round(16 + .256788*R + .504129*G + .097906*B);
        r += R; g += G; b += B;
      }
      bytes[uv] = Math.round(128 + (-.148223*r - .290993*g + .439216*b) / 4);
      bytes[uv + size/4] = Math.round(128 + (.439216*r - .367788*g - .071427*b) / 4);
    }
  }
}

type Paint=(frame:CanvasImageSource,i:number)=>void;
// Keep the YUV planes on the CPU until the whole sheet is ready. This avoids
// reading back a GPU canvas for every matte and keeps full-range opacity.
async function unpack(frame:VideoFrame,out:ImageData,x:number,y:number,w:number,h:number,alpha:boolean){
  if(frame.format!=='I420')throw Error('Expected planar VP9');
  const width=frame.displayWidth,height=frame.displayHeight;
  const bytes=new Uint8Array(useCanvasCopy?0:frame.allocationSize());
  const layout=await readPlanes(frame,bytes);
  if(!layout){
    const src=readCanvas(frame,w,h);
    for(let row=0;row<h;row++){
      const from=row*w*4, dest=((y+row)*out.width+x)*4;
      if(!alpha)out.data.set(src.subarray(from,from+w*4),dest);
      else for(let j=0;j<w*4;j+=4)out.data[dest+j+3]=src[from+j]!;
    }
    return;
  }
  const Y=layout[0]!,U=layout[1]!,V=layout[2]!,rgba=out.data;
  for(let row=0;row<h;row++){
    const sy=height===h ? row : Math.min(height-2,Math.floor((row+.5)*height/h)&~1);
    let dst=((y+row)*out.width+x)*4;
    for(let col=0;col<w;col++,dst+=4){
      const sx=width===w ? col : Math.min(width-2,Math.floor((col+.5)*width/w)&~1);
      const i=Y.offset+sy*Y.stride+sx;
      const l=width===w && height===h ? bytes[i]! : (bytes[i]!+bytes[i+1]!+bytes[i+Y.stride]!+bytes[i+Y.stride+1]!)*.25;
      if(alpha){rgba[dst+3]=l;continue}
      const u=bytes[U.offset+(sy>>1)*U.stride+(sx>>1)]!-128;
      const v=bytes[V.offset+(sy>>1)*V.stride+(sx>>1)]!-128;
      const lum=1.164*(l-16);
      rgba[dst]=lum+1.596*v;
      rgba[dst+1]=lum-.392*u-.813*v;
      rgba[dst+2]=lum+2.017*u;
      rgba[dst+3]=255;
    }
  }
}
// Decoder flushes, frame copies and image decodes may hang without a rejection.
// Bound each wait so the next source (or existing preview) remains usable.
async function deadline<T>(task:Promise<T>,ms:number,label:string):Promise<T>{
  let timer:number|undefined;
  try{
    return await Promise.race([task,new Promise<never>((_,reject)=>{
      timer=window.setTimeout(()=>reject(Error('Timed out: '+label)),ms);
    })]);
  }finally{clearTimeout(timer)}
}
let decoderStalled=false;
async function decode(list:Packet[],plane:'color'|'mask',paint:(v:VideoFrame,i:number)=>Promise<void>){
  const held=new Set<VideoFrame>();
  const writes:Promise<void>[]=[];
  let count=0, error:unknown;
  const decoder=new VideoDecoder({
    output(frame){
      held.add(frame);
      writes.push(paint(frame,frame.timestamp).catch(e=>{error=e}).finally(()=>{
        held.delete(frame);
        frame.close();
      }));
      count++;
    },
    error(e){error=e}
  });
  try{
    decoder.configure({codec:'vp09.00.10.08',hardwareAcceleration:'prefer-software',optimizeForLatency:true});
    for(let i=0;i<list.length;i++){
      const data=list[i]![plane]!;
      decoder.decode(new EncodedVideoChunk({type:(data[0]!&4)?'delta':'key',timestamp:i,data}));
      if(decoder.decodeQueueSize>=6)await new Promise<void>((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('Decoder stalled')),5000);
        decoder.ondequeue=()=>{clearTimeout(timer);decoder.ondequeue=null;resolve()};
      });
      if(error)throw error;
    }
    await deadline(decoder.flush(),10000,'VP9 flush');
    await deadline(Promise.all(writes),5000,'VP9 copy');
    if(error)throw error;
    if(count!==list.length)throw Error('Incomplete VP9 decode');
  }catch(e){
    // A hung decoder should not cost another timeout for every later clip.
    if(/Decoder stalled|Timed out: VP9/.test(String(e)))decoderStalled=true;
    throw e;
  }finally{
    if(decoder.state!=='closed')decoder.close();
    for(const frame of held)frame.close();
  }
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
      if(i===0){
        const probe=surface(1,1);
        try{
          probe.drawImage(video,0,0,1,1,0,0,1,1);
          if(!probe.getImageData(0,0,1,1).data[3])throw Error('Blank decode '+clip.file);
        }finally{probe.canvas.width=0}
      }
      paint(video,i);
    }
  }finally{video.remove();video.removeAttribute('src');video.load();URL.revokeObjectURL(url)}
}

function surface(w:number,h:number){
  const c=document.createElement('canvas');c.width=w;c.height=h;
  const a=c.getContext('2d',{willReadFrequently:true});
  if(!a)throw Error('Not enough canvas memory');
  return a;
}
// A transparent HD sheet can exceed the canvas limit. Keep just the visible
// spans and restore a frame on demand. The score may revisit any frame.
async function cutoutBank(clip:Clip, list:Packet[], codecs:boolean):Promise<Atlas>{
  const {width:w,height:h}=clip;
  const ctx=surface(w,h);
  const image=ctx.createImageData(w,h);
  const pixels=new Uint32Array(image.data.buffer);
  const mattes:Uint8Array[]=[];
  const frames:{runs:Uint32Array;values:Uint32Array}[]=[];
  let bytes=2*image.data.byteLength;
  function save(i:number, mask:boolean, data:Uint8ClampedArray){
    if(mask){
      const a=new Uint8Array(w*h);
      for(let p=0;p<a.length;p++)a[p]=data[p*4+3]!;
      mattes[i]=a;
      return;
    }
    const a=mattes[i]!, spans:number[]=[];
    delete mattes[i];
    let start=-1,end=0,total=0;
    for(let p=0;p<a.length;p++){
      const opacity=a[p]!;
      data[p*4+3]=opacity;
      if(opacity>6){
        if(start<0)start=p;
        end=p+1;
      }else if(start>=0 && p-end>=8){
        spans.push(start,end);total+=end-start;start=-1;
      }
    }
    if(start>=0){spans.push(start,end);total+=end-start}
    const values=new Uint32Array(total),runs=new Uint32Array(spans);
    const source=new Uint32Array(data.buffer,data.byteOffset,w*h);
    for(let r=0,off=0;r<runs.length;r+=2){
      const l=runs[r]!,u=runs[r+1]!;
      values.set(source.subarray(l,u),off);off+=u-l;
    }
    frames[i]={runs,values};
    bytes+=runs.byteLength+values.byteLength;
  }
  for(const plane of ['mask','color'] as const){
    const mask=plane==='mask';
    if(codecs){
      // Frame copies can complete in a different order. Each write needs
      // its own scratch buffer until the copy has resolved.
      const pool:ImageData[]=[];
      await decode(list,plane,async (v,i)=>{
        const buffer=pool.pop()??ctx.createImageData(w,h);
        await unpack(v,buffer,0,0,w,h,mask);
        save(i,mask,buffer.data);
        if(pool.length<2)pool.push(buffer);
      });
    }else{
      await native(list,plane,clip,vpaint);
    }
    function vpaint(v:CanvasImageSource,i:number){
      ctx.drawImage(v,0,0,w,h);
      const data=ctx.getImageData(0,0,w,h).data;
      if(mask)for(let j=0;j<data.length;j+=4)image.data[j+3]=data[j]!;
      save(i,mask,mask?image.data:data);
    }
  }
  mattes.length=0;
  let current=-1;
  function getFrame(i:number){
    if(current!==i){
      const {runs,values}=frames[i]!;
      pixels.fill(0);
      for(let r=0,off=0;r<runs.length;r+=2){
        const l=runs[r]!,n=runs[r+1]!-l;
        pixels.set(values.subarray(off,off+n),l);off+=n;
      }
      ctx.putImageData(image,0,0);current=i;
    }
    return ctx.canvas;
  }
  return {canvas:ctx.canvas,w,h,cols:1,getFrame,bytes};
}

async function atlas(clip:Clip,data:Uint8Array,cols?:number){
  const packetsIn=packets(data);
  if(packetsIn.length!==clip.frames||packetsIn.some(f=>!!f.mask!==clip.alpha))throw Error('Mismatched clip '+clip.file);
  let codecs=!decoderStalled && typeof VideoDecoder!=='undefined' && !location.search.includes('decoder=native');
  if(clip.packed){
    if(codecs){
      try{return await cutoutBank(clip,packetsIn,true)}
      catch(e){console.warn('Native WebM fallback',clip.file,e)}
    }
    return cutoutBank(clip,packetsIn,false);
  }
  if(clip.planar && codecs){
    try{return await videoBank(clip,packetsIn)}
    catch(e){codecs=false;console.warn('Using canvas frame bank',clip.file,e)}
  }
  // Limit the fallback to a single mobile-safe texture per take.
  const divisor=clip.planar ? Math.max(1,clip.width/(clip.frames>100?320:mobile()?608:768)) :
    clip.sized ? (mobile() && clip.file!=='live/expressions.webm' ? (clip.file.startsWith('live/j') ? 2 : 4/3) : 1)
    : mobile()?4:2;
  const w=Math.ceil(clip.width/divisor),h=Math.ceil(clip.height/divisor);
  const across=cols||Math.ceil(Math.sqrt(clip.frames*h/w));
  const target=surface(across*w,Math.ceil(clip.frames/across)*h);
  // A native opaque frame draws straight into the atlas. Keep scratch
  // RGBA storage off that path, especially for the larger HD takes.
  let image:ImageData|undefined;
  const buffer=()=>image??=target.createImageData(target.canvas.width,target.canvas.height);
  async function render(plane:'mask'|'color'){
    if(codecs){
      try{
        const pixels=buffer();
        await decode(packetsIn,plane,(v,i)=>unpack(v,pixels,i%across*w,Math.floor(i/across)*h,w,h,plane==='mask'));
        return;
      }catch(e){console.warn('VP9 fallback',clip.file,e)}
    }
    if(!clip.alpha){
      image=undefined;
      await native(packetsIn,plane,clip,(v,i)=>target.drawImage(v,i%across*w,Math.floor(i/across)*h,w,h));
      return;
    }
    const rgba=buffer();
    const scratch=surface(w,h);
    try{
      await native(packetsIn,plane,clip,(v,i)=>{
        scratch.drawImage(v,0,0,w,h);
        const pixels=scratch.getImageData(0,0,w,h).data;
        for(let row=0;row<h;row++){
          const dest=((Math.floor(i/across)*h+row)*rgba.width+i%across*w)*4;
          const src=row*w*4;
          if(plane==='color')rgba.data.set(pixels.subarray(src,src+w*4),dest);
          else for(let j=0;j<w*4;j+=4)rgba.data[dest+j+3]=pixels[src+j]!;
        }
      });
    }finally{scratch.canvas.width=0}
  }
  try{
    await render('color');
    if(clip.alpha)await render('mask');
    if(image)target.putImageData(image,0,0);
    return {canvas:target.canvas,cols:across,w,h};
  }catch(e){target.canvas.width=0;throw e}
}


// Keep opaque HD shots in compact I420, independent of the decoder's pool.
// Only the exposure selected by the score needs a drawable RGBA surface.
async function videoBank(clip:Clip,packets:Packet[]):Promise<Atlas>{
  const {width:w,height:h}=clip;
  const frames:Uint8Array[]=[];
  const layout=[{offset:0,stride:w},{offset:w*h,stride:w/2},{offset:w*h*5/4,stride:w/2}];
  await decode(packets,'color',async (v,i)=>{
    if(v.format!=='I420'||v.displayWidth!==w||v.displayHeight!==h)throw Error('Unexpected VP9 format');
    const copy=new Uint8Array(w*h*3/2);
    if(!await readPlanes(v,copy,layout))packCanvas(v,copy,w,h);
    frames[i]=copy;
  });
  const target=surface(w,h);
  let current=-1, software:ImageData|undefined;
  function getFrame(i:number){
    if(i===current)return target.canvas;
    const bytes=frames[i]!;
    if(!software){
      try{
        const v=new VideoFrame(bytes,{format:'I420',codedWidth:w,codedHeight:h,timestamp:i,layout,
          colorSpace:{matrix:'smpte170m',fullRange:false,primaries:'bt709',transfer:'bt709'}});
        try{target.drawImage(v,0,0)}finally{v.close()}
        current=i;
        return target.canvas;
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
    current=i;
    return target.canvas;
  }
  getFrame(0);
  return {canvas:target.canvas,getFrame,cols:1,w,h,bytes:w*h*(4+frames.length*1.5)};
}

// First unavailable exposure. Only picture updates wait for it during playback.
export const stream={until:Infinity,revision:0};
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
type Entry=[string,Clip];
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
async function opening(clip:Clip):Promise<Opening>{
  async function cached(){
    const img=await readImage(image('live/stage/opening.webp'));
    if(img.naturalWidth!==1500||img.naturalHeight!==1300||clip.frames!==46)
      throw Error('Unexpected opening atlas');
    const ctx=surface(1500,1300);
    ctx.drawImage(img,0,0);
    return {canvas:ctx.canvas,cols:5,w:300,h:130};
  }
  const webm=async()=>atlas(clip,new Uint8Array(await request(clip.file)));
  const small=mobile();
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
  if(!plan)preview=image('live/stage/perform.webp');
  if(!plan)plan=request('live/stage/perform.json?v=street').then(data=>{
    const index:Record<string,Clip>=JSON.parse(new TextDecoder().decode(data));
    const list=Object.entries(index).sort((a,b)=>a[1].at-b[1].at);
    for(const [,clip] of list)if(mobile()&&clip.mobile)Object.assign(clip,clip.mobile);
    if(!mobile() || (typeof VideoDecoder!=='undefined' && !location.search.includes('decoder=native')))
      void request(list[0]![1].file);
    return list;
  });
  return plan;
}
export async function loadClips(accept:(key:string,clip:Clip,atlas:Atlas)=>void){
  const entries=await primeClips();
  const status=document.getElementById('splash-status');
  const data=document.documentElement.dataset;
  let bytes=0,count=0,position=0;
  // Populate every later take before enabling Play. These small frames use
  // the same cell IDs and anchors as their full-resolution replacements.
  async function previews(){
    const img=await readImage(preview??image('live/stage/perform.webp'))
      .catch(()=>readImage(image('live/stage/perform.webp?retry=1')));
    preview=undefined;
    for(const [key,clip] of entries){
      if(!clip.at)continue;
      const [w,h,boxes]=clip.preview!;
      if(boxes.length!==clip.frames)throw Error('Incomplete preview '+key);
      if(clip.sequence){
        const cols=Math.ceil(Math.sqrt(clip.frames*h/w));
        const ctx=surface(w*cols,h*Math.ceil(clip.frames/cols));
        boxes.forEach(([x,y],i)=>ctx.drawImage(img,x,y,w,h,i%cols*w,Math.floor(i/cols)*h,w,h));
        accept(key,clip,{canvas:ctx.canvas,w,h,cols});
      }else{
        const ctx=surface(w,h);
        const getFrame=(i:number)=>{
          const [x,y]=boxes[i]!;
          ctx.clearRect(0,0,w,h);
          ctx.drawImage(img,x,y,w,h,0,0,w,h);
          return ctx.canvas;
        };
        accept(key,clip,{canvas:ctx.canvas,w,h,cols:1,getFrame});
      }
    }
  }
  const pending=new Set(entries.map((_,i)=>i));
  async function upgrade(i:number){
    const [key,clip]=entries[i]!;
    try{
      const {sheet,original}:Opening=key==='in'
        ? await opening(clip)
        : {sheet:await atlas(clip,new Uint8Array(await request(clip.file)))};
      const size=sheet.bytes??sheet.canvas.width*sheet.canvas.height*4;
      accept(key,clip,sheet);
      bytes+=size;
      if(original)void original.then(full=>{
        accept(key,clip,full);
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
      pending.delete(i);
      stream.until=entries[pending.values().next().value??entries.length]?.[1].at??Infinity;
    }
  }
  if(status)status.textContent='Preparing playback';
  const [hasPreview]=await Promise.all([
    previews().then(()=>true,e=>{console.warn('Loading original WebMs without preview',e);return false}),
    upgrade(0)
  ]);
  data.openingFrames=String(count);
  position=1;
  async function ahead(){
    while(position<entries.length){
      const i=position++;
      for(const [,v] of entries.slice(i,i+3))void request(v.file);
      await new Promise(resolve=>setTimeout(resolve,4));
      try{await upgrade(i)}
      catch(e){if(!hasPreview)throw e;data.previewFallback='true';console.warn('Keeping preview for '+entries[i]![0],e)}
    }
  }
  // Native seeking uses a video element per plane. Avoid contending for
  // hardware decoder slots on phones, but keep parallel network prefetch.
  const serial=mobile() && (typeof VideoDecoder==='undefined'||location.search.includes('decoder=native'));
  const jobs=Promise.all(serial?[ahead()]:[ahead(),ahead()]).then(()=>{
    if(scratchFrame){scratchFrame.canvas.width=0;scratchFrame=undefined}
    data.clipsReady='true';
  });
  if(!hasPreview)await jobs;
}
