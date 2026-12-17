// Oracle: pro DAW functions + graphics (Manager 2026-12-17 17:40 CET
// "flowdaw has too simple daw functions and graphics").
// Presence/efficacy/leak: every new control wired, envelope/automation/
// metronome/tap math measured numerically, playback AND export use the
// envelope, no fake meters, AUTO OPTIMAL hierarchy intact, no foreign refs.
// Run: node tests/test_pro_daw.mjs
import fs from 'node:fs';
let n=0,fails=0;
const ok=(c,m)=>{if(c){n++;console.log('PASS',m);}else{fails++;console.log('FAIL',m);}};
const near=(a,b,e=1e-6)=>Math.abs(a-b)<=e;
const root=new URL('../',import.meta.url);
const html=fs.readFileSync(new URL('index.html',root),'utf8');
const docs=fs.readFileSync(new URL('docs/index.html',root),'utf8');
ok(html===docs,'root index.html === docs/index.html byte-identical');
ok(!new RegExp('q'+'leebo','i').test(html),'zero foreign-product refs');
ok(html.includes('[0] trim/DC')&&html.includes('[7] glue'),'AUTO OPTIMAL hierarchy [0]-[7] intact');

// --- new controls present + wired (id referenced in JS) ---
const ids=['markerAdd','markerClear','markerList','metroToggle','tapTempo','undoBtn','redoBtn',
 'tlZoom','snapToggle','autosaveState','autosaveRestore','autosaveClear',
 'clipGain','clipFadeIn','clipFadeOut','clipInspectorState','autoLane','autoClear','autoState2','pianoVel'];
for(const id of ids){
  ok(html.includes(`id="${id}"`),`control present #${id}`);
  ok(html.includes(`$("${id}")`),`control wired #${id}`);
}
// pro graphics tokens
for(const tok of ['.transport{','led','markerflag','.strip{','blackkey','clipfade','autolane','colorbar','@media'])
  ok(html.includes(tok),`graphics token ${tok}`);

// --- pure math extracted and measured ---
const m=html.match(/\/\*PRO-MATH-START\*\/([\s\S]*?)\/\*PRO-MATH-END\*\//);
ok(!!m,'PRO-MATH block present');
const P=m?new Function(m[1]+';return FlowDAWPro;')():{};
if(m){
  ok(near(P.dbToLin(0),1)&&near(P.dbToLin(-6),0.501187,1e-5)&&near(P.dbToLin(6),1.995262,1e-5),'clip gain dB->lin measured');
  // fade-in midpoint = 0.5 of clip gain, fade-out end = 0, middle = full
  const clip={duration:10,gainDb:0,fadeIn:2,fadeOut:2};
  ok(near(P.envelopeAt(clip,[],1),0.5),'fade-in midpoint envelope 0.5');
  ok(near(P.envelopeAt(clip,[],5),1),'envelope middle = 1');
  ok(near(P.envelopeAt(clip,[],10),0),'fade-out end = 0');
  ok(near(P.envelopeAt({...clip,gainDb:-6},[],5),0.501187,1e-5),'clip gain applied in envelope');
  ok(P.envelopeAt(clip,[],-1)===0&&P.envelopeAt(clip,[],11)===0,'envelope zero outside clip (leak)');
  // automation interpolation in dB, clamped ends
  const pts=[{t:0,db:0},{t:4,db:-12},{t:8,db:0}];
  ok(near(P.automationDbAt(pts,2),-6)&&near(P.automationDbAt(pts,6),-6),'automation linear interp -6dB midpoints');
  ok(near(P.automationDbAt(pts,-5),0)&&near(P.automationDbAt(pts,99),0),'automation clamps outside points');
  ok(near(P.envelopeAt({duration:10,gainDb:0,fadeIn:0,fadeOut:0},pts,2),P.dbToLin(-6)),'automation multiplies envelope');
  ok(P.automationDbAt([],3)===0,'empty automation = 0 dB (unity, not fake)');
  // tap tempo: taps every 500ms = 120 BPM; stale gap resets
  ok(P.tapBpm([0,500,1000,1500])===120,'tap tempo 500ms -> 120 BPM');
  ok(P.tapBpm([0,400,800])===150,'tap tempo 400ms -> 150 BPM');
  ok(P.tapBpm([1000])===null&&P.tapBpm([0,5000])===null,'tap tempo needs 2 fresh taps');
  // metronome beats: 120bpm, pos 0, 8s project = 16 beats, accents every 4
  const beats=P.beatTimes(0,8,120);
  ok(beats.length===16&&beats[0].accent&&!beats[1].accent&&beats[4].accent,'metronome 16 beats/8s@120, bar accents');
  ok(near(beats[1].t,0.5)&&near(beats[15].t,7.5),'metronome beat times exact');
  ok(P.beatTimes(2.2,4,120)[0].t===2.5,'metronome starts at next beat after playhead');
  ok(P.beatTimes(0,8,9999).length<=64,'metronome bounded (no runaway scheduling)');
  // markers sorted + deduped within 10ms
  const mk=P.sortMarkers([{t:4,name:'B'},{t:0,name:'A'},{t:4.005,name:'dup'}]);
  ok(mk.length===2&&mk[0].name==='A'&&mk[1].name==='B','markers sorted + deduped');
  ok(P.nextMarkerName(0)==='Intro'&&P.nextMarkerName(1)==='Verse','section marker names');
  ok(near(P.peakDb([0,0.5,-0.25]),-6.0206,1e-3),'clip peak dB measured');
  ok(P.peakDb([0,0])===-Infinity,'silence peak -inf (honest, no fake meter)');
}
// --- efficacy wiring: playback + export actually use envelope/metronome ---
ok(html.includes('FlowDAWPro.envelopeAt')&&html.includes('envGain'),'playback schedule applies clip envelope node');
ok((html.match(/envelopeAt/g)||[]).length>=3,'envelope used in playback, export and inspector (not display-only)');
ok(html.includes('FlowDAWPro.beatTimes')&&html.includes('metroClick'),'metronome scheduled in transport');
ok(html.includes('localStorage')&&html.includes('flowdaw-autosave-v1'),'autosave persists to localStorage');
ok(html.includes('dawCommit')&&html.includes('dawUndo')&&html.includes('dawRedo'),'undo/redo history wired');
ok(html.includes('t.color')&&html.includes('TRACK_COLORS'),'track colours in state + render');
ok(html.includes('pianoVel')&&/velocity:/.test(html),'piano velocity control feeds note creation');
// DAW-first identity: arrangement before any mix-assist, own palette
ok(html.indexOf('id="dawHeading"')<html.indexOf('id="autoOptimal"'),'DAW arrangement section before mix-assist (DAW-first)');
ok(html.includes('#ffb454')&&html.includes('#2dd4bf'),'own amber/teal palette present');
ok(!/#7c4dff|#b388ff|#5b2a86/i.test(html),'no borrowed purple/gloss palette hexes');
ok(html.includes('Mix assist'),'mix assist subordinate naming');
console.log(`\n${n} pass, ${fails} fail`);
process.exit(fails?1:0);
