// All-functions runtime oracle: executes index.html in DOM stub, clicks core
// functions, checks RMS on known signals. Presence/efficacy/leak.
import fs from 'fs'; import vm from 'vm'; import path from 'path';
import {fileURLToPath} from 'url';
const repo=path.join(path.dirname(fileURLToPath(import.meta.url)),'..')+'/';
const html=fs.readFileSync(repo+'index.html','utf8');
let pass=0,fail=0; const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);c?pass++:fail++};
ok(html===fs.readFileSync(repo+'docs/index.html','utf8'),'root===docs byte-identical');
ok(!/qleebo/i.test(html),'zero foreign refs');
class El{constructor(tag='div',id=''){this.tagName=tag.toUpperCase();this.id=id;this.children=[];this.style={};this.dataset={};this.classList={add(){},remove(){},toggle(){}};this._l={};this.textContent='';this.innerHTML='';this.value='';this.checked=false;this.disabled=false;this.files=[];this.width=720;this.height=120;this.scrollTop=0;this.scrollHeight=0}
 appendChild(c){this.children.push(c);return c} setAttribute(k,v){this[k]=v} getAttribute(k){return this[k]} addEventListener(t,f){(this._l[t]??=[]).push(f)} removeEventListener(){}
 getBoundingClientRect(){return{left:0,width:800,height:100,top:0}} getContext(){return new Proxy({},{get:(o,p)=>p==='canvas'?this:(()=>{}),set:()=>true})} click(){} remove(){} querySelectorAll(){return[]} querySelector(){return null}}
const els={};
for(const m of html.matchAll(/<(\w+)[^>]*id="([^"]+)"([^>]*)>/g)){const e=new El(m[1],m[2]);const a=m[3]+m[0];const v=a.match(/value="([^"]*)"/);if(v)e.value=v[1];if(/checked/.test(a))e.checked=true;if(/\bdisabled\b/.test(a))e.disabled=true;els[m[2]]=e}
for(const m of html.matchAll(/<select[^>]*id="([^"]+)"[^>]*>(.*?)<\/select>/gs)){const o=[...m[2].matchAll(/<option([^>]*)>([^<]*)/g)];const s=o.find(x=>/selected/.test(x[1]))||o[0];if(s){const v=s[1].match(/value="([^"]*)"/);els[m[1]].value=v?v[1]:s[2].trim()}}
async function fire(id,type='click'){const el=els[id];if(!el)return['missing '+id];const ev={target:el,currentTarget:el,preventDefault(){}};const errs=[];for(const f of el._l[type]||[]){try{await f(ev)}catch(e){errs.push(e.message)}}return errs}
class P{constructor(v=0){this.value=v}setValueAtTime(v){this.value=v}linearRampToValueAtTime(v){this.value=v}exponentialRampToValueAtTime(v){this.value=v}setValueCurveAtTime(c){this.curve=c}cancelScheduledValues(){}}
class N{constructor(){this.gain=new P(1);this.pan=new P(0);this.frequency=new P(440);this.Q=new P(1);this.threshold=new P(-24);this.ratio=new P(4);this.attack=new P(.01);this.release=new P(.1);this.knee=new P(6);this.type='';this.buffer=null;this.onended=null}connect(n){return n}disconnect(){}start(){}stop(){}}
class B{constructor(ch,len,sr){this.numberOfChannels=ch;this.length=len;this.sampleRate=sr;this.duration=len/sr;this._d=Array.from({length:ch},()=>new Float32Array(len))}getChannelData(c){return this._d[c]}copyToChannel(d,c){this._d[c].set(d)}}
class Ctx{constructor(){this.currentTime=0;this.sampleRate=48000;this.destination=new N();this.state='running'}resume(){return Promise.resolve()}createBuffer(ch,l,sr){return new B(ch,l,sr)}createBufferSource(){return new N()}createGain(){return new N()}createStereoPanner(){return new N()}createOscillator(){return new N()}createBiquadFilter(){return new N()}createDynamicsCompressor(){return new N()}createAnalyser(){const n=new N();n.fftSize=2048;n.getFloatTimeDomainData=a=>a.fill(0);return n}decodeAudioData(){return Promise.reject(new Error('stub'))}}
const store={};const sb={console,Math,JSON,Promise,Float32Array,Float64Array,Uint8Array,ArrayBuffer,DataView,BigInt,Blob:globalThis.Blob,URL:{createObjectURL:()=>'blob:x',revokeObjectURL(){}},setTimeout,clearTimeout,setInterval,clearInterval,requestAnimationFrame:cb=>setTimeout(()=>cb(Date.now()),16),cancelAnimationFrame:clearTimeout,performance:{now:()=>Date.now()},localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>store[k]=v,removeItem:k=>delete store[k]},navigator:{},Worker:undefined,AudioContext:Ctx,webkitAudioContext:Ctx,innerWidth:1200,location:{href:'https://flowdaw.github.io/',protocol:'https:'}};
sb.window=sb;sb.globalThis=sb;sb.self=sb;sb.document={getElementById:id=>els[id]??null,createElement:t=>new El(t),querySelectorAll:()=>[],querySelector:()=>null,body:new El('body'),addEventListener(){}};sb.addEventListener=()=>{};
vm.createContext(sb);const loadErrs=[];
for(const src of [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m=>m[1]))try{vm.runInContext(fs.readFileSync(repo+'docs/'+src,'utf8'),sb,{filename:src})}catch(e){loadErrs.push(src+':'+e.message)}
for(const s of [...html.matchAll(/<script>(.*?)<\/script>/gs)].map(m=>m[1]))try{vm.runInContext(s,sb)}catch(e){loadErrs.push(e.message)}
ok(loadErrs.length===0,'page loads no errors '+loadErrs);
ok(els.dawTracks.children.length===4,'timeline 4 tracks rendered');
ok(els.mixer.children.length===4,'mixer 4 strips rendered');
ok(els.pianoGrid.children.length>0,'piano grid rendered');
ok(els.seqGrid.children.length===4,'sequencer 4 rows rendered');
ok(els.dawPlay.disabled===false,'transport Play enabled on load (loop-lock content exists)');
// RMS known signals via FlowDAWPro.rmsDb
const sine=Float32Array.from({length:48000},(_,i)=>0.5*Math.sin(2*Math.PI*997*i/48000));
const sq=new Float32Array(48000).fill(0.5), sil=new Float32Array(4800);
ok(Math.abs(sb.FlowDAWPro.rmsDb(sine)-(-9.03))<0.05,'RMS sine amp0.5 = -9.03 dBFS got '+sb.FlowDAWPro.rmsDb(sine));
ok(Math.abs(sb.FlowDAWPro.rmsDb(sq)-(-6.02))<0.01,'RMS square 0.5 = -6.02 dBFS got '+sb.FlowDAWPro.rmsDb(sq));
ok(sb.FlowDAWPro.rmsDb(sil)===-Infinity,'RMS silence = -inf (no fake meter)');
// demo -> source/clip/meters (regression: codecDet scope)
let errs=await fire('demo');await new Promise(r=>setTimeout(r,100));
ok(errs.length===0,'demo click no error '+errs);
ok(/demo tone/.test(els.srcInfo.textContent),'demo loaded: '+els.srcInfo.textContent);
ok(els.process.disabled===false&&els.playIn.disabled===false,'process/playIn enabled after demo');
ok(/dBFS/.test(els.mInRms?.textContent||''),'input RMS meter shown: '+(els.mInRms?.textContent));
ok(els.dawPlay.disabled===false,'DAW Play enabled with clip');
for(const id of ['dawPlay','dawStop','dawStart','pianoPlay','seqPlay','seqEuclid','markerAdd','metroToggle','undoBtn','redoBtn','projSave','projExport']){
 errs=await fire(id);await new Promise(r=>setTimeout(r,120));ok(errs.length===0,id+' click no error '+errs);}
errs=await fire('process');for(let i=0;i<100&&els.playOut.disabled;i++)await new Promise(r=>setTimeout(r,200));
ok(errs.length===0,'process no error '+errs);
ok(/dBFS/.test(els.mRms.textContent),'output RMS after process: '+els.mRms.textContent);
ok(els.playOut.disabled===false&&els.download.disabled===false,'playOut/download enabled after process');
errs=await fire('playOut');ok(errs.length===0,'playOut no error '+errs);
errs=await fire('download');await new Promise(r=>setTimeout(r,300));ok(errs.length===0,'download/export no error '+errs);
console.log(`\n${pass} pass, ${fail} fail`);process.exit(fail?1:0);
