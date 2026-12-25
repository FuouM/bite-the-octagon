// The pictures of the takes, loaded when the song needs them. A scene tells the store what each moment shows (`plan`),
// asks for the pictures of the frame it draws next (`need`, in a step of SceneCtx.beforeFrame) and reads them in its
// draw (`picture`). The store loads the pictures that show next in the background, in the order of the song, and
// keeps at most `budget` bytes of them: the ones that show soonest stay.
//
// A shot is one picture: `<source>:<frame>`, such as `j-finale:12`. A source loads its frames in small groups.

export type Shot = string
/** A picture, and the part of its frame that it covers (x, y, width, height, as fractions): a clear border is cut off. */
export type Still = {image:ImageBitmap;at:readonly [number,number,number,number]}
export const whole:Still['at']=[0,0,1,1]
/** Loads frames of a source as pictures. */
export type Source = {
  /** Frames of the source. */
  count:number
  /** Pixels of one frame as the page holds it (for the size of a group, before the first picture is there). */
  pixels:number
  /** Frames that load well together are in one group (the frames from one key frame up to the next). */
  group:number
  load(frames:number[]):Promise<Map<number,Still>>
  /** The store goes on with another source. */
  rest?():void
}

const shot=(source:string,frame:number):Shot=>source+':'+frame
const parse=(s:Shot):[string,number]=>{const k=s.lastIndexOf(':');return [s.slice(0,k),Number(s.slice(k+1))]}
/** Pixels that one group converts at once while the song plays, and while nothing plays. */
const PLAYING=0.7e6,IDLE=5e6

export class Takes{
  private loaded=new Map<Shot,Still>()
  private bytes=0
  /** Shots that a frame waits for, in the order of the asking. */
  private urgent=new Map<Shot,{promise:Promise<void>;resolve:()=>void;reject:(e:unknown)=>void}>()
  /** The shots of the last two frames that each scene asked for: they stay. */
  private held=new Map<object,[Set<Shot>,Set<Shot>]>()
  /** When each shot shows, in song seconds, sorted. */
  private uses=new Map<Shot,number[]>()
  private order:[number,Shot][]=[]
  private sorted=true
  /** Shots that did not load: the store tries them again after a few seconds. */
  private failed=new Set<Shot>()
  private running=false
  private last=''
  private songT=0
  /** The song plays: the last two frames followed each other. A timer ends it when no frame comes. */
  private playing=false
  private idle:ReturnType<typeof setTimeout>|undefined

  constructor(private sources:Record<string,Source>,private budget:number,private duration:number){}

  /** The song shows `shots` at time `t` (from a run of the score that only takes notes). */
  plan(t:number,shots:Iterable<Shot>){
    for(const s of shots){
      const list=this.uses.get(s)
      if(!list)this.uses.set(s,[t])
      else if(list.at(-1)!==t)list.push(t)
      this.order.push([t,s])
    }
    this.sorted=false
  }

  /** The scene draws the frame at song time `t` now. */
  drawing(t:number){
    this.playing=t>this.songT && t-this.songT<.25
    this.songT=t
    clearTimeout(this.idle)
    this.idle=setTimeout(()=>{this.playing=false},250)
    this.start()
  }

  has(s:Shot){return this.loaded.has(s)}

  /** The picture of `frame` of `source`. A frame step asked for it before (`need`). */
  picture(source:string,frame:number):Still{
    const im=this.loaded.get(shot(source,frame))
    if(!im)throw Error('Picture '+shot(source,frame)+' is not loaded: the frame step of the scene did not ask for it')
    return im
  }

  /** The frame that `holder` draws next shows `shots`: null when all are loaded, else a promise for them. */
  need(holder:object,shots:Set<Shot>):Promise<void>|null{
    const before=this.held.get(holder)
    this.held.set(holder,[shots,before?.[0]??shots])
    const waits:Promise<void>[]=[]
    for(const s of shots){
      if(this.loaded.has(s))continue
      let w=this.urgent.get(s)
      if(!w){
        const {promise,resolve,reject}=Promise.withResolvers<void>()
        void promise.catch(()=>{})
        this.urgent.set(s,w={promise,resolve,reject})
      }
      waits.push(w.promise)
    }
    this.start()
    return waits.length?Promise.all(waits).then(()=>{}):null
  }

  /** Song seconds from `t` until `s` shows next (the song can loop). Infinity for a shot that never shows. */
  private wait(s:Shot,t:number){
    const list=this.uses.get(s)
    if(!list)return Infinity
    if(!this.sorted)this.sort()
    for(const at of list)if(at>=t-.05)return at-t
    return list[0]!+this.duration-t
  }
  private sort(){
    this.order.sort((a,b)=>a[0]-b[0])
    for(const list of this.uses.values())list.sort((a,b)=>a-b)
    this.sorted=true
  }
  private size(s:Shot){
    const im=this.loaded.get(s)?.image
    return 4*(im?im.width*im.height:this.sources[parse(s)[0]]!.pixels)
  }
  private kept(){
    const all=new Set<Shot>()
    for(const [a,b] of this.held.values()){for(const s of a)all.add(s);for(const s of b)all.add(s)}
    return all
  }
  /** Makes room for `bytes`. `within`: only by letting go of pictures that show later than this many seconds from now. */
  private room(bytes:number,within=-1){
    if(this.bytes+bytes<=this.budget)return true
    const keep=this.kept()
    const far=[...this.loaded.keys()].filter(s=>!keep.has(s)).map(s=>[this.wait(s,this.songT),s] as const).sort((a,b)=>b[0]-a[0])
    for(const [w,s] of far){
      if(this.bytes+bytes<=this.budget)break
      if(w<=within)return false
      this.bytes-=this.size(s)
      this.loaded.get(s)!.image.close()
      this.loaded.delete(s)
    }
    return this.bytes+bytes<=this.budget
  }

  /** The next shot to load: one that a frame waits for, else the one that shows next and is not here. */
  private next():{s:Shot;urgent:boolean}|null{
    for(const s of this.urgent.keys())return {s,urgent:true}
    if(!this.sorted)this.sort()
    const n=this.order.length
    let from=this.order.findIndex(([t])=>t>=this.songT-.05)
    if(from<0)from=0
    for(let k=0;k<n;k++){
      const [,s]=this.order[(from+k)%n]!
      if(this.loaded.has(s)||this.failed.has(s))continue
      // (a picture that shows later than every picture that is here must wait)
      return this.room(this.size(s),this.wait(s,this.songT))?{s,urgent:false}:null
    }
    return null
  }

  private start(){
    if(this.running)return
    this.running=true
    void this.run().finally(()=>{this.running=false})
  }

  private async run(){
    for(let job=this.next();job;job=this.next()){
      const [name,first]=parse(job.s),source=this.sources[name]
      if(!source||!(first>=0&&first<source.count)){
        this.urgent.get(job.s)?.reject(Error('No picture '+job.s))
        this.urgent.delete(job.s)
        this.failed.add(job.s)
        continue
      }
      if(this.last&&this.last!==name)this.sources[this.last]!.rest?.()
      this.last=name
      // the frames after it that the song also shows, up to the end of its group and to the size of one go
      const frames=[first],most=(this.playing?PLAYING:IDLE)/source.pixels
      for(let i=first+1;i<source.count&&frames.length<most&&Math.floor(i/source.group)===Math.floor(first/source.group);i++){
        const s=shot(name,i)
        if(this.loaded.has(s)||!(this.urgent.has(s)||this.uses.has(s)))continue
        if(!job.urgent&&this.bytes+4*source.pixels*(frames.length+1)>this.budget)break
        frames.push(i)
      }
      try{
        const made=await source.load(frames)
        this.room([...made.values()].reduce((n,{image:im})=>n+4*im.width*im.height,0))
        for(const [i,im] of made){
          const s=shot(name,i)
          if(this.loaded.has(s))this.bytes-=this.size(s)
          this.loaded.get(s)?.image.close()
          this.loaded.set(s,im)
          this.bytes+=this.size(s)
          this.urgent.get(s)?.resolve()
          this.urgent.delete(s)
        }
      }catch(e){
        console.error('take '+name+': frames '+frames.join(',')+' did not load',e)
        for(const i of frames){
          const s=shot(name,i)
          this.failed.add(s)
          this.urgent.get(s)?.reject(e)
          this.urgent.delete(s)
        }
        setTimeout(()=>{for(const i of frames)this.failed.delete(shot(name,i));this.start()},5000)
      }
      // While the song plays, the picture gets time between two groups. A frame that waits does not wait longer.
      await new Promise(resolve=>setTimeout(resolve,this.playing&&!this.urgent.size?40:0))
    }
    if(this.last)this.sources[this.last]!.rest?.()
    this.last=''
  }
}
