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
// Hostile hardening (2026-12-17): type coercion, Symbol/BigInt throws,
// array-like/string inputs, extreme magnitudes, frozen exports.
const noThrow = f => { try { return f(); } catch (e) { return "THREW:" + e.constructor.name; } };
ok("prototype modes null", ["constructor","__proto__","toString","MASTER",""].every(m=>L.modeGains(m)===null));
ok("symbol/object mode null no throw", noThrow(()=>L.modeGains(Symbol("x")))===null &&
  L.modeGains({toString:()=>"master"})===null && L.modeGains(["master"])===null);
ok("mix string/null/bool/boxed/array NaN (no coercion)",
  ["0.5",null,true,new Number(0.5),[0.5]].every(w=>Number.isNaN(noThrow(()=>L.mixSample(w,0,"master")))));
ok("mix Symbol/BigInt NaN no throw", Number.isNaN(noThrow(()=>L.mixSample(Symbol("x"),0,"master"))) &&
  Number.isNaN(noThrow(()=>L.mixSample(1n,0,"master"))));
ok("mix 1e200 delta exact 2e200", L.mixSample(1e200,-1e200,"delta")===2e200);
ok("mix overflow saturates +MAX finite", L.mixSample(1e308,-1e308,"delta")===Number.MAX_VALUE);
ok("mix 1e-200 exact", L.mixSample(1e-200,0,"master")===1e-200);
ok("residual array-like/string/DataView null",
  L.residual({length:2,0:1,1:2},{length:2,0:0,1:0},0)===null &&
  L.residual("ab","cd",0)===null &&
  L.residual(new DataView(new ArrayBuffer(8)),new DataView(new ArrayBuffer(8)),0)===null);
ok("residual plain arrays accepted", JSON.stringify(Array.from(L.residual([1,2],[0.5,0.5],0)))==="[0.5,1.5]");
ok("residual non-number elements null no throw",
  noThrow(()=>L.residual([Symbol("x")],[0],0))===null && L.residual(["1"],[0],0)===null &&
  L.residual([null],[0],0)===null && L.residual([true],[0],0)===null &&
  L.residual(new Array(2),[0,0],0)===null);
ok("residual NaN/Inf samples sanitized 0",
  Array.from(L.residual(new Float64Array([NaN,Infinity,-Infinity]),new Float64Array(3),0)).every(v=>v===0));
ok("residual overflow saturates +MAX finite",
  L.residual(new Float64Array([1e308]),new Float64Array([-1e308]),0)[0]===Number.MAX_VALUE);
ok("residual bad latency null no throw (NaN/Inf/str/Symbol/negative)",
  [NaN,Infinity,"1",Symbol("x"),-5].every(lat=>noThrow(()=>L.residual(new Float64Array(2),new Float64Array(2),lat))===null));
ok("residual latency undefined defaults 0, 1e200 defined wet-only",
  L.residual(new Float64Array([1,2]),new Float64Array([1,2]))[0]===0 &&
  L.residual(new Float64Array([1,2]),new Float64Array([9,9]),1e200)[1]===2);
ok("residual throwing getter null no throw",
  noThrow(()=>L.residual(Object.defineProperty([1,2],"0",{get(){throw new Error("boom")}}),[0,0],0))===null);
{ const w=new Float64Array([1,2]),d=new Float64Array([0.5,0.5]),r=L.residual(w,d,0); r[0]=99;
  ok("residual no input mutation / no output leak", w[0]===1 && d[0]===0.5 && L.residual(w,d,0)[0]===0.5); }
ok("rms invalid inputs NaN no throw (null/str/array-like/Symbol/number/empty)",
  [null,undefined,"abc",{length:2,0:3,1:4},Symbol("x"),5,new Float64Array(0)]
    .every(a=>Number.isNaN(noThrow(()=>L.rms(a)))));
ok("rms non-number/NaN elements NaN no throw",
  Number.isNaN(noThrow(()=>L.rms([Symbol("x")]))) && Number.isNaN(L.rms(["3","4"])) &&
  Number.isNaN(L.rms(new Float64Array([NaN]))) && Number.isNaN(L.rms(new Array(2))));
ok("rms 1e200 scale exact finite", L.rms(new Float64Array([1e200,1e200]))===1e200);
ok("rms 1e-200 scale exact nonzero", L.rms(new Float64Array([1e-200,1e-200]))===1e-200);
ok("rms mixed 1e200/1 finite", Number.isFinite(L.rms(new Float64Array([1e200,1]))));
ok("rms normal [3,4] exact", L.rms([3,4])===Math.sqrt(12.5));
{ const rev = Proxy.revocable([1, 2], {}); rev.revoke();
  ok("revoked proxy residual null / rms NaN no throw",
    noThrow(()=>L.residual(rev.proxy,[0,0],0))===null && Number.isNaN(noThrow(()=>L.rms(rev.proxy)))); }
ok("api frozen", Object.isFrozen(L));
console.log(`TOTAL PASS=${pass} FAIL=${fail}`); process.exit(fail?1:0);
