import type * as THREE from 'three'
import { footageFrames, openFootage } from '@pve/engine/footage'
import { Scene, perRenderer, type Frame, type SceneCtx } from '@pve/engine/scene'
import { Layer2D, SCALE, liveFactorOf } from '@pve/engine/gl'
import { draw } from './_score'
import { surface } from './_frames'
import { Takes, whole, type Shot, type Source, type Still } from './_takes'
import { panels } from './_panels'
import { version } from './_version'
import { Notes, standIn } from './_warm'

type Cell = {frame?:()=>Still,rect?:[number,number,number,number],x:number,y:number,w:number,h:number,sx:number,sy:number,sw:number,sh:number,src:string,sign?:number[],mouth?:string,index?:number}
type Score = {phrases:{text:string,start:number,end:number,chars:number[],sounds:string[],onsets:number[]}[],words:[number,string][],lead:number[],snare:number[],gong:number[],kick:number[],bass:number[],hat:number[]}
/** `frames`: the stills that are frames of a take, and the held backgrounds, by file name. */
/** `puppet`: picture `i` of the singer (0 to 119), a smaller copy when it is drawn `small`. */
export type Library = {puppet?:(i:number,small:boolean)=>Still,db:Record<string,Cell[]>, ims:Record<string,CanvasImageSource>, frames:Record<string,()=>Still>, q:Score}
/** A take of takes.json: the frames of its footage are cells of a bank (`cells`), or the stills of a sequence. */
type Take = {frames:number,cells?:number[],sequence?:string[],rect?:[number,number,number,number]}

// The footage of each take (video/assets/takes/). takes.json says which cell or still each of its frames is.
const TAKES = {
  in:'take-in', 'j-sly':'take-j-sly', 'j-gasp':'take-j-gasp', 'jmid-gasp':'take-jmid-gasp', 'j-look':'take-j-look',
  'jmid-look':'take-jmid-look', vox:'take-vox', 'j-point':'take-j-point', 'j-sweep':'take-j-sweep', left:'take-left',
  right:'take-right', m182:'take-m182', 'j-throw':'take-j-throw', 'j-stop':'take-j-stop', 'jmid-stop':'take-jmid-stop',
  lead:'take-lead', m209:'take-m209', red:'take-red', pink:'take-pink', m247:'take-m247', duoA:'take-duo-a',
  duoB:'take-duo-b', blue:'take-blue', throw:'take-throw', st:'take-st', hat:'take-hat', 'j-finale':'take-j-finale',
  'jmid-finale':'take-jmid-finale', 'j-heart':'take-j-heart', poses:'take-poses',
} as const
type TakeKey = keyof typeof TAKES
const FONTS = {Song:'song',Lead:'lead',Fat:'fat',Cond:'cond',Brush:'brush',Fell:'fell'} as const
const BANKS = ['j','jmid','lead','left','right','duoA','duoB','hat','blue','red','pink','vox','throw']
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

/** Runs `job` on each item, `n` at a time. */
async function each<T>(items:Iterable<T>,n:number,job:(item:T)=>Promise<void>){
  const left=[...items]
  await Promise.all(Array.from({length:n},async()=>{while(left.length)await job(left.pop()!)}))
}
const open=async(url:string)=>{
  const res=await fetch(url)
  if(!res.ok)throw Error('Could not open '+url+': HTTP '+res.status)
  return res
}
// Decoded when it loads, so that its first draw does not wait.
const picture=async(url:string)=>createImageBitmap(await (await open(url)).blob())
/** At the output scale 0.5x a picture shows at half its size: the page then holds a quarter of its pixels. */
async function halved(im:ImageBitmap){
  const small=await createImageBitmap(im,{resizeWidth:Math.ceil(im.width/2),resizeHeight:Math.ceil(im.height/2),resizeQuality:'high'})
  im.close()
  return small
}

/** The frames of footage asset `id` as a source of pictures (see Takes). */
function take(ctx:SceneCtx,id:string,count:number):Source{
  const {width=0,height=0}=ctx.assetInfo(id).media??{}
  return {
    count,group:15,pixels:width*height*(SCALE<1?.25:1),
    async load(frames){
      const film=await footageFrames(ctx,id,{frames,trim:true})
      // (a take wider than 960 px has a small web pack for 0.5x. The page makes the other takes smaller.)
      const shrink=SCALE<1&&film.width>=width
      const out=new Map<number,Still>()
      for(const i of frames){
        const {x,y,w,h}=film.box(i)
        out.set(i,{image:shrink?await halved(film.image(i)):film.image(i),at:[x/film.width,y/film.height,w/film.width,h/film.height]})
      }
      return out
    },
    // The decoder of the file and the frames that it keeps for playback go: the pictures are with the store.
    rest(){
      const pack=ctx.assetInfo(id).intra
      if(pack)void openFootage(pack,id).then(f=>f.close(),()=>{})
    },
  }
}

/**
 * The singer: a pose with an expression on it, as one finished picture for each of the 120 pairs. Building one takes a
 * patch, the jaw and, in a blink, a pass over the pixels of the face. The song shows 62 of them again and again, so the
 * store builds each one once, before the song shows it, and the draw only places it. Shadows, opacity and filters then apply
 * once too, also when two singers overlap. Frames 120 to 239 are the same pictures at 0.6 of their size, for the ring of eight
 * faces: they show there at less than half their size, and a large picture that is drawn small costs more time.
 */
function singer(poses:Source,vox:Source,lib:Library):Source{
  type Face={body:Still,mouths:Map<number,Still>}
  const faces=new Map<number,Promise<Face>>()
  // a pose, its six mouths and its blink
  const face=(pose:number)=>{
    let f=faces.get(pose)
    if(!f){
      f=Promise.all([poses.load([pose]),vox.load([...Array.from({length:6},(_,k)=>pose*6+k),60+pose])]).then(([body,mouths])=>({body:body.get(pose)!,mouths}))
      faces.set(pose,f)
      f.catch(()=>faces.delete(pose))
    }
    return f
  }
  let desk:{body:CanvasRenderingContext2D,face:CanvasRenderingContext2D,output:CanvasRenderingContext2D}|undefined
  const build=(i:number,small:boolean,{body,mouths}:Face):Promise<Still>=>{
    // The small web pack has smaller pictures: sizes come from the pose.
    const W=Math.round(body.image.width/body.at[2]),H=Math.round(body.image.height/body.at[3])
    const sx=W/720,sy=H/400,w=144*sx,h=160*sy,left=body.at[0]*W,top=body.at[1]*H
    // Only a blink reads pixels, so it gets a face-sized canvas of its own.
    desk??={body:surface(W,H,false),face:surface(Math.ceil(w),Math.ceil(h)),output:surface(W,H,false)}
    const {body:whole,face,output}=desk,pose=Math.floor((i%60)/6),cell=lib.db.vox![i]!
    const x=Math.round((cell.x-72)*sx),y=Math.round((cell.y-28)*sy)
    const patch=(to:CanvasRenderingContext2D,n:number,x:number,y:number)=>{
      const {image,at}=mouths.get(n)!
      to.drawImage(image,x+at[0]*w,y+at[1]*h,at[2]*w,at[3]*h)
    }
    whole.clearRect(0,0,W,H)
    whole.drawImage(body.image,left,top)
    if(i<60)patch(whole,i,x,y)
    else{
      const {width,height}=face.canvas
      face.clearRect(0,0,width,height)
      face.drawImage(body.image,left-x,top-y)
      patch(face,i-60,0,0)
      applyLids(face,pose,0,0,w,h,()=>patch(face,60+pose,0,0))
      whole.clearRect(x,y,width,height)
      whole.drawImage(face.canvas,x,y)
    }
    articulate(whole.canvas,output,i,cell.y)
    // The part that the pose and the expression cover. The jaw moves rows only between the brows and the feet of the picture.
    const x0=Math.max(0,Math.min(left,x)),y0=Math.max(0,Math.min(top,y))
    const x1=Math.min(W,Math.max(left+body.image.width,x+Math.ceil(w))),y1=Math.min(H,Math.max(top+body.image.height,y+Math.ceil(h)))
    const size=small?{resizeWidth:Math.round((x1-x0)*.6),resizeHeight:Math.round((y1-y0)*.6),resizeQuality:'high'} as const:{}
    return createImageBitmap(output.canvas,x0,y0,x1-x0,y1-y0,size).then(image=>({image,at:[x0/W,y0/H,(x1-x0)/W,(y1-y0)/H]}))
  }
  return {
    count:240,group:1,pixels:Math.round(poses.pixels*.65),
    async load(frames){
      const out=new Map<number,Still>()
      for(const i of frames)out.set(i,await build(i%120,i>=120,await face(Math.floor((i%60)/6))))
      return out
    },
    rest(){poses.rest?.();vox.rest?.()},
  }
}

/**
 * Bytes of pictures that the page may hold. A computer holds all of them (1.43 GB at full size, the takes and the
 * backgrounds): a limit below the total makes the page load pictures again for as long as the song plays. A phone at
 * full size holds the ones that show next.
 */
const BUDGET=typeof matchMedia==='function'&&matchMedia('(pointer: coarse)').matches?384*2**20:Infinity

const cache=perRenderer(async ctx=>{
 const json=async(url:string)=>(await open(url)).json()
 const lib:Library={ims:{},frames:{},db:{},q:await json(ctx.asset('cues'))}
 const fonts=Promise.all(Object.entries(FONTS).map(async([k,id])=>{
    const face=await new FontFace('Oct'+k,'url("'+ctx.asset(id)+'")').load()
    document.fonts.add(face)
 }))
 const stills=Promise.all([
   picture(ctx.asset('stop')).then(im=>{lib.ims['stop.png']=im}),
   picture(ctx.asset('peek')).then(im=>{lib.ims['peek.png']=im}),
 ])
 const banks=Promise.all(BANKS.map(async k=>{lib.db[k]=await json(ctx.asset('cells',k+'.json'))}))
 const table:Record<TakeKey,Take>=await json(ctx.asset('takes'))
 await banks
 const keys=Object.keys(TAKES) as TakeKey[]
 const sources:Record<string,Source>={
   // the 27 held backgrounds
   bg:{count:27,group:1,pixels:1920*828*(SCALE<1?.25:1),async load(frames){
     const out=new Map<number,Still>()
     for(const i of frames){
       const im=await picture(ctx.asset('bg','bg'+i+'.jpg'))
       out.set(i,{image:SCALE<1?await halved(im):im,at:whole})
     }
     return out
   }},
 }
 for(const key of keys){
   if(!table[key])throw Error('takes.json has no take '+key)
   sources[key]=take(ctx,TAKES[key],table[key].frames)
 }
 // The song shows the finished pictures of the singer, not the parts that they are made of.
 sources.singer=singer(sources.poses!,sources.vox!,lib)
 const takes=new Takes(sources,BUDGET,ctx.audio.duration)
 // The score runs a second time on a canvas that only takes notes, with a library whose pictures are their names:
 // that tells which pictures a moment shows, before they are loaded.
 const shadow:Library={...lib,db:{},frames:{}}
 for(const k in lib.db)shadow.db[k]=lib.db[k]!.map(cell=>({...cell}))
 const name=(s:Shot)=>()=>({image:s,at:whole}) as unknown as Still
 for(let i=0;i<27;i++){
   lib.frames['bg'+i+'.jpg']=()=>takes.picture('bg',i)
   shadow.frames['bg'+i+'.jpg']=name('bg:'+i)
 }
 for(const key of keys){
   const t=table[key]
   if(key==='poses'||key==='vox')continue
   if(t.sequence)t.sequence.forEach((file,i)=>{
     lib.frames[file]=()=>takes.picture(key,i)
     shadow.frames[file]=name(key+':'+i)
   })
   else t.cells!.forEach((n,i)=>{
     const bank=key.split('-')[0]!,cell=lib.db[bank]![n]!
     cell.frame=()=>takes.picture(key,i)
     shadow.db[bank]![n]!.frame=name(key+':'+i)
     if(t.rect)cell.rect=shadow.db[bank]![n]!.rect=t.rect
   })
 }
 lib.puppet=(i,small)=>takes.picture('singer',small?i+120:i)
 let noted=new Set<Shot>()
 shadow.puppet=(i,small)=>name('singer:'+(small?i+120:i))()
 const paper=new Notes(src=>{if(typeof src==='string'&&src.includes(':'))noted.add(src)})
 let warned=false
 /** Adds to `into` the pictures that clip `id` (from `start` to `end`) shows at song time `t`. */
 const notes=(into:Set<Shot>,t:number,id:string,start:number,end:number)=>{
   noted=into
   paper.begin()
   try{
     draw(paper.context,shadow,{t,p:(t-start)/(end-start),lt:t-start} as Frame,id)
   }catch(e){
     // (the draw of the frame fails in the same place, and the engine shows its error)
     if(!warned)console.warn('No picture times for '+id+' at '+t,e)
     warned=true
   }
 }
 // The takes hold the exposures of the B arrangement. Another arrangement (choose.ts, _version.ts) also shows
 // cells that have no take: those come from the original sheets.
 if(panels!=='B'||version!=='B'){
   const files=new Set<string>()
   for(const rows of Object.values(lib.db))for(const row of rows)if(!row.frame)files.add(row.src)
   await each(files,8,async file=>{lib.ims[file]=await picture(ctx.asset('sheets',file))})
 }
 const page=new Layer2D(1920,1080,SCALE,{gpu:true}),blank=createImageBitmap(new ImageData(64,64))
 await Promise.all([stills,fonts])
 const stand=standIn(page.ctx,await blank)
 /** Draws the frame of clip `id` at song time `t` with a blank picture in place of each picture. */
 const warm=(t:number,id:string,start:number,end:number)=>{
   page.clear('#100f14')
   try{
     draw(stand,shadow,{t,p:(t-start)/(end-start),lt:t-start} as Frame,id)
   }catch(e){
     // (nested clips stay after a draw that stopped)
     page.canvas.width=page.canvas.width
     console.warn('No warm frame for '+id+' at '+t,e)
   }
   // (without the upload, the next clear drops the drawing before Chrome draws it)
   page.upload()
 }
 return {lib,takes,notes,warm,fresh:()=>paper.end(),layers:new Map([[SCALE,page]])}
})

export default class Cabaret extends Scene{
  bank!:Awaited<ReturnType<typeof cache>>
  override async init(){
    this.bank=await cache(this.ctx)
    const {takes,notes,warm,fresh}=this.bank,{id,start,end}=this.ctx
    // what this clip shows when: the pictures load in that order
    for(let t=start;t<end;t+=1/30){
      const shots=new Set<Shot>()
      notes(shots,t,id,start,end)
      if(fresh())warm(t,id,start,end)
      takes.plan(t,shots)
    }
    // the pictures of a frame load before the frame: a still and an export wait for them, playback shows the frame a little late
    this.ctx.beforeFrame((from,to)=>{
      const shots=new Set<Shot>()
      for(let t=from,n=0;n<16;t+=1/240,n++){
        notes(shots,Math.min(t,to),id,start,end)
        if(t>=to)break
      }
      return takes.need(this,shots)
    })
  }
  override render(f:Frame,out:THREE.WebGLRenderTarget){
    const {layers,lib,takes}=this.bank
    // The cost of this scene is its canvas. So the canvas follows the size that the player draws now (its automatic
    // quality makes the targets of the engine smaller while the song plays). One canvas for each size stays.
    const scale=SCALE*liveFactorOf(out)
    let layer=layers.get(scale)
    if(!layer)layers.set(scale,layer=new Layer2D(1920,1080,scale,{gpu:true}))
    takes.drawing(f.t)
    layer.clear('#100f14')
    let post
    try {
      post=draw(layer.ctx,lib,f,this.ctx.id)
    } catch(error) {
      // The layer is shared. Clear any nested clips left by an interrupted draw.
      layer.canvas.width=layer.canvas.width
      throw error
    }
    layer.drawTo(out)
    return post
  }
}
