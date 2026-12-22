import type * as THREE from 'three'
import { Scene, perRenderer, type Frame } from '@pve/engine/scene'
import { Layer2D } from '@pve/engine/gl'
import { draw } from './_score'

type Cell = {x:number,y:number,w:number,h:number,sx:number,sy:number,sw:number,sh:number,src:string,sign?:number[],mouth?:string,index?:number}
type Score = {phrases:{text:string,start:number,end:number,chars:number[],sounds:string[],onsets:number[]}[],words:[number,string][],lead:number[],snare:number[],gong:number[],kick:number[],bass:number[],hat:number[]}
export type Library = {db:Record<string,Cell[]>, ims:Record<string,HTMLImageElement>, q:Score}
const cache=perRenderer(async ctx=>{
 const path=ctx.assets, get=(file:string)=>fetch(path+file+'.json').then(r=>r.json())
 const lib:Library={ims:{},db:{},q:await get('cues')}
 await Promise.all(['Song','Lead','Fat','Cond','Brush','Fell'].map(async k=>{
    const face=await new FontFace('Oct'+k,'url("'+path+k+(k==='Song'?'.otf':'.ttf')+'")').load()
    document.fonts.add(face)
 }))
 const files=new Set<string>(['stop.png','peek.png'])
 await Promise.all(['j','jmid','lead','left','right','duoA','duoB','hat','blue','red','pink','vox','throw'].map(async k=>{
    const data:Cell[]=await get(k)
    lib.db[k]=data
    for(const row of data)files.add(row.src)
 }))
 for(const [s,first,last] of [['in',0,45],['bg',0,26],['m',182,207],['m',209,227],['m',247,271],['st',0,43]] as const)
    for(let i=first;i<=last;i++) files.add(s+i+'.jpg')
 const src=[...files]
 await Promise.all(Array.from({length:10},async ()=>{
    while(src.length){
      const file=src.pop()!, im=new Image()
      await new Promise<void>((res,rej)=>{im.onload=()=>res(); im.onerror=()=>rej(new Error('Could not open '+file));im.src=path+file})
      lib.ims[file]=im
    }
 }))
 return {lib,layer:new Layer2D()}
})
export default class Cabaret extends Scene{
  bank!:Awaited<ReturnType<typeof cache>>
  override async init(){this.bank=await cache(this.ctx)}
  override render(f:Frame,out:THREE.WebGLRenderTarget){
    const {layer,lib}=this.bank
    layer.clear('#100f14')
    const post=draw(layer.ctx,lib,f,this.ctx.id)
    this.ctx.comp.draw(this.ctx.renderer,layer.upload(),out,{mode:'replace'})
    return post
  }
}
