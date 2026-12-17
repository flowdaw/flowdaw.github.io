// Oracle: codec + repair scans off main thread (lag-queue red).
// RED first: jobs unregistered, handlers sync. Run: node tests/test_scan_worker.mjs
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let n = 0; const ok = (c, m) => { assert(c, m); n++; console.log('PASS', m); };
const idx = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const W = require('../flowdaw-worker.js');
const C = require('../flowdaw-codec.js');
const R = require('../flowdaw-repair.js');

const cfg = W.applyJobConfig('https://flowdaw.github.io/');
ok(cfg.jobs.codecScan === 'FlowDAWCodec.detectCodecArtifacts', 'codecScan job registered');
ok(cfg.jobs.repairAnalyze === 'FlowDAWRepair.analyze', 'repairAnalyze job registered');
ok(W.buildWorkerSource(cfg).includes('codecScan'), 'worker source carries codecScan');

// handlers route through runJob, no direct sync scan outside fallback map
ok(idx.includes('$("codecScan").addEventListener("click",safe("codec",async'), 'codec handler async');
ok(idx.includes('runJob("codecScan"'), 'codec handler uses runJob');
ok(idx.includes('$("repairScan").addEventListener("click",safe("repair",async'), 'repair handler async');
ok(idx.includes('runJob("repairAnalyze"'), 'repair handler uses runJob');
const directCodec = [...idx.matchAll(/FlowDAWCodec\.detectCodecArtifacts/g)].length;
const directRepair = [...idx.matchAll(/FlowDAWRepair\.analyze/g)].length;
ok(directCodec === 1, 'detectCodecArtifacts only in fallback map (' + directCodec + ')');
ok(directRepair === 1, 'Repair.analyze only in fallback map (' + directRepair + ')');
ok(idx.includes('codecScan:(...a)=>FlowDAWCodec.detectCodecArtifacts(...a)'), 'codecScan fallback identical call');
ok(idx.includes('repairAnalyze:(...a)=>FlowDAWRepair.analyze(...a)'), 'repairAnalyze fallback identical call');
// scans lock other applies (no source swap mid-scan)
const lockLine = idx.match(/APPLY_LOCK_IDS=\[[^\]]*\]/)[0];
ok(lockLine.includes('"codecScan"') && lockLine.includes('"repairScan"'), 'scan buttons in apply lock');
// stale copy gone
ok(!idx.includes('codec/repair/width scans may still pause'), 'stale long-file scan warning removed');
ok(!idx.includes('Scans, validation harness and Process Stage 6/7 are not in the queue yet'), 'stale queue copy removed');

// efficacy: deterministic known-input results (worker path = same pure fns)
const SR = 48000, x = new Float32Array(SR);
let seed = 42; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
for (let i = 0; i < SR; i++) x[i] = 0.2 * Math.sin(2 * Math.PI * (440 + 5 * Math.sin(2 * Math.PI * 5 * i / SR)) * i / SR) + 0.05 * (rnd() * 2 - 1);
const d1 = C.detectCodecArtifacts([x, x], SR), d2 = C.detectCodecArtifacts([x, x], SR);
ok(d1.detected === false && d1.detected === d2.detected, 'codec scan musical tone not detected, deterministic');
const a1 = R.analyze(Float64Array.from(x), SR), a2 = R.analyze(Float64Array.from(x), SR);
ok(Number.isFinite(a1.score) && a1.score === a2.score && Array.isArray(a1.issues), 'repair analyze finite deterministic score ' + a1.score.toFixed(3));
// leak/hostile: input untouched, silence safe
const before = x[100]; C.detectCodecArtifacts([x], SR); R.analyze(Float64Array.from(x), SR);
ok(x[100] === before, 'inputs unmutated');
const sil = C.detectCodecArtifacts([new Float32Array(SR)], SR);
ok(sil.detected === false, 'silence not detected');
// stale-state: new source / cancelled scan must not keep old harmonics
ok(idx.includes('codecDet=null;if($("codecNotch"))$("codecNotch").disabled=true'), 'setSource clears codecDet + disables notch');
ok(idx.includes('codecDet=null;$("codecNotch").disabled=true;$("codecResult")'), 'scan start clears stale detection before await');
console.log(n + '/' + n + ' PASS');
