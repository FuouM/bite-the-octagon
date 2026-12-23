import {panels,extraPeeks} from './_panels'
import {version} from './_version'
// The same brass rim passes through the eye, the sung circle, the clock case and the gate.
import type {Frame} from '@pve/engine/scene'
import type {Library} from './cabaret'
import {drawInk} from './_ink'
import {cable} from './_wire'
type Accent=[number,number]
const strike=(d:number,w=1):Accent|undefined=>d>=-.085&&d<.087?[d,w]:undefined
const {sin,cos,PI,exp,abs,pow,round,floor,min,max}=Math
const redInk='#fb143e'
const tau=2*PI,B=60/130,D='#131620',I='#10131b',V='#e93636',O='#ff633b',W='#fff5d9',G='#ffcb59',T='#58d7c9'
const s=(x:number)=>min(1,max(0,x)), lerp=(a:number,b:number,p:number)=>a+(b-a)*p
const ease=(p:number)=>s(p)**2*(3-2*s(p)), out=(p:number)=>1-(1-s(p))**4, mod=(x:number,y:number)=>x-y*floor(x/y)
const rand=(i:number)=>mod(sin(i*121.17+2.541)*9147.371,1)
const last=(a:number[],t:number)=>{for(let k=a.length-1;k>=0;k--)if(a[k]<=t+.00001)return k;return -1}
const hit=(t:number,a:number[],d=.105)=>exp(-(t-(a[last(a,t)]??-100))/d)
const punch=(p:number)=>1+0.36*exp(-s(p)*6)*cos(8*s(p))
const kanas=['一','二','三','四','五','六','七','八']
const alphabet=['a','i','u','e','o','m']
const octet=[0,1,2,3,5,7,8,6]
// Mouth targets from REAPER track 42, with consonants and rests. Direct samples take precedence.
const visemes:[number,string][]=[
  [2.8658,'o'],[3.0287,'i'],[3.1154,'o'],[3.2843,'m'],[3.3401,'a'],[3.4921,'m'],[3.5685,'a'],[3.8077,'u'],
  [4.0104,'m'],[4.0493,'a'],[4.2700,'m'],[4.5019,'e'],[4.7197,'a'],[4.9551,'u'],[5.1704,'i'],[5.4141,'e'],
  [5.6445,'a'],[5.8237,'i'],[5.8812,'a'],[6.2041,'i'],[6.6776,'m'],[6.8062,'a'],[7.0183,'i'],[7.2694,'m'],
  [7.4584,'u'],[7.4999,'a'],[7.6186,'m'],[7.7418,'a'],[7.9680,'i'],[8.0838,'m'],[8.1771,'a'],[8.3190,'u'],
  [8.6047,'m'],[8.6558,'a'],[8.9005,'u'],[9.1258,'i'],[9.2416,'m'],[9.3632,'o'],[9.7510,'i'],[9.8244,'u'],
  [9.9805,'m'],[10.0383,'o'],[10.2024,'i'],[10.2714,'a'],[10.6156,'m'],[10.7347,'u'],[10.8427,'m'],[10.9616,'e'],
  [11.1067,'m'],[11.1918,'o'],[11.3918,'a'],[11.6700,'m'],[11.8888,'e'],[12.0010,'m'],[12.1308,'o'],[12.3016,'m'],
  [12.3564,'e'],[12.5400,'m'],[12.8017,'e'],[13.0312,'a'],[13.2030,'i'],[13.7333,'a'],[14.1238,'i'],[14.1993,'a'],
  [14.3676,'i'],[14.6541,'e'],[14.8048,'i'],[14.8754,'e'],[15.1382,'m'],[15.3449,'u'],[15.4631,'m'],[15.5806,'a'],
  [15.7657,'i'],[15.8118,'a'],[15.9891,'u'],[16.2685,'a'],[16.5000,'e'],[16.6550,'i'],[16.7327,'o'],[16.9141,'m'],
  [17.1892,'u'],[17.3074,'m'],[17.4142,'u'],[17.6188,'o'],[17.8646,'i'],[17.8875,'o'],[18.2188,'i'],[18.5731,'e'],
  [18.7997,'m'],[18.9470,'i'],[19.0349,'u'],[19.2137,'i'],[19.2698,'u'],[19.4601,'i'],[19.6813,'e'],[19.7310,'i'],
  [19.9605,'e'],[20.0612,'i'],[20.1720,'a'],[20.3604,'i'],[20.6547,'u'],[20.7625,'i'],[20.8805,'o'],[21.0369,'u'],
  [21.1057,'a'],[21.3047,'i'],[21.5800,'a'],[21.9406,'i'],[22.0018,'a'],[22.2231,'i'],[22.7392,'a'],[25.2159,'m'],
  [25.6897,'a'],[26.1860,'e'],[26.7847,'m'],[26.9033,'a'],[28.7853,'m'],[29.1698,'e'],[29.5401,'i'],[29.8237,'a'],
  [33.7180,'m'],
]
function mouthAt(time:number){
  for(let i=visemes.length-1;i>=0;i--) if(time+.015>=visemes[i][0]) return visemes[i][1]
  return 'm'
}

// A spring with one visible rebound. Positive is the rising phase.
const rebound=(dt:number)=>dt<-.033?0:sin(29*(dt+.033))*exp(-8.6*(dt+.033))*1.56
// Signed angle at the pickup, two reversals, a small afterswing, then a dead stop.
// The period is in quarter notes at the REAPER tempo. Leave gaps between phrases.
function pendulum(dt:number,beats=1){
  const z=dt/(B*beats)
  if(z<-.25||z>1.23)return 0
  const turn=(a:number,b:number)=>ease((z-a)/(b-a))
  return -.79*turn(-.25,-.105)+1.79*turn(-.105,.117)-1.66*turn(.117,.48)+.91*turn(.48,.819)-.25*turn(.819,1.23)
}
// Radians at the strong syllable. Signs are deliberate, the two wings answer one another.
const throws:number[][]=[
  [0,0,0,0],[-.28,.11,.14],[-.38,.16,.085],[.39,-.18,.28,-.15],
  [-.23,.092,-.09,.28,-.16],[.37,-.13,-.09,-.15,.1,-.09,.09],
  [-.34,.18,-.12],[],[.385,-.16,.10,-.13,.16,-.11],[-.33,.19,-.11,.08,-.08],
  [.29,-.18,0,0,0,0,0],[-.10,.045,-.045,.07,-.045,.045],
  [-.37,.155,.09,.19,-.12,.09,-.46,.46],[.412,-.388,.465],[-.435,.39,.47]
]
// Indexed takes. Only interpolate within a take, use adjacent keys for hard cuts.
function take(t:number,keys:[number,number][]){
 for(let i=1;i<keys.length;i++)if(t<keys[i][0]){
   const [a,x]=keys[i-1],[b,y]=keys[i]
   return lerp(x,y,s((t-a)/(b-a)))
 }
 return keys[keys.length-1][1]
}
type C=CanvasRenderingContext2D
export function draw(c:C,L:Library,f:Frame,id:string){
 const {t,p,lt}=f,{ims,db,q}=L, phrases=q.phrases
 const beat=(t-22.5)/B,bp=exp(-mod(beat,1)*6.4),bop=hit(t,q.lead,.092),snare=hit(t,q.snare),kick=hit(t,q.kick,.12),gong=hit(t,q.gong,.105)
 const u=(a:number,b:number)=>ease((t-a)/(b-a))
 const point=(x:number,y:number,r=0,xs=1,ys=xs)=>{c.save();c.translate(x,y);c.rotate(r);c.scale(xs,ys)}
 const done=()=>c.restore()
 function tint(a:number){c.save();c.globalAlpha*=s(a)}
 function rect(x:number,y:number,w:number,h:number,color:string){c.fillStyle=color;c.fillRect(x,y,w,h)}
 function fill(color:string,a=1){tint(a);rect(-200,-150,2320,1380,color);done()}
 function line(x1:number,y1:number,x2:number,y2:number,w:number,col:string){
   c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.lineWidth=w;c.strokeStyle=col;c.stroke()
 }
 function oct(x:number,y:number,r:number,a=0,n=8,circular=0){
   c.beginPath()
   if(circular>=.999)c.arc(x,y,r,0,tau)
   else {
    const m=circular>0?12:1
    for(let i=0;i<n*m;i++){
     const b=a+tau*i/(n*m)+PI/n,rad=r*lerp(cos(PI/n)/cos((mod(i/m,1)-.5)*tau/n),1,circular)
     c.lineTo(x+rad*cos(b),y+rad*sin(b))
    }
   }
   c.closePath()
 }
 function paint(color:string){c.fillStyle=color;c.fill()}
 function edge(color:string,w:number){c.strokeStyle=color;c.lineWidth=w;c.stroke()}
 function ring(x:number,y:number,r:number,color:string,w:number,a=0,k=0){oct(x,y,r,a,8,k);edge(color,w)}
 function disk(x:number,y:number,r:number,color:string,k=1,a=0){oct(x,y,r,a,8,k);paint(color)}
 function plate(file:string,x:number,y:number,w:number,h:number){
   const cell=L.frames[file]
   if(cell)c.drawImage(typeof cell[0]==='function'?cell[0]():cell[0],cell[1],cell[2],cell[3],cell[4],x,y,w,h)
   else c.drawImage(ims[file],x,y,w,h)
 }
 function bg(n:number,z=1,dx=0,dy=0,r=0,prefix='bg'){
  point(960+dx,540+dy,r,z)
  plate(prefix+n+'.jpg',-960,-414,1920,828);done()
 }
 function field(x:number,y:number,w:number,h:number){c.save();c.beginPath();c.rect(x,y,w,h);c.clip()}
 function band(x:number,y:number,r:number,w:number,h:number,color:string){point(x,y,r);rect(-w/2,-h/2,w,h,color);done()}
 // Short reprises of the same cropped exposure that peeks over WE.
 // Each instance is clipped in the local coordinates of its ledge.
 function guest(key:string,x:number,y:number,r:number,scale:number,first:number,end:number,lean:number,amount=54){
   const tick=t*30,span=end-first
   if(!extraPeeks||tick<=first||tick>=end)return
   const lift=ease((tick-first)/min(4.7,span*.34))*(1-ease((tick-end+min(4,span*.34))/min(4,span*.34)))
   if(lift<.02)return
   // BEGIN_PEEK
   point(x,y,r,scale)
   field(-88,-101,176,101)
   const look=sin(PI*(tick-first)/span)
   point(lean*(8*look-5),1-(amount+2.3*look)*lift,lean*(.13-.094*look),lean<0?-1:1,1)
   c.translate(-72,-7)
   c.beginPath()
   c.moveTo(10,80);c.lineTo(9,67);c.lineTo(12,59);c.lineTo(10,49)
   c.lineTo(19,42);c.lineTo(19,40);c.lineTo(29,33);c.lineTo(31,30);c.lineTo(41,26)
   c.bezierCurveTo(41,12,59,2,71,14)
   c.lineTo(82,15);c.bezierCurveTo(94,6,108,14,109,29)
   c.lineTo(115,33);c.lineTo(116,36);c.lineTo(120,38)
   c.lineTo(130,55);c.lineTo(130,58);c.lineTo(134,65);c.lineTo(134,80)
   c.closePath();c.clip()
   c.filter='saturate(73%) sepia(11%) brightness(91%)'
   c.drawImage(ims['peek.png'],0,0)
   done();done();done()
   // END_PEEK
 }

 // The three backing voices share one source and one exposure list.
 // Track 42 accents at 17.1699, 17.3910, 17.6188, 17.8766, 18.0868.
 function triptych(kind:string){
   const ink='#17151a',paper='#f6ebce',scarlet='#ef193e',gold='#efbf6b'
   const times=[17.1699,17.3910,17.6188,17.8766]
   const down=u(17.326,17.45),lower=u(17.561,17.68),echo=u(17.821,17.947)
   const weights=[1-down,down-lower+echo,lower-echo]
   const coil=(dt:number)=>dt<0?0:sin(29*dt)*exp(-10*dt)*1.56
   const face=(i:number,x:number,y:number,h:number,a:number)=>{
     cut('lead',mod(39+(t-17.17)*28-i*4,103),x,y,h,a)
   }
   const mono=()=>{
     c.save();c.globalCompositeOperation='saturation'
     rect(-2600,-1600,5400,3600,'#888888');done()
   }
   field(1310,126,610,828)
   for(let i=0;i<3;i++){
     const focus=weights[i],swing=i===1?-1:1
     const dt=t-times[i],snap=coil(dt)+(i===1?coil(t-times[3]):0)
     const pose=pendulum(dt,.78)+(i===1?pendulum(t-times[3],.62):0)
     const y=268+272*i
     if(kind==='A'){
       // An advancing contact print. The sprocket holes catch on the beat.
       const at=17.17+i*.033,travel=1-out((t-at)/.225),release=u(17.943+.023*i,18.048+.023*i)
       const x=1347+599*(travel+release)-25*coil(t-at-.067)
       if(x>=1920)continue
       point(x,y+16*travel-8*snap)
       rect(0,-132,600,264,ink)
       field(34,-123,554,246)
       point(-x,-y)
       bg(14,1.1,5*snap,9*pose)
       done()
       rect(30,-127,585,254,'#19171a4c')
       face(i,312+14*pose+52*travel,-30+13*travel-6*snap,579+49*focus+35*snap,.045*swing*pose)
       mono()
       rect(32,-127,571,254,'rgba(26,20,21,'+(.17-.16*focus)+')')
       done()
       line(32,-123,586,-123,2,paper);line(32,123,586,123,2,paper)
       line(33,-122,33,122,2,paper)
       const drag=27*mod(1.2*down+1.1*lower+echo+2*travel,1)
       field(0,-127,32,254)
       for(let n=-6;n<=5;n++){
         const y0=27*n+drag
         c.beginPath();c.roundRect(9,y0-7,15,13,2.3);paint(abs(y0)<15?scarlet:'#aba496')
       }
       done()
       rect(34,-22-42*focus,7+6*focus,44+84*focus,scarlet)
       for(let j=0;j<=i;j++)rect(48+j*13,96,7,15,paper)
       done()
     }else if(kind==='B'){
       // Three independent cuts of folded black paper. Share the two internal
       // boundaries so the knife edges never intersect during the counter-swing.
       const at=17.17+i*.031,enter=1-out((t-at)/.246),leave=u(17.932+.022*i,18.044+.025*i)
       const slide=613*(enter+leave)-23*coil(t-at-.069)
       if(slide>605)continue
       const x=1342+slide+(i===1?28:0)-9*focus
       const a=-.085-.034*pendulum(t-17.391,.76),b=.078+.043*pendulum(t-17.6188,.77)
       const top=[.015,a,b][i],base=[a,b,-.016][i]
       const topY=(v:number)=>y-133+(v-1630)*top
       const bottomY=(v:number)=>y+133+(v-1630)*base
       const l1=x+(i===1?0:43),l2=x+(i===1?49:0),right=2006
       const blade=(dx:number,dy:number)=>{
         c.beginPath()
         c.moveTo(l1+dx,topY(l1)+dy);c.lineTo(right,topY(right)+dy)
         c.lineTo(right,bottomY(right)+dy);c.lineTo(l2+dx,bottomY(l2)+dy)
         c.closePath()
       }
       blade(-17,5);paint(ink)
       blade(-11,1);paint(scarlet)
       blade(0,0);paint(ink)
       c.save();c.clip()
       bg(14,1.14,-34*enter,9*swing*pose)
       rect(1300,120,680,860,'#24212485')
       mono()
       // A small offset ink impression, attached to the outer contour only.
       c.save()
       c.filter='grayscale(100%) contrast(112%)'
       c.shadowColor=focus>.42?'#ed1b3f':'#f3dfbc'; c.shadowOffsetX=swing*(6+5*focus);c.shadowOffsetY=3
       face(i,1635+(i===1?34:-4)+swing*(24*pose-111*enter),y-34+9*snap,
            557+76*focus+32*snap+swing*19,swing*(.08+.095*pose-.26*enter))
       done()
       rect(1300,120,680,860,'rgba(30,22,25,'+(.145*(1-focus))+')')
       // An ivory cut edge and a shorter red overprint.
       line(l1,topY(l1),right,topY(right),8,paper)
       const tip=l1+58+127*focus+23*snap
       line(l1,topY(l1)+6,tip,topY(tip)+6,7,scarlet)
       line(l2,bottomY(l2),right,bottomY(right),7,ink)
       done()
     }else{
       // Brass shutters track the loudest voice. Only the gate changes aspect.
       // The photographic image itself is always scaled uniformly.
       const rise=u(17.17+.021*i,17.337+.021*i),shut=u(17.927+i*.022,18.05+i*.023)
       const open=rise*(1-shut)
       const top=138+214*i+174*(i===0?0:i===1?weights[0]:weights[0]+weights[1])
       const high=204+174*focus,cy=top+high/2,hh=high*open/2
       if(hh<1)continue
       const x=1638+53*(1-open),w=283+9*focus
       point(x,cy)
       function gate(inset:number){
         const side=w-inset,r=max(.1,hh-inset),corner=min(42,r*.62)
         c.beginPath()
         c.moveTo(-side+corner,-r);c.lineTo(side-corner,-r);c.lineTo(side,-r+corner)
         c.lineTo(side,r-corner);c.lineTo(side-corner,r);c.lineTo(-side+corner,r)
         c.lineTo(-side,r-corner);c.lineTo(-side,-r+corner);c.closePath()
       }
       gate(0);paint(ink)
       if(hh>9){
         gate(7);c.save();c.clip()
         rect(-310,-230,620,460,'#2a292d')
         ring(0,2,188+31*focus,'#69666a',2,0,1)
         for(let j=0;j<40;j++){
           const angle=j*PI/20+t*.47
           band(207*cos(angle),207*sin(angle),angle,j%5===0?36:12,2,'#827d75')
         }
         face(i,11*pose,-27-8*focus-6*snap,466+234*focus+31*snap,.07*pose)
         mono()
         rect(-310,-240,620,480,'rgba(23,20,26,'+(.29*(1-focus))+')')
         done()
       }
       gate(3);edge(gold,2+2*focus)
       if(hh>31){
         const dash=14+40*focus
         for(const d of [-1,1]){
           line(d*(w-27),-dash,d*(w-27),dash,2,gold)
           disk(d*(w-27),0,6+6*focus,focus>.41?scarlet:paper,0,PI/8)
         }
       }
       done()
     }
   }
   done()
 }

 // Anchor from the eyes. The gesture and lips change independently of camera movement.
 function cut(name:string,i:number,x:number,y:number,h:number,r=0,flip=1){
   const list=db[name],v=name==='j'?jackFrame(i):list[max(0,min(list.length-1,round(i)))],m=h/v.h
   point(x,y,r,flip*m,m)
   if(name==='vox' && L.puppet)c.drawImage(L.puppet(round(i)),-v.x,-v.y,v.w,v.h)
   else if(v.frame){
     // Trimmed takes keep their original eye anchors and sign coordinates.
     const [left,top,width,height]=v.rect??[0,0,v.w,v.h]
     c.drawImage(v.frame(),left-v.x,top-v.y,width,height)
   }else c.drawImage(ims[v.src],v.sx,v.sy,v.sw,v.sh,-v.x,-v.y,v.w,v.h)
   done()
 }
 // Whole numbers refer to the original strip. Half steps use the actual intervening
 // exposure of the same take, with a separate matte. No dissolve between faces.
 function jackFrame(i:number){
    const whole=db.j[max(0,min(db.j.length-1,round(i)))]
    if(i%1!==.5)return whole
    return db.jmid.find(a=>a.index===i)??whole
 }
 const onFilm=(i:number)=>round(i*2)*.5
 const blink=[4.335,6.693,7.616,9.957,11.713,13.569,15.52,17.32,19.705,20.81].some(start=>t>=start&&t<start+.068)
 const vox=(pose:number,time=t)=>pose*6+alphabet.indexOf(mouthAt(time))+(blink?60:0)
 const swing=(n:number,d:number)=>d-abs(mod(n,2*d)-d)
 const mic=()=>take(t,[
  [21.57,55],[21.76,60],[21.89,62],[21.94,74],[21.976,77],[22,82],[22.14,88],[22.20,87],[22.222,17],[22.47,22],[22.65,26],[22.713,30],
  [22.737,83],[22.878,89],[22.947,87],[23.03,93],[23.35,103],[23.66,94],[23.99,103],[24.35,93],
  [25.635,49],[25.676,51],[25.75,88],[25.89,96],[26.09,91],[26.18,82],[26.24,63],[26.53,66],[26.714,69],[26.765,72],[26.853,74],[26.91,84],[27.037,91],[27.39,102],[27.68,93],[28,102],
  [29.07,33],[29.142,34],[29.19,36],[29.35,40],[29.505,42],[29.56,44],[29.71,46],[29.796,43],[29.82,85],[29.933,90],[30.34,103],[30.66,93],[30.99,103],[31.34,93],[31.73,103]])
 function lead(i:number,style:number,x=960,y=442,h=1070,r=0){
    const a=phrases[i],k=last(a.onsets,t),e=hit(t,a.onsets,.068)
    // Eye-line match. One short nod carries two expressions, each reading
    // the very same vowel. Never mix two independent performances for a beat.
    let X=x+9*sin(beat*PI),Y=y+11*sin(beat*PI)-12*e,H=h*(1+.032*e+.016*kick),R=r+.024*sin(beat*PI/2)+.018*e*(k%2?1:-1)
    for(const [at,from,to,dir] of [[4.5,0,2,1],[5.54,2,3,-1],[6.33,3,5,1],[7.47,5,0,-1],[8.13,0,1,1],[9.09,1,2,-1],[13.734,5,4,1],[14.61,4,0,-1],[20.54,9,6,-1]]){
       const dt=t-at
       if(abs(dt)>.205)continue
       const bow=dt<0?u(at-.14,at):1-u(at,at+.18)
       const lean=dir*pendulum(dt+.032,.61)
       X+=35*lean;Y+=34*bow;H*=1+.066*bow;R+=.061*lean
       const reveal=u(at-.053,at+.052)
       if(reveal<1)cut('vox',vox(from),X,Y,H,R)
       if(reveal>0){tint(reveal);cut('vox',vox(to),X,Y,H,R);done()}
       return
    }
    cut('vox',vox(style),X,Y,H,R)
 }
 // Fonts have different optical centres. Measure ink and rotate about its centre.
 function type(text:string,x:number,y:number,sz:number,col=W,font='Lead',r=0,wx=1,shadow=0,ink=I,accent?:Accent){
   if(!text||sz<.5||abs(wx)<.001)return
   point(x,y,r,wx,1)
   c.font='100px Oct'+font+', serif';c.textBaseline='alphabetic';c.textAlign='center'
   const m=c.measureText(text),oy=(m.actualBoundingBoxAscent-m.actualBoundingBoxDescent)/2
   c.scale(sz/100,sz/100)
   if(accent){drawInk(c,text,font,oy,col,shadow*100/sz,ink,accent[0],accent[1]);done();return}
   if(shadow){c.fillStyle=ink;c.fillText(text,shadow*100/sz,oy+shadow*115/sz)}
   c.fillStyle=col;c.fillText(text,0,oy);done()
 }
 function latin(txt:string,x:number,y:number,w:number,h:number,col=W,r=0,sh=0,ink=I,accent?:Accent,font='Cond'){
   c.font='100px Oct'+font; const m=c.measureText(txt)
   type(txt,x,y,h*100/(m.actualBoundingBoxAscent+m.actualBoundingBoxDescent),col,font,r,w/(m.width*h/(m.actualBoundingBoxAscent+m.actualBoundingBoxDescent)),sh,ink,accent)
 }
 function kana(i:number,j:number,x:number,y:number,sz:number,col=W,angle=0,dx=0,dy=185,font='Lead',shadow=9,ink=I,delay=0,stretch=1){
   const a=phrases[i],dt=t-a.chars[j]-delay
   if(dt<-.085)return
   // Red / cream register slip on the last five strip frames. Move ど in
   // two exposures, jumping the gap over the eyes instead of dragging across them.
   if(i===10&&j<3&&t>=17.90&&t<18.27){
     const n=round(30*t)-537
     const before=[[318,525,518,-.078],[580,752,211,.033],[1187,410,233,.18]][j]
     const after=[[172,309,280,-.1],[385,403,179,-.1],[525,593,179,.12]][j]
     const travel=(j===2?[0,-.025,-.055,.035,.85,.96,1.102,.99,.966,.994,1]:
       [0,-.10,-.17,-.055,.31,.87,1.101,1.026,.974,.992,1])[n]??1
     const [X,Y,S,A]=before.map((v,k)=>lerp(v,after[k],travel))
     const tilt=[0,.096,.19,.12,-.055,-.18,-.16,-.04,.052,.027,0][n]??0
     const opacity=[1,.24,1,.12,.94,.61,1][n]??1
     const tone=n===2?(j===1?redInk:W):n<5?(j===1?W:redInk):j<2?W:redInk
     const snap=n===4||n===5
     tint(opacity)
     if(snap&&j!==2){
       const w=j===2?202:149
       for(let a=-1;a<=1;a++)line(X+.27*S,Y+S*a*.28,X+S*.3+w-abs(a)*44,Y+S*a*.28+8,5-abs(a)*2,tone)
     }
     type(a.text[j],X,Y+(j===2&&n===4?113:0),S*(j===2&&n<4?1+.135*rebound(dt):1),tone,font,A+tilt,snap?1.16:1,lerp(j===0?14:7,7,travel),I)
     done()
     return
   }
   const b=1-out((dt+.085)/.22),k=hit(t,[a.chars[j]+delay],.092)
   tint(s((dt+.085)/.08))
   const quiet=i===7||i===11||i===0
   // Short recoveries on the gongs and on already printed syllables of the refrain.
   const strong=(j===0&&[1,2,3,5,8,9,12].includes(i))||i>=13||(i===12&&j>=6)
   const reply=i===3&&j===0?6.78:i===8&&j===0?14.37:i===12&&j===0?21.5769:
     i===12&&j>=6?23.48:i===13&&j<2?26.87:i===14&&j===0?29.54:-1
   const echo=reply<0?0:rebound(t-reply)
   const spring=rebound(dt)*(quiet?.51:strong?1.27:1)
   const jump=min(29,sz*.081)*spring+echo*min(25,sz*.078)
   const pulse=(strong?.024:0)*spring+.071*echo
   const arming=strong?.072*exp(-(((dt+.046)/.028)**2)):0
   const amp=throws[i]?.[j]??0
   const chorus=i>=13||i===12&&j>=6
   let turn=amp*pendulum(dt,chorus?1.13:abs(amp)>.22?1:.76)
   // The second impact catches the letters already on screen.
   if(i===12&&j>=6)turn+=(j===6?.27:-.27)*pendulum(t-23.48,1.24)
   if(i===13&&j<2)turn+=(j===0?.22:-.21)*pendulum(t-26.87,1.07)
   if(i===13&&j===0)turn-=.21*pendulum(t-26.16,.89)
   if(i===14&&j===0)turn+=.24*pendulum(t-29.54,.9)
   if(i===3&&j===0)turn+=.19*pendulum(t-6.78)
   if(i===8&&j===0)turn-=.185*pendulum(t-14.37)
   if(i===12&&j===0)turn+=.23*pendulum(t-21.5769)
   const hinge=sz*(chorus?.30:.21)
   const pickup=amp?.065:quiet?.045:.22
   type(a.text[j],x+dx*b+sin(turn)*hinge,y+dy*b-jump+(1-cos(turn))*hinge,sz*(1+.054*k+.096*spring-.18*b+pulse-arming),col,font,angle+turn+(b*pickup+.029*spring)*(j%2?1:-1),stretch*(1-.46*b-.09*spring-.47*pulse+1.4*arming),shadow,ink,strike(dt,strong?1.06:quiet?.42:.69))
   done()
 }
 function clock(x:number,y:number,r:number,theta:number,col:string,nums=false){
  point(x,y,theta,r/420)
  ring(0,0,418,col,4,0,1);ring(0,0,407,col,1.5,0,1)
  c.beginPath()
  for(let i=0;i<60;i++){
    const a=tau*i/60,e=i%5?393:369
    c.moveTo(404*cos(a),404*sin(a));c.lineTo(e*cos(a),e*sin(a))
  }
  edge(col,3.4)
  if(nums)for(let i=0;i<8;i++){
   const a=i*PI/4-PI/4;type(kanas[i],334*cos(a),334*sin(a),49,col,'Song',a+PI/2)
  }
  done()
 }
 function hands(x:number,y:number,r:number,a:number,col=V){
   point(x,y,a,r/420);line(0,72,0,-396,6,col);disk(0,0,16,col);disk(0,0,6,W)
   c.beginPath();c.moveTo(-10,-351);c.lineTo(0,-405);c.lineTo(10,-351);paint(col);done()
 }
 function stop(x:number,y:number,d:number,a=0){
   point(x,y,a);c.drawImage(ims['stop.png'],-d/2,-d/2,d,d);done()
 }
 function scraps(n:number,seed:number,force=1){
   const ar=[W,'#fff0c0',O,G,T,'#e5b376']
   for(let i=seed;i<seed+n;i++){
     const z=rand(i+132),v=mod(rand(i)*1390+t*(87+210*z)*force,1390)-155
     const a=rand(5*i)*tau+t*(2+z*2.1),x=rand(i+10)*2200-120+sin(t*2+i)*100
     if(abs(x-960)<205&&v<780&&v>250)continue
     if(id==='found'&&((x-1375)/347)**2+((v-472)/366)**2<1)continue
     point(x,v,a*.8,.3+z**2*1.6)
     c.scale(cos(a),1);c.beginPath();c.moveTo(-19,-13);c.lineTo(22,-21);c.quadraticCurveTo(20,1,28,15);c.lineTo(-11,19);c.closePath();paint(ar[i%ar.length]);done()
   }
 }
 function star(x:number,y:number,r:number,col=W){
    point(x,y,.18,r/35);c.beginPath()
    for(let i=0;i<8;i++){const a=i*PI/4,b=i%2?6:35;c.lineTo(b*cos(a),b*sin(a))}
    c.closePath();paint(col);done()
 }
 function rays(x:number,y:number,n:number,color:string,a:number,pad=240){
    c.beginPath()
    for(let i=0;i<n;i++){
      const b=a+i*tau/n,d=pad+rand(i)*340
      c.moveTo(x+cos(b)*d,y+sin(b)*d);c.lineTo(x+1900*cos(b-.003),y+1900*sin(b-.003));c.lineTo(x+1900*cos(b+.033*rand(i)),y+1900*sin(b+.033*rand(i)));c.closePath()
    }
    paint(color)
 }
 const border=126-54*u(22.18,22.5)+54*u(36.88,37.24)
 c.save();c.lineJoin='round'
 field(0,border,1920,1080-2*border)
 if(id==='wire'){
   // Follow the inked wire, including the jitter of the animation cels. The light
   // jumps the last gap into the iris on the fourth beat of the pickup.
   const frame=min(42,floor(t*12)),sub=t*12-frame
   const pan=frame<=2?0:frame===3?-.5*sub:frame<=24?.5-sub:0
   const zoom=1+.106*u(.012,.29)-.106*u(2.036,2.429)
   const shift=frame===3?75-151*sub:frame>=4?151*pan:0
   point(960+shift*zoom,540,0,zoom)
   plate('in'+frame+'.jpg',-960,-414,1920,828)
   c.translate(-960,-540)
   if(t<1.81){
     const path=cable[frame],a=path[0][0],b=path[path.length-1][0]
     const x=min(b,max(a,650+490*t-215*u(1.07,1.64)-shift+145*u(1.58,1.786)))
     function Y(px:number){
       for(let i=1;i<path.length;i++){
         const [x1,y1]=path[i-1],[x2,y2]=path[i]
         if(px<=x2)return lerp(y1,y2,s((px-x1)/(x2-x1)))
       }
       return path[path.length-1][1]
     }
     const y=Y(x),show=1-u(1.718,1.808)
     const pulse=hit(t,[.0,.3462,.8077,1.2692,1.7308],.098)
     tint(show)
     c.save();c.lineCap='round'
     for(let j=20;j>0;j--){
       const r=x-11*(j-1),l=r-11
       if(l<a)continue
       tint((1-j/21)*.93)
       line(l,Y(l),r,Y(r),2+.55*(21-j),j>7?'#ffd465':'#fff4b1')
       done()
     }
     done()
     const light=c.createRadialGradient(x,y,1,x,y,97+pulse*38)
     light.addColorStop(0,'#fffadc');light.addColorStop(.22,'#ffc14b96');light.addColorStop(1,'#ef812000')
     c.fillStyle=light;c.fillRect(x-150,y-150,300,300)
     star(x,y,48+23*pulse,'#ffefa7');star(x,y,32+11*pulse,'#fffbe7')
     done()
   }
   if(frame>=20&&frame<30){
      const cx=[1771,1619,1469,1318,1168,1092,1092,1081,1108,1083][frame-20]
      const cy=[565,565,565,565,565,565,343,365,350,357][frame-20]
      const appear=u(1.678,1.87),open=u(2.10,2.445),r=124+66*(1-appear)+183*open
      tint(.78*appear*(1-open))
      ring(cx,cy,r,W,3,-.31*(1-appear)+.54*open)
      clock(cx,cy,r-12,.9*appear,G)
      hands(cx,cy,r-21,PI*1.28+2.69*appear+1.7*open,O)
      done()
   }
   done()
   if(t>=3){
    const z=out((t-3)/.15),b=out((t-3.1154)/.34)
    const pull=u(3.397,3.546)
    point(1220-175*pull,702-114*pull,-.15*(1-b)+.124*pull,z*(.8+1.4*b+.94*pull))
    disk(0,0,91,D,0);ring(0,0,85,G,3);ring(0,0,91,D,1)
    c.save();oct(0,0,80);c.clip();cut('j',18,0,-18,232);(()=>{
      // Hold the eye anchor and silhouette. Ease three nearby mouth
      // exposures over the pull-in, feathering only inside the beard.
      const u=Math.max(0,Math.min(1,(t-3.105)/.405))
      const progress=3*u*u*(3-2*u)
      for(let step=1;step<=3;step++){
        const weight=Math.min(1,progress-step+1)
        if(weight<=0)break
        for(const edge of [3,2,1,0]){
          c.save()
          c.beginPath()
          c.ellipse(-3,13,15+edge*2,7+edge*2,0,0,Math.PI*2)
          c.clip()
          c.globalAlpha*=weight/(4-(3-edge)*weight)
          cut('j',18-step,0,-18,232)
          c.restore()
        }
      }
    })();done();done()
   }
   // WIRE_BASE_END
 }else if(id==='breath'){
   if(t<3.7569){
     bg(0,1.36,210);fill(D,.39);const z=out(lt/.135)
     cut('j',onFilm(563.92+(t-3.5234)*15),960,508-110*z,720+760*z)
     latin('!',310,555,130,560,W,-.15,12,V);latin('!',1610,555,130,560,W,.15,12,V)
   }else{
     bg(0,1.02+.08*p);fill('#10222b',.53)
     const e=out((t-3.7569)/.32);tint(.53)
     latin('OH!',960,530,2110-350*e,750,V,-.054);done()
     const catchUp=u(4.345,4.605),lean=pendulum(t-4.01,.66)
     const X=965+315*catchUp+36*lean,Y=407+42*e+17*lean,H=1340-212*e+45*lean
     if(t<4.043)cut('j',onFilm(224.34+(t-3.7569)*15),X,Y,H,-.09*(1-e)+.077*lean)
     if(t>3.971){tint(u(3.971,4.043));cut('vox',vox(0),X,Y,H,.077*lean+.055*catchUp);done()}
     kana(1,0,384,518,432,W,-.1,-700,0,'Lead',13,V)
     kana(1,1,1375,493,186,G,.07,600,0);kana(1,2,1620,651,204,W,-.05,700,0,'Lead',9,I,-.087)
   }
 }else if(id==='hide'){
   bg(1,1.05+.11*p,-50*p)
   fill(D,.17)
   // Slide in from the right to take the empty chair.
   const k=out(lt/.19)
   disk(1280,516,420,'#af281b',0,.025+lt*.094)
   ring(1280,516,399,G,5,.025+lt*.094)
   clock(1280,516,349,lt*.7,W)
   const drift=u(5.397,5.68)
   lead(2,2,965+315*u(4.345,4.605)-320*drift,434,1140+78*drift,.05*(1-k))
   const h=1-u(4.58,4.96)
   tint(h);type('奪',335-365*(1-h),536,493,W,'Lead',-.11,1,12,V);done()
   kana(2,0,394,516,455,W,-.072,0,-640,'Lead',14,V)
   kana(2,1,660,635,237,G,.058,-100,420)
   kana(2,2,828,778,204,W,-.1,-50,370)
   if(t>=4.87&&t<5.29){
     const z=u(4.87,5.05)-u(5.1,5.29)
     point(1300,431,-.047)
     guest('Hide',min(315,419*z-36),-61.5,0,.70,149.24,155.6,-1,53)
     done()
     band(1300,431,-.047,838*z,124,I)
     if(z>.8)type('隠',1300,431,91,W)
   }
 }else if(id==='tell'){
   const k=out(lt/.21);bg(t<6.33?2:3,1.13+.05*p)
   fill(I,.29)
   // Give the verse one solo before the antiphonal cuts.
   clock(960,520,403,-lt*.3,'#fdc15b')
   ring(960,520,424+14*kick,G,6,lt*.2)
   lead(3,t<6.33?3:5,1285-325*u(5.397,5.68),443,1100+96*(1-k)+66*u(6.24,7.39))
   kana(3,0,336,347,357,W,-.119,0,510,'Lead',12,V)
   kana(3,1,589,720,216,G,-.021,0,280)
   kana(3,2,1357,333,242,W,.106,0,-348)
   kana(3,3,1630,420,231,W,.08,0,432)
 }else if(id==='table'){
   bg(7,1.12-.10*p);fill(D,.24)
   const a=u(8.52,8.75),b=u(8.73,9.045)
   disk(960,540,448-18*b,'#9f2d27',1-b,PI*.25*b)
   ring(960,540,422,G,4,PI*.25*b,1-b)
   clock(960,540,387,.09*lt,'#efb268')
   lead(4,t<8.13?0:1,960,445+44*u(8.964,9.087),1120+95*a-136*u(8.951,9.09))
   const tabs=[[208,378,286],[428,578,226],[615,741,192],[1462,392,309],[1678,649,233]]
   tabs.forEach(([x,y,z],i)=>kana(4,i,x+(i<3?-1:1)*65*a,y,z,i===3?G:W,(i-2)*.057,0,i%2?390:-390,'Lead',10,V))
   if(a>0){
    const r=lerp(264,412,a)
    ring(960,540,r+10,V,49,b*PI*.25,1-b);ring(960,540,r,W,28,b*PI*.25,1-b)
    for(let i=0;i<8;i++){const z=PI/8+i*PI/4+PI*.25*b;star(960+r*cos(z),540+r*sin(z),32*b,G)}
   }
 }else if(id==='one'){
   bg(8,1.18-.14*p);fill(I,.22)
   const a=out(lt/.34),b=u(10.67,10.927)
   for(const side of [-1,1]){
     const off=side<0?0:.19, echo=out((lt-off)/.35)
     const x=960+side*633*echo,y=611+50*(1-echo)-34*hit(t-off,q.lead)
     cut('vox',vox(side<0?7:8,t-off-.07),x,y,672,.079*side,-side)
   }
   disk(960,540,409-50*a,'#b92e27',0,-.05+.08*p)
   lead(5,2,960,489,1076-180*a)
   kana(5,0,237,389,394,G,-.08,-530,0,'Fat',8,V)
   kana(5,1,468,386,214,W,-.08,0,-340)
   kana(5,2,618,470,197,W,-.08,0,-350)
   for(let i=3;i<7;i++)kana(5,i,1288+(i-3)*151,330+67*(i-3),i===3?206:169,W,.11,0,-340)
   if(b>0){
    tint(b);fill(V,.91);rays(906,611,65,'#8c1923',.25)
    // Sample 39 starts on f328. Show the teeth, the open vowel, then the turn.
    // The lips meet on f333. All 21 exposures advance one frame at a time.
    const pose=334+round(30*t)-321,follow=u(11.264,11.534)
    const whip=u(10.936,11.126),settle=u(11.117,11.32)
    cut('j',pose,1261+(1-b)*960-310*follow+16*whip-7*settle,
      377+81*follow-15*whip+9*settle,1268-182*follow+29*whip-17*settle,-.07*u(11.264,11.39)-.012*whip+.012*settle);done()
   }
 }else if(id==='reply' && version==='A'){
   // A. Keep the note nearly still, then spend the drop on the last three frames.
   const run=s((t-11.804)/.331)
   const bowOut=pow(run,3.68),typeDrop=pow(run,4.06)
   function lowerJack(){
     const settle=u(11.264,11.534)
     tint(1-u(12.098,12.144))
     lead(6,9,1270-310*settle-29*bowOut,371+81*settle+852*bowOut,
       1280-182*settle-126*bowOut,-.07*(1-u(11.39,11.566))+.13*bowOut)
     done()
   }
   if(t<12.09){
    bg(9,1.04+.08*p,0,39*bowOut)
    disk(960,536+48*bowOut,413,D)
    clock(960,536+48*bowOut,411,lt*1.13,G,true);hands(960,536+48*bowOut,395,lt*5)
    // BEFORE_JACK
    lowerJack()
    tint(1-.84*u(12.004,12.092))
    kana(6,0,376,537+472*typeDrop,400,W,-.085-.054*typeDrop,290,-360,'Lead',15,V)
    kana(6,1,1426,393+438*typeDrop,207,G,.11,0,-300)
    kana(6,2,1581,632+510*typeDrop,252,W,.12,0,320)
    done()
   }else{
    const glide=u(12.09,12.97)
    // The table and the two guests stay in the same pool of blue-green shadow.
    // A warm patch of paper opens between the candles, just behind the voice.
    bg(10,1.156+.042*glide,27-28*glide)
    fill('#0c2230',.44)
    const n=take(t,[[12.09,0],[12.21,4],[12.304,9],[12.356,14],[12.478,18],[12.55,23],[12.70,26],[12.8,31],[12.93,33],[13,36]])
    const entry=1-u(12.031,12.284),part=u(12.841,13.058)
    const wings=entry*52+part*138+13*glide
    const seat=573+48*entry+22*glide+31*part
    // A second exposure of the room lets the contours read without the white key fringe.
    c.save()
    c.filter='grayscale(76%) sepia(15%) brightness(70%)'
    c.globalAlpha=.84
    cut('left',n,157-wings,seat,752,.037+.045*entry-.054*part)
    cut('right',take(t,[[12.09,1],[12.30,4],[12.4,9],[12.54,14],[12.68,18],[12.83,22],[13,27]]),1760+wings,seat,742,-.038-.048*entry+.061*part)
    done()
    const rim=c.createRadialGradient(960,490,155,960,510,1065)
    rim.addColorStop(0,'#192b3340');rim.addColorStop(.49,'#12263343')
    rim.addColorStop(.84,'#0b202b86');rim.addColorStop(1,'#091a29b0')
    c.fillStyle=rim;c.fillRect(0,120,1920,840)
    if(t<12.19)lowerJack()
    // REPLY_BASE_END
    const chars=phrases[7],me=u(12.216,12.414),nEnd=u(12.45,12.644),tail=u(12.612,12.823)
    const shift=153*(1-me)+160*(1-nEnd)
    const base=519-62*tail-9*nEnd
    const xs=[365,625,937,1233,1473,1571,898,1094]
    const ys=[-60,4,-12,-4,96,44,253,252]
    const sizes=[212,309,303,314,172,211,175,192]
    for(let j=0;j<chars.text.length;j++){
      const dt=t-chars.chars[j],intro=j<2,small=j>=6,mark=j===0||j===5
      // The first pair launch at the room change. Catch following syllables
      // as they clear the lower matte, then absorb the landing at their baseline.
      const pickup=intro?0:small?.079:.104
      if(dt< -pickup)continue
      const fall=1-s((dt+pickup)/(intro?.193:small?.154:.195))
      const up=fall*fall*(1.87-.87*fall)
      const jump=rebound(dt-(intro?.147:small?.055:.065))
      const turn=pendulum(dt-(intro?.11:.051),.68)*(j%2?-.091:.092)
      const x=xs[j]+(small?0:shift)+(j%2?11:-12)*up
      const y=base+ys[j]-jump*(small?19:19)+up*((small?1060:1107)-base-ys[j])+(small?.5:1)*8*(1-nEnd)
      const size=sizes[j]*(1+(small?.121:.065)*jump-.09*up)
      tint(intro?1:s((dt+pickup)/.062))
      type(chars.text[j],x,y,size,small||mark||j===4?G:'#fff7dc','Lead',
        [-.038,-.076,.021,-.047,-.05,-.031,-.11,.037][j]+turn+.046*up,
        1-.056*jump-.075*up,small?7:mark?5:10,small?'#762e1c':'#361e21',
        strike(dt-(intro?.124:.045),mark?.25:small?.68:.86))
      done()
    }
   }
 }else if(id==='reply'){
   // B. Shut the clock like a lens over the last consonant. Its hand becomes 「.
   const lock=s((t-11.823)/.275),follow=pow(lock,3.45)
   const cx=960-26*follow,cy=536+78*lock*lock+206*follow
   const aperture=820*pow(1-lock,1.42),dial=min(411,aperture)
   if(t<12.09){
    const settle=u(11.264,11.534),expose=u(11.864,11.982)
    bg(9,1.04+.08*p+.09*follow,0,27*follow)
    fill('#0b1920',.58*u(11.867,11.94))
    if(expose>0){
      tint(expose)
      bg(10,1.156,27);fill('#0c2230',.44);fill('#0e2835',.22)
      done()
    }
    disk(cx,cy,dial+2,D)
    clock(cx,cy,dial,lt*1.13+1.14*follow,G,true)
    hands(cx,cy,.96*dial,lt*5+.44*lock*lock)
    // BEFORE_JACK
    c.save()
    oct(cx,cy,aperture,0,8,1);c.clip()
    lead(6,9,1270-310*settle-26*follow,371+81*settle+206*follow,
          1280-182*settle-47*follow,-.07*(1-u(11.39,11.566))+.087*follow)
    done()
    const release=u(11.913,12.048)
    tint(1-release)
    kana(6,0,376-124*release,537+180*release,400,W,-.085-.23*release,290,-360,'Lead',15,V)
    kana(6,1,1426+84*release,393+75*release,207,G,.11+.22*release,0,-300)
    kana(6,2,1581+137*release,632+154*release,252,W,.12+.18*release,0,320)
    done()
   }else{
    const glide=u(12.09,12.97)
    // The table and the two guests stay in the same pool of blue-green shadow.
    // A warm patch of paper opens between the candles, just behind the voice.
    bg(10,1.156+.042*glide,27-28*glide)
    fill('#0c2230',.44)
    const n=take(t,[[12.09,0],[12.21,4],[12.304,9],[12.356,14],[12.478,18],[12.55,23],[12.70,26],[12.8,31],[12.93,33],[13,36]])
    const entry=1-u(12.031,12.284),part=u(12.841,13.058)
    const wings=entry*52+part*138+13*glide
    const seat=573+48*entry+22*glide+31*part
    // A second exposure of the room lets the contours read without the white key fringe.
    c.save()
    c.filter='grayscale(76%) sepia(15%) brightness(70%)'
    c.globalAlpha=.84*u(12.09,12.30)
    cut('left',n,157-wings,seat,752,.037+.045*entry-.054*part)
    cut('right',take(t,[[12.09,1],[12.30,4],[12.4,9],[12.54,14],[12.68,18],[12.83,22],[13,27]]),1760+wings,seat,742,-.038-.048*entry+.061*part)
    done()
    const rim=c.createRadialGradient(960,490,155,960,510,1065)
    rim.addColorStop(0,'#192b3340');rim.addColorStop(.49,'#12263343')
    rim.addColorStop(.84,'#0b202b86');rim.addColorStop(1,'#091a29b0')
    c.fillStyle=rim;c.fillRect(0,120,1920,840)
    // The clock has already closed at the start of the table.
    // REPLY_BASE_END
    const chars=phrases[7],me=u(12.216,12.414),nEnd=u(12.45,12.644),tail=u(12.612,12.823)
    const shift=153*(1-me)+160*(1-nEnd)
    const base=519-62*tail-9*nEnd
    const xs=[365,625,937,1233,1473,1571,898,1094]
    const ys=[-60,4,-12,-4,96,44,253,252]
    const sizes=[212,309,303,314,172,211,175,192]
    for(let j=0;j<chars.text.length;j++){
      const dt=t-chars.chars[j],intro=j<2,small=j>=6,mark=j===0||j===5
      // The first pair launch at the room change. Catch following syllables
      // as they clear the lower matte, then absorb the landing at their baseline.
      const pickup=intro?0:small?.079:.104
      if(dt< -pickup)continue
      const fall=1-s((dt+pickup)/(intro?.193:small?.154:.195))
      const up=intro?pow(fall,2.82):fall*fall*(1.87-.87*fall)
      const jump=rebound(dt-(intro?.147:small?.055:.065))
      const turn=pendulum(dt-(intro?.11:.051),.68)*(j%2?-.091:.092)
      const x=xs[j]+(small?0:shift)+(j%2?11:-12)*up
      const y=base+ys[j]-jump*(small?19:19)+up*((small?1060:1107)-base-ys[j])+(small?.5:1)*8*(1-nEnd)
      const size=sizes[j]*(1+(small?.121:.065)*jump-.09*up)
      tint(j===0?u(12.178,12.237):intro?u(12.09,12.188):s((dt+pickup)/.062))
      type(chars.text[j],x,y,size,small||mark||j===4?G:'#fff7dc','Lead',
        [-.038,-.076,.021,-.047,-.05,-.031,-.11,.037][j]+turn+.046*up,
        1-.056*jump-.075*up,small?7:mark?5:10,small?'#762e1c':'#361e21',
        strike(dt-(intro?.124:.045),mark?.25:small?.68:.86))
      done()
    }
   }
   // GUIDE_BEGIN
   if(t>=11.82&&t<12.326){
     const at=t*30
     // A single continuous pen stroke from the minute hand to the top of the quote.
     // Fit one smooth trail through the sampled ticks and the actual ink positions.
     const ticks=[[1320,698],[1287,758],[1243,815],[1185,870],[1109,908],
       [1009,851],[947,796],[922,760],[916,770],[853,818],[774,807],[726,707],
       [714,543],[710,412],[698,367],[710,374],[681,380],[642,383],[614,388]]
     function brass(f:number){
       const i=floor(f)-354,h=f-floor(f)
       const xy=(j:number)=>ticks[max(0,min(ticks.length-1,i+j))]
       const a=xy(-1),b=xy(0),d=xy(1),e=xy(2)
       return [0,1].map(j=>lerp(b[j],d[j],ease(h))+.5*h*(1-h)*((1-h)*(d[j]-a[j])+h*(b[j]-e[j])))
     }
     if(t<12.09){
       tint(u(11.9,11.95))
       if(dial<70){tint(.96*(1-dial/70));disk(cx,cy,dial,G);done()}
       ring(cx,cy,dial,G,4.5,0,1)
       ring(cx,cy,dial*.962,'#ffe8a0',1.6,0,1)
       done()
     }
     tint(u(11.82,11.904)*(1-u(12.225,12.326)))
     const [x,y]=brass(at)
     const tail=2.6-1.9*u(12.14,12.268)
     c.lineCap='round'
     for(let j=1;j<=22;j++){
       const a=brass(at-tail*(1-(j-1)/22)),b=brass(at-tail*(1-j/22))
       line(a[0],a[1],b[0],b[1],j*.48,G)
     }
     const halo=c.createRadialGradient(x,y,0,x,y,80)
     halo.addColorStop(0,'#ffe69ac4');halo.addColorStop(.34,'#ffc24554');halo.addColorStop(1,'#ff852000')
     c.fillStyle=halo;c.fillRect(x-80,y-80,160,160)
     disk(x,y,9,G);star(x,y,31+19*u(12.048,12.102)-22*u(12.163,12.24),W)
     done()
   }
   // GUIDE_END
 }else if(id==='clocks'){
   bg(11,1.08+.08*p,0,0,.03*sin(lt))
   fill('#321807',.16)
   const r=432-27*p
   disk(960,538,r+9,'#122232');ring(960,538,r,G,6,0,1)
   clock(960,538,r-12,-.23*lt,'#d99846',true)
   hands(960,538,r-18,.25+lt*2.84+.054*bp,G)
   const up=1-out(lt/.237)
   lead(8,t<13.734?5:t<14.61?4:0,960,440+244*up,1089+70*p-286*up,-.03-.132*up)
   const coords=[[308,386,347],[513,613,215],[604,802,145],[1367,297,210],[1520,528,206],[1657,743,234]]
   coords.forEach(([x,y,size],i)=>kana(8,i,x,y,size,W,-.15+.058*i,(i<3?1:-1)*420,0,'Lead',10,'#8a251a'))
 }else if(id==='doubt'||id==='why'){
   // Everything except the new impression is printed with one black plate.
   const early=id==='doubt',k=early?9:10,mov=min(227,max(182,round(t*12)))
   bg(mov===208?207:mov,1.15,.0,0,0,'m')
   fill(I,.45); const skip=t<16.238?0:t<17.17?1:t<18.1?2:3
   if(skip===0){
     for(let i=0;i<3;i++){
      field(i*640,0,634,1080)
      const n=floor(mod(t*16,13)),part=u(16.092,16.265)
      cut(i===1?'vox':'j',i===0?277+n:i===1?vox(6):294+n,320+640*i+part*(i===0?-420:i===1?398:341),i===1?420+39*part:487+18*sin(beat*PI+i),i===1?1330+130*bp:1040,(i-1)*.155-.08*part,i===2?-1:1)
      done()
      rect(i*640-6,0,12,1080,I)
     }
   }else if(skip===1){
     const wind=pendulum(t-16.2382,1.19),exit=u(17.031,17.18)
     latin('8',516-217*exit,532,784,1150,'#fdf1c8',.11-.202*wind-.27*exit)
     cut('j',onFilm(take(t,[[16.2382,420],[16.451,425],[16.72,429],[16.96,435],[17.17,438]])),1361-402*exit+118*(1-u(16.238,16.42)),459+17*exit,1280-75*exit,-.08+.069*exit)
   }else if(skip===2){
     const land=1-u(17.17,17.36),snap=u(17.962,18.103)
     cut('vox',vox(1),lerp(727+130*p,958,snap)+162*land,442-14*snap+34*land,1330+190*bp-119*land,-.138+.154*snap+.12*land)
   }else{
     // A single close-up answers the three strips.
     const e=out((t-18.10)/.27)
     rays(960,540,60,'#d7aa71',.12*p,250)
     cut('vox',vox(8),960,434-17*e,1260+30*e+49*bop,.019-.05*e)
   }
   c.save();c.globalCompositeOperation='saturation';fill('#888888');done()
   if(skip===2)triptych(panels)
   const red=redInk
   for(let i=0;i<11;i++){
    const r=mod(t*1110+i*316,3120)-630
    band(r,540,skip%2?.81:-.81,3+(i%3)*2,2030,i%3===0?'#fff2d566':'#fff2d51c')
   }
   if(skip===0){
    kana(9,0,393,523,533,red,-.132,-630,0,'Fat',12,I)
    kana(9,1,621,700,259,W,-.137,-480,0,'Fat',7,I)
    if(lt<.21){
      for(let i=0;i<7;i++){const x=140+300*i;band(x,540+(-1)**i*1366*out(lt/.21),-.226,360,1500,i%2?W:red)}
    }
   }else if(skip===1){
    const rock=pendulum(t-16.2382,1.13),peel=u(17.025,17.17)
    point(454+19*rock-287*peel,515+66*rock-18*rebound(t-16.2382)-40*peel,-.099+.331*rock-.25*peel,1,1+.16*rebound(t-16.2382));band(0,0,0,769,249,red);latin('EIGHT',0,0,637,181,W,0,0,I,strike(t-16.2382,.89));done()
    const reply=-.157*pendulum(t-16.47,.89)
    point(429-217*peel,778+119*reply-31*peel,reply-.19*peel)
    c.translate(-429,-778)
    band(429,778,-.09,688,207,D)
    for(let j=2;j<5;j++)kana(9,j,238+191*(j-2),797-19*(j-2),166,W,-.09,0,300,'Fat',6,I)
    done()
   }else if(skip===2){
    kana(10,0,318,525,518,red,-.078,-427,0,'Fat',14,I)
    kana(10,1,580,752,211,W,.033,0,310,'Fat',8,I)
    kana(10,2,1187,410,233,red,.18,0,-365,'Fat',7,I)
   }else{
    const pos=[[172,309],[385,403],[525,593],[1342,329],[1438,516],[1557,721],[1757,568]]
    fill(I,.20)
    pos.forEach(([x,y],i)=>kana(10,i,x,y,i===0?280:i===6?330:179,i<2?W:red,i<2?-.1:.12,0,245,'Fat',7,I))
   }
   for(let i=0;i<4;i++){
    const x=i%2?1870:50,y=i<2?173:907
    line(x-22,y,x+22,y,3,W);line(x,y-22,x,y+22,3,W)
   }
   if(t>18.72)for(let i=0;i<9;i++){
     const k=out((t-18.72-i*.012)/.18)
     band(112+215*i,540+1350*(1-k),-.14,242,1480,i%3===1?'#d7aa71':W)
   }
 }else if(id==='portrait'){
   // The sitter and two little moving portraits in the wallpaper.
   const drift=47*(u(18.94,20.54)-.5),zoom=1.053+.065*p
   bg(15,zoom,drift,0,.011*sin(lt*4))
   point(960+drift,540,.011*sin(lt*4),zoom)
   c.translate(-24,17);c.transform(1,.026,.033,1,0,0)
   field(-299,-348,599,696)
   rect(-306,-356,612,711,'#68c4b6')
   disk(0,-133,306,'#f1a06e')
   ring(0,-133,288,W,3,0,1)
   clock(0,-133,257,-.35*t,W)
   const nod=pendulum(t-20.02,.68),swap=u(20.00,20.095),advance=u(20.397,20.55)
   const sit=(pose:number)=>cut('vox',vox(pose),-6+31*nod,-38-bop*11+29*nod-40*advance,925+34*kick+142*advance,-.053+.07*p+.07*nod)
   if(swap<1)sit(5)
   if(swap>0){tint(swap);sit(9);done()}
   done();done()
   for(const d of [-1,1]){
    point(960+d*793,540+47*sin(lt*2),.09*d)
    if(d<0)guest('Left cameo',-3,-138,0,.72,575.27,598.85,1,55)
    else guest('Right cameo',4,-138,0,.65,582.11,607.82,-1,51)
    disk(0,0,150,G,0);disk(0,0,143,I,0);ring(0,0,134,'#cb8f4e',2)
    c.save();oct(0,0,130);c.clip();cut(d<0?'pink':'red',swing(lt*19,d<0?14:23),0,-38,d<0?485:404);done();done()
   }
   for(let j=0;j<6;j++){
    const right=j<3
    kana(11,j,right?1447:478,294+(j%3)*229,j===0?243:193,j===0?G:W,right?.034:-.034,right?330:-330,0,'Lead',7,'#763923')
   }
   if(lt<.22)for(let i=0;i<9;i++){
    band(112+215*i,540-1350*out((lt+i*.007)/.196),-.14,242,1480,i%3===1?'#d7aa71':W)
   }
 }else if(id==='lies'){
   // Each descending gong strips out one more of the nested frames.
   const g=t<21.577?0:t<22.039?1:2
   const k=hit(t,[20.6538,21.5769,22.0385],.14)
   bg(max(247,min(269,round(t*12))),1.085+.15*k,0,0,.026*sin(beat*PI),'m')
   fill(D,.28)
   for(let i=2-g;i>=0;i--){
    const r=397+162*i+64*k
    if(!i)disk(960,546,r,'#10202b',0,.064*(1-g))
    ring(960,546,r,i?V:G,i?18:6,.064*(1-g));ring(960,546,r+16,W,2,.064*(1-g))
   }
   const punchIn=u(21.436,21.585)
   if(g===0)lead(12,6,960,442,1024+90*k+253*punchIn,-.075*punchIn)
   else cut('lead',mic(),960,g===1?435:453,1010+118*g+110*k+63*(1-u(21.574,21.734)),.04*(1-g)-.075*(1-u(21.574,21.734)))
   const pos=[[308,432,407],[516,718,212],[1335,368,206],[1544,466,277],[1697,682,229],[1397,807,211]]
   pos.forEach(([x,y,size],i)=>kana(12,i,x,y,size,i===0?G:W,i<2?-.105:.093,i<2?-410:410,0,'Lead',13,V))
   scraps(34,3,1.75)
   if(t>22.3){const r=1160*(1-u(22.30,22.54));ring(960,540,r,G,85,.15);ring(960,540,r+120,V,156,.15)}
 }else if(id==='daylight'||id==='parade'){
   // Parallel planes approach the lens at a constant world speed. Change the silhouettes on every other bay.
   const second=id==='parade',enter=second?29.884615:22.5,sec=t-enter,lift=out(sec/.48),a=sec/B
   const run=second?u(31.45,32.12):u(24.07,24.64)
   const tunnel=(dz:number)=>{
     const tilt=(second?-.119:.085)*sin(a*PI*.31)+(1-lift)*.248+(second?.22:.12)*sin(PI*run)
     const cx=960+138*sin(a*.77)*run,cy=509+55*sin(a*.74+1)
     // Truck through the first reveal. A shorter reverse move leads into the revolving octet.
     const arc=second?u(29.10,29.61)-u(29.61,30.02):u(23.41,24.47)-u(24.47,25.64)
     const slide=(second?-60:91)*arc,rise=(second?11:-31)*arc
     point(cx+slide,cy+rise,tilt+(second?-.039:.057)*arc,1+(second?-.072:.028)*arc)
     for(let i=9;i>=0;i--){
       const z=i+.62-mod(dz,1),bay=i+floor(dz)
       if(z<.295) continue
       const r=1114/z,fl=bay%2===0
       const b=mod(bay,8)
       point(-1.86*slide/z,-1.86*rise/z,.086*sin(bay*1.32+sec*2.7),r/468)
       ring(0,0,477,I,85);ring(0,0,477,fl?'#8e1c1f':'#b92a24',78)
       ring(0,0,456,fl?'#e34c22':'#f16a28',28);ring(0,0,441,G,6);ring(0,0,498,'#592321',10)
       for(let j=0;j<8;j++){
        const alpha=j*PI/4
        point(0,0,alpha)
        rect(-175,-462,350,4,'#ff8955')
        for(let k=0;k<3;k++){rect(-138+k*125,-475,26,67,I);rect(-131+k*125,-473,5,62,G)}
        done()
       }
       if(z<5.5)for(const side of [-1,1]){
        const yy=22*sin(beat*PI+side*.35-bay*.17),n=beat*12+bay*3+side*4
        const dance=mod(bay+(side>0?1:0)+(second?2:0),3)
        if(dance===0)cut('blue',swing(n,19),side*371,-89+yy,369,-side*.074,-side)
        else cut(dance===1?'duoB':'duoA',swing(n,14),side*384,-112+yy,368,-side*.084)
        const top=-238+yy
        disk(side*397,top,45,D,0);ring(side*397,top,43,G,2)
        type(kanas[b],side*397,top,53,W)
       }
       if(z<4.2){
         band(0,-431,0,242,64,D)
         type(fl?'八角形':'秒針',0,-431,43,G,'Lead')
       }
       done()
     }
     done()
   }
   bg(second?21:19,1.42+.16*sin(t));fill(second?'#61221b':'#cf5224',.48)
   tint(.38);rays(960,540,71,G,sec*.083,30);done()
   tunnel(8+a*(second?1.31:.925)+.036*sin(beat*2*PI))
   fill('#301722',.085)
   if(!second){
     if(t<24.34615){
       const land=out(sec/.32)
       const R=404+23*bop
       ring(960,540,R+28,D,19);disk(960,540,R,'#e5492f',0)
       clock(960,535,R-.5,sec*.57,G,true)
       const rise=u(24.176,24.357)
       cut('lead',mic(),960+39*sin(a*1.52),453+25*sin(a*PI/2)-73*rise,1155+410*(1-land)+53*bop-246*rise,.036*sin(a*PI/2)-.084*rise)
       kana(12,6,334,513,421,W,-.168,0,486,'Lead',14,V)
       kana(12,7,1586,513,442,W,.163,0,-490,'Lead',14,V)
     }else{
       const fr=take(t,[[24.34615,0],[24.608,8],[24.96,22],[25.145,28],[25.32,23],[25.64,15]])
       // Keep the mic pass in front of the moving wings.
       const pull=1-u(24.345,24.594),push=u(25.436,25.726)
       cut('throw',fr,960+38*sin(beat*PI),326+48*run+39*sin(a)+35*pull+113*push,1117+206*bp+538*pull+813*push,.036*sin(a)-.071*pull+.056*push)
       for(const side of [-1,1])star(960+side*329,313,54+54*snare,G)
     }
   }else if(t<29.884615){
     // Refrain syllables on alternating sides. Hold the release into the tunnel.
     const k=out(lt/.3)
     disk(960,540,506,D,0,.1)
     ring(960,540,488,G,5,.1)
     cut('lead',mic(),960,456,1190+335*(1-k)-87*u(29.13,29.87),-.08+.1*k)
     kana(14,0,224,370,306,W,-.14,-400,0,'Fat',13,V)
     kana(14,1,495,639,299,G,-.14,-400,0,'Fat',13,V)
     kana(14,2,1599,540,437,W,.1,400,0,'Fat',13,V)
     // The octet needs all eight portraits on its first frame. Build one per draw until then.
     for(let i=0;i<min(8,(t-29.3)*20);i++)L.puppet?.(vox(octet[i],29.9))
   }else{
     const flip=u(31.39,31.95)
     const ctr=960+141*sin(a*.77)*run
     if(t<31.7308){
       // Eight images share one downbeat, then play it a sixteenth apart.
       const R=414+68*sin(a*1.48)+148*flip
       for(let i=0;i<8;i++){
        const angle=(i+.5)*PI/4+a*.26+.29*u(31.505,31.765)
        point(ctr,536,angle)
        const v=hit(t-i*B/4,q.lead)
        cut('vox',vox(octet[i]),0,-R-44*v,486+38*v,0)
        done()
       }
       const r=328+11*snare+27*flip+78*u(31.541,31.74)
       disk(ctr,540,r+13,D,0);disk(ctr,540,r,G,0)
       c.save();oct(ctr,540,r-13);c.clip();fill('#ab2f1e');rays(ctr,554,44,V,-t*.29,15)
       cut('lead',mic(),ctr,501,907+79*bop,.085*sin(t*6));done()
       for(const d of [-1,1]){
          const a=PI*(sec/B-.048),r=.402*sin(a)*d
          type('ラ',960+733*d+81*sin(r),538-38*cos(a)*d-17*rebound(mod(sec+(d>0?B:0),2*B)),277+21*bop,W,'Fat',d*.12+r,1,14,V)
       }
     }else{
       const z=t-31.7308,enter=out(z/.19),snap=u(32.61,32.88),land=u(32.88,33.23)
       // Keep the full silhouette clear against the gates on the sustained vowel.
       for(const d of [-1,1]){
          const v=out((z-(d<0?0:.117))/.27)*(1-snap)
          if(v>.01){
            star(960+d*(653-99*v),475+48*d,66*v+31*v*bp,G)
            star(960+d*690,414+48*d,33*v,W)
          }
       }
       disk(960,530,424+24*bp+91*snap,V,0,.06);ring(960,530,411+91*snap,G,9,.06)
       const hat=take(t,[[31.73,70],[31.94,76],[32.25,81],[32.55,87],[32.82,92],[33.07,95],[33.23,99]])
       cut('hat',hat,963+67*land+343*u(33.076,33.372),441-53*snap+52*(1-enter),1085+112*(1-enter)+243*snap,.044*sin(a*PI)-.04*snap)
       if(t>32.69){
          const x=u(32.69,33.24)
          for(let i=0;i<8;i++){
            const b=i*PI/4+1.35*x,r=964-415*x
            stop(960+r*cos(b),540+r*.81*sin(b),139+111*x,b)
          }
       }
     }
   }
   scraps(second?53:38,73,1.84)
   if(sec>=0&&sec<.35){const r=1390*out(sec/.35);ring(960,540,r,V,157,.15);ring(960,540,r+73,G,45,.15)}
 }else if(id==='sun'){
   bg(19,1.21+.07*p);fill('#6a1422',.31)
   const r=462+17*snare
   tint(.78);rays(938,617,48,'#ffb94b',t*.081,0);done()
   disk(960,542,r+19,I);disk(960,542,r,'#e1392e');ring(960,542,r-15,G,4,0,1)
   clock(960,542,r-34,-t*.38,G,true)
   // The pointing hand and tuxedo answer on opposite sides. Keep the centre mouth uncovered.
   for(const d of [-1,1]){
     const dt=t-(d<0?25.637:26.116),z=out(dt/.34)
     if(dt<0)continue
     const n=d<0?swing(dt*21,23):swing(dt*19,14)
     cut(d<0?'red':'pink',n,960+d*(640+555*(1-z)),636-30*hit(t-(d>0?.115:0),q.lead)+15*sin(beat*PI),d<0?708:605,.048*d,d<0?1:-1)
   }
   const arrive=1-u(25.637,25.843)
   cut('lead',mic(),960,486-44*arrive,1140-100*p+58*bop-201*arrive,.063*sin(beat*PI/2)+.08*arrive)
   kana(13,0,259,363,334,W,-.174,-380,0,'Fat',14,'#a42a27')
   kana(13,1,549,385,278,G,-.084,-380,0,'Fat',14,'#a42a27')
   kana(13,2,1526,348,431,W,.087,440,0,'Fat',14,'#a42a27')
   // Two late answers at the edge of the stage. The lyric rail stays clear.
   guest('Right wing',1816,1080-border,0,.68,788.25,809.78,-1,55)
   guest('Left wing',91,1080-border,0,.61,798.1,817.85,1,51)
   if(t>27.29){
     const k=u(27.29,27.965)
     for(let i=0;i<8;i++){
       const b=i*PI/4+.54*k,rr=1121-1085*k
       point(960,540,b)
       band(0,-rr,0,978,276,'#133139');band(0,-rr+122,0,973,9,G)
       type(kanas[i],0,-rr,148,W,'Lead')
       done()
     }
   }
 }else if(id==='street'){
   const i=round(30*(lt<.7229?.0614+lt*.97197:.83106+(lt-.7229)*1.2089))
   const scale=1.03+.108*p+.021*snare+.21*u(28.96,29.11)
   point(960,543,-.018+.036*p,scale);plate('st'+max(3,min(i,43))+'.jpg',-960,-502,1920,1080);done()
   const words=[
   ['WHAT’S',338,300,508,149],['THE',237,480,308,135],['WORD',350,673,579,201],
   ['ON',1431,304,217,160],['THE',1699,304,267,160],['STREET?',1586,554,589,216]] as const
   words.forEach(([txt,x,y,w,h],j)=>{
     const dt=t-q.words[j+4][0];if(dt<-.05)return
     const k=out((dt+.05)/.126)
     point(x+(1-k)*(j<3?-449:449),y-6*rebound(dt),(j<3?-.059:.059)+(j===5?.132:0)*pendulum(dt,.65),1,1+.54*(punch(dt/.4)-1))
     if(j===5){band(0,0,0,w+57,h+57,'#0c704e');c.beginPath();c.rect(-w/2-14,-h/2-14,w+28,h+28);edge(W,5)}
     latin(txt,0,0,w,h,j===2?G:W,0,j===5?0:8,D,strike(dt,j===5?.9:.42))
     done()
   })
 }else if(id==='found'||id==='octagon'){
   const fast=id==='octagon',word=fast?16:10,idx=max(0,last(q.words.map(w=>w[0]),t)-word)
   const j=onFilm(fast?521.637+(t-36.019)*15:472.147+(t-33.2272)*15)
   const row=jackFrame(j),eye=row.x,sy=row.y
   const k=hit(t,q.words.map(w=>w[0]),.084)
   const cam=fast?.92+.087*idx+.06*k+.065*u(36.91,37.04):1+.021*idx+.036*k
   const zoom=fast?1300:1139
   const h=zoom*cam
   const y=(fast?348:398)-17*k+17*sin(beat*PI),x=fast?1319:1374+19*sin(beat*PI/2)-343*(1-u(33.076,33.372))
   const xx=x+(row.sign![0]-eye)*h/400,yy=y+(row.sign![1]-sy)*h/400
   const rr=row.sign![2]*h/400
   if(!fast){
     bg(2,1.35,0,-14,-.044)
     fill('#38231b',.33)
     tint(.66);rays(xx,yy,56,'#f4b131',.09*t);done()
     disk(1328,538,653,'#a72524',0,.172-.1*p)
     clock(1328,538,573,lt*.252,'#f17e37',true)
     ring(xx,yy,rr*(.86+.08*k),W,6,lt*.242)
     ring(xx,yy,rr*(.69+.045*k),G,21,lt*.242)
   }else{
     fill(idx===1?D:V)
     rays(xx,yy,80,idx===1?'#385461':'#a12326',t*.143)
     for(let n=0;n<5;n++){
      const w=mod(lt*2,1)+n
      ring(xx,yy,rr*(.57+.29*w),n%2?W:G,19-w*2.6,lt*.16)
     }
   }
   cut('j',j,x,y,h)
   const board=(txt:string,b:number,X:number,Y:number,w:number,h:number,r:number,col=W,back=I)=>{
    const a=t-b
    if(a<-.046)return
    const gate=out((a+.046)/.145)
    const big=b>=33.95,dir=txt==='TA'||txt==='FOUND'?1:-1
    const tilt=(big?.27:.155)*dir*pendulum(a,big?.95:.65)
    const land=1+(big?.134:.21)*exp(-s(a)*12)*cos(17*s(a))
    point(X-(big?511:740)*(1-gate)+tilt*44,Y-(big?19:14)*rebound(a)+tilt*43,r+tilt,land,land+(big?.092:.04)*rebound(a))
    // One small reaction behind WE, locked to the top edge of its card.
    // The supplied Octagon take at 66.066 s, source frame 1979, cropped to 144 x 80.
    // As the card lands, only the eyes and the top of the nose clear it.
    const peekEnabled=true
    if(peekEnabled&&txt==='WE'&&t>33.44&&t<33.965){
      const lip=-(h+42)/2, lift=u(33.44,33.584)*(1-u(33.823,33.965))
      c.save()
      c.beginPath();c.rect(-w/2-26,lip-85,w+52,85);c.clip()
      point(102,lip+1-44*lift,.038,.78)
      c.translate(-72,-7)
      c.beginPath()
      c.moveTo(10,80);c.lineTo(9,67);c.lineTo(12,59);c.lineTo(10,49)
      c.lineTo(19,42);c.lineTo(19,40);c.lineTo(29,33);c.lineTo(31,30);c.lineTo(41,26)
      c.bezierCurveTo(41,12,59,2,71,14)
      c.lineTo(82,15);c.bezierCurveTo(94,6,108,14,109,29)
      c.lineTo(115,33);c.lineTo(116,36);c.lineTo(120,38)
      c.lineTo(130,55);c.lineTo(130,58);c.lineTo(134,65);c.lineTo(134,80)
      c.closePath();c.clip()
      c.filter='saturate(74%) sepia(10%) brightness(93%)'
      c.drawImage(ims['peek.png'],0,0)
      done();done()
    }
    band(0,0,0,w+52,h+42,back);latin(txt,0,0,w,h,col,0,0,I,strike(a,big?1:.62));done()
   }
   if(!fast&&t<33.95){
     board('WE',33.37,270,272,340,148,-.121)
     board('FOUND',33.53,392,461,615,159,-.057,G)
     board('AN',33.79,349,672,363,161,.052)
   }else if(!fast){
     board('OC',33.95,286,260,359,182,-.083)
     board('TA',34.25,318,510,366,195,.027,G)
     board('GON!',34.59,365,786,520,202,-.056,W)
     if(t>34.54){
       scraps(51,131,1.81)
       for(let i=0;i<8;i++){
        const z=(i+.5)*PI/4+lt*.24,d=(.75+.105*bop)*rr
        if(cos(z)<.17||sin(z)>.08)star(xx+d*cos(z),yy+d*sin(z),27+31*bop)
       }
     }
   }else{
     const n=min(2,idx),a=q.words[16+n][0]
     const txt=['OC','TA','GON'][n]
     const heel=(n===1?.37:-.31)*pendulum(t-a,.79)
     point(345+63*heel-(n===2?42:0),533-50*heel-19*rebound(t-a),-.08+.035*n+heel,1,punch((t-a)/.48)+.045*rebound(t-a))
     latin(txt,0,0,n===2?452:507,n===2?391:506,n===1?G:W,0,16,n===1?V:I,strike(t-a,.86))
     done()
     if(t>36.92){
       const e=u(36.92,37.07)
       ring(lerp(xx,960,e),lerp(yy,540,e),rr*.55+210*e,W,15+72*e)
     }
   }
 }else if(id==='moon'){
   // The final sign contracts onto the actual crescent in the film. The hour
   // marks and the hand make one last turn, leaving the sky clear on the decay.
   const drift=u(37.04,41.37),z=out(lt/.608),night=u(37.272,37.882),last=u(40.65,41.52)
   const zoom=1.021+.021*drift
   bg(26,zoom,-4,8)
   const moonY=548-258*zoom
   const size=lerp(848,104,z),cy=lerp(537,moonY,z)
   if(lt<.91){
     tint(1-night)
     point(960,cy,(-1+z)*.48)
     disk(0,0,size,V,0);ring(0,0,size*.941,W,size*.035)
     c.save();oct(0,0,size*.92);c.clip()
     cut('j',559,0,-size*.198,size*2.97)
     done();done();done()
   }
   const swing=u(37.36,38.552),glow=u(37.31,37.741)*(1-u(38.09,39.07))
   if(glow>0){
      const r=143+56*swing
      tint(.68*glow)
      clock(960,cy,r,-.33+.42*swing,'#ffdc95')
      ring(960,cy,r+7,'#e8bc6b',2.4,swing*.42)
      done()
   }
   // A small constellation follows the reflective flecks from the cable.
   for(let i=0;i<15;i++){
     const x=960+(i%2?1:-1)*(176+rand(129+i)*441),y=174+rand(4*i+215)*212
     const a=sin(lt*2.4+13*i)
     tint((.37+.22*a)*night)
     star(x,y,3+rand(4*i)*7+2*a,i%3?'#e1c892':'#9fdccb')
     done()
   }
   // Two arcs of a clock hand taper to a single point, like the end of a brush stroke.
   const stroke=u(37.54,38.321),tail=1-u(39.03,40.348)
   if(stroke>0){
     const X=(k:number)=>373+1151*k,Y=(k:number)=>676-12*k-18*sin(k*PI)+8*sin(2*k*PI)
     tint(.78)
     for(let i=0;i<90*stroke;i++){
       const k=i/90,m=min(stroke,k+.0126),weight=1.5+4.4*sin(PI*k)**2
       line(X(k),Y(k),X(m),Y(m),weight,'#eeaf64')
       if(i>4&&i<84&&i%3===0)
          line(X(k),Y(k)+4,X(k)-1,Y(k)+(i%15===0?16:9),1.6,'#ffd890')
     }
     done()
     tint(tail);star(X(stroke),Y(stroke),23*tail,W);done()
   }
   // The octagonal vermilion seal reads 八. The ivory cuts have unequal pressure.
   if(t>38.153){
     const a=u(38.153,38.32)
     tint(a);point(1586,568,-.127+.075*(1-a),.95+.27*(1-a))
     oct(0,0,47,.015);paint('#c4382b');ring(0,0,41,'#ffab71',1.9,-.02)
     c.beginPath();c.moveTo(-13,-13);c.lineTo(-4,-8);c.quadraticCurveTo(-10,10,-27,19);c.quadraticCurveTo(-16,6,-13,-13)
     c.moveTo(0,-20);c.lineTo(10,-18);c.quadraticCurveTo(12,4,31,13);c.lineTo(19,20);c.quadraticCurveTo(5,7,4,-15);c.lineTo(-3,-18)
     paint('#ffe5b6')
     done();done()
   }
   if(lt<.15)fill('#ffdca7',.83*(1-out(lt/.15)))
   if(last>0)fill('#08090b',last)
   // MOON_BASE_END
   const title='八角形を噛む'
   // The larger first character opens low. The gold particle sits under the moon.
   for(let j=0;j<title.length;j++){
     const dt=t-(37.457+.099*j)
     if(dt<-.075)continue
     const rise=1-out((dt+.075)/.486)
     tint(u(37.382+.099*j,37.636+.099*j)*(1-last))
     const x=[424,636,855,1032,1196,1410][j],y=[517,496,510,530,496,519][j]
     type(title[j],x-27*rise,y+48*rise-5*rebound(dt)-6*drift,
       [241,237,222,146,226,224][j]*(1+.022*rebound(dt)),j===3?'#ffcb66':'#fff3d7','Brush',
       [-.11,-.053,.038,-.068,-.052,.052][j]+(j%2?1:-1)*.077*rise,1,5,'#142130',strike(dt,.69))
     done()
   }
   // Final credits. Keep the handle in the spelling supplied by the editor.
   const audioCredit='音源　mortdani'
   tint(u(38.26,38.734)*(1-last))
   type(audioCredit,960,756+14*(1-u(38.2,38.852)),51,'#ffe4ac','Lead',0,1,2,'#102330')
   done()
   tint(u(38.42,38.864)*(1-last))
   type('アストラ 6.3 で制作',960,824+12*(1-u(38.36,38.946)),36,'#c5d9cd','Lead',0,1,2,'#102330')
   done()
 }
 /* AE_TRANSITION_BEGIN */
 // Follow the hand of the clock out of the first STOP.
 if(t>11.257&&t<11.554){
    const e=u(11.257,11.554)
    point(960,1009,lerp(1.55,-1.55,e))
    band(0,-631,0,158,1615,I);band(53,-643,0,12,1700,G)
    band(99,-622,0,29,1700,V);band(139,-622,0,5,1700,W)
    for(let i=0;i<10;i++)band(3,-151-i*106,0,61,4,G)
    disk(0,0,151,G);disk(0,0,126,V);done()
 }
 // The dividers of the three-up print become the downstroke on EIGHT.
 if(t>16.087&&t<16.402){
   const e=u(16.087,16.402),th=sin(PI*e)
   for(let i=0;i<3;i++){
     const x=637+i*640+1447*(e-.5)
     band(x,540,-.088,256*th,1240,i===1?redInk:I)
     band(x-104*th,540,-.088,17*th,1240,W)
     band(x+146*th,540,-.088,6*th,1240,redInk)
   }
 }
 // Punch a brass aperture into the gong. The octet spins it back open.
 for(const at of [21.58,31.738]){
   const dt=t-at,second=at>30
   if(dt<-.16||dt>.19)continue
   const k=dt<0?u(at-.16,at):1-u(at,at+.19)
   const x=second?960+45*(1-k):960,y=509
   const r=(second?333:438)*(1-k)+140*k,theta=dt*(second?-4:3)
   ring(x,y,r+39,I,358*k,theta)
   ring(x,y,r+39,second?V:'#ce3922',321*k,theta)
   ring(x,y,r-105*k,G,25*k,theta);ring(x,y,r+184*k,W,9*k,theta)
   for(let i=0;i<8;i++){
     const a=i*PI/4+theta
     band(x+(r+52)*cos(a),y+(r+52)*sin(a),a,135*k,9*k,G)
   }
 }
 // Match the mic toss with two rising stars. Return through the flanks at ハ.
 if(t>24.132&&t<24.567){
   const e=u(24.132,24.567)
   for(const d of [-1,1]){
     const x=960+d*(780-535*sin(e*PI)),y=1136-1219*e
     point(x,y,d*(e-.5)*1.4)
     for(let j=1;j<=3;j++)star(0,j*85,44-j*10,G)
     star(0,0,125,G);star(0,0,79,W);done()
   }
 }
 if(t>25.483&&t<25.836){
   const e=u(25.483,25.836)
   for(const d of [-1,1]){
      const x=960+d*(1030-689*sin(e*PI))
      band(x,532,-d*.25,151,1620,D)
      band(x+59*d,532,-d*.25,18,1620,G)
      band(x-99*d,532,-d*.25,23,1620,V)
   }
 }
 // The last green placard gives way to the first warm tunnel gate.
 if(t>28.966&&t<29.256){
   const e=u(28.966,29.256)
   const r=191+1052*(2*e-1)**2
   ring(960,510,r,'#123238',170,.13-e*.26)
   ring(960,510,r-71,W,11,.13-e*.26)
   ring(960,510,r+102,e<.5?T:G,16,.13-e*.26)
 }
 // Catch the orbiting prop on the way down, then give the real sign back to Jack.
 if(t>33.033&&t<33.386){
   const up=u(33.033,33.211),down=u(33.211,33.386)
   const x=lerp(687,1089,up)-322*down
   const y=lerp(1007,499,up)+141*down
   const size=139+647*up-411*down
   tint(u(33.033,33.122)*(1-u(33.264,33.37)))
   stop(x,y,size,-.85+.93*up-.08*down)
   done()
 }
 /* AE_TRANSITION_END */
 // 2.35:1 lyric rail. Let individual characters pick up the light at their sung onset.
 done()
 const k=phrases.findIndex(a=>t>=a.start-.016&&t<a.end)
 if(k>0&&t<33.223){
   const z=phrases[k],a=t<22.5?45:36,cell=a*1.12
   ;[...z.text].forEach((v,i)=>{
      const d=t-z.chars[i],y=1080-border*.51
      type(v,960+(i-(z.text.length-1)/2)*cell,y-(d>0?4*exp(-d*12):0),a,d<-.014?'#b8b6ac':d<.14?G:'#fff8e7','Song')
   })
 }
 done()
 return {flash:.135*gong+.022*snare,ca:.9+2.5*gong,grain:.04}
}
