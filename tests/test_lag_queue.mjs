// Oracle: lag queue — validate / Stage6 space / Stage7 true-peak off
// main thread (worker jobs + index wiring), layers/sub/air no pre-copy,
// mixer seek offset without full copies + seek coalescing + no mixer
// DOM rebuild per fader tick. RED first (constitutional).
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let n = 0; const ok = (c, m) => { assert(c, m); n++; console.log('PASS', m); };
const idx = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const W = require('../flowdaw-worker.js');
const MX = require('../flowdaw-mixer.js');

// --- worker job registry covers the lag queue ---
{
  const cfg = W.applyJobConfig('https://flowdaw.github.io/');
  for (const [job, path] of [['validate','FlowDAWValidation.validate'],
      ['systemSim','FlowDAWValidation.systemSimReport'],
      ['integratedLufs','FlowDAWValidation.integratedLufs'],
      ['space','FlowDAWSpace.processSpace'],
      ['truePeak','FlowDAWTruePeak.processTruePeakLimiter'],
      ['layers','FlowDAWLayers.separate'],
      ['subComp','FlowDAWSubComp.process'],
      ['airComp','FlowDAWSubComp.processAir']])
    ok(cfg.jobs[job] === path, 'worker job ' + job + ' -> ' + path);
}
// --- index wiring: bridge + no sync heavy calls outside fallback map ---
{
  ok(idx.includes('window.__flowdawRunJob'), 'index exposes __flowdawRunJob bridge for early handlers');
  for (const name of ['"space"','"truePeak"','"validate"','"systemSim"'])
    ok(idx.includes('runJob(' + name) || idx.includes('__flowdawRunJob(' + name) ||
       idx.includes('runHeavy(' + name), 'index routes ' + name + ' via worker job');
  const count = s => idx.split(s).length - 1;
  // each sync entry point may appear only as the labelled fallback twin
  ok(count('FlowDAWSpace.processSpace(') <= 1, 'space sync call only in fallback (' + count('FlowDAWSpace.processSpace(') + ')');
  ok(count('FlowDAWTruePeak.processTruePeakLimiter(') <= 1, 'truepeak sync call only in fallback (' + count('FlowDAWTruePeak.processTruePeakLimiter(') + ')');
  ok(count('FlowDAWValidation.validate(') <= 1, 'validate sync call only in fallback (' + count('FlowDAWValidation.validate(') + ')');
  ok(count('FlowDAWValidation.systemSimReport(') <= 1, 'systemSim sync call only in fallback (' + count('FlowDAWValidation.systemSimReport(') + ')');
  ok(count('FlowDAWValidation.integratedLufs(') <= 1, 'integratedLufs sync only in fallback (' + count('FlowDAWValidation.integratedLufs(') + ')');
  ok(!idx.includes('may still freeze the tab and are not cancellable'),
     'stale freeze warning removed/updated honestly');
}
// --- layers/sub/air: no Float64 pre-copy on main thread (pack copies) ---
{
  ok(!idx.includes('runJob("layers",[Float64Array.from'), 'layers passes channel without Float64 pre-copy');
  ok(!/const chans=base\.chans\.map\(c=>Float64Array\.from\(c\)\);\s*\n\s*const r=kind/.test(idx),
     'sub/air passes channels without Float64 pre-copy');
}
// --- mixer seek: offset process, no copy, bit-equal to sliced input ---
{
  ok(typeof MX.Mixer.prototype.processAt === 'function', 'Mixer.processAt exists');
  ok(typeof MX.createSeekCoalescer === 'function', 'createSeekCoalescer exists');
  const sr = 48000, len = 96000, seek = 30000, frames = 20000;
  const mk = () => { const m = new MX.Mixer({ sampleRate: sr });
    m.addChannel('a', { faderDb: -3, pan: 0.2 }); m.addChannel('b', { faderDb: -6, pan: -0.4 }); return m; };
  const L = Float32Array.from({ length: len }, (_, i) => 0.5 * Math.sin(i * 0.01));
  const R = Float32Array.from({ length: len }, (_, i) => 0.4 * Math.cos(i * 0.013));
  const inputs = [{ L, R }, { L: R, R: L }];
  const oL1 = new Float32Array(frames), oR1 = new Float32Array(frames);
  const done = mk().processAt(inputs, oL1, oR1, frames, seek);
  const sliced = inputs.map(c => ({ L: c.L.slice(seek), R: c.R.slice(seek) }));
  const oL2 = new Float32Array(frames), oR2 = new Float32Array(frames);
  mk().process(sliced, oL2, oR2, frames);
  ok(done === frames, 'processAt processed all frames from seek offset');
  ok(oL1.every((v, i) => v === oL2[i]) && oR1.every((v, i) => v === oR2[i]),
     'processAt bit-identical to sliced-copy process (no copy needed)');
  ok(L[seek] === Math.fround(0.5 * Math.sin(seek * 0.01)), 'processAt does not mutate input');
  // hostile offsets fail closed / clamp, never throw or read OOB garbage
  const oL3 = new Float32Array(100), oR3 = new Float32Array(100);
  ok(mk().processAt(inputs, oL3, oR3, 100, len + 5000) === 0, 'seek past end -> 0 frames');
  ok(mk().processAt(inputs, oL3, oR3, 100, -5) === 100, 'negative seek clamped to 0');
  ok(mk().processAt(inputs, oL3, oR3, 100, NaN) === 100, 'NaN seek clamped to 0');
  ok(mk().processAt(inputs, oL3, oR3, 100000, len - 50) === 50, 'frames clamped to remaining after seek');
  // metamorphic: offset 0 == process
  const oL4 = new Float32Array(frames), oR4 = new Float32Array(frames);
  const oL5 = new Float32Array(frames), oR5 = new Float32Array(frames);
  mk().processAt(inputs, oL4, oR4, frames, 0); mk().process(inputs, oL5, oR5, frames);
  ok(oL4.every((v, i) => v === oL5[i]), 'processAt offset 0 == process (metamorphic)');
}
// --- seek coalescer: scrub storm -> one apply per frame, latest wins ---
{
  const framesQ = []; const applied = [];
  const c = MX.createSeekCoalescer(p => applied.push(p), cb => framesQ.push(cb));
  for (let i = 0; i < 50; i++) c.seek(i / 10);
  ok(framesQ.length === 1, '50 scrub seeks queue exactly 1 frame callback');
  ok(applied.length === 0, 'nothing applied before frame');
  framesQ.shift()();
  ok(applied.length === 1 && applied[0] === 4.9, 'latest seek wins, applied once (' + applied + ')');
  c.seek(1); c.cancel(); framesQ.shift()();
  ok(applied.length === 1, 'cancel drops pending seek');
  c.seek(2); c.flush();
  ok(applied.length === 2 && applied[1] === 2, 'flush applies immediately');
  framesQ.shift()();
  ok(applied.length === 2, 'flushed seek not re-applied on frame');
}
// --- index: no full mixer DOM rebuild per fader/pan/vol tick ---
{
  ok(!/fader\.addEventListener\("input",\(\)=>\{[^}]*renderMixer\(\)/.test(idx),
     'mixer fader tick does not rebuild mixer DOM');
  ok(!/pan\.addEventListener\("input",\(\)=>\{[^}]*renderMixer\(\)/.test(idx),
     'mixer pan tick does not rebuild mixer DOM');
  ok(!/vol\.addEventListener\("input",\(\)=>\{[^}]*renderMixer\(\)/.test(idx),
     'track vol tick does not rebuild mixer DOM');
  ok(idx.includes('createSeekCoalescer'), 'index dawSeek uses seek coalescer');
}
console.log('\n' + n + ' PASS 0 FAIL');
