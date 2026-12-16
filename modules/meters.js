// FlowDAW standalone — meters. Pure analysis, zero deps, honest labels.
// loudnessProxyDb is ungated RMS-based, NOT BS.1770 LUFS. truePeak is a
// 4x cubic-interpolation ESTIMATE, not a certified true-peak measurement.
export const DB_FLOOR=-120;
export const LABELS=Object.freeze({
  loudnessProxy:'Loudness proxy (ungated RMS, not BS.1770 LUFS)',
  truePeak:'True-peak estimate (4x cubic interpolation, not certified)',
  peak:'Sample peak',rms:'RMS',correlation:'Stereo correlation (-1..1, null=silence)',
});
const clean=x=>Number.isFinite(x)?x:0;
const toDb=v=>v>0?Math.max(DB_FLOOR,20*Math.log10(v)):DB_FLOOR;
export function peakDb(ch){let p=0;for(let i=0;i<(ch?.length||0);i++)p=Math.max(p,Math.abs(clean(ch[i])));return toDb(p)}
export function rmsDb(ch){const n=ch?.length||0;if(!n)return DB_FLOOR;let s=0;for(let i=0;i<n;i++){const v=clean(ch[i]);s+=v*v}return toDb(Math.sqrt(s/n))}
export function correlation(l,r){
  const n=Math.min(l?.length||0,r?.length||0);if(!n)return null;
  let sl=0,sr=0,slr=0;
  for(let i=0;i<n;i++){const a=clean(l[i]),b=clean(r[i]);sl+=a*a;sr+=b*b;slr+=a*b}
  if(sl===0||sr===0)return null;
  return Math.max(-1,Math.min(1,slr/Math.sqrt(sl*sr)));
}
export function truePeakEstimateDb(ch){
  const n=ch?.length||0;let p=0;
  for(let i=0;i<n;i++){
    const y0=clean(ch[Math.max(0,i-1)]),y1=clean(ch[i]),
          y2=clean(ch[Math.min(n-1,i+1)]),y3=clean(ch[Math.min(n-1,i+2)]);
    p=Math.max(p,Math.abs(y1));
    for(let k=1;k<4;k++){const t=k/4;
      // Catmull-Rom cubic
      const v=0.5*((2*y1)+(-y0+y2)*t+(2*y0-5*y1+4*y2-y3)*t*t+(-y0+3*y1-3*y2+y3)*t*t*t);
      p=Math.max(p,Math.abs(v));
    }
  }
  return toDb(p);
}
export function analyzeStereo(l,r){
  const frames=Math.min(l?.length||0,r?.length||0);
  let peak=0,sum=0,dcL=0,dcR=0,sanitized=0;
  for(let i=0;i<frames;i++){
    if(!Number.isFinite(l[i]))sanitized++;
    if(!Number.isFinite(r[i]))sanitized++;
    const a=clean(l[i]),b=clean(r[i]);
    peak=Math.max(peak,Math.abs(a),Math.abs(b));
    sum+=a*a+b*b;dcL+=a;dcR+=b;
  }
  const rms=frames?Math.sqrt(sum/(2*frames)):0;
  const pDb=toDb(peak),rDb=toDb(rms);
  return{
    frames,peakDb:pDb,rmsDb:rDb,
    crestDb:peak>0&&rms>0?pDb-rDb:0,
    correlation:correlation(l?.slice?l.slice(0,frames):l,r?.slice?r.slice(0,frames):r),
    dcOffsetL:frames?dcL/frames:0,dcOffsetR:frames?dcR/frames:0,
    loudnessProxyDb:rms>0?Math.max(DB_FLOOR,10*Math.log10(sum/(2*frames))-0.691):DB_FLOOR,
    truePeakEstimateDb:Math.max(truePeakEstimateDb(l?.slice?l.slice(0,frames):[]),
                                 truePeakEstimateDb(r?.slice?r.slice(0,frames):[])),
    isSilent:peak===0,sanitized,labels:LABELS,
  };
}
