// Run with bun webm/check-cues.ts. Replay the actual score with a recording
// canvas so a missing WebM or a late preload fails before publication.
import {draw} from '../projects/octagon/video/scenes/_score'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
const root=resolve(import.meta.dir,'..')
const read=(file:string)=>JSON.parse(readFileSync(resolve(root,file+'.json'),'utf8'))
const {video,timing}=read('projects/octagon/site/inputs')
const assets=(file:string)=>read('projects/octagon/video/assets/'+file)
const manifest=read('webm/clips/live/stage/perform')
const db={},ims={'peek.png':true,'stop.png':true},frames={}
for(let i=0;i<27;i++)ims['bg'+i+'.jpg']=true
for(const [key,clip] of Object.entries(manifest)){
  if(clip.at && clip.preview?.[2].length!==clip.frames)throw Error("Missing previews "+key)
  ims[key]=key
  if(key==='poses')continue
  if(key==='vox'){
    if(clip.frames!==70 || manifest.poses.frames!==10)throw Error('Incomplete singer')
    db.vox=assets('vox')
    for(const cell of db.vox)cell.src=key
    continue
  }
  if(clip.sequence){
    for(const file of clip.sequence)frames[file]=[key,0,0,0,0]
  }else{
    const name=key.split('-')[0]
    db[name]??=assets(name)
    for(const row of clip.cells)db[name][row.cell].src=key
  }
}
const blinks=new Set<number>()
const library={db,ims,frames,q:assets('cues'),puppet:(index:number)=>{
  if(index>=60)blinks.add(Math.round(time*30))
  return 'vox'
}}
let time=0,depth=0
const misses=new Set()
globalThis.Path2D=class{}
const canvas=new Proxy({
  save(){depth++},
  restore(){if(--depth<0)throw Error('Unmatched restore at '+time)},
  drawImage(src){
    if(src===true)return
    if(src==='vox' && (!manifest.poses||manifest.poses.at>time))throw Error('Missing vocal pose at '+time)
    if(!src||manifest[src].at>time){
      const msg='Unavailable '+src
      if(!misses.has(msg))console.error(msg,'at',time)
      misses.add(msg)
    }
  },
  measureText:()=>({width:100,actualBoundingBoxAscent:10,actualBoundingBoxDescent:10})
},{get:(obj,key)=>obj[key]??(()=>({addColorStop(){}}))})
const at=value=>typeof value==='number'?value:value.startsWith('@')?video.markers[value.slice(1)].at:timing.downbeats[Number(value.slice(4))-1]
let samples=0
for(const [i,scene] of video.clips.entries()){
  const start=at(scene.at),end=video.clips[i+1]?at(video.clips[i+1].at):timing.duration
  if(!(end>start))throw Error('Invalid time for '+scene.id)
  for(time=start;time<end;time+=1/600){
    draw(canvas,library,{t:time,p:(time-start)/(end-start),lt:time-start},scene.id)
    if(depth!==0)throw Error('Unbalanced canvas state at '+time)
    samples++
  }
}
if(misses.size)process.exit(1)
console.log('Checked',samples,'samples across',video.clips.length,'scenes')

// Test the original two-frame holds on the actual 30 fps output grid.
blinks.clear()
for(let frame=0;frame<660;frame++){
  time=frame/30
  const i=video.clips.findLastIndex(scene=>at(scene.at)<=time)
  const scene=video.clips[i],start=at(scene.at),end=video.clips[i+1]?at(video.clips[i+1].at):timing.duration
  draw(canvas,library,{t:time,p:(time-start)/(end-start),lt:time-start},scene.id)
}
const expected=[131,132,201,202,229,230,299,300,352,353,408,409,466,467,520,521,592,593,625,626]
if([...blinks].join()!==expected.join())throw Error('Unexpected blink frames: '+[...blinks])
