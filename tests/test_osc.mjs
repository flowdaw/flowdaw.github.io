// Oracle tests for flowdaw-osc.js — PolyBLEP/DPW/additive/ADAA2/TPT.
// Run: node tests/test_osc.mjs  (exit 1 on any failure)
// Alias metric: Hann FFT, max non-harmonic bin dB rel peak, and
// non-harmonic power ratio. Incommensurate f0 (integer f0 folds alias
// onto harmonics and fakes a -117 dB floor — measured trap).
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const O = require("../flowdaw-osc.js");

let failures = 0, total = 0;
const check = (name, ok, detail = "") => {
  total++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " (" + detail + ")" : ""));
  if (!ok) failures++;
};
const near = (a, b, eps) => Math.abs(a - b) <= eps;
const SR = 48000;

function fftMag(x) {
  const n = x.length, re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = x[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
        const vi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
      }
    }
  }
  const mag = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
  return mag;
}
function aliasFloorDb(x, f0) {
  const mag = fftMag(x), binHz = SR / x.length;
  let peak = 0; for (const m of mag) peak = Math.max(peak, m);
  let floor = 0;
  for (let i = 3; i < mag.length; i++) {
    const f = i * binHz;
    let harmonic = false;
    for (let k = 1; k * f0 < SR / 2; k++) if (Math.abs(f - k * f0) <= 4 * binHz) { harmonic = true; break; }
    if (!harmonic) floor = Math.max(floor, mag[i]);
  }
  return 20 * Math.log10(floor / peak + 1e-300);
}
const naiveSaw = (f0, n) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = 2 * ((i * f0 / SR) % 1) - 1; return o; };
const sine = (f, amp, n, dc = 0) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = dc + amp * Math.sin(2 * Math.PI * f * i / SR); return o; };
function goertzelDb(x, f, refDb) {
  let re = 0, im = 0;
  for (let i = 0; i < x.length; i++) { const a = 2 * Math.PI * f * i / SR; re += x[i] * Math.cos(a); im -= x[i] * Math.sin(a); }
  return 20 * Math.log10(Math.hypot(re, im) / (x.length / 2) + 1e-300) - (refDb || 0);
}

// ---- PolyBLEP formula anchors ----
check("polyblep(0,dt) = -1", near(O.polyblep(0, 0.01), -1, 1e-12));
check("polyblep(dt/2) = -0.25", near(O.polyblep(0.005, 0.01), -0.25, 1e-12));
check("polyblep(1-dt/2) = +0.25", near(O.polyblep(0.995, 0.01), 0.25, 1e-12));
check("polyblep mid-cycle = 0", O.polyblep(0.5, 0.01) === 0);
check("polyblep hostile dt>=0.5 = 0", O.polyblep(0.1, 0.6) === 0 && O.polyblep(NaN, 0.01) === 0);

// ---- Alias: measured improvement, >60 dB claim FALSE ----
for (const f0 of [440.7, 997, 6133]) {
  const n = 65536;
  const naive = aliasFloorDb(naiveSaw(f0, n), f0);
  const osc = new O.Osc(SR); osc.setFreq(f0);
  const poly = aliasFloorDb(osc.render("saw", n), f0);
  check(`polyBLEP saw alias improves at ${f0}Hz`, poly < naive - 5,
    `naive ${naive.toFixed(1)} poly ${poly.toFixed(1)} improv ${(naive - poly).toFixed(1)}dB`);
  check(`polyBLEP floor NOT -60dB at ${f0}Hz (claim corrected)`, poly > -60, poly.toFixed(1));
}
{ // wrong sign is worse than naive
  const f0 = 997, n = 65536, dt = f0 / SR, wrong = new Float32Array(n);
  for (let i = 0; i < n; i++) { const t = (i * dt) % 1; wrong[i] = 2 * t - 1 + O.polyblep(t, dt); }
  check("wrong-sign polyBLEP worse than naive",
    aliasFloorDb(wrong, f0) > aliasFloorDb(naiveSaw(f0, n), f0));
}
{ // square both edges vs sign(saw) trap
  const f0 = 6133, n = 65536;
  const o1 = new O.Osc(SR); o1.setFreq(f0);
  const sq = aliasFloorDb(o1.render("square", n), f0);
  const o2 = new O.Osc(SR); o2.setFreq(f0);
  const saw = o2.render("saw", n), sgn = Float32Array.from(saw, v => v >= 0 ? 1 : -1);
  check("polyBLEP square beats sign(saw) alias", sq < aliasFloorDb(sgn, f0) - 3,
    `sq ${sq.toFixed(1)} sign ${aliasFloorDb(sgn, f0).toFixed(1)}`);
}
{ // DPW: saw polarity, peak ~1, alias between naive and polyBLEP
  const f0 = 997, n = 65536;
  const o = new O.Osc(SR); o.setFreq(f0);
  const dpw = o.render("dpw", n);
  let peak = 0; for (const v of dpw) peak = Math.max(peak, Math.abs(v));
  const floor = aliasFloorDb(dpw, f0);
  check("DPW peak ~1", near(peak, 1, 0.02), peak.toFixed(3));
  check("DPW alias better than naive, worse than polyBLEP",
    floor < aliasFloorDb(naiveSaw(f0, n), f0) - 2 && floor > -36.5 - 2, floor.toFixed(1));
}
{ // triangle bounded, fundamental dominant
  const o = new O.Osc(SR); o.setFreq(440.7);
  const tri = o.render("triangle", 65536);
  let peak = 0; for (const v of tri) peak = Math.max(peak, Math.abs(v));
  check("triangle peak <=1.01", peak <= 1.01, peak.toFixed(3));
  check("triangle alias floor low (measured -48.8)", aliasFloorDb(tri, 440.7) < -45, aliasFloorDb(tri, 440.7).toFixed(1));
}

// ---- Additive bank Nyquist guard + phase continuity ----
check("guard gain 1 below fade", O.nyquistGuardGain(20000, SR) === 1);
check("guard gain 0 at 0.48sr", O.nyquistGuardGain(0.48 * SR, SR) === 0);
check("guard gain mid-fade ~0.345 at 23000", near(O.nyquistGuardGain(23000, SR), 0.345, 0.01),
  O.nyquistGuardGain(23000, SR).toFixed(3));
{
  const amps = new Array(32).fill(0); amps[0] = 1; amps[23] = 1; // 24th partial of 1000 = 24000 > guard
  const bank = new O.AdditiveBank(SR, amps);
  const y = bank.render(1000, SR);
  check("additive partial above guard muted", goertzelDb(y, 24000) < -60, goertzelDb(y, 24000).toFixed(1));
  check("additive fundamental present", near(goertzelDb(y, 1000), 0, 0.5), goertzelDb(y, 1000).toFixed(2));
}
{ // f0 step: no phase reset click beyond slope bound
  const bank = new O.AdditiveBank(SR, [1, 0.5, 0.25]);
  const y = bank.render(i => i < SR / 2 ? 220 : 440, SR);
  let maxDelta = 0; for (let i = 1; i < y.length; i++) maxDelta = Math.max(maxDelta, Math.abs(y[i] - y[i - 1]));
  check("additive f0 step phase-continuous (no reset click)", maxDelta < 0.2, maxDelta.toFixed(3));
}

// ---- ADAA1/2 ----
{
  const f0 = 6133, n = 65536, x = sine(f0, 1, n);
  const naive = Float32Array.from(x, v => Math.tanh(4 * v));
  const a1 = new O.AdaaTanh(1, 4).render(x);
  const a2 = new O.AdaaTanh(2, 4).render(x);
  const fn = aliasFloorDb(naive, f0), f1 = aliasFloorDb(a1, f0), f2 = aliasFloorDb(a2, f0);
  check("ADAA alias order naive > ADAA1 > ADAA2", fn > f1 + 3 && f1 > f2 + 3,
    `naive ${fn.toFixed(1)} a1 ${f1.toFixed(1)} a2 ${f2.toFixed(1)}`);
  let peak = 0; for (const v of a2) peak = Math.max(peak, Math.abs(v));
  check("ADAA2 bounded |y|<=1", peak <= 1, peak.toFixed(4));
  // delay: lag-1 correlation highest for ADAA2
  const corr = lag => {
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 1000; i < n - 1000; i++) { const b = naive[i - lag]; sxy += a2[i] * b; sxx += a2[i] ** 2; syy += b ** 2; }
    return sxy / Math.sqrt(sxx * syy);
  };
  check("ADAA2 delay exactly 1 sample", corr(1) > corr(0) && corr(1) > corr(2),
    `lag0 ${corr(0).toFixed(3)} lag1 ${corr(1).toFixed(3)} lag2 ${corr(2).toFixed(3)}`);
  check("ADAA delaySamples declared", new O.AdaaTanh(2).delaySamples === 1 && new O.AdaaTanh(1).delaySamples === 0.5);
  const dc = new O.AdaaTanh(2, 2).render(new Float32Array(1000).fill(0.5));
  check("ADAA2 constant settles tanh(1)", near(dc[999], Math.tanh(1), 1e-6), dc[999].toFixed(6));
  const hostile = new O.AdaaTanh(2, 4).render([NaN, Infinity, 1e30, -1e30, 0.5]);
  check("ADAA2 hostile finite", [...hostile].every(Number.isFinite));
  // F2 derivative = log cosh
  let err = 0;
  for (let v = -4; v <= 4; v += 0.05) err = Math.max(err, Math.abs((O.F2(v + 1e-6) - O.F2(v - 1e-6)) / 2e-6 - O.logCosh(v)));
  check("F2 derivative = log(cosh)", err < 1e-4, err.toExponential(2));
}

// ---- DC before nonlinearity: even harmonics ----
{
  const n = SR, clean = sine(1000, 0.8, n), withDc = sine(1000, 0.8, n, 0.01);
  const yClean = Float32Array.from(clean, v => Math.tanh(2 * v));
  const yDc = Float32Array.from(withDc, v => Math.tanh(2 * v));
  const h2clean = goertzelDb(yClean, 2000) - goertzelDb(yClean, 1000);
  const h2dc = goertzelDb(yDc, 2000) - goertzelDb(yDc, 1000);
  check("DC 0.01 into tanh creates H2 (even harmonic)", h2dc > h2clean + 40 && h2dc > -60,
    `clean H2 ${h2clean.toFixed(1)} dc H2 ${h2dc.toFixed(1)}`);
  const blk = new O.DcBlocker(SR, 8);
  let last = 0; for (let i = 0; i < SR; i++) last = blk.next(0.1);
  check("DC blocker removes 0.1 DC", Math.abs(last) < 0.001, last.toFixed(5));
}
// IMD: two tones, 2f1-f2 product
{
  const n = SR, x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.5 * Math.sin(2 * Math.PI * 1000 * i / SR) + 0.5 * Math.sin(2 * Math.PI * 1300 * i / SR);
  const y = Float32Array.from(x, v => Math.tanh(2 * v));
  const imd = goertzelDb(y, 700) - goertzelDb(y, 1000);
  check("IMD product 2f1-f2 present through tanh", imd > -30, imd.toFixed(1));
}

// ---- TPT SVF ----
{
  const svf = new O.TptSvf(SR); svf.set(1000, 0.7071067811865476);
  let out; for (let i = 0; i < SR; i++) out = svf.next(1);
  check("SVF lowpass DC gain = 1", near(out.low, 1, 1e-6), out.low.toFixed(6));
  check("SVF highpass DC = 0", near(out.high, 0, 1e-6), out.high.toFixed(6));
  const svf2 = new O.TptSvf(SR); svf2.set(1000, 0.7071067811865476);
  const x = sine(1000, 1, SR); let peak = 0;
  for (let i = 0; i < SR; i++) { const o = svf2.next(x[i]); if (i > SR / 2) peak = Math.max(peak, Math.abs(o.low)); }
  check("SVF lowpass at fc ~ -3.01dB (Q=0.707)", near(20 * Math.log10(peak), -3.01, 0.3),
    (20 * Math.log10(peak)).toFixed(2));
  // audio-rate sweep stability
  let seed = 1; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x40000000 - 1; };
  for (const Q of [0.707, 10, 30]) {
    const s = new O.TptSvf(SR); let pk = 0, finite = true;
    for (let i = 0; i < SR; i++) {
      s.set(20 * Math.pow(1000, i / SR), Q);
      const o = s.next(rnd() * 0.5);
      finite = finite && Number.isFinite(o.low); pk = Math.max(pk, Math.abs(o.low));
    }
    check(`SVF sweep 20Hz-20kHz stable Q=${Q}`, finite && pk < 50, `peak ${pk.toFixed(2)}`);
  }
}

// ---- Parallel delay alignment / comb ----
{
  check("comb first notch D=1 sr48k = 24kHz", O.combFirstNotchHz(1, SR) === 24000);
  const n = SR, x = sine(20000, 1, n);
  const dl = new O.DelayLine(4); dl.setDelay(1);
  let peakMis = 0, peakAlign = 0;
  const dl0 = new O.DelayLine(4); dl0.setDelay(0);
  for (let i = 0; i < n; i++) {
    const wet = dl.next(x[i]), dryA = dl0.next(x[i]);
    if (i > 100) {
      peakMis = Math.max(peakMis, Math.abs((x[i] + wet) / 2));
      peakAlign = Math.max(peakAlign, Math.abs((dryA + x[i]) / 2));
    }
  }
  check("1-sample misalignment combs 20kHz (~-11.7dB)", near(20 * Math.log10(peakMis), -11.74, 0.5),
    (20 * Math.log10(peakMis)).toFixed(2));
  check("aligned parallel sum flat", near(peakAlign, 1, 0.01), peakAlign.toFixed(3));
}

// ---- TPDF ----
{
  const rng = O.makeRng(42); let mean = 0, sq = 0, mx = 0; const N = 200000;
  for (let i = 0; i < N; i++) { const v = O.tpdf(rng, 1); mean += v; sq += v * v; mx = Math.max(mx, Math.abs(v)); }
  mean /= N;
  check("TPDF mean ~0", Math.abs(mean) < 0.005, mean.toFixed(5));
  check("TPDF variance ~1/6 LSB^2", near(sq / N, 1 / 6, 0.01), (sq / N).toFixed(4));
  check("TPDF range within +/-1 LSB", mx <= 1, mx.toFixed(4));
  const r1 = O.makeRng(7), r2 = O.makeRng(7);
  check("TPDF seeded determinism", O.tpdf(r1, 1) === O.tpdf(r2, 1));
}

// ---- Determinism + hostile ----
{
  const a = new O.Osc(SR).render("saw", 4096, 997);
  const b = new O.Osc(SR).render("saw", 4096, 997);
  check("osc render deterministic", a.every((v, i) => v === b[i]));
  const o = new O.Osc(SR); o.setFreq(1e9);
  check("freq clamped below Nyquist", o.freq <= 0.49 * SR, String(o.freq));
  check("hostile render finite", [...new O.Osc(SR).render("dpw", 100, NaN)].every(Number.isFinite));
}

console.log(`TOTAL ${total - failures}/${total} PASS, FAILs=${failures}`);
process.exit(failures ? 1 : 0);
