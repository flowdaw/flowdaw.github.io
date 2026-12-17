/* FlowDAW Sidechain Dynamic EQ — clean-room, product-native.
 * Feature facts only (dynamic EQ band ducked by a sidechain key):
 * 4 peaking bands whose gain is driven negative by the level of a
 * band-filtered key signal. Key per band: internal (input mono mix),
 * external (separate key channels), demo (generated kick pulses),
 * or off. No third-party code, equations are textbook RBJ biquads.
 *
 * DSP per band:
 *   key -> RBJ bandpass (constant 0 dB peak gain, band freq/Q)
 *       -> peak envelope follower (attack/release one-pole)
 *       -> levelDb = 20*log10(env)
 *       -> GR = -(1 - 1/ratio) * max(0, levelDb - thresholdDb),
 *          capped in magnitude by rangeDb (max cut)
 *       -> RBJ peaking biquad on the audio with gain = GR dB,
 *          coefficients updated per sample (gain 0 = exact identity)
 * Bands run in series on the audio; every band's key is taken from
 * the ORIGINAL input (internal) / key signal, never from the
 * progressively ducked audio, so bands cannot feed back into keys.
 * External key absent/short: that band gets GR 0 (identity), flagged
 * keyMissing — never invented ducking. Key longer than audio is
 * truncated; shorter is silence after its end.
 * Hostile (non-finite) samples in audio or in a used key fail
 * closed: applied=false, finite sanitised copy returned, UI must
 * not replace its output. Deterministic, offline render, latency 0.
 * Lookahead (opts.lookaheadMs 0..50): offline non-causal GR advance —
 * the GR envelope is shifted earlier by that many samples so ducking
 * is already in place before a key transient; the audio itself is
 * NOT delayed, so latency stays 0 and alignment is preserved (the
 * final lookahead-length of GR holds its last value). External key
 * offset (opts.externalKeyOffsetMs -2000..+2000): positive delays
 * the external key later, negative advances it (skips its head);
 * internal/demo keys are never offset. */
(function(root,factory){"use strict";var api=factory();
 if(typeof module!=="undefined"&&module.exports)module.exports=api;
 if(root)root.FlowDAWSidechainEq=api;})(typeof self!=="undefined"?self:this,function(){
"use strict";
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const num=(v,d)=>Number.isFinite(Number(v))?Number(v):d;
const SOURCES=["internal","external","demo","off"];
const DEFAULT_BANDS=[
 {freq:80,  q:1.0,thresholdDb:-24,ratio:4,attackMs:5, releaseMs:150,rangeDb:12,source:"demo"},
 {freq:250, q:1.0,thresholdDb:-24,ratio:3,attackMs:10,releaseMs:200,rangeDb:9, source:"off"},
 {freq:1000,q:1.4,thresholdDb:-24,ratio:3,attackMs:5, releaseMs:150,rangeDb:9, source:"off"},
 {freq:4000,q:1.4,thresholdDb:-24,ratio:2,attackMs:2, releaseMs:100,rangeDb:6, source:"off"}];

function normalizeBand(b,sr,globalSource){
 b=(b&&typeof b==="object")?b:{};
 let source=SOURCES.includes(b.source)?b.source:"off";
 if(SOURCES.includes(globalSource))source=globalSource;
 return{
  freq:clamp(num(b.freq,1000),20,Math.min(18000,sr*0.45)),
  q:clamp(num(b.q,1),0.3,12),
  thresholdDb:clamp(num(b.thresholdDb,-24),-60,0),
  ratio:clamp(num(b.ratio,3),1,20),
  attackMs:clamp(num(b.attackMs,5),0.1,500),
  releaseMs:clamp(num(b.releaseMs,150),5,2000),
  /* rangeDb accepted signed or unsigned; stored as max-cut magnitude */
  rangeDb:clamp(Math.abs(num(b.rangeDb,12)),0,24),
  source};}

/* Generated kick pulses: pitch-swept sine 160->45 Hz, exp amp decay,
 * small 2 kHz click transient, one hit every intervalSec. */
function demoKey(sr,seconds,opts){
 opts=opts||{};
 if(!Number.isFinite(sr)||sr<4000)throw new Error("demoKey: bad sample rate");
 const n=Math.max(0,Math.round(clamp(num(seconds,2),0,1200)*sr));
 const interval=clamp(num(opts.intervalSec,0.5),0.1,4);
 const amp=clamp(num(opts.amp,0.95),0,1);
 const out=new Float64Array(n),hitLen=Math.round(0.35*sr),step=Math.round(interval*sr);
 for(let start=0;start<n;start+=step){
  let phase=0;
  const end=Math.min(n,start+hitLen);
  for(let i=start;i<end;i++){
   const t=(i-start)/sr;
   const f=45+115*Math.exp(-t/0.03);
   phase+=2*Math.PI*f/sr;
   out[i]+=amp*Math.exp(-t/0.12)*Math.sin(phase)
          +0.15*amp*Math.exp(-t/0.003)*Math.sin(2*Math.PI*2000*t);
  }}
 for(let i=0;i<n;i++)out[i]=clamp(out[i],-1,1);
 return out;}

/* Linear resample (key-rate alignment only; labelled in UI). */
function resampleLinear(x,fromSr,toSr){
 if(!Number.isFinite(fromSr)||!Number.isFinite(toSr)||fromSr<=0||toSr<=0)
  throw new Error("resampleLinear: bad sample rate");
 const src=Float64Array.from(x||[]);
 if(fromSr===toSr)return src;
 const n=Math.max(0,Math.round(src.length*toSr/fromSr));
 const out=new Float64Array(n),ratio=fromSr/toSr;
 for(let i=0;i<n;i++){const p=i*ratio,j=Math.floor(p),fr=p-j;
  const a=src[Math.min(j,src.length-1)]||0,b=src[Math.min(j+1,src.length-1)]||0;
  out[i]=a+(b-a)*fr;}
 return out;}

function countBad(chans){let bad=0;
 for(const c of chans)for(let i=0;i<c.length;i++)if(!Number.isFinite(c[i]))bad++;
 return bad;}
function sanitize(chans){return chans.map(c=>Float64Array.from(c,
 v=>Number.isFinite(v)?clamp(v,-8,8):0));}
function peakOf(chans){let p=0;
 for(const c of chans)for(let i=0;i<c.length;i++)p=Math.max(p,Math.abs(c[i]));
 return p;}

/* Mono mix of key channels, zero-padded / truncated to n.
 * offsetSamples>0 delays the key later (silence first);
 * offsetSamples<0 advances it (head skipped). */
function keyMono(keyChans,n,offsetSamples){
 const out=new Float64Array(n);
 if(!keyChans||!keyChans.length)return out;
 const off=Math.round(num(offsetSamples,0));
 const chans=Array.isArray(keyChans[0])||ArrayBuffer.isView(keyChans[0])
   ?keyChans:[keyChans];
 for(const c of chans){
  for(let i=0;i<n;i++){const j=i-off;
   if(j>=0&&j<c.length)out[i]+=c[j]/chans.length;}}
 return out;}

/* GR envelope (dB, <=0) for one band from a mono key of length n. */
function grEnvelope(band,key,sr){
 const n=key.length,gr=new Float64Array(n);
 const w=2*Math.PI*band.freq/sr,cw=Math.cos(w),alpha=Math.sin(w)/(2*band.q);
 /* RBJ bandpass, constant 0 dB peak gain */
 const b0=alpha/(1+alpha),b2=-alpha/(1+alpha),
       a1=-2*cw/(1+alpha),a2=(1-alpha)/(1+alpha);
 const atk=Math.exp(-1/((band.attackMs/1000)*sr));
 const rel=Math.exp(-1/((band.releaseMs/1000)*sr));
 const slope=1-1/band.ratio;
 let x1=0,x2=0,y1=0,y2=0,env=0,maxLevelDb=-240;
 for(let i=0;i<n;i++){
  const x=key[i];
  const y=b0*x+b2*x2-a1*y1-a2*y2;
  x2=x1;x1=x;y2=y1;y1=y;
  const a=Math.abs(y),coef=a>env?atk:rel;
  env=a+(env-a)*coef;
  if(env<1e-18)env=0; /* flush subnormal/denormal tail */
  const levelDb=20*Math.log10(Math.max(env,1e-12));
  if(levelDb>maxLevelDb)maxLevelDb=levelDb;
  let g=-slope*Math.max(0,levelDb-band.thresholdDb);
  if(g<-band.rangeDb)g=-band.rangeDb;
  gr[i]=g;}
 return{gr,maxLevelDb};}

/* Apply one band's time-varying peaking gain to one channel. */
function applyBand(x,band,gr,sr){
 const n=x.length,out=new Float64Array(n);
 const w=2*Math.PI*band.freq/sr,cw=Math.cos(w),alpha=Math.sin(w)/(2*band.q);
 let x1=0,x2=0,y1=0,y2=0,lastGr=null,b0=1,b1=0,b2=0,a1=0,a2=0;
 for(let i=0;i<n;i++){
  const g=gr[i];
  if(g!==lastGr){lastGr=g;
   const A=Math.pow(10,g/40);
   const nb0=1+alpha*A,nb1=-2*cw,nb2=1-alpha*A,na0=1+alpha/A,na1=-2*cw,na2=1-alpha/A;
   b0=nb0/na0;b1=nb1/na0;b2=nb2/na0;a1=na1/na0;a2=na2/na0;}
  const v=b0*x[i]+b1*x1+b2*x2-a1*y1-a2*y2;
  x2=x1;x1=x[i];y2=y1;y1=v;out[i]=v;}
 return out;}

function downsampleMax(gr,points){
 const n=gr.length,out=new Float64Array(Math.min(points,Math.max(1,n)));
 if(!n)return out;
 for(let p=0;p<out.length;p++){
  const s=Math.floor(p*n/out.length),e=Math.max(s+1,Math.floor((p+1)*n/out.length));
  let m=0;for(let i=s;i<e&&i<n;i++)if(gr[i]<m)m=gr[i];
  out[p]=m;}
 return out;}

function process(channels,sr,opts){
 opts=opts||{};
 if(!Array.isArray(channels)||!channels.length)
  throw new Error("sidechain-eq: no channels");
 if(!Number.isFinite(sr)||sr<4000)
  throw new Error("sidechain-eq: bad sample rate");
 const n=channels[0].length;
 for(const c of channels)
  if(!c||c.length!==n)throw new Error("sidechain-eq: ragged channels");
 const bandsIn=Array.isArray(opts.bands)&&opts.bands.length
   ?opts.bands.slice(0,8):DEFAULT_BANDS;
 const bands=bandsIn.map(b=>normalizeBand(b,sr,opts.globalSource));
 const lookaheadMs=clamp(num(opts.lookaheadMs,0),0,50);
 const lookaheadSamples=Math.round(lookaheadMs/1000*sr);
 const externalKeyOffsetMs=clamp(num(opts.externalKeyOffsetMs,0),-2000,2000);
 const externalKeyOffsetSamples=Math.round(externalKeyOffsetMs/1000*sr);
 const badAudio=countBad(channels);
 const clean=sanitize(channels);
 const report={applied:false,reason:"",latencySamples:0,
  lookaheadMs,lookaheadSamples,externalKeyOffsetMs,externalKeyOffsetSamples,
  peakIn:peakOf(clean),peakOut:peakOf(clean),
  nonFiniteAudio:badAudio,nonFiniteKey:0,bands:[]};
 if(badAudio>0){report.reason="non-finite audio samples ("+badAudio+") — fail-closed, output unchanged";
  return{applied:false,channels:clean,report};}
 /* Resolve keys once per source kind. */
 const needExternal=bands.some(b=>b.source==="external");
 let extMono=null,extBad=0;
 if(needExternal&&opts.externalKey&&opts.externalKey.length){
  const chans=Array.isArray(opts.externalKey[0])||ArrayBuffer.isView(opts.externalKey[0])
    ?opts.externalKey:[opts.externalKey];
  extBad=countBad(chans);
  if(!extBad)extMono=keyMono(sanitize(chans),n,externalKeyOffsetSamples);}
 report.nonFiniteKey=extBad;
 if(extBad>0){report.reason="non-finite external key samples ("+extBad+") — fail-closed, output unchanged";
  return{applied:false,channels:clean,report};}
 let demoMono=null;
 if(bands.some(b=>b.source==="demo"))
  demoMono=opts.demoKey&&opts.demoKey.length
    ?keyMono([opts.demoKey],n):demoKey(sr,n/sr,opts.demoOpts);
 const internalMono=keyMono(clean,n);
 let out=clean.map(c=>Float64Array.from(c));
 bands.forEach((band,bi)=>{
  let key=null,keyMissing=false;
  if(band.source==="internal")key=internalMono;
  else if(band.source==="demo")key=demoMono;
  else if(band.source==="external"){key=extMono;keyMissing=!extMono;}
  let gr,maxLevelDb=-240;
  if(!key){gr=new Float64Array(n);} /* off / missing external: exact 0 GR */
  else{const r=grEnvelope(band,key,sr);gr=r.gr;maxLevelDb=r.maxLevelDb;
   if(lookaheadSamples>0&&n>0){const adv=new Float64Array(n);
    for(let i=0;i<n;i++)adv[i]=gr[Math.min(n-1,i+lookaheadSamples)];
    gr=adv;}}
  let grMax=0,grSum=0;
  for(let i=0;i<n;i++){if(gr[i]<grMax)grMax=gr[i];grSum+=gr[i];}
  if(grMax<0)out=out.map(c=>applyBand(c,band,gr,sr));
  /* grMax==0: skip filter entirely, bit-identical identity */
  report.bands.push({...band,index:bi,keyMissing,
   keyLevelMaxDb:maxLevelDb,grMaxDb:grMax,
   grMeanDb:n?grSum/n:0,grCurve:downsampleMax(gr,512)});});
 report.applied=true;
 report.reason=report.bands.some(b=>b.keyMissing)
   ?"applied; external key missing on band(s) "+
     report.bands.filter(b=>b.keyMissing).map(b=>b.index+1).join(",")+
     " — those bands 0 GR (identity)"
   :"applied";
 report.peakOut=peakOf(out);
 return{applied:true,channels:out,report};}

return{process,demoKey,resampleLinear,normalizeBand,DEFAULT_BANDS,SOURCES};
});
