// Oracle: translation + oscillator previews off the main thread
// (lag-queue red: both handlers rendered synchronously; translation on a
// long file blocks the tab). RED first: jobs unregistered, handlers sync,
// no pure osc render entry point for worker dispatch.
// Run: node tests/test_preview_worker.mjs
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let n = 0;
const ok = (c, m) => { assert(c, m); n++; console.log('PASS', m); };
const idx = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const docsIdx = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
const W = require('../flowdaw-worker.js');
const T = require('../flowdaw-translation.js');
const O = require('../flowdaw-osc.js');

// Presence: worker registry carries both preview jobs + modules.
const cfg = W.applyJobConfig('https://flowdaw.github.io/');
ok(cfg.jobs.translation === 'FlowDAWTranslation.process', 'translation job registered');
ok(cfg.jobs.oscPreview === 'FlowDAWOsc.renderPreview', 'oscPreview job registered');
ok(cfg.modules.some(m => m.url.endsWith('/flowdaw-translation.js')), 'worker loads translation module');
ok(cfg.modules.some(m => m.url.endsWith('/flowdaw-osc.js')), 'worker loads osc module');
ok(cfg.modules.length === 23, 'worker module count 23 (+project)');
const src = W.buildWorkerSource(cfg);
ok(src.includes('translation') && src.includes('oscPreview'), 'worker source carries both jobs');

// Presence/leak: handlers route via runJob; direct calls only in fallback map.
ok(idx.includes('runJob("translation"'), 'translation handler routes via runJob');
ok(idx.includes('runJob("oscPreview"'), 'osc handler routes via runJob');
ok([...idx.matchAll(/FlowDAWTranslation\.process/g)].length === 1,
  'translation process only in fallback map');
ok(idx.includes('translation:(...a)=>FlowDAWTranslation.process(...a)'),
  'translation fallback is identical sync call');
ok([...idx.matchAll(/FlowDAWOsc\.renderPreview/g)].length === 1,
  'osc renderPreview only in fallback map');
ok(idx.includes('oscPreview:(...a)=>FlowDAWOsc.renderPreview(...a)'),
  'oscPreview fallback is identical sync call');
ok(!idx.includes('new FlowDAWOsc.Osc'), 'handler no longer constructs Osc on main thread');
const lockLine = idx.match(/APPLY_LOCK_IDS=\[[^\]]*\]/)[0];
ok(lockLine.includes('"transPlay"') && lockLine.includes('"oscPlay"'),
  'preview buttons in apply lock (no interleave/source swap mid-render)');
ok(idx.includes('translationStale'), 'translation stale-source identity guard present');
ok(!idx.includes('translation/osc previews remain main-thread'),
  'stale main-thread copy removed');
ok(idx.includes('translation/osc previews, width measure, listen delta and mixdown export also queue in the worker'),
  'honest worker copy present');
ok(idx === docsIdx, 'root index = docs index byte-identical');
for (const f of ['flowdaw-worker.js', 'flowdaw-osc.js']) {
  ok(readFileSync(new URL('../' + f, import.meta.url), 'utf8') ===
     readFileSync(new URL('../docs/' + f, import.meta.url), 'utf8'),
     'docs copy identical: ' + f);
}

// Efficacy: pure renderPreview is bit-identical to the instance path the
// handler used before (fresh Osc, setFreq, render(wave, sr)).
ok(typeof O.renderPreview === 'function', 'renderPreview exported');
for (const wave of ['saw', 'square', 'dpw', 'triangle']) {
  const viaPure = O.renderPreview(wave, 440, 48000, 48000);
  const osc = new O.Osc(48000); osc.setFreq(440);
  const viaInst = osc.render(wave, 48000);
  ok(viaPure.length === 48000 && viaPure.every((v, i) => v === viaInst[i]),
    'renderPreview bit-identical to Osc.render: ' + wave);
}
const repeat = O.renderPreview('square', 997, 48000, 4800);
ok(repeat.every((v, i) => v === O.renderPreview('square', 997, 48000, 4800)[i]),
  'renderPreview deterministic repeat');
// Hostile: bounded/finite, never throws, length clamped like Osc.render.
for (const [wave, freq, sr, count] of [
  ['saw', NaN, 48000, 128], ['square', Infinity, 48000, 128],
  ['dpw', -50, 48000, 128], ['triangle', 1e9, 48000, 128],
  ['saw', 440, NaN, 128], ['saw', 440, 1, 128], ['saw', 440, 1e9, 128],
  [null, 440, 48000, 128], [{}, 440, 48000, 128],
]) {
  const y = O.renderPreview(wave, freq, sr, count);
  ok(y.length === 128 && y.every(v => Number.isFinite(v) && Math.abs(v) <= 1.5),
    'hostile renderPreview finite/bounded: ' + String(wave) + '/' + String(freq) + '/' + String(sr));
}
ok(O.renderPreview('saw', 440, 48000, NaN).length === 0, 'NaN count = empty');
ok(O.renderPreview('saw', 440, 48000, -5).length === 0, 'negative count = empty');
ok(O.renderPreview('saw', 440, 48000, 1e12).length === (1 << 24),
  'count clamped to Osc.render cap 2^24');
// Unknown wave = documented saw fallback, identical samples.
ok(O.renderPreview('bogus', 440, 48000, 256)
  .every((v, i) => v === O.renderPreview('saw', 440, 48000, 256)[i]),
  'unknown wave = saw (documented)');

// Efficacy over the wire shape: pack/unpack args, run job bodies, compare
// bit-exact with direct calls; inputs unmutated (leak).
const SR = 48000, nS = 9600;
const L = new Float32Array(nS), R = new Float32Array(nS);
for (let i = 0; i < nS; i++) {
  L[i] = 0.3 * Math.sin(2 * Math.PI * 110 * i / SR);
  R[i] = 0.3 * Math.sin(2 * Math.PI * 220 * i / SR);
}
const lBefore = L[123], rBefore = R[123];
const tArgs = W.unpackValue(W.packValue(['laptop', L, R, SR]).packed);
const tWire = T.process(...tArgs);
const tDirect = T.process('laptop', Float64Array.from(L), Float64Array.from(R), SR);
ok(tWire.left.length === nS && tWire.left.every((v, i) => v === tDirect.left[i]) &&
   tWire.right.every((v, i) => v === tDirect.right[i]),
  'translation wire-shaped call bit-identical to direct');
ok(L[123] === lBefore && R[123] === rBefore, 'translation inputs unmutated');
const oArgs = W.unpackValue(W.packValue(['triangle', 1234.5, SR, 4096]).packed);
const oWire = O.renderPreview(...oArgs);
ok(oWire.every((v, i) => v === O.renderPreview('triangle', 1234.5, SR, 4096)[i]),
  'oscPreview wire-shaped call bit-identical to direct');
// Result survives pack/unpack (worker -> page direction).
const tBack = W.unpackValue(W.packValue(tWire).packed);
ok(tBack.left.every((v, i) => v === tWire.left[i]) && tBack.system === 'laptop',
  'translation result pack/unpack identical');
const oBack = W.unpackValue(W.packValue(oWire).packed);
ok(oBack.length === oWire.length && oBack.every((v, i) => v === oWire[i]),
  'oscPreview result pack/unpack identical');

// Cancel-during-handshake must not hang/poison the queue (verifier
// blocker 2026-12-17): first job of a session, Cancel while the worker
// is still importing modules. Fake delayed-ready worker, deterministic.
{
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const withTimeout = (p, ms) => Promise.race([
    p.then(v => ({ ok: true, v }), e => ({ ok: false, code: e && e.code })),
    sleep(ms).then(() => ({ ok: false, code: 'TIMEOUT-HANG' }))]);
  let posted = 0;
  const fake = () => {
    const w = { onmessage: null, onerror: null, terminated: false,
      postMessage(msg) { posted++; const id = msg.id;
        setTimeout(() => { if (w.onmessage) w.onmessage({ data: { type: 'done', id, result: W.packValue(42).packed } }); }, 5); },
      terminate() { w.terminated = true; } };
    setTimeout(() => { if (w.onmessage) w.onmessage({ data: { type: 'ready' } }); }, 60);
    return w;
  };
  const runner = W.createWorkerRunner({
    modules: [{ url: 'https://x.example/fake.js' }], jobs: { add: 'Fake.add' },
    createWorker: fake, handshakeTimeoutMs: 5000,
    fallback: { add: () => 7 } });
  const token = W.createCancelToken();
  const p = runner.run('add', [1, 2], { token });
  await sleep(20); token.cancel();
  const r1 = await withTimeout(p, 1000);
  ok(r1.code === 'FLOWDAW_CANCELLED', 'cancel during handshake rejects cancelled (got ' + r1.code + ')');
  ok(posted === 0, 'cancelled-during-handshake job never posted to worker');
  const r2 = await withTimeout(runner.run('add', [1, 2]), 1000);
  ok(r2.ok && r2.v === 42, 'next job after handshake-cancel succeeds (queue not poisoned)');
  await runner.terminate();

  // Cancel fired from the running-in-worker progress callback (token
  // already cancelled when onCancel subscribes) must also settle.
  posted = 0;
  const runner2 = W.createWorkerRunner({
    modules: [{ url: 'https://x.example/fake.js' }], jobs: { add: 'Fake.add' },
    createWorker: fake, handshakeTimeoutMs: 5000 });
  const token2 = W.createCancelToken();
  const r3 = await withTimeout(runner2.run('add', [1, 2], { token: token2,
    onProgress: pr => { if (pr.phase === 'running-in-worker') token2.cancel(); } }), 1000);
  ok(r3.code === 'FLOWDAW_CANCELLED', 'cancel in progress callback rejects cancelled (got ' + r3.code + ')');
  ok(posted === 0, 'progress-cancelled job never posted to worker');
  await runner2.terminate();
}

// Handler minors (verifier): state label reset on cancel/error, early
// fallback labelled, empty translation guarded before playChans.
ok(idx.includes('preview cancelled — nothing played'), 'preview cancel resets state label');
ok(idx.includes('main-thread fallback (no worker'), 'early fallback labelled in rtState');
ok(idx.includes('r.left.length===0'), 'empty translation result guarded');

console.log(n + '/' + n + ' PASS');
