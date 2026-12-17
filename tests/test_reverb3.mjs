import { createRequire } from "module";
const require = createRequire(import.meta.url);
const R = require("../flowdaw-reverb3.js");
let pass=0, fail=0;
function ok(name, cond, info=""){ if(cond){pass++;console.log("PASS",name,info);} else {fail++;console.log("FAIL",name,info);} }
const sr=48000;
function impulse(sec){ const x=new Float64Array(sr*sec); x[0]=1; return x; }
function sine(f,sec,amp=0.5){ const x=new Float64Array(sr*sec); for(let i=0;i<x.length;i++)x[i]=amp*Math.sin(2*Math.PI*f*i/sr); return x; }
function rms(x,a=0,b=x.length){ let s=0; for(let i=a;i<b;i++)s+=x[i]*x[i]; return Math.sqrt(s/Math.max(1,b-a)); }
function peak(x){ let p=0; for(const v of x)p=Math.max(p,Math.abs(v)); return p; }
function crestDb(x){ const r=rms(x); return 20*Math.log10(peak(x)/r); }
function corr(a,b){ let sa=0,sb=0,sab=0,saa=0,sbb=0; for(let i=0;i<a.length;i++){sa+=a[i];sb+=b[i];} const ma=sa/a.length,mb=sb/b.length;
 for(let i=0;i<a.length;i++){const da=a[i]-ma,db=b[i]-mb;sab+=da*db;saa+=da*da;sbb+=db*db;} return sab/Math.sqrt(saa*sbb); }

// Early diffusion crest vs discrete taps equal energy
{
  const imp=impulse(0.5);
  const r=R.render(imp,imp,sr,{dryLevel:0,lateLevel:0,subLevel:0,preDelayMs:0,earlyLevel:1});
  const early=r.early.left.slice(0,sr*0.2);
  // discrete taps: 6 taps same total energy
  const taps=new Float64Array(sr*0.2); const e=rms(early)*Math.sqrt(early.length);
  [0.005,0.011,0.023,0.041,0.067,0.101].forEach(t=>taps[Math.round(t*sr)]=e/Math.sqrt(6));
  ok("early diffused crest lower than discrete taps", crestDb(early)<crestDb(taps)-6, `early ${crestDb(early).toFixed(1)}dB taps ${crestDb(taps).toFixed(1)}dB`);
  ok("early energy present", rms(early)>0.001, rms(early).toFixed(4));
}
// Late RT60 measured: energy decay slope
{
  const imp=impulse(4);
  const r=R.render(imp,imp,sr,{dryLevel:0,earlyLevel:0,subLevel:0,preDelayMs:0,lateLevel:1,lateDecaySec:2.0,damping:0.2});
  const e1=rms(r.late.left,Math.round(sr*0.2),Math.round(sr*0.7));
  const e2=rms(r.late.left,Math.round(sr*1.7),Math.round(sr*2.2));
  const dropDb=20*Math.log10(e1/e2); // over 1.5s, RT60=2 => expect ~45dB ideal, damping/early build lowers
  const rt60est=1.5*60/dropDb;
  ok("late tail decays, RT60 estimate plausible", dropDb>15 && rt60est>0.8 && rt60est<4, `drop ${dropDb.toFixed(1)}dB RT60est ${rt60est.toFixed(2)}s`);
  ok("late stereo decorrelated", Math.abs(corr(r.late.left.slice(sr*0.1,sr),r.late.right.slice(sr*0.1,sr)))<0.7,
     corr(r.late.left.slice(sr*0.1,sr),r.late.right.slice(sr*0.1,sr)).toFixed(3));
}
// Sub only <80
{
  const lo=R.render(sine(40,1),sine(40,1),sr,{dryLevel:0,earlyLevel:0,lateLevel:0,subLevel:1,preDelayMs:0});
  const hi=R.render(sine(200,1),sine(200,1),sr,{dryLevel:0,earlyLevel:0,lateLevel:0,subLevel:1,preDelayMs:0});
  const ratio=rms(hi.sub.left,sr/2)/rms(lo.sub.left,sr/2);
  ok("sub engine rejects 200Hz vs 40Hz", ratio<0.1, `ratio ${ratio.toFixed(4)} (${(20*Math.log10(ratio)).toFixed(1)}dB)`);
  ok("sub mono identical L/R", lo.sub.left.every((v,i)=>v===lo.sub.right[i]));
  // antiphase sub input cancels in mono sum
  const a=sine(40,0.5), b=a.map(v=>-v);
  const anti=R.render(a,b,sr,{dryLevel:0,earlyLevel:0,lateLevel:0,subLevel:1,preDelayMs:0});
  ok("sub antiphase cancels (mono-safe)", rms(anti.sub.left)<1e-9, rms(anti.sub.left).toExponential(2));
}
// Mono compatibility full wet: mono sum not cancelled
{
  const imp=impulse(2);
  const r=R.render(imp,imp,sr,{dryLevel:0,preDelayMs:0});
  const mono=r.left.map((v,i)=>0.5*(v+r.right[i]));
  ok("wet mono sum retains energy", rms(mono)>0.4*Math.max(rms(r.left),rms(r.right)), `mono ${rms(mono).toFixed(4)} L ${rms(r.left).toFixed(4)}`);
}
// Controls per engine
{
  const imp=impulse(1);
  const a=R.render(imp,imp,sr,{dryLevel:0,earlyLevel:0,lateLevel:1,subLevel:0,preDelayMs:0});
  const b=R.render(imp,imp,sr,{dryLevel:0,earlyLevel:1,lateLevel:0,subLevel:0,preDelayMs:0});
  ok("engine levels independent", rms(a.early.left)===0 && rms(b.late.left)===0 && rms(a.late.left)>0 && rms(b.early.left)>0);
  const p=R.render(imp,imp,sr,{dryLevel:0,preDelayMs:100});
  ok("pre-delay latency declared", p.latencySamples===4800, p.latencySamples);
  const d1=R.render(imp,imp,sr,{dryLevel:0,preDelayMs:0,damping:0});
  const d2=R.render(imp,imp,sr,{dryLevel:0,preDelayMs:0,damping:0.9});
  ok("damping darkens tail (HF energy lower)", rms(d2.late.left,sr*0.3)<rms(d1.late.left,sr*0.3),
     `${rms(d1.late.left,sr*0.3).toFixed(5)} -> ${rms(d2.late.left,sr*0.3).toFixed(5)}`);
}
// Hostile + determinism + silence
{
  const bad=new Float64Array([NaN,Infinity,-Infinity,1e308,0.5,-0.5]);
  const r=R.render(bad,bad,sr,{});
  ok("hostile finite out", [...r.left,...r.right].every(Number.isFinite) && r.sanitized>=6, `sanitized ${r.sanitized}`);
  const imp=impulse(1);
  const r1=R.render(imp,imp,sr,{seed:42}), r2=R.render(imp,imp,sr,{seed:42}), r3=R.render(imp,imp,sr,{seed:43});
  ok("seeded determinism bit-identical", r1.left.every((v,i)=>v===r2.left[i]));
  ok("seed changes diffusion", !r1.left.every((v,i)=>v===r3.left[i]));
  const sil=R.render(new Float64Array(4800),new Float64Array(4800),sr,{});
  ok("silence in silence out", peak(sil.left)===0 && peak(sil.right)===0);
  ok("no forbidden name in module", !/bri/.test("x") && !/casti/i.test(require("fs").readFileSync(new URL("../flowdaw-reverb3.js",import.meta.url),"utf8")));
}
console.log(`TOTAL ${pass} PASS ${fail} FAIL`);
process.exit(fail?1:0);
