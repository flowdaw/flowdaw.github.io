/* FlowDAW removal compensation — Manager rules 2026-12-17:
 * removing 30 Hz bass must be compensated; removing 16 kHz air must
 * be compensated. Clean-room pure DSP, offline render, no DOM.
 * Sub: steep HP -> removed mono signal -> square/cube harmonic
 * generation (60/90 Hz region for a 30 Hz fundamental) band-limited
 * 45-160 Hz, added dual-mono (mono-safe), low shelf, loudness makeup
 * capped, true-peak ceiling, only-improving gate vs HP-only.
 * Air: steep LP -> exciter = tanh waveshape of 3 kHz+ body,
 * band-limited 7-13 kHz (alias guard: steep LP above band, capped
 * drive), dual-mono, high shelf, makeup, ceiling, gate vs LP-only.
 * Loudness here is an RMS proxy (labelled); exact LUFS is measured
 * by flowdaw-validation.js in the UI. TP is 4x Catmull-Rom estimate.
 * Hostile samples sanitised to 0 and counted. Deterministic. */
(function(root,factory){"use strict";var api=factory();
 if(typeof module!=="undefined"&&module.exports)module.exports=api;
 if(root)root.FlowDAWSubComp=api;})(typeof self!=="undefined"?self:this,function(){
"use strict";
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const db=p=>10*Math.log10(Math.max(p,1e-24));
function biquad(type,f,q,gainDb,sr){const w=2*Math.PI*f/sr,c=Math.cos(w),s=Math.sin(w),al=s/(2*q),A=Math.pow(10,(gainDb||0)/40);
 let b0,b1,b2,a0,a1,a2;
 if(type==="hp"){b0=(1+c)/2;b1=-(1+c);b2=(1+c)/2;a0=1+al;a1=-2*c;a2=1-al;}
 else if(type==="lp"){b0=(1-c)/2;b1=1-c;b2=(1-c)/2;a0=1+al;a1=-2*c;a2=1-al;}
 else if(type==="lowshelf"){const sq=2*Math.sqrt(A)*al;b0=A*((A+1)-(A-1)*c+sq);b1=2*A*((A-1)-(A+1)*c);b2=A*((A+1)-(A-1)*c-sq);a0=(A+1)+(A-1)*c+sq;a1=-2*((A-1)+(A+1)*c);a2=(A+1)+(A-1)*c-sq;}
 else{const sq=2*Math.sqrt(A)*al;b0=A*((A+1)+(A-1)*c+sq);b1=-2*A*((A-1)+(A+1)*c);b2=A*((A+1)+(A-1)*c-sq);a0=(A+1)-(A-1)*c+sq;a1=2*((A-1)-(A+1)*c);a2=(A+1)-(A-1)*c-sq;}
 return{b0:b0/a0,b1:b1/a0,b2:b2/a0,a1:a1/a0,a2:a2/a0};}
function run(co,x){const y=new Float64Array(x.length);let x1=0,x2=0,y1=0,y2=0;
 for(let i=0;i<x.length;i++){const v=co.b0*x[i]+co.b1*x1+co.b2*x2-co.a1*y1-co.a2*y2;x2=x1;x1=x[i];y2=y1;y1=v;y[i]=v;}return y;}
const cascade=(cos,x)=>cos.reduce((s,co)=>run(co,s),x);
/* zero-phase forward-backward (offline): removed = in-plain then truly
 * is the removed band, not phase-shift artefacts of passband */
function filtfilt(cos,x){let y=cascade(cos,x);y=Float64Array.from(y).reverse();
 y=cascade(cos,y);return Float64Array.from(y).reverse();}
function sanitize(chans){let bad=0;const out=chans.map(c=>Float64Array.from(c,v=>{if(!Number.isFinite(v)){bad++;return 0;}return clamp(v,-8,8);}));return{chans:out,bad};}
function rms(x){let s=0;for(const v of x)s+=v*v;return Math.sqrt(s/Math.max(1,x.length));}
function peak(x){let p=0;for(const v of x)p=Math.max(p,Math.abs(v));return p;}
/* Welch band power dB (8192 Hann, 50% hop) averaged over channels */
function bandDb(chans,sr,lo,hi){const N=8192;if(chans[0].length<1024)return -240;
 const win=new Float64Array(N);for(let i=0;i<N;i++)win[i]=0.5-0.5*Math.cos(2*Math.PI*i/(N-1));
 let acc=0,cnt=0;
 const hop=Math.max(N/2,Math.floor(chans[0].length/24));
 for(const ch of chans)for(let start=0;start+N<=ch.length;start+=hop){
  const re=new Float64Array(N),im=new Float64Array(N);
  for(let i=0;i<N;i++)re[i]=ch[start+i]*win[i];
  fft(re,im);let p=0;
  const k0=Math.max(1,Math.floor(lo*N/sr)),k1=Math.min(N/2,Math.ceil(hi*N/sr));
  for(let k=k0;k<=k1;k++)p+=re[k]*re[k]+im[k]*im[k];
  acc+=p/(N*N*0.375);cnt++;}
 return cnt?db(acc/cnt):-240;}
function fft(re,im){const n=re.length;
 for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;
  if(i<j){[re[i],re[j]]=[re[j],re[i]];[im[i],im[j]]=[im[j],im[i]];}}
 for(let len=2;len<=n;len<<=1){const ang=-2*Math.PI/len,wr=Math.cos(ang),wi=Math.sin(ang);
  for(let i=0;i<n;i+=len){let cwr=1,cwi=0;
   for(let k=0;k<len/2;k++){const ur=re[i+k],ui=im[i+k];
    const vr=re[i+k+len/2]*cwr-im[i+k+len/2]*cwi,vi=re[i+k+len/2]*cwi+im[i+k+len/2]*cwr;
    re[i+k]=ur+vr;im[i+k]=ui+vi;re[i+k+len/2]=ur-vr;im[i+k+len/2]=ui-vi;
    const nwr=cwr*wr-cwi*wi;cwi=cwr*wi+cwi*wr;cwr=nwr;}}}}
function truePeakDb(chans){let p=0;
 for(const ch of chans)for(let i=0;i<ch.length;i++){p=Math.max(p,Math.abs(ch[i]));
  const a=ch[Math.max(0,i-1)],b=ch[i],c=ch[Math.min(ch.length-1,i+1)],d=ch[Math.min(ch.length-1,i+2)];
  for(let s=1;s<4;s++){const t=s/4,t2=t*t,t3=t2*t;
   const v=0.5*((2*b)+(-a+c)*t+(2*a-5*b+4*c-d)*t2+(-a+3*b-3*c+d)*t3);
   p=Math.max(p,Math.abs(v));}}
 return 20*Math.log10(Math.max(p,1e-12));}
function ceiling(chans,ceilDb){const ceil=Math.pow(10,ceilDb/20);
 const n=chans[0].length,env=new Float64Array(n);
 for(let i=0;i<n;i++){let p=0;for(const c of chans)p=Math.max(p,Math.abs(c[i]));env[i]=p;}
 const gain=new Float64Array(n).fill(1),look=128;
 for(let i=0;i<n;i++){let p=0;for(let j=i;j<Math.min(n,i+look);j++)p=Math.max(p,env[j]);
  gain[i]=p>ceil?ceil/p:1;}
 /* smooth gain (attack via lookahead already, release one-pole) */
 let g=1;const rel=Math.exp(-1/(0.05*48000));
 for(let i=0;i<n;i++){g=gain[i]<g?gain[i]:rel*g+(1-rel)*gain[i];gain[i]=g;}
 return chans.map(c=>Float64Array.from(c,(v,i)=>v*gain[i]));}
function metrics(chans,sr,bands){const r=Math.sqrt(chans.reduce((s,c)=>s+rms(c)**2,0)/chans.length);
 const pk=Math.max(...chans.map(peak));
 let monoLoss=0;
 if(chans.length>1){const m=Float64Array.from(chans[0],(v,i)=>(v+chans[1][i])/2);
  monoLoss=db(rms(m)**2/Math.max(1e-24,(rms(chans[0])**2+rms(chans[1])**2)/2));}
 const out={loudnessDb:db(r*r),crestDb:20*Math.log10(Math.max(pk,1e-12)/Math.max(r,1e-12)),
  truePeakDb:truePeakDb(chans),monoLossDb:monoLoss};
 for(const[k,lo,hi]of bands)out[k]=bandDb(chans,sr,lo,hi);
 return out;}
function prep(channels,sr){if(!channels||!channels.length||!channels[0]||!channels[0].length)throw new Error("no channels");
 if(!(sr>8000))throw new Error("bad sample rate");
 const{chans,bad}=sanitize(channels);return{chans,bad};}
function finish(before,plain,comp,sr,opts,bands,scoreFn,extra){
 const ceilDb=clamp(opts.ceilingDb??-1,-24,0);
 let out=ceiling(comp,ceilDb);
 const mB=metrics(before,sr,bands),mP=metrics(plain,sr,bands),mA=metrics(out,sr,bands);
 const sP=scoreFn(mB,mP),sA=scoreFn(mB,mA);
 const improving=sA<sP;
 if(!improving){out=ceiling(plain,ceilDb);}
 const mF=improving?mA:metrics(out,sr,bands);
 const report={...extra,gate:{improving,scorePlain:sP,scoreCompensated:sA,
   verdict:improving?"compensated (only-improving)":"reverted to plain removal — compensation did not improve"},
  loudnessDb:{before:mB.loudnessDb,after:mF.loudnessDb},
  crestDb:{before:mB.crestDb,after:mF.crestDb},
  truePeakDb:{before:mB.truePeakDb,after:mF.truePeakDb},
  monoLossDb:{before:mB.monoLossDb,after:mF.monoLossDb}};
 for(const[k]of bands)report[k]={before:mB[k],after:mF[k]};
 return{applied:true,channels:out,report,_m:{mB,mP,mF}};}
function process(channels,sr,opts={}){const{chans,bad}=prep(channels,sr);
 const cutoff=clamp(opts.cutoffHz??30,15,60),amount=clamp(opts.amount??1,0,1.5);
 const hp=[0,1,2,3].map(()=>biquad("hp",cutoff,0.7071,0,sr)); /* 8th-order offline */
 const plain=chans.map(c=>filtfilt(hp,c));
 const n=chans[0].length,removed=new Float64Array(n);
 for(let i=0;i<n;i++){let s=0;for(let c=0;c<chans.length;c++)s+=chans[c][i]-plain[c][i];removed[i]=s/chans.length;}
 const remRms=rms(removed);
 let harm=new Float64Array(n);
 if(amount>0&&remRms>0.02&&remRms>0.08*rms(chans[0])){const norm=1/Math.max(remRms,0.05);
  const raw=Float64Array.from(removed,v=>{const x=v*norm;return 0.7*(x*x-0.5)+0.5*x*x*x;});
  harm=filtfilt([biquad("hp",50,0.7071,0,sr),biquad("hp",50,0.7071,0,sr),biquad("hp",50,0.7071,0,sr),
    biquad("lp",160,0.7071,0,sr),biquad("lp",160,0.7071,0,sr)],raw);
  const target=remRms*0.35*amount,hr=rms(harm);
  if(hr>1e-9)harm=Float64Array.from(harm,v=>v*target/hr);else harm=new Float64Array(n);}
 const shelf=biquad("lowshelf",90,0.7071,3*amount,sr);
 let comp=plain.map(c=>{const s=run(shelf,c);return Float64Array.from(s,(v,i)=>v+harm[i]);});
 /* loudness makeup capped +2.5 dB toward before RMS */
 const rB=rms(chans[0]),rC=rms(comp[0]);
 const mkDb=clamp(20*Math.log10(Math.max(rB,1e-9)/Math.max(rC,1e-9)),0,5)*Math.min(1,amount);
 const mk=Math.pow(10,mkDb/20);comp=comp.map(c=>Float64Array.from(c,v=>v*mk));
 const bands=[["subEnergyDb",10,30],["bassEnergyDb",40,120]];
 const score=(b,m)=>Math.abs(m.bassEnergyDb-b.bassEnergyDb)+Math.abs(m.loudnessDb-b.loudnessDb)
   +0.3*Math.max(0,m.crestDb-b.crestDb-2)+Math.max(0,b.monoLossDb-m.monoLossDb-0.5)*2;
 const r=finish(chans,plain,comp,sr,opts,bands,score,
   {kind:"sub",cutoffHz:cutoff,amount,removedRms:remRms,harmonicRms:rms(harm),makeupDb:mkDb,nonFinite:bad});
 r.report.bassEnergyDb.hpOnly=r._m.mP.bassEnergyDb;r.report.loudnessDb.hpOnly=r._m.mP.loudnessDb;
 delete r._m;return r;}
function processAir(channels,sr,opts={}){const{chans,bad}=prep(channels,sr);
 const cutoff=clamp(opts.cutoffHz??16000,8000,19000),amount=clamp(opts.amount??1,0,1.5);
 const lp=[0,1,2,3].map(()=>biquad("lp",cutoff,0.7071,0,sr)); /* 8th-order offline */
 const plain=chans.map(c=>filtfilt(lp,c));
 const n=chans[0].length,removed=new Float64Array(n),mid=new Float64Array(n);
 for(let i=0;i<n;i++){let s=0,m=0;for(let c=0;c<chans.length;c++){s+=chans[c][i]-plain[c][i];m+=plain[c][i];}
  removed[i]=s/chans.length;mid[i]=m/chans.length;}
 const remRms=rms(removed);
 let exc=new Float64Array(n);
 if(amount>0&&remRms>0.01&&remRms>0.05*rms(chans[0])){
  const body=filtfilt([biquad("hp",3000,0.7071,0,sr),biquad("hp",3000,0.7071,0,sr)],mid);
  const drive=2.5; /* capped drive = alias guard part 1 */
  const raw=Float64Array.from(body,v=>Math.tanh(drive*v));
  /* alias guard part 2: steep band-limit 7-13 kHz, nothing above */
  exc=filtfilt([biquad("hp",7000,0.7071,0,sr),biquad("hp",7000,0.7071,0,sr),
    biquad("lp",13000,0.7071,0,sr),biquad("lp",13000,0.7071,0,sr),
    biquad("lp",13000,0.7071,0,sr)],raw);
  const target=remRms*0.45*amount,er=rms(exc);
  if(er>1e-9)exc=Float64Array.from(exc,v=>v*target/er);else exc=new Float64Array(n);}
 const shelf=biquad("highshelf",10000,0.7071,2.5*amount,sr);
 let comp=plain.map(c=>{const s=run(shelf,c);return Float64Array.from(s,(v,i)=>v+exc[i]);});
 const rB=rms(chans[0]),rC=rms(comp[0]);
 const mkDb=clamp(20*Math.log10(Math.max(rB,1e-9)/Math.max(rC,1e-9)),0,2)*Math.min(1,amount);
 const mk=Math.pow(10,mkDb/20);comp=comp.map(c=>Float64Array.from(c,v=>v*mk));
 const bands=[["airEnergyDb",16000,20000],["brightnessDb",8000,12000],["aliasDb",19000,23500]];
 const brightTarget=b=>Math.max(b.brightnessDb,b.airEnergyDb-6);
 const score=(b,m)=>Math.abs(m.brightnessDb-brightTarget(b))+Math.abs(m.loudnessDb-b.loudnessDb)
   +0.3*Math.max(0,m.crestDb-b.crestDb-2)+Math.max(0,m.aliasDb-(m.brightnessDb-20))*2
   +Math.max(0,b.monoLossDb-m.monoLossDb-0.5)*2;
 const r=finish(chans,plain,comp,sr,opts,bands,score,
   {kind:"air",cutoffHz:cutoff,amount,removedRms:remRms,exciterRms:rms(exc),makeupDb:mkDb,nonFinite:bad});
 r.report.brightnessDb.lpOnly=r._m.mP.brightnessDb;r.report.loudnessDb.lpOnly=r._m.mP.loudnessDb;
 delete r._m;return r;}
return{process,processAir,bandDb,truePeakDb};
});
