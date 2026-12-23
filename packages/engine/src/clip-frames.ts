// VP9 packets to picture data, without the DOM. clip-worker.ts runs the WebCodecs half away from the page.
// clips.ts uses the packet reader and the cutout packing for browsers that can only seek a <video>.
export type Clip = {preview?:[number,number,[number,number][]]; packed?:boolean; rect?:[number,number,number,number]; at:number; mobile?:{file:string;width:number;height:number}; planar?:boolean; file:string; width:number; height:number; frames:number; alpha:boolean; sequence?:string[]; cells?:{cell:number}[]};
export type Packet = {color:Uint8Array; mask?:Uint8Array; ms:number};
/** One transparent frame: [start,end) pixel spans that are visible, and their straight RGBA in one row. */
export type Cutout = {runs:Uint32Array; values:Uint32Array};
/** Opaque frames side by side in one RGBA sheet. */
export type SheetSize = {w:number; h:number; cols:number};
export type Job = {id:number; clip:Clip; data:ArrayBuffer; sheet?:SheetSize};
export type Decoded = {cutouts?:Cutout[]; planes?:Uint8Array[]; sheet?:Uint8ClampedArray<ArrayBuffer>};
export type Reply = {id:number; stalled?:boolean; error?:string} & Decoded;

// These FFmpeg WebMs contain one unlaced track, 1 ms ticks. The optional
// BlockAdditional is another VP9 stream containing opacity in its luma plane.
export function packets(data:Uint8Array, clip:Clip) {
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
  if(result.length!==clip.frames||result.some(f=>!!f.mask!==clip.alpha))throw Error('Mismatched clip '+clip.file);
  return result;
}

/** The visible spans of an opacity plane, and the opacity inside them. Gaps under 8 px stay in their span. */
export type Matte = {runs:Uint32Array; alpha:Uint8Array};
export function matte(a:Uint8Array):Matte{
  const spans:number[]=[];
  let start=-1,end=0,total=0;
  for(let p=0;p<a.length;p++){
    if(a[p]!>6){
      if(start<0)start=p;
      end=p+1;
    }else if(start>=0 && p-end>=8){
      spans.push(start,end);total+=end-start;start=-1;
    }
  }
  if(start>=0){spans.push(start,end);total+=end-start}
  const alpha=new Uint8Array(total);
  for(let r=0,off=0;r<spans.length;r+=2){
    const span=a.subarray(spans[r]!,spans[r+1]!);
    alpha.set(span,off);off+=span.length;
  }
  return {runs:new Uint32Array(spans),alpha};
}
/** A cutout from an RGBA picture of the whole frame. */
export function cut({runs,alpha}:Matte,rgba:Uint8ClampedArray):Cutout{
  const source=new Uint32Array(rgba.buffer,rgba.byteOffset,rgba.length>>2);
  const values=new Uint32Array(alpha.length),bytes=new Uint8Array(values.buffer);
  for(let r=0,off=0;r<runs.length;r+=2){
    const span=source.subarray(runs[r]!,runs[r+1]!);
    values.set(span,off);off+=span.length;
  }
  for(let i=0;i<alpha.length;i++)bytes[4*i+3]=alpha[i]!;
  return {runs,values};
}
/** The same from I420 planes. Only visible pixels are converted. */
function cutPlanes({runs,alpha}:Matte,yuv:Uint8Array,w:number,h:number):Cutout{
  const values=new Uint32Array(alpha.length),out=new Uint8ClampedArray(values.buffer);
  const half=w>>1,U=w*h,V=U+half*(h>>1);
  let o=0;
  for(let r=0;r<runs.length;r+=2){
    const end=runs[r+1]!;
    for(let p=runs[r]!;p<end;){
      const y=Math.floor(p/w),row=y*w,stop=Math.min(end,row+w),chroma=(y>>1)*half;
      for(;p<stop;p++,o+=4){
        const c=chroma+((p-row)>>1);
        const u=yuv[U+c]!-128,v=yuv[V+c]!-128,lum=1.164*(yuv[p]!-16);
        out[o]=lum+1.596*v;
        out[o+1]=lum-.392*u-.813*v;
        out[o+2]=lum+2.017*u;
        out[o+3]=alpha[o>>2]!;
      }
    }
  }
  return {runs,values};
}

// A few VP9 decoders resolve copyTo() but leave the tail of a packed
// plane untouched. Never install those rows as image or opacity data.
const marker = new Uint8Array([207, 19, 183, 27, 231, 34, 190, 45]);
let useCanvasCopy = false;
async function readPlanes(frame:VideoFrame,bytes:Uint8Array,w:number,h:number){
  if(frame.format!=='I420'||frame.displayWidth!==w||frame.displayHeight!==h||(w|h)&1)throw Error('Unexpected VP9 format');
  if(useCanvasCopy)return false;
  const tail=bytes.length-marker.length;
  bytes.set(marker,tail);
  await frame.copyTo(bytes,{layout:[{offset:0,stride:w},{offset:w*h,stride:w/2},{offset:w*h*5/4,stride:w/2}]});
  if(!marker.every((v,i)=>bytes[tail+i]===v))return true;
  useCanvasCopy=true;
  return false;
}
let scratch:OffscreenCanvasRenderingContext2D|undefined;
function readCanvas(frame:VideoFrame,w:number,h:number){
  const ctx=scratch??=new OffscreenCanvas(w,h).getContext('2d',{willReadFrequently:true})!;
  if(ctx.canvas.width!==w)ctx.canvas.width=w;
  if(ctx.canvas.height!==h)ctx.canvas.height=h;
  ctx.globalCompositeOperation='copy';
  ctx.drawImage(frame,0,0,w,h);
  const rgba=ctx.getImageData(0,0,w,h).data;
  if(!rgba[3])throw Error('Empty VP9 frame');
  return rgba;
}
// Keep the same 4:2:0 dimensions even when the browser can only draw the
// decoded frame. Convert canvas RGB back to the bank's limited-range BT.601.
function packCanvas(rgb:Uint8ClampedArray,bytes:Uint8Array,w:number,h:number){
  const size=w*h;
  for(let y=0,uv=size;y<h;y+=2){
    for(let x=0;x<w;x+=2,uv++){
      let r=0,g=0,b=0;
      for(let k=0;k<4;k++){
        const p=(y+(k>>1))*w+x+(k&1);
        const R=rgb[4*p]!,G=rgb[4*p+1]!,B=rgb[4*p+2]!;
        bytes[p]=Math.round(16+.256788*R+.504129*G+.097906*B);
        r+=R;g+=G;b+=B;
      }
      bytes[uv]=Math.round(128+(-.148223*r-.290993*g+.439216*b)/4);
      bytes[uv+size/4]=Math.round(128+(.439216*r-.367788*g-.071427*b)/4);
    }
  }
}

// Decoder flushes, frame copies and image decodes may hang without a rejection.
// Bound each wait so the next source (or existing preview) remains usable.
export async function deadline<T>(task:Promise<T>,ms:number,label:string):Promise<T>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    return await Promise.race([task,new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Timed out: '+label)),ms);
    })]);
  }finally{clearTimeout(timer)}
}
async function decode(list:Packet[],plane:'color'|'mask',paint:(v:VideoFrame,i:number)=>Promise<void>){
  const held=new Set<VideoFrame>();
  const writes:Promise<void>[]=[];
  let count=0,error:unknown;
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
  }finally{
    if(decoder.state!=='closed')decoder.close();
    for(const frame of held)frame.close();
  }
}

/** Decode a clip into the form its frame bank keeps: planes, a sheet at the asked size, or cutouts. */
export async function decodeClip(clip:Clip,data:Uint8Array,sheet?:SheetSize):Promise<Decoded>{
  const list=packets(data,clip),{width:w,height:h}=clip,size=w*h*3/2;
  if(clip.planar){
    const planes:Uint8Array[]=[];
    await decode(list,'color',async (v,i)=>{
      const copy=new Uint8Array(size);
      if(!await readPlanes(v,copy,w,h))packCanvas(readCanvas(v,w,h),copy,w,h);
      planes[i]=copy;
    });
    return {planes};
  }
  // Copies can finish in any order, so each one in flight has its own buffer.
  const pool:Uint8Array[]=[];
  async function planes(v:VideoFrame,use:(yuv:Uint8Array|null)=>void){
    const buffer=pool.pop()??new Uint8Array(size);
    use(await readPlanes(v,buffer,w,h)?buffer:null);
    if(pool.length<3)pool.push(buffer);
  }
  if(sheet){
    const width=sheet.w*sheet.cols,rgba=new Uint8ClampedArray(width*sheet.h*Math.ceil(clip.frames/sheet.cols)*4);
    await decode(list,'color',(v,i)=>planes(v,yuv=>
      paint(yuv,()=>readCanvas(v,sheet.w,sheet.h),w,h,rgba,width,(Math.floor(i/sheet.cols)*sheet.h*width+i%sheet.cols*sheet.w)*4,sheet)));
    return {sheet:rgba};
  }
  const mattes:Matte[]=[],cutouts:Cutout[]=[];
  await decode(list,'mask',(v,i)=>planes(v,yuv=>{
    if(yuv){mattes[i]=matte(yuv.subarray(0,w*h));return}
    const rgba=readCanvas(v,w,h),a=new Uint8Array(w*h);
    for(let p=0;p<a.length;p++)a[p]=rgba[4*p]!;
    mattes[i]=matte(a);
  }));
  await decode(list,'color',(v,i)=>planes(v,yuv=>{
    cutouts[i]=yuv?cutPlanes(mattes[i]!,yuv,w,h):cut(mattes[i]!,readCanvas(v,w,h));
  }));
  return {cutouts};
}
/** One opaque frame into the sheet. A reduced size takes the mean of 2x2 luma at the nearest source pixel. */
function paint(yuv:Uint8Array|null,drawn:()=>Uint8ClampedArray,W:number,H:number,out:Uint8ClampedArray,width:number,at:number,{w,h}:SheetSize){
  if(!yuv){
    const src=drawn();
    for(let row=0;row<h;row++)out.set(src.subarray(row*w*4,(row+1)*w*4),at+row*width*4);
    return;
  }
  const same=W===w&&H===h,half=W>>1,U=W*H,V=U+half*(H>>1);
  for(let row=0;row<h;row++){
    const sy=same?row:Math.min(H-2,Math.floor((row+.5)*H/h)&~1);
    for(let col=0,dst=at+row*width*4;col<w;col++,dst+=4){
      const sx=same?col:Math.min(W-2,Math.floor((col+.5)*W/w)&~1),i=sy*W+sx,c=(sy>>1)*half+(sx>>1);
      const l=same?yuv[i]!:(yuv[i]!+yuv[i+1]!+yuv[i+W]!+yuv[i+W+1]!)*.25;
      const u=yuv[U+c]!-128,v=yuv[V+c]!-128,lum=1.164*(l-16);
      out[dst]=lum+1.596*v;
      out[dst+1]=lum-.392*u-.813*v;
      out[dst+2]=lum+2.017*u;
      out[dst+3]=255;
    }
  }
}
