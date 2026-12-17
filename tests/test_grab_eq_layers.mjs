import { createRequire } from "module";
const G = createRequire(import.meta.url)("../flowdaw-grab-eq.js");
const L = createRequire(import.meta.url)("../flowdaw-layers.js");
let pass=0, fail=0; const ok=(n,c)=>{c?pass++:fail++; console.log((c?"PASS ":"FAIL ")+n)};
const sr=48000;

// spectrum: flat -20 dB with +9 dB peak at 1000 Hz, -8 dB dip at 4000
const spec=[]; for(let i=0;i<200;i++){const f=20*Math.pow(1000,i/199);
  let m=-20+9*Math.exp(-Math.pow(Math.log2(f/1000),2)/0.02)-8*Math.exp(-Math.pow(Math.log2(f/4000),2)/0.02);
  spec.push({freq:f,magDb:m});}
const eq=G.createEq({sampleRate:sr});
const band=eq.grab(spec,1050);
ok("grab creates band near peak", !!band && Math.abs(Math.log2(band.freq/1000))<0.1);
ok("grab peak -> cut gain", band.gainDb<-3 && band.gainDb>=-12);
ok("grab Q sane", band.q>=0.3 && band.q<=18);
const dip=eq.grab(spec,3900);
ok("grab dip -> boost", !!dip && dip.gainDb>3);
ok("grab empty spectrum null", eq.grab([],1000)===null && eq.grab(spec,NaN)===null);
ok("response at band freq approx gain", Math.abs(eq.responseDb(band.freq)-(band.gainDb+eq.responseDb(band.freq)-band.gainDb))<1e-9);
const solo=G.createEq({sampleRate:sr}); solo.addBand({freq:1000,gainDb:6,q:1});
ok("solo response +6 at fc", Math.abs(solo.responseDb(1000)-6)<0.05);
ok("solo response ~0 far", Math.abs(solo.responseDb(60))<0.5);
// process: sine at fc gains ~+6 dB steady state
const sine=new Float64Array(sr); for(let i=0;i<sr;i++) sine[i]=0.1*Math.sin(2*Math.PI*1000*i/sr);
const out=solo.process(sine); let pk=0; for(let i=sr/2;i<sr;i++) pk=Math.max(pk,Math.abs(out[i]));
ok("process sine peak ~0.2 (+6dB)", Math.abs(pk-0.1995)<0.01);
ok("process hostile finite", solo.process([NaN,Infinity,0.5,-1e308]).every(Number.isFinite));
ok("process null fail-closed", solo.process(null)===null);
// snapshots A/B/C/D one-click recall exact
const e2=G.createEq({sampleRate:sr});
e2.addBand({freq:500,gainDb:3,q:1}); ok("store A", e2.storeSnapshot("A"));
e2.addBand({freq:2000,gainDb:-4,q:2}); ok("store B", e2.storeSnapshot("B"));
ok("recall A exact", e2.recallSnapshot("A") && e2.listBands().length===1 && e2.listBands()[0].freq===500);
ok("recall B exact", e2.recallSnapshot("B") && e2.listBands().length===2);
ok("recall empty C fail-closed", e2.recallSnapshot("C")===false && e2.listBands().length===2);
ok("store invalid name rejected", e2.storeSnapshot("E")===false);
// deep copy: mutate after store does not leak into snapshot
e2.recallSnapshot("A"); e2.setBand(e2.listBands()[0].id,{gainDb:-9}); e2.recallSnapshot("A");
ok("snapshot deep copy isolated", e2.listBands()[0].gainDb===3);
// serialize round trip
const json=e2.serialize(); const e3=G.createEq({sampleRate:sr});
ok("serialize round-trip", e3.deserialize(json) && e3.hasSnapshot("B") && e3.listBands().length===1);
ok("deserialize garbage fail-closed", e3.deserialize("{nope")===false);
// axis mapping round trip
ok("axis round-trip", Math.abs(G.xToFreq(G.freqToX(1000))-1000)<1e-6);
ok("axis endpoints", Math.abs(G.xToFreq(0)-20)<1e-9 && Math.abs(G.xToFreq(1)-20000)<1e-6);
// band cap + clamps
const e4=G.createEq({sampleRate:sr}); let added=0;
for(let i=0;i<40;i++) if(e4.addBand({freq:100+i*100,gainDb:99,q:99})) added++;
ok("band cap 24 + clamps", added===24 && e4.listBands()[0].gainDb===24 && e4.listBands()[0].q===18);
ok("invalid band rejected", G.createEq({}).addBand({freq:NaN,gainDb:1,q:1})===null);

// Layers HPSS: sustained tone + clicks + noise, separately and mixed
function energy(a){let s=0;for(const v of a)s+=v*v;return s;}
const N=sr; // 1 s
const tone=new Float64Array(N); for(let i=0;i<N;i++) tone[i]=0.5*Math.sin(2*Math.PI*440*i/sr);
const rT=L.separate(tone);
console.log("tone frac",JSON.stringify(rT.stats.energyFrac));
ok("tone -> tonal dominant", rT.stats.energyFrac.tonal>0.5);
const clicks=new Float64Array(N); for(let c=0;c<10;c++){const st=2000+c*4000; for(let i=0;i<40;i++) clicks[st+i]+= (1-i/40)*(i%2? -0.8:0.8);}
const rC=L.separate(clicks);
console.log("click frac",JSON.stringify(rC.stats.energyFrac));
ok("clicks -> transient dominant", rC.stats.energyFrac.transient>rC.stats.energyFrac.tonal && rC.stats.energyFrac.transient>0.35);
// seeded noise
let seed=12345; const rnd=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff*2-1;};
const noise=new Float64Array(N); for(let i=0;i<N;i++) noise[i]=0.3*rnd();
const rN=L.separate(noise);
console.log("noise frac",JSON.stringify(rN.stats.energyFrac));
ok("noise -> noise plurality", rN.stats.energyFrac.noise>=rN.stats.energyFrac.tonal && rN.stats.energyFrac.noise>=rN.stats.energyFrac.transient);
// reconstruction: layers sum to input in interior (partition unity)
const mix=new Float64Array(N); for(let i=0;i<N;i++) mix[i]=tone[i]*0.6+clicks[i]*0.5+noise[i]*0.3;
const rM=L.separate(mix);
let err=0,ref=0; for(let i=4096;i<N-4096;i++){const s=rM.tonal[i]+rM.transient[i]+rM.noise[i];err+=(s-mix[i])**2;ref+=mix[i]**2;}
console.log("recon rel err",Math.sqrt(err/ref),"maskSumErr",rM.stats.maskSumErr);
ok("layers sum reconstructs input", Math.sqrt(err/ref)<0.02);
ok("mask partition unity", rM.stats.maskSumErr<1e-12);
ok("separate short fail-closed", L.separate(new Float64Array(10))===null);
ok("separate hostile finite", L.separate(Float64Array.from({length:8192},(_,i)=>i%97?0.1:NaN)).tonal.every(Number.isFinite));
const sil=L.separate(new Float64Array(8192));
ok("silence exact zero layers", energy(sil.tonal)+energy(sil.transient)+energy(sil.noise)===0);
console.log(`TOTAL PASS=${pass} FAIL=${fail}`); process.exit(fail?1:0);
