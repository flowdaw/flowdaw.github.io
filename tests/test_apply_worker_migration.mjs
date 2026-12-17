// Oracle: remaining Apply handlers -> worker queue + sidechain
// lookahead / external-key offset. Written BEFORE implementation
// (RED first). Presence/efficacy/leak per constitutional method.
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { Worker as NodeWorker } from 'node:worker_threads';
const require = createRequire(import.meta.url);
const root = new URL('..', import.meta.url).pathname;
let n = 0; const ok = (c, m) => { assert(c, m); n++; console.log('PASS', m); };
const sr = 48000;
const tone = (f, amp, len) => Float64Array.from({ length: len }, (_, i) => amp * Math.sin(2 * Math.PI * f * i / sr));
const rms = (x, s, e) => { let a = 0; for (let i = s; i < e; i++) a += x[i] * x[i]; return Math.sqrt(a / (e - s)); };
const db = v => 20 * Math.log10(Math.max(v, 1e-12));
const ident = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

const SC = require('../flowdaw-sidechain-eq.js');
const band = (o = {}) => ({ freq: 100, q: 1, thresholdDb: -24, ratio: 4, attackMs: 20, releaseMs: 150, rangeDb: 12, source: 'external', ...o });
// key burst 0.5s..1.0s of 100 Hz, silence elsewhere; audio steady 100 Hz
function burstKey() { const k = new Float64Array(sr * 2); k.set(tone(100, 0.95, sr / 2), sr / 2); return k; }
const audio = () => [tone(100, 0.5, sr * 2)];

// --- lookahead efficacy: GR must already duck BEFORE key onset ---
{
  const inp = audio(), key = burstKey();
  const noLa = SC.process(inp, sr, { bands: [band()], externalKey: [key], lookaheadMs: 0 });
  const la = SC.process(inp, sr, { bands: [band()], externalKey: [key], lookaheadMs: 25 });
  const s = Math.round(0.48 * sr), e = Math.round(0.5 * sr); // 20 ms before onset
  const dropNo = db(rms(inp[0], s, e)) - db(rms(noLa.channels[0], s, e));
  const dropLa = db(rms(inp[0], s, e)) - db(rms(la.channels[0], s, e));
  console.log('pre-onset drop noLA', dropNo.toFixed(3), 'LA25', dropLa.toFixed(3));
  ok(Math.abs(dropNo) < 0.2, 'no lookahead: no ducking before key onset (' + dropNo.toFixed(3) + ' dB)');
  ok(dropLa > 1.5, 'lookahead 25ms ducks before key onset >1.5dB (' + dropLa.toFixed(3) + ')');
  ok(la.report.lookaheadMs === 25 && la.report.lookaheadSamples === Math.round(0.025 * sr),
    'report declares lookahead ms+samples');
  ok(la.report.latencySamples === 0, 'offline GR-advance latency honestly 0 (audio not delayed)');
  // monotonic: more lookahead => earlier/equal pre-duck at fixed pre-window
  const la5 = SC.process(inp, sr, { bands: [band()], externalKey: [key], lookaheadMs: 5 });
  const drop5 = db(rms(inp[0], s, e)) - db(rms(la5.channels[0], s, e));
  ok(dropLa >= drop5 - 0.01, 'lookahead monotonic pre-duck 25ms>=' + '5ms (' + dropLa.toFixed(2) + '>=' + drop5.toFixed(2) + ')');
}
// --- external key offset efficacy + leak (internal unaffected) ---
{
  const inp = audio(), key = burstKey();
  const base = SC.process(inp, sr, { bands: [band()], externalKey: [key] });
  const late = SC.process(inp, sr, { bands: [band()], externalKey: [key], externalKeyOffsetMs: 200 });
  const early = SC.process(inp, sr, { bands: [band()], externalKey: [key], externalKeyOffsetMs: -200 });
  const dropAt = (r, t0, t1) => db(rms(inp[0], Math.round(t0 * sr), Math.round(t1 * sr))) - db(rms(r.channels[0], Math.round(t0 * sr), Math.round(t1 * sr)));
  console.log('drop@0.55-0.65 base', dropAt(base, .55, .65).toFixed(2), 'late+200', dropAt(late, .55, .65).toFixed(2),
    'drop@0.35-0.45 early-200', dropAt(early, .35, .45).toFixed(2), 'base', dropAt(base, .35, .45).toFixed(2));
  ok(dropAt(base, .55, .65) > 3, 'offset 0 ducks inside burst');
  ok(dropAt(late, .55, .65) < 0.5, 'offset +200ms: not yet ducking at 0.55-0.65s (key delayed)');
  ok(dropAt(late, .8, .9) > 3, 'offset +200ms: ducking later at 0.8-0.9s');
  ok(dropAt(early, .35, .45) > 3, 'offset -200ms: ducking early at 0.35-0.45s (key advanced)');
  ok(Math.abs(dropAt(base, .35, .45)) < 0.5, 'offset 0: no ducking at 0.35-0.45s');
  ok(late.report.externalKeyOffsetMs === 200 && late.report.externalKeyOffsetSamples === Math.round(0.2 * sr),
    'report declares external offset ms+samples');
  const intA = SC.process(inp, sr, { bands: [band({ source: 'internal' })], externalKeyOffsetMs: 500 });
  const intB = SC.process(inp, sr, { bands: [band({ source: 'internal' })], externalKeyOffsetMs: 0 });
  ok(ident(intA.channels[0], intB.channels[0]), 'leak: external offset does not move internal key (bit-identical)');
}
// --- identity / hostile ---
{
  const inp = audio();
  const off = SC.process(inp, sr, { bands: [band({ source: 'off' })], externalKey: [burstKey()], lookaheadMs: 25, externalKeyOffsetMs: 300 });
  ok(ident(off.channels[0], inp[0]), 'off + lookahead/offset bit-identical identity');
  const miss = SC.process(inp, sr, { bands: [band()], externalKey: null, lookaheadMs: 25, externalKeyOffsetMs: -300 });
  ok(ident(miss.channels[0], inp[0]) && miss.report.bands[0].keyMissing, 'missing external + lookahead/offset identity, flagged');
  const hostile = SC.process(inp, sr, { bands: [band()], externalKey: [burstKey()], lookaheadMs: NaN, externalKeyOffsetMs: Infinity });
  ok(hostile.applied && hostile.report.lookaheadMs === 0 && hostile.report.externalKeyOffsetMs === 0,
    'hostile NaN/Inf lookahead/offset fail to 0, applied');
  const capped = SC.process(inp, sr, { bands: [band()], externalKey: [burstKey()], lookaheadMs: 99999, externalKeyOffsetMs: 99999 });
  ok(capped.report.lookaheadMs <= 50 && capped.report.externalKeyOffsetMs <= 2000,
    'lookahead/offset capped (<=50ms / <=2000ms) got ' + capped.report.lookaheadMs + '/' + capped.report.externalKeyOffsetMs);
  const d1 = SC.process(inp, sr, { bands: [band()], externalKey: [burstKey()], lookaheadMs: 10, externalKeyOffsetMs: 50 });
  const d2 = SC.process(inp, sr, { bands: [band()], externalKey: [burstKey()], lookaheadMs: 10, externalKeyOffsetMs: 50 });
  ok(ident(d1.channels[0], d2.channels[0]), 'deterministic repeat bit-identical');
}

// --- grab pure applyBands (worker-dispatchable) bit-identical ---
{
  const G = require('../flowdaw-grab-eq.js');
  ok(typeof G.applyBands === 'function', 'grab applyBands exported');
  const eq = G.createEq({ sampleRate: sr });
  eq.addBand({ freq: 200, gainDb: -6, q: 1.4 }); eq.addBand({ freq: 3000, gainDb: 4, q: 2 });
  const inp = [tone(200, 0.5, sr / 2), tone(1000, 0.4, sr / 2)];
  const sync = inp.map(c => eq.process(Float64Array.from(c)));
  const pure = G.applyBands(inp.map(c => Float64Array.from(c)), sr, eq.listBands());
  ok(ident(pure[0], sync[0]) && ident(pure[1], sync[1]), 'grab applyBands bit-identical to instance process');
  const empty = G.applyBands([Float64Array.from(inp[0])], sr, []);
  ok(ident(empty[0], inp[0]), 'grab applyBands empty bands identity');
}

// --- worker job config covers every remaining Apply ---
const W = require('../flowdaw-worker.js');
const cfg = W.applyJobConfig('https://flowdaw.github.io/');
const expectJobs = ['finish', 'spectral', 'codecNotch', 'reverb', 'grab', 'repair', 'trackFx',
  'waveformEdit', 'density', 'learnProfile', 'learnEq', 'width', 'widthShimmer', 'vocal',
  'subComp', 'airComp', 'sidechain'];
for (const j of expectJobs) ok(typeof cfg.jobs[j] === 'string', 'worker job present: ' + j + ' -> ' + cfg.jobs[j]);
const modFiles = cfg.modules.map(m => m.url.split('/').pop());
for (const f of ['flowdaw-grab-eq.js', 'flowdaw-subcomp.js', 'flowdaw-sidechain-eq.js'])
  ok(modFiles.includes(f) && existsSync(root + f), 'worker module listed+exists: ' + f);

// --- index wiring: each Apply handler routes via runJob, controls exist ---
const html = readFileSync(root + 'index.html', 'utf8');
for (const j of expectJobs) ok(html.includes('runJob("' + j + '"'), 'index routes via runJob: ' + j);
ok(html.includes('id="scLookahead"') && html.includes('id="scKeyOffset"'), 'sidechain lookahead+offset controls in UI');
ok(/lookaheadMs:Number\(\$\("scLookahead"\)/.test(html) && /externalKeyOffsetMs:Number\(\$\("scKeyOffset"\)/.test(html),
  'controls wired into sidechain process opts');
ok(!/no lookahead so very fast/.test(html), 'stale no-lookahead label removed');
for (const [name, pat] of [
  ['reverb direct', /const r=FlowDAWReverb3\.render\(/],
  ['density direct', /const r=FlowDAWDensity\.process\(/],
  ['vocal direct', /const r=FlowDAWVocal\.apply\(/],
  ['sidechain direct', /const r=FlowDAWSidechainEq\.process\(/],
  ['codec notch direct', /const r=FlowDAWCodec\.applyNotchFilterbank\(/],
  ['grab direct', /setOut\(base\.chans\.map\(c=>eq\.process/],
]) ok(!pat.test(html), 'no sync handler call remains: ' + name);

// --- real-thread dispatch bit-identity for new jobs (sidechain/grab/sub) ---
{
  const shim = `
    const { parentPort } = require("node:worker_threads");
    global.self = global;
    global.postMessage = (m, t) => parentPort.postMessage(m, t);
    let _om = null;
    Object.defineProperty(global, "onmessage", { get: () => _om, set: f => { _om = f; } });
    parentPort.on("message", data => { if (_om) _om({ data }); });
    const MAP = {"flowdaw-sidechain-eq.js":"FlowDAWSidechainEq","flowdaw-grab-eq.js":"FlowDAWGrabEq","flowdaw-subcomp.js":"FlowDAWSubComp"};
    global.importScripts = (...urls) => { for (const u of urls) {
      const file = u.split("/").pop();
      if (MAP[file]) global[MAP[file]] = require(${JSON.stringify(root)} + file);
      else throw new Error("no module " + u); } };
  `;
  class HarnessWorker {
    constructor(source) {
      this.w = new NodeWorker(shim + '\n' + source, { eval: true });
      this.onmessage = null; this.onerror = null;
      this.w.on('message', data => { if (this.onmessage) this.onmessage({ data }); });
      this.w.on('error', err => { if (this.onerror) this.onerror(err); });
    }
    postMessage(msg, transfer) { this.w.postMessage(msg, transfer); }
    terminate() { return this.w.terminate(); }
  }
  const runner = W.createWorkerRunner({
    modules: ['flowdaw-sidechain-eq.js', 'flowdaw-grab-eq.js', 'flowdaw-subcomp.js']
      .map(f => ({ url: 'https://flowdaw.github.io/' + f })),
    jobs: { sidechain: cfg.jobs.sidechain, grab: cfg.jobs.grab, subComp: cfg.jobs.subComp },
    createWorker: s => new HarnessWorker(s), handshakeTimeoutMs: 5000 });
  const inp = [tone(100, 0.5, sr), tone(100, 0.5, sr)];
  const scOpts = { bands: [band()], externalKey: [burstKey().slice(0, sr)], lookaheadMs: 10, externalKeyOffsetMs: 50 };
  const scSync = SC.process(inp.map(c => Float64Array.from(c)), sr,
    { bands: [band()], externalKey: [burstKey().slice(0, sr)], lookaheadMs: 10, externalKeyOffsetMs: 50 });
  const scW = await runner.run('sidechain', [inp.map(c => Float64Array.from(c)), sr, scOpts]);
  ok(runner.workerUsed() === true, 'worker thread handshake proven');
  ok(ident(scW.channels[0], scSync.channels[0]) && scW.report.lookaheadMs === 10,
    'worker sidechain (lookahead+offset) bit-identical to sync');
  const G = require('../flowdaw-grab-eq.js');
  const bands = [{ freq: 200, gainDb: -6, q: 1.4, enabled: true }];
  const gSync = G.applyBands(inp.map(c => Float64Array.from(c)), sr, bands);
  const gW = await runner.run('grab', [inp.map(c => Float64Array.from(c)), sr, bands]);
  ok(ident(gW[0], gSync[0]), 'worker grab bit-identical to sync');
  const SUB = require('../flowdaw-subcomp.js');
  const subInp = [Float64Array.from({ length: sr }, (_, i) => 0.6 * Math.sin(2 * Math.PI * 30 * i / sr) + 0.3 * Math.sin(2 * Math.PI * 220 * i / sr))];
  const subSync = SUB.process(subInp.map(c => Float64Array.from(c)), sr, { cutoffHz: 30, amount: 1, ceilingDb: -1 });
  const subW = await runner.run('subComp', [subInp.map(c => Float64Array.from(c)), sr, { cutoffHz: 30, amount: 1, ceilingDb: -1 }]);
  ok(ident(subW.channels[0], subSync.channels[0]), 'worker subComp bit-identical to sync');
  ok(inp[0].length === sr, 'caller buffers not detached');
  await runner.terminate();
}
console.log('TOTAL ' + n + ' PASS 0 FAIL');
