// Oracle: verify-master measured gate off main thread (lag-queue red:
// gate ~0.7-1.4s sync). RED first: job unregistered, handler sync.
// Run: node tests/test_verify_worker.mjs
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let n = 0; const ok = (c, m) => { assert(c, m); n++; console.log('PASS', m); };
const idx = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const W = require('../flowdaw-worker.js');
const V = require('../flowdaw-validation.js');
const VM = require('../flowdaw-verify-master.js');

const cfg = W.applyJobConfig('https://flowdaw.github.io/');
ok(cfg.jobs.verifyMaster === 'FlowDAWVerifyMaster.verifyMaster', 'verifyMaster job registered');
ok(cfg.modules.some(m => m.url.endsWith('/flowdaw-verify-master.js')), 'worker loads verify-master module');
ok(cfg.modules.findIndex(m => m.url.endsWith('/flowdaw-validation.js')) <
   cfg.modules.findIndex(m => m.url.endsWith('/flowdaw-verify-master.js')), 'validation loads before verify-master');
ok(W.buildWorkerSource(cfg).includes('verifyMaster'), 'worker source carries verifyMaster');

// handler routes through worker bridge, no direct sync call outside fallback
ok(idx.includes('runHeavy("verifyMaster"'), 'verify handler uses runHeavy');
const direct = [...idx.matchAll(/FlowDAWVerifyMaster\.verifyMaster/g)].length;
ok(direct === 1, 'verifyMaster only in fallback map (' + direct + ')');
ok(idx.includes('verifyMaster:(...a)=>FlowDAWVerifyMaster.verifyMaster(...a)'), 'verifyMaster fallback identical call');
const lockLine = idx.match(/APPLY_LOCK_IDS=\[[^\]]*\]/)[0];
ok(lockLine.includes('"verify"'), 'verify button in apply lock (no source swap mid-gate)');
ok(!idx.includes('verify-master gate and translation/osc previews remain main-thread'), 'stale main-thread copy removed');
ok(idx.includes('FLOWDAW_CANCELLED') && idx.includes('master not verified'), 'cancel/fault fail-closed copy present');

// efficacy: worker-shaped call (no validation object crosses the wire;
// module resolves FlowDAWValidation from its own global, as in worker)
const SR = 48000, chans = [new Float32Array(SR), new Float32Array(SR)];
for (let i = 0; i < SR; i++) { const v = 0.2 * Math.sin(2 * Math.PI * 440 * i / SR); chans[0][i] = v; chans[1][i] = v; }
const formula = [{ name: 'f', ok: true, detail: '' }];
globalThis.FlowDAWValidation = V;
try {
  const packed = W.packValue([{ channels: chans, sr: SR, label: 'processed output', formulaChecks: formula, targetLufs: -14, truePeakCeilingDb: -1 }]);
  const args = W.unpackValue(packed.packed);
  const viaWire = VM.verifyMaster(args[0]);
  const directR = VM.verifyMaster({ channels: chans, sr: SR, label: 'processed output', formulaChecks: formula, validation: V, targetLufs: -14, truePeakCeilingDb: -1 });
  ok(JSON.stringify(viaWire) === JSON.stringify(directR), 'wire-shaped call identical to direct (' + viaWire.status + ' ' + viaWire.pass + '/' + viaWire.total + ')');
  ok(viaWire.metrics && Number.isFinite(viaWire.metrics.lufs), 'measured metrics present LUFS ' + viaWire.metrics.lufs.toFixed(2));
} finally { delete globalThis.FlowDAWValidation; }
// leak/hostile: explicit validation:null still fail-closed; no global = named FAIL
const rNull = VM.verifyMaster({ channels: chans, sr: SR, label: 'x', formulaChecks: formula, validation: null });
ok(rNull.status === 'FAIL' && rNull.checks.some(c => /validation module missing/.test(c.detail)), 'explicit null validation fail-closed');
const rNone = VM.verifyMaster({ channels: chans, sr: SR, label: 'x', formulaChecks: formula });
ok(rNone.status === 'FAIL' && rNone.checks.some(c => /validation module missing/.test(c.detail)), 'no validation anywhere fail-closed named');
const before = chans[0][100];
globalThis.FlowDAWValidation = V;
try { VM.verifyMaster({ channels: chans, sr: SR, label: 'x', formulaChecks: formula }); } finally { delete globalThis.FlowDAWValidation; }
ok(chans[0][100] === before, 'input unmutated');
console.log(n + '/' + n + ' PASS');
