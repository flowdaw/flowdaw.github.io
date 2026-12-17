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
console.log(`TOTAL ${pass} PASS ${fail} FAIL`);
process.exit(fail?1:0);
