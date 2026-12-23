import {loadClips,useClips,type Atlas} from '@pve/engine/clips'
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
  return output.canvas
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
   let staging:HTMLCanvasElement[]=[]
   await loadClips((key,clip,a)=>{
     if(key==='poses'||key==='vox'){
       const replaced=key==='poses'?poses:expressions
       if(replaced && replaced.canvas!==a.canvas)replaced.canvas.width=0
       if(key==='poses')poses=a
       else expressions=a
       if(!poses||!expressions)return
       for(const old of staging)old.width=0
       const body=poses,patches=expressions
       // Flatten just the current pose and expression so shadows, opacity
       // and filters apply once, including when two singers overlap.
       const cv=document.createElement('canvas')
       cv.width=body.w;cv.height=body.h
       const ctx=cv.getContext('2d',{willReadFrequently:true})!
       const moving=document.createElement('canvas')
       moving.width=body.w;moving.height=body.h
       const output=moving.getContext('2d',{willReadFrequently:true})!
       staging=[cv,moving]
       let previous=-1
       lib.puppet=(i)=>{
         if(i===previous)return moving
         const pose=Math.floor((i%60)/6), cell=lib.db.vox![i]!
         ctx.clearRect(0,0,body.w,body.h)
         ctx.drawImage(body.getFrame!(pose),0,0)
         const sx=body.w/720, sy=body.h/400
         const patch=(n:number)=>ctx.drawImage(patches.getFrame!(n),Math.round((cell.x-72)*sx),Math.round((cell.y-28)*sy),144*sx,160*sy)
         patch(i%60)
         previous=i
         return articulate(cv,output,i,cell.y)
       }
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
   for(let i=0;i<27;i++)lib.frames['bg'+i+'.jpg']=[image,i%5*640,Math.floor(i/5)*276,640,276]
 }
 await Promise.all([clips(),stills(),fonts,backdrops()])
 return {lib,layer:new Layer2D()}
})
export default class Cabaret extends Scene{
  bank!:Awaited<ReturnType<typeof cache>>
  override async init(){this.bank=await cache(this.ctx)}
  override drawLayer(f:Frame){
    const width = this.ctx.renderer.domElement.width
    if(this.bank.layer.canvas.width!==width){
      this.bank.layer.dispose()
      this.bank.layer.canvas.width=0
      this.bank.layer=new Layer2D(1920,1080,width/1920)
    }
    const {layer,lib}=this.bank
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
