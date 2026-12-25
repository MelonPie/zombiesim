import * as W from '../../../shared/worldgen.js';
import { generateWorld } from '../../../shared/survival.js';
import { terrainHeight } from '../../../shared/terrain.js';
import { makeVoxContext, columnInfo, V, vkey } from '../../../shared/voxel.js';
const cl=(v)=>v<-.5?-.5:v>.5?.5:v;
export const GONE=-.25;
export function field(ctx){
  const H=new Map(); const h=(gx,gz)=>{const k=gx*131071+gz;let v=H.get(k);if(v===undefined)H.set(k,v=terrainHeight((gx+.5)*V,(gz+.5)*V,ctx.seed,ctx.terrain)+.25);return v;};
  const val=(gx,gy,gz)=>{const d=cl(h(gx,gz)-(gy+.5)*V);if(d<0)return d;const k=vkey(gx,gy,gz);if(ctx.destroyed.has(k))return GONE;const f=ctx.hp?.get(k);return f===undefined?d:GONE+(d-GONE)*f;};
  const S=(x,z)=>{const u=x/V-.5,w=z/V-.5,i=Math.floor(u),j=Math.floor(w),a=u-i,b=w-j;return (h(i,j)*(1-a)+h(i+1,j)*a)*(1-b)+(h(i,j+1)*(1-a)+h(i+1,j+1)*a)*b;};
  const at=(x,y,z)=>{const u=x/V-.5,w=z/V-.5,t=y/V-.5,i=Math.floor(u),j=Math.floor(w),k=Math.floor(t),a=u-i,b=w-j,c=t-k;
    const L=(k)=>(val(i,k,j)*(1-a)+val(i+1,k,j)*a)*(1-b)+(val(i,k,j+1)*(1-a)+val(i+1,k,j+1)*a)*b;return L(k)*(1-c)+L(k+1)*c;};
  const top=(x,z,maxY)=>{ // highest crossing <= maxY
    let y=maxY,f=at(x,y,z);if(f>0)return y;let k=Math.ceil(y/V-.5)-1;
    for(;k>-26;k--){const yy=(k+.5)*V,g=at(x,yy,z);if(g>=0)return yy+(y-yy)*(g/(g-f));y=yy;f=g;}return -12;};
  return {h,val,S,at,top};
}
const mk=(t)=>{const ctx=makeVoxContext({buildings:[],seed:1,destroyed:new Set(),terrain:t});ctx.hp=new Map();return ctx;};
const P=(slope)=>({basins:undefined,hill:{x:0,z:0,r:60/slope*1.5,h:60,flat:0},sea:false});
function blow(ctx,F,o,d,dmg=34/60){let hit=null;for(let t=0;t<=4;t+=.02){const p=o.map((v,i)=>v+d[i]*t);if(F.at(...p)>=0){hit=p;break;}}if(!hit)return 'miss';
  let best=null,bd=9;const q=hit;const g=q.map(v=>Math.floor(v/V-.5));for(let a=0;a<2;a++)for(let b=0;b<2;b++)for(let c=0;c<2;c++){const i=g[0]+a,j=g[1]+b,k=g[2]+c;if(Math.floor((F.h(i,k)-.25)/V)<j||ctx.destroyed.has(vkey(i,j,k)))continue;const e=((i+.5)*V-q[0])**2+((j+.5)*V-q[1])**2+((k+.5)*V-q[2])**2;if(e<bd){bd=e;best=[i,j,k];}}
  if(!best)return 'none';const k=vkey(...best),h=(ctx.hp.get(k)??1)-dmg;if(h<=1e-9){ctx.hp.delete(k);ctx.destroyed.add(k);}else ctx.hp.set(k,h);return k;}
// level, straight down
{const ctx=mk({hill:{x:0,z:0,r:300,h:3.25,flat:250},sea:false}),F=field(ctx);const out=[F.top(.25,.25,9)];for(let i=0;i<6;i++){blow(ctx,F,[.25,5.2,.25],[0,-1,0]);out.push(+F.top(.25,.25,9).toFixed(3));}console.log('level, down, 34:',out.join(' '));}
{const ctx=mk({hill:{x:0,z:0,r:300,h:3.25,flat:250},sea:false}),F=field(ctx);for(const f of [1,.75,.5,.25,.01]){ctx.hp.set('0,6,0',f);console.log(' health',f,'top',F.top(.25,.25,9).toFixed(3),'edge of cell',F.top(.01,.25,9).toFixed(3));}ctx.hp.clear();}
// random digging on slopes
let miss=0,none=0,n=0;const kinds={};for(const h of [3.25,8,20,30]){const ctx=mk({hill:{x:0,z:0,r:40,h,flat:h<4?30:0},sea:false}),F=field(ctx);let s=7;const r=()=>(s=(s*16807)%2147483647)/2147483647;
 for(let i=0;i<4000;i++){const x=10+r()*4,z=10+r()*4,y=F.top(x,z,60)+1.6,a=r()*6.28,e=-1.5+r()*1.7,d=[Math.cos(a)*Math.cos(e),Math.sin(e),Math.sin(a)*Math.cos(e)];const k=blow(ctx,F,[x,y,z],d);n++;if(k==='miss')miss++;if(k==='none')none++;}}
console.log('random blows',n,'hit nothing in reach',miss,'no block at the hit',none);
// tunnel 2x2, long
{const ctx=mk({hill:{x:0,z:0,r:300,h:3.25,flat:250},sea:false}),F=field(ctx);for(let x=0;x<20;x++)for(const y of [0,1])for(const z of [0,1])ctx.destroyed.add(vkey(x,y,z));
 const f=F.top(5,.5,.5);let c=.5;while(F.at(5,c,.5)<0)c+=.005;let w=.5;while(F.at(5,.5,w)<0)w+=.005;let c3=.5;while(F.at(5,c3,.25)<0)c3+=.005;console.log('tunnel 2x2 (1 m): floor',f.toFixed(3),'ceiling',c.toFixed(3),'ceiling .25 off the middle',c3.toFixed(3),'half width',(w-.5).toFixed(3));
 ctx.destroyed.clear();for(let x=0;x<20;x++)for(const y of [0,1])ctx.destroyed.add(vkey(x,y,0));const f1=F.top(5,.25,.5);let d=.5;while(F.at(5,d,.25)<0)d+=.005;let q=.25;while(F.at(5,.5,q)<0)q+=.005;console.log('tunnel 1 wide: floor',f1.toFixed(3),'ceiling',d.toFixed(3),'half width',(q-.25).toFixed(3));
 ctx.destroyed.clear();ctx.destroyed.add('0,6,0');console.log('one block out of the level: middle',F.top(.25,.25,9).toFixed(3),'(ground 3.5)');}
