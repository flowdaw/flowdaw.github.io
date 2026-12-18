// Oracle: sample-accurate lookahead scheduler (pure, no DOM/audio).
// Presence: due events delivered. Efficacy: jittered ticks still deliver
// every event before its sample (lead>0) when jitter<lookahead.
// Leak: no duplicates, cancelled generation delivers nothing, hostile
// input rejected with state unchanged.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let L; try { L = require("../flowdaw-lookahead.js"); } catch (e) { console.log("FAIL module missing: " + e.message); process.exit(1); }
let pass = 0, fail = 0;
const check = (n, c, extra="") => { if (c) { pass++; console.log("PASS " + n + " " + extra); } else { fail++; console.log("FAIL " + n + " " + extra); } };

// hostile construction fail-closed
check("hostile create null", L.create({sampleRate:NaN,lookaheadSamples:100})===null && L.create({sampleRate:48000,lookaheadSamples:-1})===null && L.create(null)===null);

const s = L.create({ sampleRate: 48000, lookaheadSamples: 5760, maxEvents: 10000 });
check("create ok", !!s && s.pending()===0);
// boundary: sample == now+lookahead NOT due; == now due, not late
s.add([{id:"a",sample:0},{id:"b",sample:5760},{id:"c",sample:5759}]);
let r = s.tick(0);
check("boundary strict", r.due.map(e=>e.id).join(",")==="a,c" && r.late===0, JSON.stringify(r.due.map(e=>e.id)));
r = s.tick(0);
check("no duplicate on retick", r.due.length===0 && s.pending()===1);
r = s.tick(5761);
check("late flagged once", r.due.length===1 && r.due[0].id==="b" && r.due[0].late===true && r.late===1);
// order: sample then insertion
const s2 = L.create({sampleRate:48000,lookaheadSamples:100000});
s2.add([{id:"x",sample:500},{id:"y",sample:100},{id:"z",sample:100}]);
check("order sample+insertion", s2.tick(0).due.map(e=>e.id).join(",")==="y,z,x");
// hostile add: dup id, NaN, negative, missing id -> rejected, state unchanged
const s3 = L.create({sampleRate:48000,lookaheadSamples:1000,maxEvents:3});
check("add valid", s3.add([{id:"p",sample:10}])===1);
check("hostile rejected", s3.add([{id:"p",sample:20},{id:"q",sample:NaN},{id:"r",sample:-5},{sample:5},{id:"",sample:5},null])===0 && s3.pending()===1);
check("cap enforced", s3.add([{id:"a",sample:1},{id:"b",sample:2},{id:"c",sample:3}])===2 && s3.pending()===3);
// cancel generation: nothing leaks after reset, ids reusable
s3.reset();
check("reset clears", s3.pending()===0);
check("id reusable after reset", s3.add([{id:"p",sample:10}])===1 && s3.tick(0).due.length===1);
const s3b=L.create({sampleRate:48000,lookaheadSamples:1000});
s3b.add([{id:"g",sample:10}]); s3b.reset();
check("reset generation delivers nothing", s3b.tick(100000).due.length===0 && s3b.pending()===0);
// jitter efficacy: tick every 1280 samples +/-600 seeded jitter,
// lookahead 5760, events every 6000 up to 480000: all lead>0, none late/dup
function runJitter() {
  const sch = L.create({sampleRate:48000,lookaheadSamples:5760,maxEvents:10000});
  const evs=[]; for(let i=0;i<80;i++) evs.push({id:"e"+i,sample:6000*(i+1)});
  sch.add(evs);
  let seed=12345; const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
  let now=0, seen=new Set(), minLead=1e18, late=0, dup=0;
  while(now<500000 && seen.size<80){
    const out=sch.tick(now);
    for(const e of out.due){ if(seen.has(e.id))dup++; seen.add(e.id); minLead=Math.min(minLead,e.sample-now); if(e.late)late++; }
    now+=1280+Math.round((rnd()*2-1)*600);
  }
  return {n:seen.size,minLead,late,dup,pending:sch.pending()};
}
const j1=runJitter(), j2=runJitter();
check("jitter all delivered lead>0", j1.n===80 && j1.minLead>0 && j1.late===0 && j1.dup===0 && j1.pending===0, JSON.stringify(j1));
check("deterministic repeat", JSON.stringify(j1)===JSON.stringify(j2));
// tick hostile: NaN/negative/backwards clock delivers nothing, state kept
const s4=L.create({sampleRate:48000,lookaheadSamples:1000});
s4.add([{id:"m",sample:5000}]);
check("hostile tick no-op", s4.tick(NaN).due.length===0 && s4.tick(-1).due.length===0 && s4.pending()===1);
s4.tick(4500); // delivers m (5000<5500)
const s5=L.create({sampleRate:48000,lookaheadSamples:100});
s5.add([{id:"n",sample:10000}]);
s5.tick(5000);
check("backwards tick no-op", s5.tick(4000).due.length===0 && s5.pending()===1 && s5.tick(9950).due.length===1);
// stats honest
const st=s.stats();
check("stats counts", st.scheduled===3 && st.late===1, JSON.stringify(st));
// --- hostile hardening (2026-12-19): fail-closed, bounded, no throws ---
const noThrow=(f)=>{try{return f();}catch(e){return "THREW:"+e.message;}};
check("VERSION exported frozen api", typeof L.VERSION==="string" && L.VERSION.length>0 && Object.isFrozen(L), String(L.VERSION));
check("opts throwing getter/revoked/array -> null", noThrow(()=>L.create({get sampleRate(){throw Error("x")},lookaheadSamples:1}))===null
  && noThrow(()=>{const r=Proxy.revocable({sampleRate:48000,lookaheadSamples:1},{});r.revoke();return L.create(r.proxy);})===null
  && L.create([])===null && L.create(()=>{})===null);
check("opts coercion rejected", L.create({sampleRate:"48000",lookaheadSamples:10})===null
  && L.create({sampleRate:48000,lookaheadSamples:"10"})===null
  && L.create({sampleRate:48000,lookaheadSamples:10,maxEvents:"3"})===null
  && L.create({sampleRate:48000,lookaheadSamples:10,maxEvents:Symbol()})===null
  && L.create({sampleRate:48000,lookaheadSamples:10,maxEvents:10n})===null
  && L.create({sampleRate:48000n,lookaheadSamples:10})===null);
check("fractional sr/lookahead/maxEvents rejected, integer ok",
  L.create({sampleRate:48000.5,lookaheadSamples:10})===null
  && L.create({sampleRate:48000,lookaheadSamples:10.5})===null
  && L.create({sampleRate:48000,lookaheadSamples:10,maxEvents:3.5})===null
  && !!L.create({sampleRate:48000,lookaheadSamples:0,maxEvents:1}));
{ // event getters: throwing element skipped, neighbours accepted+sorted, id not reserved
  const s=L.create({sampleRate:48000,lookaheadSamples:1000});
  const a=noThrow(()=>s.add([{id:"b",sample:20},{get id(){throw Error("y")},sample:1},
    {id:"a",sample:10,get payload(){throw Error("p")}},{id:"c",sample:5}]));
  check("throwing event getters skipped, rest sorted", a===2 && s.pending()===2
    && s.tick(0).due.map(e=>e.id).join(",")==="c,b", String(a));
  check("payload-throw id not reserved", s.add([{id:"a",sample:1}])===1);
}
{ // capture-once: changing getters cannot swap id/sample after validation
  const s=L.create({sampleRate:48000,lookaheadSamples:1000}); let n=0,m=0;
  const ev={get id(){return n++?"evil":"good"},get sample(){return m++?999999:5}};
  const a=noThrow(()=>s.add([ev])); const d=s.tick(0).due;
  check("id/sample captured once", a===1 && d.length===1 && d[0].id==="good" && d[0].sample===5, JSON.stringify(d));
}
{ // revoked proxy element + revoked events array + throwing/growing length
  const s=L.create({sampleRate:48000,lookaheadSamples:1000});
  const r=Proxy.revocable({id:"r",sample:1},{}); r.revoke();
  check("revoked element skipped", noThrow(()=>s.add([r.proxy,{id:"ok",sample:1}]))===1 && s.pending()===1);
  const ra=Proxy.revocable([{id:"x",sample:1}],{}); ra.revoke();
  check("revoked events array -> 0", noThrow(()=>s.add(ra.proxy))===0 && s.pending()===1);
  const px=new Proxy([{id:"x",sample:1}],{get(t,p){if(p==="length")throw Error("len");return t[p];}});
  check("throwing length -> 0 unchanged", noThrow(()=>s.add(px))===0 && s.pending()===1);
  let len=1; const grow=new Proxy([{id:"g",sample:1}],{get(t,p){if(p==="length")return len++;return t[p];}});
  check("growing length bounded (captured once)", noThrow(()=>s.add(grow))===1 && s.pending()===2);
  const huge=new Array(1000001); huge[0]={id:"h",sample:1};
  check("oversize batch >1e6 rejected unscanned", s.add(huge)===0 && s.pending()===2);
  check("array-like/string/function-event rejected", s.add({0:{id:"q",sample:1},length:1})===0
    && s.add("abc")===0 && s.add([Object.assign(()=>{},{id:"f",sample:1})])===0 && s.add([[{id:"n",sample:1}]])===0);
}
{ // huge sample/now: exactness cap, no Infinity lead/horizon
  const s=L.create({sampleRate:48000,lookaheadSamples:1000});
  check("sample > MAX_SAFE_INTEGER rejected", s.add([{id:"h",sample:1e308},{id:"h2",sample:Number.MAX_SAFE_INTEGER+1}])===0
    && s.add([{id:"max",sample:Number.MAX_SAFE_INTEGER}])===1);
  check("tick huge now no-op, state kept", s.tick(1e308).due.length===0 && s.pending()===1
    && s.tick(Number.MAX_SAFE_INTEGER).due.length===1);
  const s2=L.create({sampleRate:48000,lookaheadSamples:1000}); s2.add([{id:"a",sample:0}]);
  const d=s2.tick(Number.MAX_SAFE_INTEGER).due;
  check("lead finite at cap", d.length===1 && Number.isFinite(d[0].leadSamples) && d[0].late===true, JSON.stringify(d));
}
check("proto/constructor ids unique-safe", (()=>{const s=L.create({sampleRate:48000,lookaheadSamples:10});
  return s.add([{id:"__proto__",sample:1},{id:"constructor",sample:1},{id:"__proto__",sample:2}])===2
    && s.tick(0).due.map(e=>e.id).join(",")==="__proto__,constructor";})());
check("oversize id rejected, 256 ok", (()=>{const s=L.create({sampleRate:48000,lookaheadSamples:10});
  return s.add([{id:"x".repeat(257),sample:1}])===0 && s.add([{id:"x".repeat(256),sample:1}])===1;})());
check("id reusable after delivery (pinned)", (()=>{const s=L.create({sampleRate:48000,lookaheadSamples:10});
  s.add([{id:"a",sample:1}]); s.tick(0); return s.add([{id:"a",sample:2}])===1 && s.tick(0).due.length===1;})());
check("payload by-reference (pinned)", (()=>{const s=L.create({sampleRate:48000,lookaheadSamples:10});
  const p={v:1}; s.add([{id:"a",sample:1,payload:p}]); p.v=2;
  return s.tick(0).due[0].payload===p;})());
check("reset: stats survive, generation++ (pinned)", (()=>{const s=L.create({sampleRate:48000,lookaheadSamples:10});
  s.add([{id:"a",sample:1},{id:"b",sample:9999}]); s.tick(100); s.reset(); const st=s.stats();
  return st.scheduled===1 && st.late===1 && st.pending===0 && st.generation===1;})());
check("fractional now/sample rounding (pinned)", (()=>{const s=L.create({sampleRate:48000,lookaheadSamples:10});
  s.add([{id:"a",sample:10.6},{id:"b",sample:10.4}]); const d=s.tick(0.5).due;
  return d.length===1 && d[0].id==="b" && d[0].sample===10 && d[0].leadSamples===9.5 && d[0].late===false;})());
check("tick coercion no-op", (()=>{const s=L.create({sampleRate:48000,lookaheadSamples:10});
  s.add([{id:"a",sample:5}]);
  return s.tick("100").due.length===0 && s.tick(100n).due.length===0 && s.tick(Symbol()).due.length===0 && s.pending()===1;})());
console.log(`TOTAL ${pass} PASS ${fail} FAIL`);
process.exit(fail?1:0);
