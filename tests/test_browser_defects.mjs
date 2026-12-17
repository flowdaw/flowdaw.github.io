import fs from 'node:fs';import vm from 'node:vm';
const ctx={console,Math};ctx.self=ctx;vm.createContext(ctx);
for(const f of ['flowdaw-width.js','flowdaw-finish.js','flowdaw-realtime.js'])vm.runInContext(fs.readFileSync(new URL('../'+f,import.meta.url),'utf8'),ctx);
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
let p=0,f=0;const ok=(n,c)=>{c?p++:f++;console.log((c?'PASS ':'FAIL ')+n)};
ok('rt bypass method name matches module',!html.includes('rtChain.setBypassed')&&html.includes('rtChain.setBypass('));
ok('SafeBoot header updates on fault',html.includes('updateSafeBootHeader'));
ok('undo + invalidation wired',html.includes('undoOut')&&html.includes('markStale'));
const sr=48000,n=sr*2,x=new Float32Array(n);for(let i=0;i<n;i++){const t=i/sr;x[i]=0.5*Math.sin(2*Math.PI*997*t)+0.23*Math.sin(2*Math.PI*4013*t);}
const fin=ctx.FlowDAWFinish.applyFinish(x,x,sr,{amount:100,vibe:'loud',preserve:0.5,inputLufs:-30});
ok('FINISH headroom reported+ceiling held',fin.headroomLimited!==undefined&&fin.peakEstimateDb<=-0.99);
const w=ctx.FlowDAWWidth.microDetune(x,sr,{amount:1,cents:12});const m=ctx.FlowDAWWidth.measure(w.left,w.right);
ok('width mono corr >=0.2 got '+m.correlation.toFixed(3),m.correlation>=0.2);
ok('sidechain attack step valid',!/id="scAtk\d"[^>]*step="0\.5"/.test(html));
ok('stop all + log',html.includes('stopAllPlayback'));
ok('autosave/unsaved warning',html.includes('beforeunload')&&/no autosave/i.test(html));
ok('ruler label thinning',html.includes('labelEvery'));
console.log(p+' PASS '+f+' FAIL');process.exit(f?1:0);
