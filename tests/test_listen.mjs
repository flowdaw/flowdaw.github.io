import { createRequire } from "module";
const L = createRequire(import.meta.url)("../flowdaw-listen.js");
let pass=0, fail=0; const ok=(n,c)=>{c?pass++:fail++; console.log((c?"PASS ":"FAIL ")+n)};
ok("master gains", JSON.stringify(L.modeGains("master"))==='{"wet":1,"dry":0}');
ok("bypass gains", JSON.stringify(L.modeGains("bypass"))==='{"wet":0,"dry":1}');
ok("delta gains", JSON.stringify(L.modeGains("delta"))==='{"wet":1,"dry":-1}');
ok("unknown mode fail-closed", L.modeGains("bogus")===null && Number.isNaN(L.mixSample(1,1,"bogus")));
ok("delta identical null exact", L.mixSample(0.5,0.5,"delta")===0);
ok("bypass dry exact", L.mixSample(0.9,0.3,"bypass")===0.3);
const dry=new Float64Array(256); for(let i=0;i<256;i++) dry[i]=Math.sin(i*0.1);
const wet=new Float64Array(256); for(let i=48;i<256;i++) wet[i]=dry[i-48]; // wet delayed 48
const aligned=L.residual(wet,dry,48), unaligned=L.residual(wet,dry,0);
ok("latency-aligned residual near null", L.rms(aligned.slice(48))<1e-12);
ok("unaligned residual loud (comb proof)", L.rms(unaligned)>0.1);
ok("length mismatch null", L.residual(new Float64Array(3),new Float64Array(4),0)===null);
console.log(`TOTAL PASS=${pass} FAIL=${fail}`); process.exit(fail?1:0);
