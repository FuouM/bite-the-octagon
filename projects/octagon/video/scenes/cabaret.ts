import {addRaster,room,showsAt} from '@pve/engine/rasters'
import {framePool,loadClips,nextDraw,primeClips,surface,useClips,type Atlas} from '@pve/engine/clips'
import type * as THREE from 'three'
import { Scene, perRenderer, type Frame } from '@pve/engine/scene'
import { Layer2D } from '@pve/engine/gl'
import { draw } from './_score'

type Cell = {frame?:()=>HTMLCanvasElement,rect?:[number,number,number,number],x:number,y:number,w:number,h:number,sx:number,sy:number,sw:number,sh:number,src:string,sign?:number[],mouth?:string,index?:number}
type Score = {phrases:{text:string,start:number,end:number,chars:number[],sounds:string[],onsets:number[]}[],words:[number,string][],lead:number[],snare:number[],gong:number[],kick:number[],bass:number[],hat:number[]}
export type Library = {puppet?:(i:number)=>HTMLCanvasElement,db:Record<string,Cell[]>, ims:Record<string,CanvasImageSource>, frames:Record<string,[CanvasImageSource|(()=>HTMLCanvasElement),number,number,number,number]>, q:Score}
// A second, continuous stretch follows the lower-face patch. Keep the eye
// anchor stationary and let the jaw carry the collar and shoulders with it.
function articulate(source:HTMLCanvasElement, output:CanvasRenderingContext2D, i:number, eye:number){
  const jaw=[
    [0,11,10,8,5,13],[0,15,14,10,6,18],[0,12,12,7,5,15],[0,12,12,7,6,15],
    [0,6,7,3,2,9],[0,10,10,7,3,13],[-3,4,6,2,1,7],[-3,4,6,2,1,7],
    [-10,-2,-1,-6,-7,2],[-3,3,3,0,0,5]
  ]
  const pose=Math.floor((i%60)/6)
  const lift=(jaw[pose][i%6]-jaw[pose][0])*.66-2.7
  const w=source.width,h=source.height
  output.clearRect(0,0,w,h)
  let top=0,dest=0
  for(const [y,weight] of [[eye+16,0],[eye+48,.12],[eye+90,.94],[eye+108,1],[eye+149,.57],[eye+207,.23],[400,0]]){
    const bottom=Math.round(y*h/400), edge=Math.round((y-weight*lift)*h/400)
    output.drawImage(source,0,top,w,bottom-top,0,dest,w,edge-dest)
    top=bottom
    dest=edge
  }
}

// Eye centres on the 384x432 expression sheets. The last three portraits
// include a head tilt or an existing squint, so use their own lid contours.
const eyes = [
  [110,70,252,71,0],[132,61,281,64,0],[121,79,267,80,0],[108,65,260,65,0],
  [115,64,253,70,.05],[106,63,248,67,.04],[117,89,263,88,-.05],
  [105,42,235,102,.43],[126,81,271,46,-.24],[111,85,249,88,.04]
]
function applyLids(ctx:CanvasRenderingContext2D,pose:number,x:number,y:number,w:number,h:number,paint:()=>void){
  // Read the same portrait before and after the original blink patch.
  // Keep the brows and bridge from the base and feather just the eyelids.
  const height=Math.ceil(h*150/432)
  const base=ctx.getImageData(x,y,Math.ceil(w),height)
  if(pose<8)paint()
  const closed=ctx.getImageData(x,y,base.width,height)
  const [lx,ly,rx,ry,angle]=eyes[pose]
  const cos=Math.cos(angle),sin=Math.sin(angle)
  const a=base.data,b=closed.data
  for(const [cx,cy] of [[lx,ly],[rx,ry]]){
    const samples:number[]=[], weights:number[]=[]
    let delta=0,total=0
    for(let j=0;j<height;j++)for(let k=0;k<base.width;k++){
      const dx=(k+.5)*384/w-cx,dy=(j+.5)*432/h-cy
      const radius=((dx*cos+dy*sin)/59)**2+((dy*cos-dx*sin)/(pose>=8?21:31))**2
      if(radius>=1)continue
      const i=(j*base.width+k)*4
      const t=Math.min(1,(1-radius)/.52),weight=t*t*(3-2*t)
      if(pose>=8){
        // The photographed lids are already shut. Lift their crease slightly
        // with the cheek, sampling only this portrait, never a second lash.
        const row=Math.min(height-1,j+3.8*h/432*(1-radius)**2)
        const lo=(Math.floor(row)*base.width+k)*4,hi=Math.min(b.length-4,lo+4*base.width)
        for(let c=0;c<3;c++)a[i+c]=b[lo+c]+(b[hi+c]-b[lo+c])*(row-Math.floor(row))
        continue
      }
      samples.push(i);weights.push(weight)
      delta+=weight*(.213*(a[i]-b[i])+.715*(a[i+1]-b[i+1])+.072*(a[i+2]-b[i+2]))
      total+=weight
    }
    // Correct a darker exposure without painting over the natural lash line.
    const lift=Math.max(0,Math.min(24,delta/Math.max(1,total)))
    for(let n=0;n<samples.length;n++){
      const i=samples[n]
      for(let c=i;c<i+3;c++)a[c]+=weights[n]*(b[c]+lift-a[c])
    }
  }
  ctx.putImageData(base,x,y)
}

const cache=perRenderer(async ctx=>{
 const path=ctx.assets, get=(file:string)=>fetch(path+file+'.json').then(r=>r.json())
 const compact=useClips()
 const lib:Library={ims:{},frames:{},db:{},q:await get('cues')}
 const fonts=Promise.all(['Song','Lead','Fat','Cond','Brush','Fell'].map(async k=>{
    const face=await new FontFace('Oct'+k,'url("'+path+k+(k==='Song'?'.otf':'.ttf')+'")').load()
    document.fonts.add(face)
 }))
 const files=new Set<string>(['stop.png','peek.png'])
 const banks=Promise.all(['j','jmid','lead','left','right','duoA','duoB','hat','blue','red','pink','vox','throw'].map(async k=>{
    const data:Cell[]=await get(k)
    lib.db[k]=data
    if(!compact)for(const row of data)files.add(row.src)
 }))
 const clips=async()=>{
   await banks
 if(compact){
   let poses:Atlas|undefined, expressions:Atlas|undefined
   let release=()=>{}
   await loadClips((key,clip,a)=>{
     if(key==='poses'||key==='vox'){
       const replaced=key==='poses'?poses:expressions
       if(replaced && replaced.canvas!==a.canvas)replaced.canvas.width=0
       if(key==='poses')poses=a
       else expressions=a
       if(!poses||!expressions)return
       release()
       const body=poses,patches=expressions
       // Flatten just the current pose and expression so shadows, opacity
       // and filters apply once, including when two singers overlap.
       // The whole figure stays on the GPU. Only a blink reads pixels, so it gets a face-sized canvas of its own.
       const sx=body.w/720,sy=body.h/400,w=144*sx,h=160*sy
       const ctx=surface(body.w,body.h,false),face=surface(Math.ceil(w),Math.ceil(h)) // The preview has fractions.
       const puppet=framePool(body.w,body.h,(output,i)=>{
         const pose=Math.floor((i%60)/6), cell=lib.db.vox![i]!, portrait=body.getFrame!(pose,true)
         const x=Math.round((cell.x-72)*sx), y=Math.round((cell.y-28)*sy)
         const patch=(to:CanvasRenderingContext2D,n:number,x:number,y:number)=>to.drawImage(patches.getFrame!(n,true),x,y,w,h)
         ctx.clearRect(0,0,body.w,body.h)
         ctx.drawImage(portrait,0,0)
         if(i<60)patch(ctx,i,x,y)
         else{
           const {width,height}=face.canvas
           face.clearRect(0,0,width,height)
           face.drawImage(portrait,-x,-y)
           patch(face,i-60,0,0)
           applyLids(face,pose,0,0,w,h,()=>patch(face,60+pose,0,0))
           ctx.clearRect(x,y,width,height)
           ctx.drawImage(face.canvas,x,y)
         }
         articulate(ctx.canvas,output,i,cell.y)
       },false)
       lib.puppet=puppet
       release=()=>{puppet.free();ctx.canvas.width=0;face.canvas.width=0}
       return
     }
     const old=lib.ims[key]
     if(old instanceof HTMLCanvasElement && old!==a.canvas)old.width=0
     lib.ims[key]=a.canvas
     for(let i=0;i<clip.frames;i++){
       const x=i%a.cols*a.w,y=Math.floor(i/a.cols)*a.h
       if(clip.sequence)lib.frames[clip.sequence[i]!]=a.getFrame
         ? [()=>a.getFrame!(i),0,0,a.w,a.h]
         : [a.canvas,x,y,a.w,a.h]
       else {
         const cell=lib.db[key.split('-')[0]!]![clip.cells![i]!.cell]!
         if(a.getFrame){
           cell.frame=()=>a.getFrame!(i)
           if(clip.rect)cell.rect=clip.rect
         }else Object.assign(cell,{src:key,sx:x,sy:y,sw:a.w,sh:a.h})
       }
     }
   })
 }
 }
 const stills=async()=>{
   if(!compact)await banks
 for(const [s,first,last] of [['in',0,45],['bg',0,26],['m',182,207],['m',209,227],['m',247,271],['st',0,43]] as const)
    if(!compact) for(let i=first;i<=last;i++) files.add(s+i+'.jpg')
 const src=[...files]
 await Promise.all(Array.from({length:compact?2:10},async ()=>{
    while(src.length){
      const file=src.pop()!, im=new Image()
      await new Promise<void>((res,rej)=>{im.onload=()=>res(); im.onerror=()=>rej(new Error('Could not open '+file));im.src=path+file})
      lib.ims[file]=im
    }
 }))
 }
 const backdrops=async()=>{
   if(!compact)return
   const image=new Image()
   image.src='./clips/live/backdrops.jpg'
   await image.decode()
   for(let i=0;i<27;i++){
     const name='bg'+i+'.jpg',put=(cell:Library['frames'][string])=>()=>{lib.frames[name]=cell}
     const small=put([image,i%5*640,Math.floor(i/5)*276,640,276])
     small()
     addRaster({name,at:0,now:0,light:true,sizes:[{upTo:.5,load:async()=>small},{upTo:Infinity,load:async()=>{
       const plate=new Image()
       plate.src=path+name
       await plate.decode()
       return put([plate,0,0,plate.naturalWidth,plate.naturalHeight])
     }}]})
   }
 }
 await Promise.all([clips(),stills(),fonts,backdrops()])
 return {lib,layer:new Layer2D(1920,1080,undefined,{gpu:true})}
})
/**
 * Tells the loader when this scene shows which picture: the score runs once on a canvas that only takes notes, with a
 * library whose pictures are their names (as webm/check-cues.ts does). The loader then knows whose turn it is from any
 * point of the song. Without it the order is that of the first uses.
 */
async function tellTimes(lib:Library,id:string,start:number,end:number){
  let began=0
  try{
    const db:Library['db']={},frames:Record<string,unknown>={}
    for(const k in lib.db)db[k]=lib.db[k]!.map(cell=>({...cell,frame:undefined}))
    for(const [key,[clip]] of await primeClips()){
      if(key==='poses')continue
      if(key==='vox')for(const cell of db.vox!)cell.src=key
      else if(clip!.sequence)for(const file of clip!.sequence)frames[file]=[key,0,0,0,0]
      else for(const row of clip!.cells!)db[key.split('-')[0]!]![row.cell]!.src=key
    }
    began=performance.now()
    const drawn=new Set<string>()
    const notes={
      drawImage(src:unknown){if(typeof src==='string')drawn.add(src)},
      measureText:()=>({width:100,actualBoundingBoxAscent:10,actualBoundingBoxDescent:10}),
    }
    const canvas=new Proxy(notes as Record<string|symbol,unknown>,{get:(o,k)=>o[k]??(()=>({addColorStop(){}}))})
    const names=new Proxy({},{get:(_,k)=>k})
    const shadow={...lib,db,frames,ims:names,puppet:()=>'vox'}
    const step=1/10
    for(let t=start;t<end;t+=step){
      drawn.clear()
      draw(canvas as never,shadow as never,{t,p:(t-start)/(end-start),lt:t-start} as Frame,id)
      if(drawn.has('vox'))drawn.add('poses') // the singer is a pose with an expression on it
      for(const name of drawn)showsAt(name,t,t+step)
    }
  }catch(e){console.warn('No picture times for '+id,e)}
  const data=document.documentElement.dataset
  data.pictureTimesMs=String(Math.round(Number(data.pictureTimesMs??0)+performance.now()-began))
}
/**
 * One scene after the other, with pauses, and only while there is room: this must not hold up the start of playback or
 * slow a picture that already struggles. Until then the order is that of the cues.
 */
let telling=new Promise<void>(resolve=>setTimeout(resolve,300))
const roomy=async()=>{while(!room())await new Promise(resolve=>setTimeout(resolve,500))}
export default class Cabaret extends Scene{
  bank!:Awaited<ReturnType<typeof cache>>
  override async init(){
    this.bank=await cache(this.ctx)
    const {lib}=this.bank,{id,start,end}=this.ctx
    if(useClips())telling=telling.then(roomy).then(()=>tellTimes(lib,id,start,end)).then(()=>new Promise(resolve=>setTimeout(resolve,40)))
  }
  override drawLayer(f:Frame){
    const width = this.ctx.renderer.domElement.width
    if(this.bank.layer.canvas.width!==width){
      this.bank.layer.dispose()
      this.bank.layer.canvas.width=0
      this.bank.layer=new Layer2D(1920,1080,width/1920,{gpu:true})
    }
    const {layer,lib}=this.bank
    nextDraw()
    layer.clear('#100f14')
    let post
    try {
      post=draw(layer.ctx,lib,f,this.ctx.id)
    } catch(error) {
      // The layer is shared. Clear any nested clips left by an interrupted draw.
      layer.canvas.width=layer.canvas.width
      throw error
    }
    return {layer,post}
  }
  override render(f:Frame,out:THREE.WebGLRenderTarget){
    const {layer,post}=this.drawLayer(f)
    this.ctx.comp.draw(this.ctx.renderer,layer.upload(),out,{mode:'replace'})
    return post
  }
}
