// Groove/humanize wiring oracle (allprojects-2000-flowdaw): unit golden
// differential vs standalone groove-humanize module + DOM execution of
// every touched control with known signals. Presence/efficacy/leak.
import fs from 'fs'; import vm from 'vm'; import path from 'path';
import {createRequire} from 'module';
import {fileURLToPath} from 'url';
const repo=path.join(path.dirname(fileURLToPath(import.meta.url)),'..')+'/';
let pass=0,fail=0;const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);c?pass++:fail++};
const near=(a,b,e=1e-9)=>Math.abs(a-b)<=e;
// ---- unit: flowdaw-groove.js ----
const G=createRequire(import.meta.url)(repo+'flowdaw-groove.js');
ok(G&&typeof G.createGrooveHumanize==='function'&&typeof G.applyToSchedule==='function','presence: FlowDAWGroove API');
ok(G.PRESET.offsets.length===16&&G.PRESET.scales.length===16&&G.PRESET.stepBeats===0.25,'preset 16 steps @0.25 beats');
ok(G.PRESET.offsets.every(o=>Math.abs(o)<=0.45*0.25),'preset offsets within 0.45*step bound');
const base={groove:{stepBeats:0.25,offsets:[0,0.02,-0.01,0.03],amount:1},
 velocity:{stepBeats:0.25,scales:[1.2,0.8,1,0.9],amount:1},
 humanize:{seed:12345,maxTimingBeats:0.02,maxVelocityDelta:10}};
const cr=G.createGrooveHumanize(base);
ok(cr.ok&&Object.isFrozen(cr.pipeline)&&cr.pipeline.hasGroove&&cr.pipeline.hasVelocity&&cr.pipeline.hasHumanize,'create frozen pipeline, all stages');
const gold=cr.pipeline.applyToEvents([{beat:0,velocity:90},{beat:0.25,velocity:90},{beat:0.5,velocity:90},{beat:0.75,velocity:90}]);
ok(gold.ok&&JSON.stringify(gold.events.map(e=>[e.beat,e.velocity]))===JSON.stringify([[0.014429872,117],[0.265687221,64],[0.47132113,98],[0.787621295,79]]),'golden differential = standalone module vectors '+JSON.stringify(gold.events?.map(e=>[e.beat,e.velocity])));
ok(gold.ok&&JSON.stringify(gold.events.map(e=>[e.grooveOffset,e.velocityScale,e.timingJitter,e.velocityDelta]))===JSON.stringify([[0,1.2,0.014429872,9],[0.02,0.8,-0.004312779,-8],[-0.01,1,-0.01867887,8],[0.03,0.9,0.007621295,-2]]),'provenance measured, exact tuples');
const ord=G.createGrooveHumanize({groove:base.groove,velocity:base.velocity}).pipeline.applyToEvent({beat:0.36,velocity:100},0);
ok(ord.ok&&ord.beat===0.38&&ord.velocity===80,'order law: velocity step from ORIGINAL beat');
const ord2=G.createGrooveHumanize({groove:base.groove,humanize:{seed:12345,maxTimingBeats:0.02,maxVelocityDelta:0}}).pipeline.applyToEvent({beat:0.365,velocity:90},0);
ok(ord2.ok&&ord2.beat===0.399429872,'order law: humanize last');
ok(G.createGrooveHumanize({groove:{stepBeats:0.25,offsets:[0],amount:1},velocity:{stepBeats:0.5,scales:[1],amount:1}}).ok===false,'grid mismatch rejected, never resampled');
ok(G.createGrooveHumanize({groove:{stepBeats:0.25,offsets:[0.2],amount:1}}).ok===false,'offset beyond bound rejected');
ok(G.createGrooveHumanize({humanize:{seed:-1}}).ok===false&&G.createGrooveHumanize({bogus:1}).ok===false,'hostile opts rejected');
const mono=G.createGrooveHumanize({humanize:{seed:12345,maxTimingBeats:0.1,maxVelocityDelta:0}}).pipeline
 .applyToEvents([{beat:0.30,velocity:90},{beat:0.31,velocity:90}]);
ok(mono.ok===false,'monotonicity inversion rejected whole-batch');
// applyToSchedule: identity exact, groove known-signal, reject, silent, hostile
const evs=[{lane:'kick',step:0,time:0,velocity:0.8,accent:false},{lane:'hat',step:2,time:0.25,velocity:0.55,accent:false}];
const idn=G.applyToSchedule(evs,{bpm:120,grooveAmount:0,humanizeAmount:0,seed:0});
ok(idn.ok&&idn.identity===true&&idn.events[0].time===0&&idn.events[1].time===0.25&&idn.events[0].velocity===0.8&&idn.maxAbsOffsetMs===0,'schedule identity exact pass-through (defaults)');
const grv=G.applyToSchedule(evs,{bpm:120,grooveAmount:1,humanizeAmount:0,seed:0});
ok(grv.ok&&near(grv.events[0].time,0)&&near(grv.events[0].velocity,108/127),'groove kick step0: t=0 vel 102->108/127 got '+grv.events?.[0].velocity);
ok(grv.ok&&near(grv.events[1].time,0.253)&&near(grv.events[1].velocity,66/127),'groove hat step2: t=0.253s (+0.006 beat) vel 70->66/127 got '+grv.events?.[1].time);
ok(grv.ok&&near(grv.maxAbsOffsetMs,3,1e-6),'measured maxAbsOffsetMs=3 got '+grv.maxAbsOffsetMs);
const rej=G.applyToSchedule([{lane:'kick',step:0,time:0,velocity:1,accent:true}],{bpm:120,grooveAmount:1,humanizeAmount:0,seed:0});
ok(rej.ok===false&&!rej.events&&/never clamped/.test(rej.error),'accent overflow rejects whole batch, no partial, labelled: '+rej.error);
const sil=G.applyToSchedule([{lane:'hat',step:0,time:0,velocity:0},{lane:'kick',step:4,time:0.5,velocity:0.8}],{bpm:120,grooveAmount:0,humanizeAmount:1,seed:7});
const direct=G.createGrooveHumanize({humanize:{seed:7,maxTimingBeats:0.03,maxVelocityDelta:8}}).pipeline.applyToEvent({beat:5,velocity:102},1);
ok(sil.ok&&sil.events[0].time===0&&sil.events[0].velocity===0,'silent vel=0 event untouched (no fake audibility)');
ok(sil.ok&&direct.ok&&near(sil.events[1].time,(direct.beat-4)*0.5)&&near(sil.events[1].velocity,direct.velocity/127),'humanize index = full-list position, cycle-shift origin exact');
const h1=G.applyToSchedule(evs,{bpm:120,grooveAmount:0.5,humanizeAmount:1,seed:7});
const h2=G.applyToSchedule(evs,{bpm:120,grooveAmount:0.5,humanizeAmount:1,seed:7});
ok(h1.ok&&JSON.stringify(h1.events)===JSON.stringify(h2.events),'deterministic repeat byte-identical');
ok(G.applyToSchedule(evs,{bpm:NaN,grooveAmount:1,humanizeAmount:0,seed:0}).ok===false,'hostile bpm rejected');
ok(G.applyToSchedule([{lane:'kick',time:0.5,velocity:0.8},{lane:'kick',time:0,velocity:0.8}],{bpm:120,grooveAmount:1,humanizeAmount:0,seed:0}).ok===false,'unsorted schedule rejected, never sorted');
ok(G.applyToSchedule(evs,{bpm:120,grooveAmount:2,humanizeAmount:0,seed:0}).ok===false,'amount>1 rejected, never clamped');
const before=JSON.stringify(evs);G.applyToSchedule(evs,{bpm:120,grooveAmount:1,humanizeAmount:1,seed:3});
ok(JSON.stringify(evs)===before,'leak: input events unmutated');
// ---- DOM execution of index.html controls ----
const html=fs.readFileSync(repo+'index.html','utf8');
ok(html===fs.readFileSync(repo+'docs/index.html','utf8'),'root===docs index byte-identical');
ok(fs.readFileSync(repo+'flowdaw-groove.js','utf8')===fs.readFileSync(repo+'docs/flowdaw-groove.js','utf8'),'root===docs groove.js byte-identical');
ok(!/qleebo/i.test(fs.readFileSync(repo+'flowdaw-groove.js','utf8')),'zero foreign refs in groove.js');
class El{constructor(tag='div',id=''){this.tagName=tag.toUpperCase();this.id=id;this.children=[];this.style={};this.dataset={};this.classList={add(){},remove(){},toggle(){}};this._l={};this.textContent='';this.innerHTML='';this.value='';this.checked=false;this.disabled=false;this.files=[];this.width=720;this.height=120;this.scrollTop=0;this.scrollHeight=0}
 appendChild(c){this.children.push(c);return c}setAttribute(k,v){this[k]=v}getAttribute(k){return this[k]}addEventListener(t,f){(this._l[t]??=[]).push(f)}removeEventListener(){}
 getBoundingClientRect(){return{left:0,width:800,height:100,top:0}}getContext(){return new Proxy({},{get:(o,p)=>p==='canvas'?this:(()=>{}),set:()=>true})}click(){}remove(){}querySelectorAll(){return[]}querySelector(){return null}}
const els={};
for(const m of html.matchAll(/<(\w+)[^>]*id="([^"]+)"([^>]*)>/g)){const e=new El(m[1],m[2]);const a=m[3]+m[0];const v=a.match(/value="([^"]*)"/);if(v)e.value=v[1];if(/checked/.test(a))e.checked=true;if(/\bdisabled\b/.test(a))e.disabled=true;els[m[2]]=e}
for(const m of html.matchAll(/<select[^>]*id="([^"]+)"[^>]*>(.*?)<\/select>/gs)){const o=[...m[2].matchAll(/<option([^>]*)>([^<]*)/g)];const s=o.find(x=>/selected/.test(x[1]))||o[0];if(s){const v=s[1].match(/value="([^"]*)"/);els[m[1]].value=v?v[1]:s[2].trim()}}
async function fire(id,type='click'){const el=els[id];if(!el)return['missing '+id];const ev={target:el,currentTarget:el,preventDefault(){}};const errs=[];for(const f of el._l[type]||[]){try{await f(ev)}catch(e){errs.push(e.message)}}return errs}
const starts=[],gains=[],blobs=[];
class P{constructor(v=0){this.value=v;this.setVals=[]}setValueAtTime(v){this.value=v;this.setVals.push(v)}linearRampToValueAtTime(v){this.value=v}exponentialRampToValueAtTime(v){this.value=v}setValueCurveAtTime(c){this.curve=c}cancelScheduledValues(){}}
class N{constructor(){this.gain=new P(1);this.pan=new P(0);this.frequency=new P(440);this.Q=new P(1);this.threshold=new P(-24);this.ratio=new P(4);this.attack=new P(.01);this.release=new P(.1);this.knee=new P(6);this.type='';this.buffer=null;this.onended=null}connect(n){return n}disconnect(){}start(w){starts.push(w)}stop(){}}
class B{constructor(ch,len,sr){this.numberOfChannels=ch;this.length=len;this.sampleRate=sr;this.duration=len/sr;this._d=Array.from({length:ch},()=>new Float32Array(len))}getChannelData(c){return this._d[c]}copyToChannel(d,c){this._d[c].set(d)}}
class Ctx{constructor(){this.currentTime=0;this.sampleRate=48000;this.destination=new N();this.state='running'}resume(){return Promise.resolve()}createBuffer(ch,l,sr){return new B(ch,l,sr)}createBufferSource(){return new N()}createGain(){const n=new N();gains.push(n);return n}createStereoPanner(){return new N()}createOscillator(){return new N()}createBiquadFilter(){return new N()}createDynamicsCompressor(){return new N()}createAnalyser(){const n=new N();n.fftSize=2048;n.getFloatTimeDomainData=a=>a.fill(0);return n}decodeAudioData(){return Promise.reject(new Error('stub'))}}
class BlobStub{constructor(parts){this.parts=parts;blobs.push(this)}}
const store={};const sb={console,Math,JSON,Promise,Float32Array,Float64Array,Uint8Array,ArrayBuffer,DataView,BigInt,Blob:BlobStub,URL:{createObjectURL:()=>'blob:x',revokeObjectURL(){}},setTimeout,clearTimeout,setInterval,clearInterval,requestAnimationFrame:cb=>setTimeout(()=>cb(Date.now()),16),cancelAnimationFrame:clearTimeout,performance:{now:()=>Date.now()},localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>store[k]=v,removeItem:k=>delete store[k]},navigator:{},Worker:undefined,AudioContext:Ctx,webkitAudioContext:Ctx,innerWidth:1200,location:{href:'https://flowdaw.github.io/',protocol:'https:'}};
sb.window=sb;sb.globalThis=sb;sb.self=sb;sb.document={getElementById:id=>els[id]??null,createElement:t=>new El(t),querySelectorAll:()=>[],querySelector:()=>null,body:new El('body'),addEventListener(){}};sb.addEventListener=()=>{};
vm.createContext(sb);const loadErrs=[];
for(const src of [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m=>m[1]))try{vm.runInContext(fs.readFileSync(repo+'docs/'+src,'utf8'),sb,{filename:src})}catch(e){loadErrs.push(src+':'+e.message)}
for(const s of [...html.matchAll(/<script>(.*?)<\/script>/gs)].map(m=>m[1]))try{vm.runInContext(s,sb)}catch(e){loadErrs.push(e.message)}
ok(loadErrs.length===0,'page loads no errors '+loadErrs);
ok(!!els.grooveAmt&&!!els.humanizeAmt&&!!els.grooveSeed&&!!els.grooveState,'groove controls present in sequencer surface');
ok(els.grooveAmt.value==='0'&&els.humanizeAmt.value==='0'&&els.grooveSeed.value==='0','defaults identity (0/0/0)');
ok(/off/i.test(els.grooveState.textContent),'grooveState honest off readout: '+els.grooveState.textContent);
async function seqCapture(){starts.length=0;gains.length=0;const e=await fire('seqPlay');return{errs:e,starts:[...starts],gains:gains.map(g=>g.gain.setVals[0])}}
const cap0=await seqCapture();
ok(cap0.errs.length===0&&cap0.starts.length===14,'identity seqPlay 14 hits no error '+cap0.errs+' n='+cap0.starts.length);
ok(near(cap0.starts[0],0.06)&&near(cap0.gains[0],0.72),'identity first kick t=0.06 gain=0.9*0.8=0.72 got '+cap0.starts[0]+'/'+cap0.gains[0]);
els.grooveAmt.value='1';let errs=await fire('grooveAmt','input');
ok(errs.length===0&&els.grooveVal.textContent==='100%','groove slider input executes, label 100% '+errs);
ok(/ms/.test(els.grooveState.textContent),'grooveState measured ms readout: '+els.grooveState.textContent);
const cap1=await seqCapture();
ok(cap1.starts.length===14&&near(cap1.gains[0],0.9*108/127,1e-9),'grooved kick gain 0.9*108/127 got '+cap1.gains[0]);
ok(cap1.starts.some(t=>near(t,0.313,1e-9)),'grooved hat step2 start 0.06+0.253=0.313 in '+cap1.starts.map(t=>t.toFixed(3)).join(','));
ok(els.log.children.some(c=>/groove 100%/i.test(c.textContent)),'log labels groove amount on play');
els.humanizeAmt.value='1';await fire('humanizeAmt','input');
els.grooveSeed.value='7';errs=await fire('grooveSeed','input');
ok(errs.length===0&&/seed 7/.test(els.grooveState.textContent),'humanize+seed controls execute, state seed 7: '+els.grooveState.textContent);
const cap2=await seqCapture(),cap3=await seqCapture();
ok(JSON.stringify(cap2.starts)===JSON.stringify(cap3.starts)&&JSON.stringify(cap2.gains)===JSON.stringify(cap3.gains),'humanized playback deterministic repeat');
ok(JSON.stringify(cap2.starts)!==JSON.stringify(cap1.starts),'humanize actually moves hits (efficacy)');
// loop-lock path with groove on
starts.length=0;errs=await fire('dawPlay');await new Promise(r=>setTimeout(r,80));
ok(errs.length===0&&starts.length>0,'loop-lock transport Play schedules grooved drums n='+starts.length+' '+errs);
await fire('dawStop');
// persistence: project save/load + autosave snapshot
blobs.length=0;errs=await fire('projSave');await new Promise(r=>setTimeout(r,80));
const saved=blobs.length?String(blobs[blobs.length-1].parts[0]):'';
ok(errs.length===0&&/"grooveAmt":\s*1/.test(saved)&&/"humanizeAmt":\s*1/.test(saved)&&/"grooveSeed":\s*7/.test(saved),'project JSON carries groove params '+errs);
els.grooveAmt.value='0';await fire('grooveAmt','input');els.grooveSeed.value='0';await fire('grooveSeed','input');
els.projFile.files=[{text:async()=>saved}];errs=await fire('projFile','change');await new Promise(r=>setTimeout(r,50));
ok(errs.length===0&&els.grooveAmt.value==='1'&&els.grooveSeed.value==='7','project load restores groove controls '+errs+' amt='+els.grooveAmt.value+' seed='+els.grooveSeed.value);
errs=await fire('grooveAmt','change');await new Promise(r=>setTimeout(r,750));
ok(errs.length===0&&/"grooveAmt":1/.test(store['flowdaw-autosave-v1']||''),'autosave snapshot carries grooveAmt after change-commit');
// reset to identity = exact identity capture on same (post-load) pattern;
// note project load resets lane velocities to default (pre-existing), so
// baseline is captured post-load, times must still equal original cap0.
els.grooveAmt.value='0';await fire('grooveAmt','input');els.humanizeAmt.value='0';await fire('humanizeAmt','input');els.grooveSeed.value='0';await fire('grooveSeed','input');
const capA=await seqCapture();
els.grooveAmt.value='1';await fire('grooveAmt','input');await seqCapture();
els.grooveAmt.value='0';await fire('grooveAmt','input');
const cap4=await seqCapture();
ok(JSON.stringify(cap4.starts)===JSON.stringify(capA.starts)&&JSON.stringify(cap4.gains)===JSON.stringify(capA.gains)&&JSON.stringify(cap4.starts)===JSON.stringify(cap0.starts),'reset to 0/0/0 = exact identity playback (leak-free)');
console.log(`\n${pass} pass, ${fail} fail`);process.exit(fail?1:0);
