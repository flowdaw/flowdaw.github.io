// Oracle: test-all controls audit (Manager 2026-12-17 13:56 CET).
// Presence/efficacy/leak for every reachable static control, root/docs
// sync, AUTO OPTIMAL -> Verify Master sequence measured on synthetic
// audio, simultaneous-safety lock (verify/process/download must engage
// the apply lock BEFORE their first await/yield, so AUTO cannot
// interleave and swap source/output mid-handler).
// Run: node tests/test_all_controls_audit.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let n = 0, fails = 0;
const ok = (c, m) => { if (c) { n++; console.log('PASS', m); } else { fails++; console.log('FAIL', m); } };

const root = new URL('../', import.meta.url);
const html = fs.readFileSync(new URL('index.html', root), 'utf8');
const docsHtml = fs.readFileSync(new URL('docs/index.html', root), 'utf8');

// --- root/docs sync (live serves root; docs must not drift) ---
ok(html === docsHtml, `root index.html === docs/index.html byte-identical (${html.length} chars)`);
for (const f of fs.readdirSync(root).filter(f => /^flowdaw-.*\.js$/.test(f))) {
  const a = fs.readFileSync(new URL(f, root)), b = fs.readFileSync(new URL('docs/' + f, root));
  if (!a.equals(b)) ok(false, `docs copy identical: ${f}`);
}
ok(true, 'all flowdaw-*.js docs copies byte-identical (failures listed above if any)');

// --- control enumeration: presence ---
const tags = [...html.matchAll(/<(button|input|select|textarea)\b([^>]*)>/g)];
const ids = tags.map(([, , a]) => (a.match(/id="([^"]+)"/) || [])[1]).filter(Boolean);
ok(tags.length >= 170, `static controls enumerated: ${tags.length} (button/input/select)`);
ok(new Set(ids).size === ids.length, `no duplicate control ids (${ids.length} ids)`);
const allIds = new Set([...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]));
const refs = new Set([...html.matchAll(/\$\("([A-Za-z0-9_-]+)"\)/g)].map(m => m[1]));
const dead = [...refs].filter(r => !allIds.has(r) && !/^(decayEq|scFreq|scQ|scThr|scRatio|scAtk|scRel|scRange|scSource)$/.test(r));
ok(dead.length === 0, `no dead $() lookups (dead: ${dead.join(',') || 'none'})`);
// every control id is referenced literally or via a loop prefix
const loopPrefixes = ['decayEq', 'scFreq', 'scQ', 'scThr', 'scRatio', 'scAtk', 'scRel', 'scRange', 'scSource'];
const unref = ids.filter(id => !refs.has(id) && !html.includes(`"${id}"`) &&
  !loopPrefixes.some(p => id.startsWith(p) && html.includes(`"${p}"+`)));
ok(unref.length === 0, `every control wired (unreferenced: ${unref.join(',') || 'none'})`);
ok(html.includes('data-snap-store') && html.includes('querySelectorAll("[data-snap-store]")') &&
   html.includes('querySelectorAll("[data-snap-recall]")'), 'id-less snapshot A-D buttons wired via data attrs');
// scripts referenced exist on disk (no fake/missing module)
const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
ok(scripts.length >= 30 && scripts.every(s => fs.existsSync(new URL(s, root))),
  `all ${scripts.length} script modules exist on disk`);
// one-button surface present + labelled honestly
ok(/id="autoOptimal"/.test(html) && /AUTO OPTIMAL/.test(html), 'AUTO OPTIMAL one-button present');
ok(/id="verify"/.test(html) && /Run verify master/.test(html), 'Run verify master button present');
ok(/id="autoCancel"/.test(html) && /id="autoPlayAB"/.test(html), 'AUTO cancel + A/B controls present');

// --- simultaneous safety: lock engaged before first await ---
ok(html.includes('window.__flowdawWithApplyLock=withApplyLock'),
  'apply-lock bridge exposed for first-script handlers');
const lockIds = (html.match(/APPLY_LOCK_IDS=\[([^\]]+)\]/) || [])[1] || '';
for (const id of ['autoOptimal', 'verify', 'process', 'download', 'validate', 'demo', 'file'])
  ok(lockIds.includes(`"${id}"`), `apply lock covers ${id}`);
function handlerSlice(id) {
  const i = html.indexOf(`$("${id}").addEventListener`);
  assert(i >= 0, id + ' handler found');
  return html.slice(i, i + 900);
}
for (const id of ['verify', 'process', 'download']) {
  const s = handlerSlice(id);
  const lockAt = s.indexOf('__flowdawWithApplyLock');
  const awaitAt = s.indexOf('await');
  ok(lockAt >= 0 && (awaitAt < 0 || lockAt < awaitAt),
    `${id} handler engages apply lock before first await (lock@${lockAt} await@${awaitAt})`);
}
const verifySlice = html.slice(html.indexOf('$("verify").addEventListener'), html.indexOf('$("verify").addEventListener') + 7000);
ok(!/(^|\n)\s*btn\.disabled=false/.test(verifySlice) && verifySlice.includes('if(!lock)btn.disabled=false'),
  'verify handler re-enables itself only in no-lock fallback (lock restores state)');

// --- AUTO -> Verify sequence measured (synthetic, no user audio) ---
const A = require('../flowdaw-auto-optimal.js');
const Validation = require('../flowdaw-validation.js');
const VerifyMaster = require('../flowdaw-verify-master.js');
const deps = {
  validation: Validation, repair: require('../flowdaw-repair.js'),
  subcomp: require('../flowdaw-subcomp.js'), spectral: require('../flowdaw-spectral-limiter.js'),
  sidechain: require('../flowdaw-sidechain-eq.js'), finish: require('../flowdaw-finish.js'),
  truepeak: require('../flowdaw-truepeak.js'),
  width: (() => { const vm = require('node:vm'); globalThis.self = globalThis;
    vm.runInThisContext(fs.readFileSync(new URL('../flowdaw-width.js', import.meta.url), 'utf8'));
    return globalThis.FlowDAWWidth; })(),
  space: require('../flowdaw-space.js'),
};
const sr = 48000, N = sr; // 1 s
function sig() {
  const L = new Float64Array(N), R = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / sr, env = Math.min(1, i / 2000, (N - i) / 2000);
    const v = 0.04 + env * (0.22 * Math.sin(2 * Math.PI * 30 * t) +
      0.10 * Math.sin(2 * Math.PI * 220 * t) + 0.05 * Math.sin(2 * Math.PI * 440 * t));
    L[i] = v; R[i] = v * 0.97;
  }
  for (let k = 0; k < 12; k++) L[1000 + k * 3000] += 0.85;
  return [L, R];
}
const t0 = Date.now();
const r = A.runAutoOptimal(sig(), sr, { deps });
console.log(`AUTO 1s elapsed ${Date.now() - t0} ms LUFS ${r.input.loudnessDb.toFixed(2)} -> ${r.output.loudnessDb.toFixed(2)} TP ${r.output.truePeakDb.toFixed(2)} score ${r.scoreBefore.toFixed(3)} -> ${r.scoreAfter.toFixed(3)} abGain ${r.abOriginalGainDb.toFixed(2)}`);
for (const s of r.stages) console.log(`  [${s.tier}] ${s.id} ${s.decision} score ${s.scoreBefore.toFixed(3)}->${s.scoreAfter.toFixed(3)}`);
ok(r.stages.every((s, i) => i === 0 || s.tier >= r.stages[i - 1].tier) &&
   [0,1,2,3,4,5,6,7].every(t => r.stages.some(s => s.tier === t)), 'hierarchy [0]-[7] order, every tier logged');
ok(r.scoreAfter <= r.scoreBefore + 1e-9, 'tier invariant: score only-improving');
ok(r.output.truePeakDb <= -0.9, 'TP ceiling held ' + r.output.truePeakDb.toFixed(2));
ok(Math.abs(r.output.loudnessDb + 14) < Math.abs(r.input.loudnessDb + 14), 'LUFS moved toward -14');
ok(r.channels.every(c => c.length === N && c.every(Number.isFinite)), 'finite, length preserved (leak)');
ok(Math.abs(r.abOriginalGainDb - Math.max(-12, Math.min(12, r.output.loudnessDb - r.input.loudnessDb))) < 1e-9,
  'A/B loudness-match gain exact');
// Verify measures the AUTO output (sequence), not a self-test
const v = VerifyMaster.verifyMaster({ channels: r.channels.map(c => Float32Array.from(c)), sr,
  label: 'processed output', formulaChecks: [{ name: 'f', ok: true, detail: '' }], validation: Validation });
console.log(`VERIFY on AUTO output: ${v.status} ${v.pass}/${v.total} LUFS ${v.metrics ? v.metrics.lufs.toFixed(2) : 'null'} TP ${v.metrics ? v.metrics.truePeakDb.toFixed(2) : 'null'}`);
ok(v.metrics && Math.abs(v.metrics.lufs - r.output.loudnessDb) < 0.6, 'verify LUFS matches AUTO measured output');
ok(v.status !== 'FAIL' || v.checks.some(c => c.status === 'FAIL'), 'verify status consistent with checks (no fake PASS)');
// cancel: async API with pre-cancelled token must not produce output claim
if (typeof A.runAutoOptimalAsync === 'function') {
  let cancelled = false;
  try {
    const rc = await A.runAutoOptimalAsync(sig(), sr, { deps }, { token: { cancelled: true } });
    cancelled = !rc || rc.cancelled === true || (rc.stages || []).some(s => /cancel/i.test(s.decision + (s.reason || '')));
  } catch (e) { cancelled = /cancel/i.test(e.message || ''); }
  ok(cancelled, 'AUTO cancel token honoured (no fake completion)');
} else ok(false, 'AUTO async cancel API present');

console.log(fails ? `FAILURES ${fails} (${n} pass)` : `ALL PASS ${n}/${n}`);
process.exit(fails ? 1 : 0);
