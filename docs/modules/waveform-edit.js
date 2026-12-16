// FlowDAW standalone — waveform edit logic. Pure, non-mutating, zero deps.
// All functions return new Float32Array; inputs never modified (leak rule).
const clamp=(v,a,b,fb=a)=>{v=Number(v);if(v===Infinity)return b;if(v===-Infinity)return a;return Number.isFinite(v)?Math.min(b,Math.max(a,v)):fb};
const clean=x=>Number.isFinite(x)?x:0;
export function computePeaks(channel,buckets=256){
  const len=channel?.length||0;if(!len)return[];
  const b=Math.max(1,Math.min(len,Math.round(clamp(buckets,1,100000,256))));
  const out=[];
  for(let i=0;i<b;i++){
    const s=Math.floor(i*len/b),e=Math.max(s+1,Math.floor((i+1)*len/b));
    let mn=Infinity,mx=-Infinity,sum=0;
    for(let j=s;j<e;j++){const v=clean(channel[j]);if(v<mn)mn=v;if(v>mx)mx=v;sum+=v*v}
    out.push({min:mn,max:mx,rms:Math.sqrt(sum/(e-s)),start:s,end:e});
  }
  return out;
}
export function trim(channel,start=0,end=channel?.length||0){
  const len=channel?.length||0;
  const s=Math.round(clamp(start,0,len)),e=Math.round(clamp(end,s,len));
  const out=new Float32Array(e-s);
  for(let i=s;i<e;i++)out[i-s]=clean(channel[i]);
  return out;
}
export function applyFades(channel,{fadeIn=0,fadeOut=0,curve='cosine'}={}){
  const len=channel?.length||0,out=new Float32Array(len);
  const fi=Math.round(clamp(fadeIn,0,len)),fo=Math.round(clamp(fadeOut,0,len));
  const shape=x=>curve==='linear'?x:0.5-0.5*Math.cos(Math.PI*clamp(x,0,1));
  for(let i=0;i<len;i++){
    let g=1;
    if(fi>0&&i<fi)g*=shape(fi===1?0:i/(fi-1||1))*(i===0?0:1);
    if(fi>0&&i===0)g=0;
    if(fo>0&&i>=len-fo){const k=i-(len-fo);g*=shape(fo===1?0:1-k/(fo-1||1));if(i===len-1)g=0}
    out[i]=clean(channel[i])*g;
  }
  return out;
}
export function splitAt(channel,index){
  const len=channel?.length||0,i=Math.round(clamp(index,0,len));
  return[trim(channel,0,i),trim(channel,i,len)];
}
export function normalize(channel,targetPeak=0.89){
  const len=channel?.length||0,out=new Float32Array(len);
  let peak=0;for(let i=0;i<len;i++)peak=Math.max(peak,Math.abs(clean(channel[i])));
  const target=clamp(targetPeak,0.001,1,0.89);
  const g=peak>0?target/peak:1;
  for(let i=0;i<len;i++)out[i]=clean(channel[i])*g;
  return out;
}
export function reverse(channel){
  const len=channel?.length||0,out=new Float32Array(len);
  for(let i=0;i<len;i++)out[i]=clean(channel[len-1-i]);
  return out;
}
export function gain(channel,factor=1){
  const len=channel?.length||0,out=new Float32Array(len);
  const g=clamp(factor,-16,16,1);
  for(let i=0;i<len;i++)out[i]=clean(channel[i])*g;
  return out;
}
export function zeroCrossingNear(channel,index,radius=1024){
  const len=channel?.length||0;if(!len)return 0;
  const c=Math.round(clamp(index,0,len-1,0)),r=Math.round(clamp(radius,0,len));
  let best=c,bestDist=Infinity;
  for(let i=Math.max(1,c-r);i<=Math.min(len-1,c+r);i++){
    const a=clean(channel[i-1]),b=clean(channel[i]);
    if((a<=0&&b>0)||(a>=0&&b<0)){const d=Math.abs(i-c);if(d<bestDist){bestDist=d;best=i}}
  }
  return best;
}
