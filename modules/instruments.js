// FlowDAW standalone — instruments. Pure, deterministic, zero dependencies.
// Integration: renderNote({preset,midi,velocity,durationSec,sampleRate,seed})
//   -> Float32Array mono. Index owner wraps in AudioBuffer / schedules voices.
// Assumptions: offline render (not RT hot path); latency 0; output peak <=1.
const clamp=(v,a,b,fb=a)=>{v=Number(v);if(v===Infinity)return b;if(v===-Infinity)return a;return Number.isFinite(v)?Math.min(b,Math.max(a,v)):fb};
export const midiToFreq=m=>440*Math.pow(2,(clamp(m,0,127,69)-69)/12);
export const PRESETS=Object.freeze({
  keys:Object.freeze({wave:'triangle',attack:0.005,decay:0.25,sustain:0.45,release:0.18,cutoff:0.55,level:0.8}),
  bass:Object.freeze({wave:'sine',attack:0.004,decay:0.18,sustain:0.65,release:0.08,cutoff:0.35,level:0.95,sub:0.5}),
  pad:Object.freeze({wave:'saw',attack:0.35,decay:0.4,sustain:0.7,release:0.5,cutoff:0.28,level:0.45,detuneCents:7}),
  pluck:Object.freeze({wave:'square',attack:0.002,decay:0.16,sustain:0.08,release:0.06,cutoff:0.6,level:0.6}),
  lead:Object.freeze({wave:'saw',attack:0.008,decay:0.12,sustain:0.75,release:0.12,cutoff:0.75,level:0.55}),
  kick:Object.freeze({wave:'kick',attack:0.001,decay:0.24,sustain:0,release:0.05,cutoff:0.9,level:1}),
  snare:Object.freeze({wave:'noise',attack:0.001,decay:0.14,sustain:0,release:0.04,cutoff:0.8,level:0.8,tone:0.35}),
  hat:Object.freeze({wave:'noise',attack:0.001,decay:0.05,sustain:0,release:0.02,cutoff:0.95,level:0.5,highpass:true}),
});
export function adsrGain(t,dur,p){
  t=clamp(t,0,1e9,0);dur=Math.max(0.001,clamp(dur,0.001,60,0.5));
  const a=Math.max(0.0005,p.attack||0.005),d=Math.max(0.001,p.decay||0.1),
        s=clamp(p.sustain??0.5,0,1,0.5),r=Math.max(0.001,p.release||0.1);
  if(t>=dur)return 0;
  const base=x=>x<a?x/a:x<a+d?1-(1-s)*((x-a)/d):s;
  const relLen=Math.min(r,dur*0.9),relStart=dur-relLen;
  if(t<relStart)return base(t);
  return base(relStart)*Math.max(0,(dur-t)/relLen);
}
function osc(wave,phase){
  const x=phase-Math.floor(phase);
  if(wave==='sine')return Math.sin(2*Math.PI*x);
  if(wave==='triangle')return 2*Math.abs(2*x-1)-1;
  if(wave==='saw')return 2*x-1;
  if(wave==='square')return x<0.5?0.7:-0.7;
  return Math.sin(2*Math.PI*x);
}
export function renderNote(opts={}){
  const preset=Object.prototype.hasOwnProperty.call(PRESETS,opts.preset)?PRESETS[opts.preset]:undefined;
  if(!preset)throw new RangeError(`unknown preset: ${opts.preset}`);
  const sr=Math.round(clamp(opts.sampleRate??48000,8000,192000,48000));
  const dur=clamp(opts.durationSec??0.5,0.001,4,0.5);
  const vel=clamp(opts.velocity??0.8,0,1,0);
  const midi=clamp(opts.midi??60,0,127,60);
  const n=Math.max(1,Math.round(dur*sr));
  const out=new Float32Array(n);
  if(vel===0)return out;
  let seed=(Number.isFinite(opts.seed)?opts.seed:1)>>>0;if(seed===0)seed=0x9e3779b9;
  const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296*2-1};
  const f0=midiToFreq(midi);
  const detune=preset.detuneCents?Math.pow(2,preset.detuneCents/1200):1;
  let phase=0,phase2=0,lp=0,hpPrev=0,hpOut=0;
  const alpha=clamp(preset.cutoff,0.02,0.98);
  for(let i=0;i<n;i++){
    const t=i/sr;let v=0;
    if(preset.wave==='kick'){
      const f=45+110*Math.exp(-t*28);phase+=f/sr;
      v=Math.sin(2*Math.PI*phase)*Math.exp(-t*9);
    }else if(preset.wave==='noise'){
      v=rnd();
      if(preset.tone){phase+=190/sr;v=v*(1-preset.tone)+Math.sin(2*Math.PI*phase)*preset.tone}
      if(preset.highpass){hpOut=0.92*(hpOut+v-hpPrev);hpPrev=v;v=hpOut*1.6}
    }else{
      phase+=f0/sr;v=osc(preset.wave,phase);
      if(detune!==1){phase2+=f0*detune/sr;v=(v+osc(preset.wave,phase2))*0.5}
      if(preset.sub)v=v*0.75+Math.sin(Math.PI*phase)*preset.sub; // sin(2pi*phase/2)
    }
    lp+=alpha*(v-lp);
    let y=(preset.wave==='kick'||preset.wave==='noise')?v:lp;
    y*=adsrGain(t,dur,preset)*vel*preset.level;
    if(Math.abs(y)<1e-30)y=0;
    out[i]=Math.max(-1,Math.min(1,y));
  }
  return out;
}
export const INSTRUMENT_NAMES=Object.freeze(Object.keys(PRESETS));
