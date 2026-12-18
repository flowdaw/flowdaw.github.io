// Oracle: listen delta (residual solo) off main thread.
// Before: handler ran residual+rms sync on whole file (measured Node:
// 54 ms @10 s, 138 ms @30 s, 695 ms @180 s stereo incl Float64 copies)
// and crashed via playChans([null]) when wet/dry lengths differed
// (residual null on length mismatch -> rms NaN -> chans[0].length throw).
// RED first: listenDelta job unregistered, deltaReport missing.
// Run: node tests/test_listen_worker.mjs
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let n = 0;
const ok = (c, m) => { assert(c, m); n++; console.log('PASS', m); };
const idx = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const docsIdx = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
const W = require('../flowdaw-worker.js');
const Listen = require('../flowdaw-listen.js');

const cfg = W.applyJobConfig('https://flowdaw.github.io/');
ok(cfg.jobs.listenDelta === 'FlowDAWListen.deltaReport', 'listenDelta job registered');
ok(cfg.modules.some(m => m.url.endsWith('/flowdaw-listen.js')), 'worker loads listen module');
ok(cfg.modules.length === 23, 'module count 23 (+project, project-io-worker slice)');
ok(W.buildWorkerSource(cfg).includes('listenDelta'), 'worker source carries listenDelta');
ok(idx.includes('runJob("listenDelta"'), 'delta handler routes via runJob');
ok([...idx.matchAll(/FlowDAWListen\.residual/g)].length === 0,
  'no direct residual call in index (leak: no sync handler path)');
ok([...idx.matchAll(/FlowDAWListen\.deltaReport/g)].length === 1,
  'deltaReport direct call only in fallback map');
ok(idx.includes('listenDelta:(...a)=>FlowDAWListen.deltaReport(...a)'),
  'listenDelta fallback is identical sync call');
ok(idx.includes('"listenPlay"') && /APPLY_LOCK_IDS=\[[^\]]*"listenPlay"/.test(idx),
  'listenPlay in apply lock');
ok(idx.includes('listen delta and mixdown export also queue in the worker'), 'honest copy names listen delta queued');
ok(idx === docsIdx, 'root index = docs index byte-identical');
for (const f of ['flowdaw-worker.js', 'flowdaw-listen.js'])
  ok(readFileSync(new URL('../' + f, import.meta.url), 'utf8') ===
     readFileSync(new URL('../docs/' + f, import.meta.url), 'utf8'),
     'docs copy identical: ' + f);

// Efficacy: known vectors, bit-identical to legacy per-channel residual+rms.
const N = 4800;
const dry = Float32Array.from({ length: N }, (_, i) => 0.4 * Math.sin(2 * Math.PI * 440 * i / 48000));
const wet = Float32Array.from(dry, v => v * 1.5);
const rep = Listen.deltaReport([wet, wet], [dry, dry], 0);
ok(rep && rep.frames === N && rep.chans.length === 2, 'deltaReport shape frames/chans');
const legacy = Listen.residual(Float64Array.from(wet), Float64Array.from(dry), 0);
ok(rep.chans[0].every((v, i) => v === legacy[i]), 'bit-identical to legacy residual (equal lengths)');
ok(rep.rms === Listen.rms(legacy), 'rms identical to legacy rms(ch0)');
ok(Math.abs(rep.rms - 0.2 / Math.SQRT2) < 1e-6, 'known rms: 0.5*0.4 sine = ' + rep.rms.toFixed(6));
// Identical wet=dry -> exact silence.
const sil = Listen.deltaReport([dry], [dry], 0);
ok(sil.rms === 0 && sil.chans[0].every(v => v === 0), 'wet=dry exact silence rms 0');
// Mono dry vs stereo wet: dry channel clamped like legacy handler.
const mono = Listen.deltaReport([wet, wet], [dry], 0);
ok(mono.chans[1].every((v, i) => v === rep.chans[0][i]), 'mono dry clamped to both wet channels');
// Length mismatch: common-length delta, never null-crash (the defect).
const short = Listen.deltaReport([wet], [dry.subarray(0, 1000)], 0);
ok(short && short.frames === 1000 && short.chans[0].length === 1000,
  'wet longer: truncated to common 1000 frames');
ok(short.chans[0].every((v, i) => v === legacy[i]), 'truncated delta = legacy prefix bit-identical');
const long = Listen.deltaReport([wet.subarray(0, 500)], [dry], 0);
ok(long && long.frames === 500, 'dry longer: truncated to wet 500 frames');
// Latency passes through.
const lat = Listen.deltaReport([wet], [dry], 10);
const latLegacy = Listen.residual(Float64Array.from(wet), Float64Array.from(dry), 10);
ok(lat.chans[0].every((v, i) => v === latLegacy[i]), 'latency 10 bit-identical to residual');
// Hostile fail-closed: null, never throw, never fake report.
for (const [name, a, b] of [
  ['null wet', null, [dry]], ['null dry', [wet], null],
  ['empty wet chans', [], [dry]], ['empty dry chans', [wet], []],
  ['zero frames', [new Float32Array(0)], [new Float32Array(0)]],
  ['string chan', ['abc'], [dry]], ['array-like chan', [{ length: 3 }], [dry]],
  ['non-number element', [[0.1, 'x', 0.2]], [[0, 0, 0]]],
  ['not arrays', wet, dry],
]) {
  let r, threw = false;
  try { r = Listen.deltaReport(a, b, 0); } catch (e) { threw = true; }
  ok(!threw && r === null, 'hostile fail-closed null: ' + name);
}
// Verifier blocker 2026-12-17: throwing getters / revoked proxy must
// fail closed null, never throw (module header contract).
{
  const evilChan = {}; Object.defineProperty(evilChan, '0', { get() { throw new Error('boom'); } });
  evilChan.length = 1;
  const evilSample = [0.1]; Object.defineProperty(evilSample, '0', { get() { throw new Error('boom'); } });
  const rev = Proxy.revocable([wet], {}); rev.revoke();
  for (const [name, a2, b2] of [
    ['getter-throwing channel', evilChan, [dry]],
    ['getter-throwing sample', [evilSample], [[0]]],
    ['revoked-proxy wetChans', rev.proxy, [dry]],
  ]) {
    let r, threw = false;
    try { r = Listen.deltaReport(a2, b2, 0); } catch (e) { threw = true; }
    ok(!threw && r === null, 'hostile fail-closed null: ' + name);
  }
}
ok(Listen.deltaReport([wet], [dry], -1) === null, 'negative latency null');
ok(Listen.deltaReport([wet], [dry], NaN) === null, 'NaN latency null');
// Non-finite samples sanitize like residual (0), rms finite.
const nf = Listen.deltaReport([Float64Array.from([Infinity, 0.5, NaN])],
                              [Float64Array.from([0.25, 0.25, 0.25])], 0);
ok(nf && nf.chans[0][0] === -0.25 && nf.chans[0][1] === 0.25 && nf.chans[0][2] === -0.25 &&
   Number.isFinite(nf.rms), 'non-finite sanitize matches residual law');
// Wire-shaped pack/unpack -> identical result (worker transport efficacy).
function wireDelta(w, d) {
  const packed = W.packValue([w, d, 0]);
  const args = W.unpackValue(packed.packed);
  return Listen.deltaReport(args[0], args[1], args[2]);
}
const wire = wireDelta([wet, wet], [dry, dry]);
ok(wire.rms === rep.rms && wire.frames === rep.frames &&
   wire.chans[0].every((v, i) => v === rep.chans[0][i]), 'wire deltaReport identical to direct');
// Leak: inputs unmutated.
const wSnap = Float32Array.from(wet), dSnap = Float32Array.from(dry);
Listen.deltaReport([wet, wet], [dry, dry], 0); wireDelta([wet], [dry]);
ok(wet.every((v, i) => v === wSnap[i]) && dry.every((v, i) => v === dSnap[i]),
  'inputs unmutated');
// Determinism repeat.
const rep2 = Listen.deltaReport([wet, wet], [dry, dry], 0);
ok(rep2.rms === rep.rms && rep2.chans[0].every((v, i) => v === rep.chans[0][i]),
  'deterministic repeat');
console.log(`\n${n}/${n} PASS`);
