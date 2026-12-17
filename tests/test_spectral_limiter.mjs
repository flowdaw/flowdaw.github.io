// Oracle tests for flowdaw-spectral-limiter.js — 32 Bark-band limiter.
// Run: node tests/test_spectral_limiter.mjs (exit 1 on any failure)
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const SL = require("../flowdaw-spectral-limiter.js");
const V = require("../flowdaw-validation.js");

let failures = 0, total = 0;
const check = (name, ok, detail = "") => {
  total++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " (" + detail + ")" : ""));
  if (!ok) failures++;
};
const near = (a, b, eps) => Math.abs(a - b) <= eps;
const SR = 48000;
const sine = (f, amp, sec) => Float32Array.from(
  { length: Math.round(sec * SR) }, (_, i) => amp * Math.sin(2 * Math.PI * f * i / SR));

// ---- layout: 32 Bark bands ----
const layout = SL.bandLayout();
check("32 bands", layout.centersHz.length === 32 && layout.edgesHz.length === 33);
check("edges monotonic 20..20k", layout.edgesHz[0] > 19 && layout.edgesHz[0] < 21 &&
  layout.edgesHz[32] > 19000 && layout.edgesHz[32] < 21000 &&
  layout.edgesHz.every((v, i, a) => i === 0 || v > a[i - 1]),
  layout.edgesHz[0].toFixed(1) + ".." + layout.edgesHz[32].toFixed(0));
check("equal Bark width", (() => {
  const w = layout.edgesHz.map(f => SL.hzToBark(f));
  const d = w.slice(1).map((v, i) => v - w[i]);
  return Math.max(...d) - Math.min(...d) < 0.01;
})());
check("bark roundtrip 1000Hz", near(SL.barkToHz(SL.hzToBark(1000)), 1000, 1));

// ---- Schroeder spreading / masking ----
check("spreading SF(0) approx 0dB", near(SL.spreadingDb(0), 0, 0.1),
  SL.spreadingDb(0).toFixed(2));
check("upward masking stronger than downward",
  SL.spreadingDb(2) > SL.spreadingDb(-2),
  SL.spreadingDb(2).toFixed(1) + " vs " + SL.spreadingDb(-2).toFixed(1));
check("masked threshold from loud neighbour", (() => {
  const levels = new Array(32).fill(-240); levels[10] = -3;
  const m = SL.maskedThresholdsDb(levels);
  return m[11] > -12 && m[20] < -40 && m[10] < -40; // own band excluded
})());

// ---- identity below threshold (WOLA reconstruction) ----
{
  const inp = [sine(440, 0.1, 1), sine(440, 0.1, 1)];
  const r = SL.process(inp, SR, { thresholdDb: -9, makeup: false });
  let err = 0; for (let i = 0; i < SR; i++) err = Math.max(err, Math.abs(r.channels[0][i] - inp[0][i]));
  check("below threshold near-identity", r.applied && err < 0.01, "maxErr=" + err.toExponential(2));
  check("no GR below threshold", Math.max(...r.grMaxDb) < 0.05);
  check("latency declared 2048", r.latencySamples === 2048);
}

// ---- kick + vocal + hat acceptance programme ----
function programme() {
  const n = SR * 4, L = new Float32Array(n), R = new Float32Array(n);
  let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x40000000 - 1; };
  for (let i = 0; i < n; i++) {
    const t = i / SR, beat = t % 0.5, hatBeat = t % 0.25;
    const kick = 0.98 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-beat * 18);
    const vocal = 0.30 * Math.sin(2 * Math.PI * 440 * t) +
                  0.12 * Math.sin(2 * Math.PI * 880 * t) +
                  0.05 * Math.sin(2 * Math.PI * 1320 * t);
    const hat = hatBeat < 0.03 ? 0.35 * rnd() * Math.exp(-hatBeat * 120) : 0;
    L[i] = kick + vocal + hat; R[i] = kick + vocal * 0.95 + hat * 0.8;
  }
  return [L, R];
}
function pumping(ch) { // vocal 440Hz envelope coefficient of variation
  const W = 480, vals = [];
  for (let s = SR / 2; s + W < ch.length - SR / 2; s += W) {
    let re = 0, im = 0;
    for (let i = 0; i < W; i++) { const a = 2 * Math.PI * 440 * i / SR; re += ch[s + i] * Math.cos(a); im -= ch[s + i] * Math.sin(a); }
    vals.push(2 * Math.hypot(re, im) / W);
  }
  const m = vals.reduce((a, b) => a + b) / vals.length;
  return Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / vals.length) / m;
}
function thdDb(ch) { // 440Hz probe harmonics 2..8
  const N = SR; let harm = 0, fund = 0;
  for (let h = 1; h <= 8; h++) {
    let re = 0, im = 0;
    for (let i = SR / 2; i < SR / 2 + N; i++) { const a = 2 * Math.PI * 440 * h * i / SR; re += ch[i] * Math.cos(a); im -= ch[i] * Math.sin(a); }
    const m = Math.hypot(re, im); if (h === 1) fund = m; else harm += m * m;
  }
  return 20 * Math.log10(Math.sqrt(harm) / fund);
}
{
  const inp = programme();
  const loud = SL.process(inp, SR, { mode: "loud", thresholdDb: -9, ceilingDb: -1 });
  const transp = SL.process(inp, SR, { mode: "transparent", thresholdDb: -10, ceilingDb: -1 });
  const broad = SL.broadbandBaseline(inp, SR, { ceilingDb: -1 });
  const lLoud = V.integratedLufs(loud.channels, SR);
  const lTransp = V.integratedLufs(transp.channels, SR);
  const lBroad = V.integratedLufs(broad.channels, SR);
  console.log("MEASURE loud=" + lLoud.toFixed(2) + " transp=" + lTransp.toFixed(2) +
    " broad=" + lBroad.toFixed(2) + " LUFS; pump loud=" + pumping(loud.channels[0]).toFixed(4) +
    " broad=" + pumping(broad.channels[0]).toFixed(4));
  check("ACCEPTANCE loud >= +2dB vs broadband", lLoud - lBroad >= 2,
    "+" + (lLoud - lBroad).toFixed(2) + " dB");
  check("transparent louder than broadband", lTransp > lBroad + 1,
    "+" + (lTransp - lBroad).toFixed(2) + " dB");
  check("loud louder than transparent", lLoud > lTransp);
  check("pumping spectral <= broadband", pumping(loud.channels[0]) <= pumping(broad.channels[0]),
    pumping(loud.channels[0]).toFixed(4) + " vs " + pumping(broad.channels[0]).toFixed(4));
  check("kick band GR, vocal band untouched (isolation)",
    loud.grMaxDb[0] > 3 && loud.grMaxDb[5] < 0.1,
    "kick=" + loud.grMaxDb[0].toFixed(1) + " vocal=" + loud.grMaxDb[5].toFixed(2));
  check("GR per band readout 32 mean+max",
    loud.grMeanDb.length === 32 && loud.grMaxDb.length === 32 &&
    loud.grMeanDb[0] > 0 && loud.grMeanDb[0] <= loud.grMaxDb[0]);
  check("ceiling respected sample peak", loud.peakOutDb <= -0.99 && transp.peakOutDb <= -0.99,
    loud.peakOutDb.toFixed(2) + "/" + transp.peakOutDb.toFixed(2));
  // THD probe at acceptance settings
  const probe = [sine(440, 0.9, 2)];
  const thdLoud = thdDb(SL.process(probe, SR, { mode: "loud", thresholdDb: -9 }).channels[0]);
  const thdBroad = thdDb(SL.broadbandBaseline(probe, SR, {}).channels[0]);
  console.log("MEASURE THD loud=" + thdLoud.toFixed(1) + " broad=" + thdBroad.toFixed(1) + " dB");
  check("THD loud not worse than broadband by >20dB", thdLoud < thdBroad + 20,
    thdLoud.toFixed(1) + " vs " + thdBroad.toFixed(1));
}

// ---- masking prevents limiting quiet masked band ----
{
  const n = SR * 2, mix = new Float32Array(n);
  for (let i = 0; i < n; i++)
    mix[i] = 0.9 * Math.sin(2 * Math.PI * 294 * i / SR) +
             0.2 * Math.sin(2 * Math.PI * 376 * i / SR);
  const on = SL.process([mix], SR, { thresholdDb: -16, masking: true, makeup: false });
  const off = SL.process([mix], SR, { thresholdDb: -16, masking: false, makeup: false });
  // band 4 centre ~376Hz is the quiet masked band
  check("masking: quiet band GR suppressed", on.grMaxDb[4] < off.grMaxDb[4] - 0.5,
    "on=" + on.grMaxDb[4].toFixed(2) + " off=" + off.grMaxDb[4].toFixed(2));
  check("masking: loud band still limited", on.grMaxDb[3] > 3,
    on.grMaxDb[3].toFixed(1));
}

// ---- hostile / determinism ----
{
  const bad = SL.process([Float32Array.from([NaN, Infinity, 1e30, 0.5])], SR, {});
  check("hostile finite out", bad.channels[0].every(Number.isFinite));
  const sil = SL.process([new Float32Array(SR)], SR, {});
  check("silence stays silence, no fake GR",
    sil.channels[0].every(v => v === 0) && Math.max(...sil.grMaxDb) === 0);
  check("bad rate fail-closed", SL.process([sine(440, 0.5, 0.1)], 0, {}).applied === false);
  check("empty fail-closed", SL.process([], SR, {}).applied === false);
  const inp = programme();
  const a = SL.process(inp, SR, { mode: "loud", thresholdDb: -9 });
  const b = SL.process(inp, SR, { mode: "loud", thresholdDb: -9 });
  check("deterministic bit-identical",
    a.channels[0].every((v, i) => v === b.channels[0][i]));
}

console.log("TOTAL " + (total - failures) + "/" + total + " PASS, FAILs=" + failures);
process.exit(failures ? 1 : 0);
