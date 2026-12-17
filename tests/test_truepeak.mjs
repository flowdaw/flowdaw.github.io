// FlowDAW true-peak limiter oracle (Stage 7 hard-ceiling replacement).
// Presence/efficacy/leak + metamorphic + hostile. Independent-ish 8x
// check: 8 phases, 48 taps/side Blackman windowed sinc + parabolic
// refinement, implemented here only (module detector is 4x Kaiser
// beta-5, 48/side — different window and phase grid).
// Run: node tests/test_truepeak.mjs  (exit 1 on any failure)
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let TP = null, loadErr = '';
try { TP = require('../flowdaw-truepeak.js'); } catch (e) { loadErr = String(e && e.message || e); }
const V = require('../flowdaw-validation.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name, extra); }
  else { fail++; console.log('FAIL', name, extra); }
};
const SR = 48000;
const db = a => 20 * Math.log10(a);
const peak = x => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const sine = (f, n, a = 0.5, ph = 0) => {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = a * Math.sin(2 * Math.PI * f * i / SR + ph);
  return x;
};
// deterministic noise (LCG), no Math.random
const noise = (n, a = 1) => {
  const x = new Float32Array(n); let s = 22222;
  for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; x[i] = a * (s / 0x40000000 - 1); }
  return x;
};

// ---- independent 8x true-peak meter (oracle only) ----
function truePeak8xDb(channels) {
  const HALF = 48, phases = [];
  for (let p = 1; p < 8; p++) {
    const frac = p / 8, k = new Float64Array(2 * HALF); let sum = 0;
    for (let t = 0; t < 2 * HALF; t++) {
      const kk = t - HALF + 1, d = frac - kk;
      const sinc = Math.abs(d) < 1e-12 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d);
      const w = Math.abs(d) >= HALF ? 0
        : 0.42 + 0.5 * Math.cos(Math.PI * d / HALF) + 0.08 * Math.cos(2 * Math.PI * d / HALF);
      k[t] = sinc * w; sum += k[t];
    }
    for (let t = 0; t < 2 * HALF; t++) k[t] /= sum;
    phases.push(k);
  }
  let pk = 0;
  for (const ch of channels) {
    const n = ch.length, os = new Float64Array(8 * n);
    for (let i = 0; i < n; i++) {
      os[8 * i] = ch[i];
      for (let p = 0; p < 7; p++) {
        const kern = phases[p]; let acc = 0;
        for (let t = 0; t < 2 * HALF; t++) {
          const j = i + t - HALF + 1;
          if (j >= 0 && j < n) acc += ch[j] * kern[t];
        }
        os[8 * i + p + 1] = acc;
      }
    }
    for (let i = 0; i < os.length; i++) {
      const a = Math.abs(os[i]); if (a > pk) pk = a;
      if (i > 0 && i < os.length - 1) {
        const y0 = os[i - 1], y1 = os[i], y2 = os[i + 1];
        const den = y0 - 2 * y1 + y2;
        if (Math.abs(y1) >= Math.abs(y0) && Math.abs(y1) >= Math.abs(y2) && den * y1 < 0) {
          let delta = 0.5 * (y0 - y2) / den;
          if (delta > 1) delta = 1; if (delta < -1) delta = -1;
          const v = Math.abs(y1 - 0.25 * (y0 - y2) * delta);
          if (v > pk) pk = v;
        }
      }
    }
  }
  return pk > 0 ? db(pk) : -240;
}
const goertzel = (x, f, off = 0) => {
  const w = 2 * Math.PI * f / SR, c = 2 * Math.cos(w); let s1 = 0, s2 = 0;
  for (let i = off; i < x.length; i++) { const s0 = x[i] + c * s1 - s2; s2 = s1; s1 = s0; }
  return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2)) / (x.length - off) * 2;
};

// ---- presence ----
ok('module loads', !!TP, loadErr);
if (!TP) { console.log(`\n${pass} pass ${fail} fail`); process.exit(1); }
ok('api present', typeof TP.processTruePeakLimiter === 'function'
  && typeof TP.measureTruePeakDb === 'function' && typeof TP.VERSION === 'string');

// ---- intersample overshoot a sample-peak meter misses ----
// fs/4 sine, 45 deg phase: sample peak A/sqrt2, true peak A.
{
  const A = 1.2, x = sine(SR / 4, SR, A, Math.PI / 4);
  // 5 ms fades: an abrupt file start rings under zero-pad
  // reconstruction (both meters read +1.68 dBTP unfaded — a property
  // of the abrupt edge, checked separately below), so the steady
  // anchor uses fades like real programme.
  for (let i = 0; i < 240; i++) { const w = i / 240; x[i] *= w; x[x.length - 1 - i] *= w; }
  const spDb = db(peak(x)), tpIn = TP.measureTruePeakDb([x], SR), tp8 = truePeak8xDb([x]);
  console.log('intersample in: samplePeak', spDb.toFixed(3), 'moduleTP', tpIn.toFixed(3), 'oracle8x', tp8.toFixed(3));
  ok('sample peak below -1 ceiling (sample limiter would pass it)', spDb < -1.0, spDb.toFixed(3));
  ok('true peak above ceiling, ~+1.58 dBTP', tpIn > 1.4 && tpIn < 1.75, tpIn.toFixed(3));
  ok('module TP agrees with 8x oracle <0.1 dB', Math.abs(tpIn - tp8) < 0.1, (tpIn - tp8).toFixed(4));
  const r = TP.processTruePeakLimiter([x, x], SR, {}); // defaults: ceiling -1
  const out8 = truePeak8xDb(r.channels);
  console.log('intersample out: 8x', out8.toFixed(3), 'stats', JSON.stringify(r.stats));
  ok('default ceiling -1: output TP(8x) <= -0.95', out8 <= -0.95, out8.toFixed(3));
  ok('output TP not over-attenuated (> -1.6)', out8 > -1.6, out8.toFixed(3));
  ok('GR stats ~2.78 dB max (to -1.2 internal target)', r.stats.maxGainReductionDb > 2.45 && r.stats.maxGainReductionDb < 2.9,
    r.stats.maxGainReductionDb.toFixed(3));
  ok('declared latency = lookahead + detector half', r.latencySamples > 0
    && r.latencySamples === r.stats.latencySamples, String(r.latencySamples));
  ok('gain array length = n, all in (0,1]', r.gain.length === x.length
    && r.gain.every(g => g > 0 && g <= 1));
  ok('no sample exceeds ceiling lin by >0.05dB', peak(r.channels[0]) <= Math.pow(10, -0.95 / 20));
}

// abrupt-edge variant: no fade, ceiling compliance still required
{
  const x = sine(SR / 4, SR, 1.2, Math.PI / 4);
  const r = TP.processTruePeakLimiter([x], SR, {});
  ok('abrupt-edge intersample out TP(8x) <= -0.95', truePeak8xDb(r.channels) <= -0.95,
    truePeak8xDb(r.channels).toFixed(3));
}

// ---- high-frequency phase sweep (detector grid-miss stress) ----
for (const f of [16000, 19200, 21600]) {
  let worst = -99;
  for (const ph of [0, 0.31, 0.77, 1.23]) {
    const x = sine(f, SR / 2, 1.3, ph);
    const r = TP.processTruePeakLimiter([x], SR, { ceilingDb: -1 });
    worst = Math.max(worst, truePeak8xDb(r.channels));
  }
  console.log('HF sweep', f, 'worst out 8x', worst.toFixed(3));
  ok(`HF ${f}Hz phase sweep out TP(8x) <= -0.95`, worst <= -0.95, worst.toFixed(3));
}

// ---- loud programme: sine + noise, stereo, ceiling -1 ----
{
  const n = SR, L = sine(997, n, 1.4), R = noise(n, 1.1);
  for (let i = 0; i < n; i++) R[i] += 0.5 * Math.sin(2 * Math.PI * 60 * i / SR);
  const r = TP.processTruePeakLimiter([L, R], SR, { ceilingDb: -1 });
  const out8 = truePeak8xDb(r.channels);
  console.log('programme out 8x', out8.toFixed(3), 'inTP', r.stats.inputTruePeakDb.toFixed(3),
    'maxGR', r.stats.maxGainReductionDb.toFixed(3), 'meanGR', r.stats.meanGainReductionDb.toFixed(3));
  ok('programme out TP(8x) <= -0.95', out8 <= -0.95, out8.toFixed(3));
  ok('programme input TP reported > 0', r.stats.inputTruePeakDb > 0);
  ok('finite output', r.channels.every(ch => ch.every(Number.isFinite)));
}

// ---- stress: noise seeds + square wave under 8x oracle ----
for (const seed of [7, 12345]) {
  let sd = seed; const x = new Float32Array(SR / 2);
  for (let i = 0; i < x.length; i++) { sd = (sd * 1103515245 + 12345) & 0x7fffffff; x[i] = 1.4 * (sd / 0x40000000 - 1); }
  const r = TP.processTruePeakLimiter([x], SR, {});
  ok('noise seed ' + seed + ' out TP(8x) <= -0.95', truePeak8xDb(r.channels) <= -0.95,
    truePeak8xDb(r.channels).toFixed(3));
}
{
  const sq = new Float32Array(SR / 2);
  for (let i = 0; i < sq.length; i++) sq[i] = 1.2 * Math.sign(Math.sin(2 * Math.PI * 440 * i / SR));
  const r = TP.processTruePeakLimiter([sq], SR, {});
  ok('square wave out TP(8x) <= -0.95', truePeak8xDb(r.channels) <= -0.95,
    truePeak8xDb(r.channels).toFixed(3));
}
// browser global (no module system)
{
  const { readFileSync } = await import('node:fs');
  const vm = await import('node:vm');
  const src = readFileSync(new URL('../flowdaw-truepeak.js', import.meta.url), 'utf8');
  const ctx = { console, Math, Float32Array, Float64Array, Number, Error, RangeError, TypeError };
  ctx.self = ctx; vm.createContext(ctx); vm.runInContext(src, ctx);
  ok('browser global FlowDAWTruePeak', !!ctx.FlowDAWTruePeak
    && typeof ctx.FlowDAWTruePeak.processTruePeakLimiter === 'function');
}

// ---- below-ceiling bit-identical (leak-free), input not mutated ----
{
  const x = sine(440, 16384, 0.5); x[100] = -0; // -3.01 dBTP-ish, below -1
  const y = noise(16384, 0.4);
  const xCopy = Float32Array.from(x);
  const r = TP.processTruePeakLimiter([x, y], SR, { ceilingDb: -1 });
  ok('below-ceiling bit-identical', r.channels[0].every((v, i) => Object.is(v, x[i]))
    && r.channels[1].every((v, i) => Object.is(v, y[i])));
  ok('below-ceiling gain exactly 1, GR 0', r.gain.every(g => g === 1) && r.stats.maxGainReductionDb === 0);
  ok('input not mutated', x.every((v, i) => Object.is(v, xCopy[i])));
}

// ---- silence ----
{
  const z = new Float32Array(8192);
  const r = TP.processTruePeakLimiter([z, z], SR, {});
  ok('silence exact zero out', peak(r.channels[0]) === 0 && peak(r.channels[1]) === 0);
  ok('silence no fake GR', r.stats.maxGainReductionDb === 0 && r.gain.every(g => g === 1));
  ok('silence TP = floor -240 (validation-consistent)', TP.measureTruePeakDb([z], SR) === -240);
}

// ---- stereo-linked gain ----
{
  const n = SR / 2, L = sine(997, n, 1.6), R = sine(3000, n, 0.1);
  const r = TP.processTruePeakLimiter([L, R], SR, { ceilingDb: -1 });
  let linked = true;
  for (let i = 4000; i < n; i += 977) {
    if (Math.abs(R[i]) > 0.05 && Math.abs(r.channels[1][i] / R[i] - r.gain[i]) > 1e-5) linked = false;
    if (Math.abs(L[i]) > 0.5 && Math.abs(r.channels[0][i] / L[i] - r.gain[i]) > 1e-5) linked = false;
  }
  ok('stereo-linked: both channels share one gain', linked);
  ok('quiet channel ducked by loud channel (GR>2dB)', r.stats.maxGainReductionDb > 2,
    r.stats.maxGainReductionDb.toFixed(2));
}

// ---- no hard clipping: smooth gain + THD vs hard clipper ----
{
  const n = SR, x = sine(1000, n, 1.8);
  const r = TP.processTruePeakLimiter([x], SR, { ceilingDb: -1 });
  let maxStep = 0;
  for (let i = 1; i < n; i++) maxStep = Math.max(maxStep, Math.abs(r.gain[i] - r.gain[i - 1]));
  const off = SR / 4; // steady state, past attack
  const fund = goertzel(r.channels[0], 1000, off);
  let harm = 0; for (const h of [2000, 3000, 4000, 5000]) harm += goertzel(r.channels[0], h, off) ** 2;
  const thdDb = db(Math.sqrt(harm) / fund);
  const clipped = Float32Array.from(x, v => Math.max(-0.891, Math.min(0.891, v)));
  const cf = goertzel(clipped, 1000, off); let ch2 = 0;
  for (const h of [2000, 3000, 4000, 5000]) ch2 += goertzel(clipped, h, off) ** 2;
  const clipThdDb = db(Math.sqrt(ch2) / cf);
  console.log('THD limiter', thdDb.toFixed(1), 'hardclip', clipThdDb.toFixed(1), 'maxGainStep', maxStep.toExponential(2));
  ok('gain envelope smooth (max step < 0.02/sample)', maxStep < 0.02, maxStep.toExponential(2));
  ok('steady THD < -60 dB', thdDb < -60, thdDb.toFixed(1));
  ok('THD >20 dB better than hard ceiling clip', thdDb < clipThdDb - 20,
    thdDb.toFixed(1) + ' vs ' + clipThdDb.toFixed(1));
  ok('no flat-top: max |out| run at ceiling is short', (() => {
    let run = 0, worst = 0; const c = Math.pow(10, -1 / 20);
    for (const v of r.channels[0]) { run = Math.abs(v) > c * 0.999 ? run + 1 : 0; worst = Math.max(worst, run); }
    return worst <= 2;
  })());
}

// ---- release recovery ----
{
  const n = SR, x = new Float32Array(n);
  for (let i = 0; i < SR / 4; i++) x[i] = 1.8 * Math.sin(2 * Math.PI * 997 * i / SR); // loud burst
  for (let i = SR / 4; i < n; i++) x[i] = 0.3 * Math.sin(2 * Math.PI * 997 * i / SR); // quiet tail
  const r = TP.processTruePeakLimiter([x], SR, { ceilingDb: -1, releaseMs: 100 });
  const grAt = t => -db(r.gain[Math.floor(t * SR)]);
  console.log('GR during burst', grAt(0.2).toFixed(2), 'at +50ms', grAt(0.3).toFixed(2),
    'at +500ms', grAt(0.75).toFixed(3));
  ok('GR present during burst >4 dB', grAt(0.2) > 4, grAt(0.2).toFixed(2));
  ok('release not instant: GR still >0.5 dB at +50ms', grAt(0.3) > 0.5, grAt(0.3).toFixed(2));
  ok('release recovered: GR <0.1 dB at +500ms', grAt(0.75) < 0.1, grAt(0.75).toFixed(3));
  const fast = TP.processTruePeakLimiter([x], SR, { ceilingDb: -1, releaseMs: 10 });
  ok('metamorphic: shorter release recovers faster',
    -db(fast.gain[Math.floor(0.3 * SR)]) < grAt(0.3));
}

// ---- metamorphic: lower ceiling => lower output TP, more GR ----
{
  const x = sine(997, SR / 2, 1.5);
  const a = TP.processTruePeakLimiter([x], SR, { ceilingDb: -1 });
  const b = TP.processTruePeakLimiter([x], SR, { ceilingDb: -6 });
  ok('ceiling -6 out TP(8x) <= -5.95', truePeak8xDb(b.channels) <= -5.95, truePeak8xDb(b.channels).toFixed(3));
  ok('lower ceiling => more GR', b.stats.maxGainReductionDb > a.stats.maxGainReductionDb + 4);
  const c = TP.processTruePeakLimiter([x], SR, { ceilingDb: -1, lookaheadMs: 5 });
  ok('longer lookahead => larger declared latency', c.latencySamples > a.latencySamples,
    c.latencySamples + ' > ' + a.latencySamples);
}

// ---- consistency with validation true-peak estimate (neighbour) ----
{
  const n = SR, x = sine(997, n, 0.9);
  for (let i = 0; i < 4800; i++) { const w = i / 4800; x[i] *= w; x[n - 1 - i] *= w; }
  const mine = TP.measureTruePeakDb([x], SR), theirs = V.truePeakDb([x], SR);
  console.log('TP mine', mine.toFixed(3), 'validation', theirs.toFixed(3));
  ok('agrees with validation truePeakDb <0.15 dB (faded sine)', Math.abs(mine - theirs) < 0.15,
    (mine - theirs).toFixed(4));
  const nz = noise(SR / 2, 0.8);
  const m2 = TP.measureTruePeakDb([nz], SR), v2 = V.truePeakDb([nz], SR), o2 = truePeak8xDb([nz]);
  console.log('noise TP mine', m2.toFixed(3), 'validation', v2.toFixed(3), '8x', o2.toFixed(3));
  ok('noise TP within 0.2 dB of 8x oracle', Math.abs(m2 - o2) < 0.2, (m2 - o2).toFixed(3));
}

// ---- hostile fail-closed ----
{
  const x = sine(440, 8192, 0.5); x[10] = NaN; x[20] = Infinity; x[30] = -Infinity; x[40] = 1e9;
  const r = TP.processTruePeakLimiter([x], SR, {});
  ok('hostile samples: finite bounded output', r.channels[0].every(Number.isFinite)
    && peak(r.channels[0]) <= 1.0, peak(r.channels[0]).toFixed(3));
  ok('hostile counted', r.stats.nonFiniteCount >= 3, String(r.stats.nonFiniteCount));
  let threw = 0;
  for (const fn of [
    () => TP.processTruePeakLimiter([], SR, {}),
    () => TP.processTruePeakLimiter([new Float32Array(0)], SR, {}),
    () => TP.processTruePeakLimiter([sine(440, 100)], 0, {}),
    () => TP.processTruePeakLimiter([sine(440, 100)], NaN, {}),
    () => TP.processTruePeakLimiter([sine(440, 100), sine(440, 50)], SR, {}),
    () => TP.processTruePeakLimiter(null, SR, {}),
  ]) { try { fn(); } catch { threw++; } }
  ok('structural hostile throws (6/6)', threw === 6, String(threw));
  const clamped = TP.processTruePeakLimiter([sine(997, 8192, 1.5)], SR, { ceilingDb: 12 });
  ok('ceiling >0 clamped to <=0 (fail-closed)', clamped.stats.ceilingDb <= 0
    && truePeak8xDb(clamped.channels) <= 0.05, String(clamped.stats.ceilingDb));
}

// ---- determinism + short input + mono ----
{
  const x = noise(16384, 1.3);
  const a = TP.processTruePeakLimiter([x], SR, {});
  const b = TP.processTruePeakLimiter([x], SR, {});
  ok('deterministic bit-identical repeat', a.channels[0].every((v, i) => v === b.channels[0][i])
    && a.gain.every((v, i) => v === b.gain[i]));
  const short = TP.processTruePeakLimiter([Float32Array.from([0, 2, 0, -2, 0])], SR, {});
  ok('tiny input finite + limited', short.channels[0].every(Number.isFinite)
    && peak(short.channels[0]) <= 1.0, peak(short.channels[0]).toFixed(3));
}

// ---- timing (informational, generous bound) ----
{
  const L = noise(SR, 1.2), R = noise(SR, 1.2);
  const t0 = Date.now();
  TP.processTruePeakLimiter([L, R], SR, {});
  const ms = Date.now() - t0;
  console.log('timing 1s stereo ms', ms);
  ok('1s stereo renders < 5000ms (offline)', ms < 5000, String(ms));
}

console.log(`\n${pass} pass ${fail} fail`);
process.exit(fail ? 1 : 0);
