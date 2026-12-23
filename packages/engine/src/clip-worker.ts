// Decodes clips and does their colour and opacity work off the page's thread. One reply per job, buffers moved, not copied.
import {decodeClip,type Job,type Reply} from './clip-frames';

const port=self as unknown as {onmessage:(e:MessageEvent<Job>)=>void; postMessage(m:Reply,move:Transferable[]):void};
port.onmessage=async ({data:{id,clip,data,sheet}})=>{
  try{
    const done=await decodeClip(clip,new Uint8Array(data),sheet);
    const move=[...done.cutouts?.flatMap(c=>[c.runs.buffer,c.values.buffer])??[],...done.planes?.map(p=>p.buffer)??[],...done.sheet?[done.sheet.buffer]:[]];
    port.postMessage({id,...done},move as ArrayBuffer[]);
  }catch(e){
    port.postMessage({id,error:String(e),stalled:/Decoder stalled|Timed out: VP9/.test(String(e))},[]);
  }
};
