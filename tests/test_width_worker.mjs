// Oracle: width measure off main thread (lag-queue red: measure() ran
// sync after worker render on whole file). RED first: job unregistered,
// handler calls FlowDAWWidth.measure directly outside fallback map.
// Run: node tests/test_width_worker.mjs
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let n = 0;
const ok = (c, m) => { assert(c, m); n++; console.log('PASS', m); };
const idx = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const docsIdx = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
const W = require('../flowdaw-worker.js');
import vm from 'node:vm';
const _ctx={console,Math,Float32Array,Float64Array,Number,Error};_ctx.self=_ctx;vm.createContext(_ctx);
vm.runInContext(readFileSync(new URL('../flowdaw-width.js',import.meta.url),'utf8'),_ctx);
const Width=_ctx.FlowDAWWidth;

const cfg = W.applyJobConfig('https://flowdaw.github.io/');
ok(cfg.jobs.widthMeasure === 'FlowDAWWidth.measure', 'widthMeasure job registered');
ok(cfg.modules.some(m => m.url.endsWith('/flowdaw-width.js')), 'worker already loads width module');
ok(cfg.modules.length === 22, 'module count 22 (listen added by listen-delta slice)');
ok(W.buildWorkerSource(cfg).includes('widthMeasure'), 'worker source carries widthMeasure');
ok(idx.includes('runJob("widthMeasure"'), 'width handler routes measure via runJob');
ok([...idx.matchAll(/FlowDAWWidth\.measure/g)].length === 1,
  'measure direct call only in fallback map (leak: no sync handler call)');
ok(idx.includes('widthMeasure:(...a)=>FlowDAWWidth.measure(...a)'),
  'widthMeasure fallback is identical sync call');
ok(idx === docsIdx, 'root index = docs index byte-identical');
ok(readFileSync(new URL('../flowdaw-worker.js', import.meta.url), 'utf8') ===
   readFileSync(new URL('../docs/flowdaw-worker.js', import.meta.url), 'utf8'),
   'docs worker copy identical');

// Efficacy: wire-shaped pack/unpack -> measure identical to direct, known vectors.
function wireMeasure(L, R) {
  const packed = W.packValue([L, R]);
  const args = W.unpackValue(packed.packed);
  return Width.measure(args[0], args[1]);
}
const sine = Float32Array.from({length: 4800}, (_, i) => 0.5 * Math.sin(2 * Math.PI * 440 * i / 48000));
const cases = [
  ['identical sine corr=1', sine, sine, m => Math.abs(m.correlation - 1) < 1e-12 && m.sideRms === 0],
  ['antiphase corr=-1', sine, Float32Array.from(sine, v => -v), m => Math.abs(m.correlation + 1) < 1e-12 && m.monoRms === 0],
  ['silence finite zero', new Float32Array(100), new Float32Array(100),
    m => m.correlation === 0 && m.monoRms === 0 && m.sideRms === 0 && m.stereoRms === 0],
  ['one-sided', sine, new Float32Array(sine.length), m => Number.isFinite(m.correlation)],
];
for (const [name, L, R, check] of cases) {
  const direct = Width.measure(L, R);
  const wire = wireMeasure(L, R);
  ok(JSON.stringify(wire) === JSON.stringify(direct), 'wire measure JSON-identical: ' + name);
  ok(check(wire), 'known-vector: ' + name + ' ' + JSON.stringify(wire));
}
// Leak: inputs unmutated by wire round-trip measure.
const L0 = Float32Array.from(sine), R0 = Float32Array.from(sine, v => v * 0.5);
const snapL = Float32Array.from(L0), snapR = Float32Array.from(R0);
wireMeasure(L0, R0);
ok(L0.every((v, i) => v === snapL[i]) && R0.every((v, i) => v === snapR[i]),
  'inputs unmutated');
// Determinism repeat.
ok(JSON.stringify(wireMeasure(sine, sine)) === JSON.stringify(wireMeasure(sine, sine)),
  'deterministic repeat identical');
// Hostile extremes stay finite via same measure path (prescale landed earlier).
const big = wireMeasure(new Float64Array([1e200, -1e200]), new Float64Array([1e200, -1e200]));
ok(Number.isFinite(big.correlation) && Math.abs(big.correlation - 1) < 1e-12,
  'hostile 1e200 finite corr=1 ' + JSON.stringify(big));
console.log(`\n${n}/${n} PASS`);
