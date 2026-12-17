import assert from 'node:assert';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
let n=0; const ok=(c,m)=>{assert(c,m);n++;console.log('PASS',m)};
const M=require('../flowdaw-subcomp.js');
const sr=48000,N=sr*2;
function sig(fSub=28){const L=new Float64Array(N),R=new Float64Array(N);
 for(let i=0;i<N;i++){const t=i/sr,env=Math.min(1,i/2000,(N-i)/2000);
  const sub=0.75*Math.sin(2*Math.PI*fSub*t),body=0.18*Math.sin(2*Math.PI*220*t)+0.08*Math.sin(2*Math.PI*440*t);
  L[i]=env*(sub+body);R[i]=env*(sub+body*0.9);}return[L,R];}
const [L,R]=sig();
const r=M.process([L,R],sr,{cutoffHz:30,amount:1,ceilingDb:-1});
console.log(JSON.stringify(r.report,null,1));
ok(r.applied,'applied');
ok(r.report.subEnergyDb.after<r.report.subEnergyDb.before-6,'sub <30 removed >=6dB '+r.report.subEnergyDb.before.toFixed(1)+'->'+r.report.subEnergyDb.after.toFixed(1));
ok(r.report.bassEnergyDb.after>r.report.bassEnergyDb.hpOnly+2,'bass 40-120 compensated > hpOnly+2dB '+r.report.bassEnergyDb.hpOnly.toFixed(1)+'->'+r.report.bassEnergyDb.after.toFixed(1));
ok(Math.abs(r.report.loudnessDb.after-r.report.loudnessDb.before)<Math.abs(r.report.loudnessDb.hpOnly-r.report.loudnessDb.before),'loudness closer to before than hpOnly');
ok(r.report.truePeakDb.after<=-0.95,'TP ceiling '+r.report.truePeakDb.after.toFixed(2));
ok(r.report.crestDb.after<r.report.crestDb.before+3,'crest not exploded '+r.report.crestDb.before.toFixed(1)+'->'+r.report.crestDb.after.toFixed(1));
ok(r.report.monoLossDb.after<=r.report.monoLossDb.before+0.5,'mono-safe loss not worse');
ok(r.report.harmonicRms>0.01,'harmonics generated rms '+r.report.harmonicRms.toFixed(3));
ok(r.report.gate.improving===true,'only-improving gate passes');
// no sub content: should not invent bass / revert or tiny
const L2=new Float64Array(N),R2=new Float64Array(N);
for(let i=0;i<N;i++){L2[i]=R2[i]=0.3*Math.sin(2*Math.PI*440*i/sr);}
const r2=M.process([L2,R2],sr,{});
ok(r2.report.harmonicRms<0.005,'no sub -> no invented harmonics '+r2.report.harmonicRms.toFixed(4));
// hostile
const bad=[Float64Array.from([NaN,Infinity,0.5,-0.5]),Float64Array.from([0,0,0,0])];
const rb=M.process(bad,sr,{});
ok(rb.channels[0].every(Number.isFinite),'hostile finite out');
assert.throws(()=>M.process([],sr,{}));n++;console.log('PASS empty throws');
// deterministic
const ra=M.process(sig(),sr,{}),rc=M.process(sig(),sr,{});
ok(ra.channels[0].every((v,i)=>v===rc.channels[0][i]),'deterministic bit-identical');
// amount 0 = hp only-ish, no harmonics
const r0=M.process(sig(),sr,{amount:0});
ok(r0.report.harmonicRms===0,'amount0 no harmonics');
console.log(n+' PASS 0 FAIL');
// --- air compensation (Manager: removing 16kHz air must compensate) ---
function airSig(){const L=new Float64Array(N),R=new Float64Array(N);
 for(let i=0;i<N;i++){const t=i/sr,env=Math.min(1,i/2000,(N-i)/2000);
  const body=0.35*Math.sin(2*Math.PI*1000*t)+0.2*Math.sin(2*Math.PI*4000*t);
  const air=0.25*Math.sin(2*Math.PI*16000*t);
  L[i]=env*(body+air);R[i]=env*(body*0.9+air);}return[L,R];}
const rair=M.processAir(airSig(),sr,{cutoffHz:16000,amount:1,ceilingDb:-1});
console.log('AIR',JSON.stringify(rair.report,null,1));
ok(rair.applied,'air applied');
ok(rair.report.airEnergyDb.after<rair.report.airEnergyDb.before-6,'air >16k removed >=6dB '+rair.report.airEnergyDb.before.toFixed(1)+'->'+rair.report.airEnergyDb.after.toFixed(1));
ok(rair.report.brightnessDb.after>rair.report.brightnessDb.lpOnly+2,'brightness 8-12k compensated > lpOnly+2dB '+rair.report.brightnessDb.lpOnly.toFixed(1)+'->'+rair.report.brightnessDb.after.toFixed(1));
ok(Math.abs(rair.report.loudnessDb.after-rair.report.loudnessDb.before)<Math.abs(rair.report.loudnessDb.lpOnly-rair.report.loudnessDb.before),'air loudness closer than lpOnly');
ok(rair.report.truePeakDb.after<=-0.95,'air TP ceiling '+rair.report.truePeakDb.after.toFixed(2));
ok(rair.report.aliasDb.after<rair.report.brightnessDb.after-20,'alias guard: >19k energy 20dB below brightness band');
ok(rair.report.monoLossDb.after<=rair.report.monoLossDb.before+0.5,'air mono-safe');
ok(rair.report.exciterRms>0.005,'exciter generated '+rair.report.exciterRms.toFixed(3));
ok(rair.report.gate.improving===true,'air only-improving gate');
const rnoair=M.processAir(sig(),sr,{});
ok(rnoair.report.exciterRms<0.01,'no air removed -> little/no exciter invented '+rnoair.report.exciterRms.toFixed(4));
console.log('TOTAL '+n+' PASS 0 FAIL');
