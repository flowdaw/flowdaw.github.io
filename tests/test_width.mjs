// FlowDAW width oracle: micro-detune widener + shimmer octave layer.
// Presence/efficacy/leak + metamorphic. No other-project references.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const src = readFileSync(new URL('../flowdaw-width.js', import.meta.url), 'utf8');
const ctx = { self: {}, console, Math, Float32Array, Float64Array, Number, Error };
ctx.self = ctx; vm.createContext(ctx); vm.runInContext(src, ctx);
const W = ctx.FlowDAWWidth;
let pass = 0, fail = 0;
const ok = (name, cond, extra='') => { if (cond) { pass++; console.log('PASS', name, extra); } else { fail++; console.log('FAIL', name, extra); } };
const SR = 48000;
const sine = (f, n, a=0.5) => { const x=new Float32Array(n); for(let i=0;i<n;i++) x[i]=a*Math.sin(2*Math.PI*f*i/SR); return x; };
const rms = x => Math.sqrt(x.reduce((s,v)=>s+v*v,0)/Math.max(1,x.length));
const peak = x => x.reduce((m,v)=>Math.max(m,Math.abs(v)),0);
const goertzel = (x,f) => { const w=2*Math.PI*f/SR, c=2*Math.cos(w); let s1=0,s2=0; for(const v of x){const s0=v+c*s1-s2;s2=s1;s1=s0;} return Math.sqrt(Math.max(0,s1*s1+s2*s2-c*s1*s2))/x.length*2; };

// presence
ok('api present', !!W && typeof W.microDetune==='function' && typeof W.shimmer==='function' && typeof W.measure==='function');
// silence exact
{ const z=new Float32Array(4096); const r=W.microDetune(z,SR,{amount:1}); ok('silence exact zero', peak(r.left)===0 && peak(r.right)===0);
  const s=W.shimmer(z,SR,{amount:1}); ok('shimmer silence exact zero', peak(s.left)===0 && peak(s.right)===0); }
// amount 0 = dry exact (both channels identical to input, leak-free)
{ const x=sine(440,8192); const r=W.microDetune(x,SR,{amount:0});
  ok('amount0 dry exact', r.left.every((v,i)=>v===x[i]) && r.right.every((v,i)=>v===x[i]));
  ok('input not mutated', peak(x)===0.5); }
// efficacy: width without mono collapse
{ const x=sine(440,SR); const r=W.microDetune(x,SR,{amount:1,cents:12});
  const m=W.measure(r.left,r.right);
  console.log('measured corr',m.correlation.toFixed(4),'monoRms',m.monoRms.toFixed(4),'stereoRms',m.stereoRms.toFixed(4),'sideRms',m.sideRms.toFixed(4));
  ok('decorrelated corr<0.98', m.correlation<0.98, m.correlation.toFixed(4));
  ok('mono sum no collapse >=0.6x stereo', m.monoRms>=0.6*m.stereoRms, (m.monoRms/m.stereoRms).toFixed(3));
  ok('side energy present', m.sideRms>0.02, m.sideRms.toFixed(4));
  ok('bounded peak<=1.0', peak(r.left)<=1.0 && peak(r.right)<=1.0, peak(r.left).toFixed(3));
  ok('finite', r.left.every(Number.isFinite) && r.right.every(Number.isFinite)); }
// metamorphic: more cents -> lower correlation (monotonic direction)
{ const x=sine(440,SR);
  const c3=W.measure(...Object.values(W.microDetune(x,SR,{amount:1,cents:3}))).correlation;
  const r12=W.microDetune(x,SR,{amount:1,cents:12}); const c12=W.measure(r12.left,r12.right).correlation;
  console.log('corr cents3',c3.toFixed(4),'cents12',c12.toFixed(4));
  ok('more cents decorrelates more', c12<c3); }
// determinism repeat bit-identical
{ const x=sine(330,16384); const a=W.microDetune(x,SR,{amount:0.8,cents:9}); const b=W.microDetune(x,SR,{amount:0.8,cents:9});
  ok('deterministic bit-identical', a.left.every((v,i)=>v===b.left[i]) && a.right.every((v,i)=>v===b.right[i])); }
// shimmer efficacy: octave-up energy dominates wet layer
{ const x=sine(440,SR,0.4); const s=W.shimmer(x,SR,{amount:1,wetOnly:true});
  const e440=goertzel(s.left,440), e880=goertzel(s.left,880);
  console.log('shimmer wet goertzel 440',e440.toFixed(4),'880',e880.toFixed(4),'peak',peak(s.left).toFixed(3));
  ok('shimmer octave dominates', e880>2*e440, (e880/Math.max(e440,1e-9)).toFixed(2)+'x');
  ok('shimmer octave absolute energy >0.05', e880>0.05, e880.toFixed(4));
  ok('shimmer bounded finite', peak(s.left)<=1.0 && s.left.every(Number.isFinite));
  const d=W.shimmer(x,SR,{amount:0}); ok('shimmer amount0 dry exact', d.left.every((v,i)=>v===x[i])); }
// hostile: NaN/Inf sanitized, bad sr/empty fail-closed
{ const x=sine(440,4096); x[10]=NaN; x[20]=Infinity; x[30]=-Infinity;
  const r=W.microDetune(x,SR,{amount:1}); ok('hostile finite out', r.left.every(Number.isFinite)&&r.right.every(Number.isFinite));
  let threw=0; try{W.microDetune(x,0,{})}catch{threw++} try{W.microDetune(new Float32Array(0),SR,{})}catch{threw++}
  try{W.shimmer(x,NaN,{})}catch{threw++} ok('bad sr/empty fail-closed', threw===3, String(threw)); }
// measure known vectors: identical corr=1, inverted corr=-1, silence corr=0 labelled
{ const x=sine(440,8192); const inv=x.map(v=>-v);
  ok('measure identical corr=1', Math.abs(W.measure(x,x).correlation-1)<1e-6);
  ok('measure inverted corr=-1', Math.abs(W.measure(x,inv).correlation+1)<1e-6);
  ok('measure silence corr=0', W.measure(new Float32Array(8),new Float32Array(8)).correlation===0); }
// hostile scale: measure must stay finite + scale-invariant at extreme
// finite magnitudes (overflow NaN/Inf and underflow corr=0 are fake meters)
{ for (const a of [1e100,1e200,1e308,1e-200,1e-300]) {
    const m=W.measure(new Float64Array([a,a,-a]),new Float64Array([a,-a,a]));
    ok('measure finite at '+a, [m.correlation,m.monoRms,m.sideRms,m.stereoRms].every(Number.isFinite), JSON.stringify(m));
    ok('measure corr scale-invariant at '+a, Math.abs(m.correlation+1/3)<1e-12, String(m.correlation));
    ok('measure stereoRms scale-invariant at '+a, Math.abs(m.stereoRms/a-1)<1e-12, String(m.stereoRms/a)); }
  const inv=W.measure(new Float64Array([1e200,-1e200]),new Float64Array([-1e200,1e200]));
  ok('measure antiphase extreme corr=-1 mono=0', Math.abs(inv.correlation+1)<1e-12 && inv.monoRms===0, JSON.stringify(inv)); }
// hostile mixed magnitudes: proportional channels corr=1 even when one
// channel dwarfs the other (global prescale alone underflows the small
// channel: corr>1 at 1e155 ratio, corr=0 at 1e170 — verifier-found)
{ for (const [a,b] of [[1e155,1],[1e170,1],[1e200,1],[1e200,1e-200],[1e-200,1e200],[1e70,1e-100],[1,1e-170]]) {
    const m=W.measure(new Float64Array([a,-a,a]),new Float64Array([b,-b,b]));
    ok('measure mixed corr=1 '+a+'/'+b, Math.abs(m.correlation-1)<1e-12, String(m.correlation));
    ok('measure mixed finite '+a+'/'+b, [m.correlation,m.monoRms,m.sideRms,m.stereoRms].every(Number.isFinite), JSON.stringify(m)); }
  const anti=W.measure(new Float64Array([1e200,-1e200]),new Float64Array([-1,1]));
  ok('measure mixed antiphase corr=-1', Math.abs(anti.correlation+1)<1e-12, String(anti.correlation)); }
// hostile-input hardening 2026-12-18: real Array/TypedArray only,
// length captured once + capped, opts captured once (throwing -> defaults),
// wetOnly strictly true, sr domain, frozen api, measure copies once.
{ const throwsWidth = f => { try { f(); return false; } catch (e) { return e instanceof Error && /^width/.test(e.message); } };
  ok('string input rejected', throwsWidth(() => W.microDetune('abcd', SR, {amount:0})));
  ok('array-like input rejected', throwsWidth(() => W.microDetune({length:4,0:.5,1:.5,2:.5,3:.5}, SR, {amount:0})));
  ok('DataView rejected', throwsWidth(() => W.shimmer(new DataView(new ArrayBuffer(16)), SR, {})));
  ok('BigInt64Array rejected', throwsWidth(() => W.microDetune(new BigInt64Array(4), SR, {})));
  ok('revoked proxy rejected', throwsWidth(() => { const p = Proxy.revocable([], {}); p.revoke(); return W.microDetune(p.proxy, SR, {}); }));
  ok('sr out of domain rejected', throwsWidth(() => W.microDetune(new Float32Array(4), 1e308, {})) && throwsWidth(() => W.microDetune(new Float32Array(4), 100, {})));
  ok('throwing element getter -> width Error', throwsWidth(() => W.microDetune(Object.defineProperty([.5], '0', {get(){ throw new Error('x'); }}), SR, {amount:0})));
  ok('throwing opts getter -> defaults, no throw', W.microDetune(new Float32Array(4096).fill(.5), SR, {get amount(){ throw new Error('x'); }}).latencySamples === 2048);
  ok('changing amount getter read once', (() => { let c = 0; const o = {get amount(){ return c++ === 0 ? 0 : 1; }}; const r = W.microDetune(new Float32Array(4096).fill(.5), SR, o); return c === 1 && r.latencySamples === 0; })());
  ok('wetOnly non-true ignored', W.shimmer(new Float32Array(8192).fill(.1), SR, {amount:0, wetOnly:'no'}).latencySamples === 0);
  ok('measure string channels rejected', throwsWidth(() => W.measure('ab', 'cd')));
  ok('measure array-like rejected', throwsWidth(() => W.measure({length:2,0:1,1:-1}, {length:2,0:1,1:1})));
  ok('measure throwing getter -> width Error', throwsWidth(() => W.measure(Object.defineProperty([1], '0', {get(){ throw new Error('x'); }}), [1])));
  ok('measure changing getter read once per element', (() => { let c = 0; const a = [0,0]; Object.defineProperty(a, '0', {get(){ return c++ === 0 ? 1 : -1; }}); const m = W.measure(a, [1,0]); return m.correlation === 1; })());
  ok('api frozen + VERSION/MAX exported', Object.isFrozen(W) && W.VERSION === '1.1.0' && W.MAX_SAMPLES === 33554432);
  ok('plain array + non-number elements sanitize to 0', (() => { const r = W.microDetune([true,'.5',null,.5,Symbol()], SR, {amount:0}); return r.left[0]===0 && r.left[1]===0 && r.left[3]===.5 && r.left[4]===0; })());
  ok('finite-huge input finite out (clamp 1e30)', (() => { const r = W.microDetune([1e308,-1e308,3.5e38], SR, {amount:0}); const s = W.shimmer(new Float64Array(8192).fill(1e308), SR, {amount:1}); const d = W.microDetune(new Float64Array(8192).fill(1e308), SR, {amount:1}); return r.left[0] === Math.fround(1e30) && r.left.every(Number.isFinite) && s.left.every(Number.isFinite) && d.left.every(Number.isFinite); })());
  ok('spoofed toStringTag BigInt view rejected, tagged Float32 accepted', (() => { const b = new BigInt64Array(4); Object.defineProperty(b, Symbol.toStringTag, {value:'Float64Array'}); const f = new Float32Array(4); Object.defineProperty(f, Symbol.toStringTag, {value:'BigInt64Array'}); return throwsWidth(() => W.microDetune(b, SR, {})) && W.microDetune(f, SR, {amount:0}).left.length === 4; })());
}
console.log(`TOTAL ${pass} PASS, ${fail} FAIL`);
process.exit(fail?1:0);
