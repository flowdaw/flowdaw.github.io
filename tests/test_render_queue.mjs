// Oracle: S3 chunked cancellable render scheduler (flowdaw-render-queue.js)
// Presence/efficacy/leak + metamorphic: chunked == sync bit-identical,
// cancel stops within one chunk, progress monotonic, hostile fail-closed.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let pass = 0, fail = 0;
const ok = (name, cond, extra="") => { if (cond) { pass++; console.log("PASS", name, extra); } else { fail++; console.log("FAIL", name, extra); } };
let RQ;
try { RQ = require("../flowdaw-render-queue.js"); } catch (e) { console.log("FAIL module loads", e.message); // verifier caveat: typo'd optional callbacks fail closed, not silently ignored
for (const [name,extra] of [["isCancelled non-fn",{isCancelled:"yes"}],["onProgress non-fn",{onProgress:42}],["yieldFn non-fn",{yieldFn:"no"}]]) {
  let calls=0, threw=false;
  try { await RQ.runChunked({total:10,chunkSize:5,processRange:()=>calls++,yieldFn:()=>Promise.resolve(),...extra}); } catch(e){ threw=true; }
  ok(`hostile ${name} rejects no work`, threw && calls===0);
}
console.log(`TOTAL ${pass} PASS ${fail+1} FAIL`); process.exit(1); }
ok("exports runChunked+VERSION", typeof RQ.runChunked === "function" && typeof RQ.VERSION === "string");

// efficacy: chunked per-sample gain == sync, bit-identical, any chunk size
for (const chunk of [1, 7, 1024, 100000]) {
  const n = 10007, inp = new Float64Array(n), out = new Float64Array(n), ref = new Float64Array(n);
  for (let i=0;i<n;i++){ inp[i]=Math.sin(i*0.01)*0.8; ref[i]=inp[i]*0.5; }
  const r = await RQ.runChunked({ total:n, chunkSize:chunk, processRange:(a,b)=>{ for(let i=a;i<b;i++) out[i]=inp[i]*0.5; }, yieldFn:()=>Promise.resolve() });
  let ident=true; for(let i=0;i<n;i++) if(out[i]!==ref[i]) ident=false;
  ok(`chunk=${chunk} bit-identical done`, ident && r.done && !r.cancelled && r.processed===n, `chunks=${r.chunks}`);
}
// progress monotonic 0..1, ends exactly 1
{ const seen=[]; await RQ.runChunked({total:1000,chunkSize:100,processRange:()=>{},onProgress:p=>seen.push(p),yieldFn:()=>Promise.resolve()});
  ok("progress monotonic ends 1", seen.length===10 && seen[9]===1 && seen.every((p,i)=>i===0||p>seen[i-1]), seen.join(",")); }
// cancel: flag set in chunk 3 -> stops, processed < total, no further processRange (leak)
{ let calls=0, cancel=false;
  const r = await RQ.runChunked({total:10000,chunkSize:100,processRange:()=>{calls++; if(calls===3)cancel=true;},isCancelled:()=>cancel,yieldFn:()=>Promise.resolve()});
  ok("cancel within one chunk", r.cancelled && !r.done && r.processed===300 && calls===3, JSON.stringify(r)); }
// cancel before start: zero work
{ let calls=0; const r=await RQ.runChunked({total:500,chunkSize:100,processRange:()=>calls++,isCancelled:()=>true,yieldFn:()=>Promise.resolve()});
  ok("pre-cancelled zero work", r.cancelled && r.processed===0 && calls===0); }
// yields between chunks (tab can paint): yields == chunks-1
{ let y=0; const r=await RQ.runChunked({total:1000,chunkSize:100,processRange:()=>{},yieldFn:()=>{y++;return Promise.resolve();}});
  ok("yield between chunks", y===9 && r.chunks===10, `yields=${y}`); }
// total=0: done, no calls, progress 1 once
{ let calls=0; const seen=[]; const r=await RQ.runChunked({total:0,chunkSize:100,processRange:()=>calls++,onProgress:p=>seen.push(p),yieldFn:()=>Promise.resolve()});
  ok("total=0 done no work", r.done && r.processed===0 && calls===0 && seen.length===1 && seen[0]===1); }
// hostile fail-closed: rejects, processRange never called
for (const [name,opts] of [["NaN total",{total:NaN,chunkSize:10}],["negative total",{total:-5,chunkSize:10}],
  ["fractional total",{total:10.5,chunkSize:10}],["chunk 0",{total:10,chunkSize:0}],
  ["chunk NaN",{total:10,chunkSize:NaN}],["missing processRange",{total:10,chunkSize:10,processRange:null}],
  ["total Inf",{total:Infinity,chunkSize:10}]]) {
  let calls=0, threw=false;
  try { await RQ.runChunked({...opts, processRange: opts.processRange===null?null:()=>calls++, yieldFn:()=>Promise.resolve()}); } catch(e){ threw=true; }
  ok(`hostile ${name} rejects no work`, threw && calls===0);
}
// processRange throws: propagates, stops (no silent swallow, no further chunks)
{ let calls=0, threw=false;
  try { await RQ.runChunked({total:1000,chunkSize:100,processRange:()=>{calls++; if(calls===2) throw new Error("boom");},yieldFn:()=>Promise.resolve()}); } catch(e){ threw=e.message==="boom"; }
  ok("processRange error propagates stops", threw && calls===2); }
// async processRange awaited in order (ranges contiguous, no overlap/gap = leak check)
{ const ranges=[]; await RQ.runChunked({total:250,chunkSize:100,processRange:async(a,b)=>{await Promise.resolve();ranges.push([a,b]);},yieldFn:()=>Promise.resolve()});
  ok("ranges contiguous ordered", JSON.stringify(ranges)==="[[0,100],[100,200],[200,250]]", JSON.stringify(ranges)); }
// determinism: repeat run identical result object
{ const run=()=>RQ.runChunked({total:333,chunkSize:100,processRange:()=>{},yieldFn:()=>Promise.resolve()});
  const a=await run(), b=await run(); ok("deterministic repeat", JSON.stringify(a)===JSON.stringify(b), JSON.stringify(a)); }
// verifier caveat: typo'd optional callbacks fail closed, not silently ignored
for (const [name,extra] of [["isCancelled non-fn",{isCancelled:"yes"}],["onProgress non-fn",{onProgress:42}],["yieldFn non-fn",{yieldFn:"no"}]]) {
  let calls=0, threw=false;
  try { await RQ.runChunked({total:10,chunkSize:5,processRange:()=>calls++,yieldFn:()=>Promise.resolve(),...extra}); } catch(e){ threw=true; }
  ok(`hostile ${name} rejects no work`, threw && calls===0);
}
console.log(`TOTAL ${pass} PASS ${fail} FAIL`);
process.exit(fail?1:0);
