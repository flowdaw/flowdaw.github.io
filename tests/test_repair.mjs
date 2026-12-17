import { createRequire } from "module";
const R = createRequire(import.meta.url)("../flowdaw-repair.js");
let pass = 0, fail = 0;
const ok = (n, c, extra="") => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + n + (extra ? " " + extra : "")); };
const sr = 48000, dur = 1.0, len = sr * dur;
let seed = 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x40000000 - 1; };
const sine = (f, a, n=len) => { const x=new Float64Array(n); for(let i=0;i<n;i++) x[i]=a*Math.sin(2*Math.PI*f*i/sr); return x; };
const conf = (a,t)=>a.issues.find(i=>i.type===t).confidence;

// clean signal: low false positives
const cleanSig = sine(440, 0.4);
const ac = R.analyze(cleanSig, sr);
ok("clean: all confidences <0.35", ac.issues.every(i=>i.confidence<0.35), JSON.stringify(ac.issues.map(i=>i.type+":"+i.confidence.toFixed(2))));
const rc = R.repair(cleanSig, sr, "medium");
ok("clean: repair not applied (gate/threshold)", rc.applied===false);
ok("clean: output identical", rc.samples.every((v,i)=>v===cleanSig[i]));

// clip injected
const clipped = sine(220, 1.6).map(v=>Math.max(-1,Math.min(1,v)));
const acl = R.analyze(clipped, sr);
ok("clip detected", conf(acl,"clip")>0.6, conf(acl,"clip").toFixed(2));
const rcl = R.repair(clipped, sr, "medium");
ok("clip repair applied+improved", rcl.applied && rcl.after.score<rcl.before.score, rcl.reason);
ok("clip count reduced", rcl.after.issues.find(i=>i.type==="clip").detail.clipSamples < acl.issues.find(i=>i.type==="clip").detail.clipSamples);

// click injected
const clicky = sine(440,0.3); clicky[10000]+=0.9; clicky[25000]-=0.85; clicky[40000]+=0.9;
const ack = R.analyze(clicky, sr);
ok("click detected", conf(ack,"click")>0.5, conf(ack,"click").toFixed(2)+" events="+ack.issues.find(i=>i.type==="click").detail.events);
const dck = R.declick(clicky, sr, "aggressive");
ok("declick reduces peak derivative", Math.max(...Array.from({length:200},(_,k)=>Math.abs(dck.samples[9900+k]-dck.samples[9899+k]))) < 0.3);

// hum injected 50Hz
const humSig = sine(440,0.3); const h50=sine(50,0.12), h100=sine(100,0.05);
for(let i=0;i<len;i++) humSig[i]+=h50[i]+h100[i];
const ah = R.analyze(humSig, sr);
ok("hum detected 50Hz", conf(ah,"hum")>0.4 && ah.issues.find(i=>i.type==="hum").detail.humHz===50, conf(ah,"hum").toFixed(2));
const dhL=R.dehum(humSig,sr,"light",50), dhA=R.dehum(humSig,sr,"aggressive",50);
const humAmp=x=>R._goertzel(x,sr,50);
ok("dehum reduces 50Hz", humAmp(dhA)<humAmp(humSig)*0.35, humAmp(humSig).toFixed(3)+"->"+humAmp(dhA).toFixed(3));
ok("dehum monotonic light>=aggressive residual", humAmp(dhL)>=humAmp(dhA)-1e-9);
ok("dehum preserves 440Hz", Math.abs(R._goertzel(dhA,sr,440)-0.3)<0.03, R._goertzel(dhA,sr,440).toFixed(3));

// noise injected
seed=999; const noisy=sine(440,0.35); for(let i=0;i<len;i++) noisy[i]+=0.06*rnd();
const an=R.analyze(noisy,sr);
ok("noise detected", conf(an,"noise")>0.35, conf(an,"noise").toFixed(2));
const dn=R.denoise(noisy,sr,"aggressive");
// residual vs clean tone in HF band proxy: total rms closer to clean
const hfE=x=>R._bandRatio(x,sr,6000,18000)*R._rms(x)**2;
ok("denoise reduces HF noise energy, tone preserved", hfE(dn)<hfE(noisy)*0.6 && Math.abs(R._goertzel(dn,sr,440)-0.35)<0.04,
  "hfE "+hfE(noisy).toExponential(2)+"->"+hfE(dn).toExponential(2)+" tone="+R._goertzel(dn,sr,440).toFixed(3));

// reverb: burst + decaying tail (multiple delayed copies)
const dry=new Float64Array(len); for(let i=0;i<sr*0.08;i++) dry[i]=0.6*Math.sin(2*Math.PI*300*i/sr)*Math.exp(-i/(sr*0.03));
const wet=Float64Array.from(dry);
for(const [d,g] of [[0.09,0.55],[0.17,0.42],[0.26,0.32],[0.36,0.24],[0.47,0.17],[0.59,0.12]])
  for(let i=0;i<len;i++){ const j=i+Math.round(d*sr); if(j<len) wet[j]+=dry[i]*g; }
const ar=R.analyze(wet,sr);
ok("reverb detected", conf(ar,"reverb")>0.35, conf(ar,"reverb").toFixed(2)+" late="+ar.issues.find(i=>i.type==="reverb").detail.lateRatio.toFixed(3));
const drv=R.dereverb(wet,sr,"aggressive",0.2);
const tailRms=x=>R._rms(x.slice(Math.round(sr*0.45)));
ok("dereverb reduces tail", tailRms(drv)<tailRms(wet)*0.75, tailRms(wet).toFixed(4)+"->"+tailRms(drv).toFixed(4));
const onsetRms=x=>R._rms(x.slice(0,Math.round(sr*0.05)));
ok("dereverb preserves onset (preserve)", onsetRms(drv)>onsetRms(wet)*0.7, onsetRms(wet).toFixed(3)+"->"+onsetRms(drv).toFixed(3));
const drvP=R.dereverb(wet,sr,"aggressive",0.9);
ok("preserve knob monotonic (more preserve = more tail kept)", tailRms(drvP)>=tailRms(drv)-1e-9);

// sibilance: voice body + HF burst
const sib=sine(220,0.3); seed=7;
for(let i=Math.round(sr*0.4);i<Math.round(sr*0.65);i++) sib[i]+=0.45*Math.sin(2*Math.PI*7000*i/sr)+0.15*rnd();
const as=R.analyze(sib,sr);
ok("sibilance detected", conf(as,"sibilance")>0.35, conf(as,"sibilance").toFixed(2)+" ratio="+as.issues.find(i=>i.type==="sibilance").detail.bandRatio.toFixed(2));
const de=R.deess(sib,sr,"aggressive");
const sibBand=x=>R._bandRatio(x.slice(Math.round(sr*0.42),Math.round(sr*0.63)),sr,5000,10000);
ok("deess reduces sib band share", sibBand(de)<sibBand(sib)*0.8, sibBand(sib).toFixed(2)+"->"+sibBand(de).toFixed(2));

// mouth click: short bursts from quiet
const mouth=new Float64Array(len); seed=31;
for(const t of [0.25,0.55,0.8]){ const s=Math.round(t*sr);
  for(let i=0;i<sr*0.012;i++) mouth[s+i]=(0.5*Math.sin(2*Math.PI*900*i/sr)+0.25*rnd())*Math.exp(-i/(sr*0.003)); }
const am=R.analyze(mouth,sr);
ok("mouth click detected", conf(am,"mouthClick")>0.4, conf(am,"mouthClick").toFixed(2)+" events="+am.issues.find(i=>i.type==="mouthClick").detail.events);
const dm=R.mouthDeclick(mouth,sr,"aggressive");
ok("mouth declick reduces burst peak", R._peak(dm.samples)<R._peak(mouth)*0.6, R._peak(mouth).toFixed(2)+"->"+R._peak(dm.samples).toFixed(2));

// suggestions + intensities monotonic on hum+clip combo
const combo=sine(220,1.5).map(v=>Math.max(-1,Math.min(1,v))); const hc=sine(60,0.1);
for(let i=0;i<len;i++) combo[i]=Math.max(-1,Math.min(1,combo[i]+hc[i]));
const sug=R.suggest(R.analyze(combo,sr));
ok("suggest offers light/medium/aggressive", sug.length>0 && sug.every(s=>s.light&&s.medium&&s.aggressive));
const scores=["light","medium","aggressive"].map(k=>{const r=R.repair(combo,sr,k); return r.after.score;});
ok("intensity monotonic score", scores[0]>=scores[1]-1e-9 && scores[1]>=scores[2]-1e-9, scores.map(s=>s.toFixed(2)).join(">="));

// dialogue isolate
seed=55; const dlg=Float64Array.from(wet); for(let i=0;i<len;i++) dlg[i]+=0.04*rnd();
const iso=R.dialogueIsolate(dlg,sr,"aggressive",0.3);
ok("dialogue isolate reduces tail+noise", tailRms(iso)<tailRms(dlg)*0.8, tailRms(dlg).toFixed(4)+"->"+tailRms(iso).toFixed(4));

// unmask: target 1k vocal, masker loud 1k + 200Hz bass
const target=sine(1000,0.3); const masker=sine(1000,0.6); const bass=sine(200,0.4);
for(let i=0;i<len;i++) masker[i]+=bass[i];
const um=R.unmask(target,masker,sr,"aggressive");
const band1k=x=>R._goertzel(x,sr,1000), band200=x=>R._goertzel(x,sr,200);
ok("unmask ducks masked 1k band", band1k(um.masker)<band1k(masker)*0.65, band1k(masker).toFixed(2)+"->"+band1k(um.masker).toFixed(2)+" meanGR="+um.meanGrDb.toFixed(1)+"dB");
ok("unmask preserves non-overlap 200Hz", band200(um.masker)>band200(masker)*0.75, band200(masker).toFixed(2)+"->"+band200(um.masker).toFixed(2));
ok("unmask stats sane", um.duckedBins>0 && um.duckedBins<um.totalBins && um.meanGrDb>0);

// hostile / fail-closed
ok("analyze null fail-closed", R.analyze(null,sr)===null && R.analyze(cleanSig,0)===null);
ok("repair bad intensity fail-closed", R.repair(cleanSig,sr,"bogus")===null);
const hostile=new Float64Array([NaN,Infinity,-Infinity,0.5,-0.5,1e9]);
const rh=R.repair(hostile,sr,"medium");
ok("hostile finite out", rh.samples.every(v=>Number.isFinite(v)));
ok("determinism", JSON.stringify(Array.from(R.dehum(humSig,sr,"medium",50).slice(0,50)))===JSON.stringify(Array.from(R.dehum(humSig,sr,"medium",50).slice(0,50))));
console.log(`TOTAL PASS=${pass} FAIL=${fail}`);
process.exit(fail?1:0);
