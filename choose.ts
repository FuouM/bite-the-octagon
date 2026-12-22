// Run bun choose.ts A, B or C. This selector never changes the clock transition.
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

const file=join(import.meta.dir,'projects/octagon/video/scenes/_panels.ts')
const data=readFileSync(file,'utf8')
const pick=/^(\s*export\s+const\s+panels\s*[^=\n]*=\s*['"])([ABC])(['"])/m
const current=data.match(pick)
const peeks=data.match(/^\s*export\s+const\s+extraPeeks\s*=\s*(true|false)\b/m)
if(!current||!peeks)throw Error('Check the two exports in _panels.ts. No file was changed.')
const label=process.argv[2]?.toUpperCase()??current[2]
if(!['A','B','C'].includes(label)||process.argv.length>3){
  console.error('Use bun choose.ts A for Contact sheet, B for Cut paper or C for Accordion.')
  process.exit(1)
}
if(current[2]!==label)writeFileSync(file,data.replace(pick,(_,head,letter,tail)=>head+label+tail))
console.log(label+' • '+({A:'Contact sheet', B:'Cut paper', C:'Accordion'} as const)[label as 'A'|'B'|'C'])
console.log('Extra peeks '+(peeks[1]==='true'?'on':'off')+'. The original WE peek stays in place.')
if(current[2]!==label)console.log('Open or reload the project to see the new portraits.')
