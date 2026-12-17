// Oracle tests for flowdaw-validation.js — validation harness + SafeBoot.
// Run: node tests/test_validation.mjs  (exit 1 on any failure)
// Known-input/known-output anchors, metamorphic, hostile, determinism.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const V = require("../flowdaw-validation.js");

let failures = 0, total = 0;
const check = (name, ok, detail = "") => {
  total++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " (" + detail + ")" : ""));
  if (!ok) failures++;
};
const near = (a, b, eps) => Math.abs(a - b) <= eps;
const SR = 48000;
const sine = (freq, amp, sec, phase = 0) => {
  const n = Math.round(sec * SR), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin(2 * Math.PI * freq * i / SR + phase);
  return out;
};
const silence = (sec) => new Float32Array(Math.round(sec * SR));

// ---- LUFS anchors (BS.1770 gated, K-weighted) ----
// Contract test vector: 0 dBFS peak 997 Hz sine, one channel = -3.01 LKFS.
check("LUFS 997Hz 0dBFS mono = -3.01", near(V.integratedLufs([sine(997, 1, 2)], SR), -3.01, 0.1),
  String(V.integratedLufs([sine(997, 1, 2)], SR)));
check("LUFS stereo dual-mono = mono +3.01", near(
  V.integratedLufs([sine(997, 1, 2), sine(997, 1, 2)], SR) -
  V.integratedLufs([sine(997, 1, 2)], SR), 3.01, 0.05));
check("LUFS halving amplitude = -6.02 LU", near(
  V.integratedLufs([sine(997, 0.5, 2)], SR) -
  V.integratedLufs([sine(997, 1, 2)], SR), -6.0206, 0.02));
check("LUFS silence = -Infinity (not fake number)", V.integratedLufs([silence(1)], SR) === -Infinity);
// Correction: boundary blocks (part loud, part silent) legitimately pass
// the -10 LU relative gate, so gated loud+silence sits ~0.7 LU below
// loud-only, not equal. Ungated energy average would be -3.01 LU below.
check("LUFS gating: loud+silent much closer to loud than ungated -3.01",
  (() => { const a = sine(997, 1, 1), o = new Float32Array(2 * SR); o.set(a);
    const gated = V.integratedLufs([o], SR), loud = V.integratedLufs([a], SR);
    return gated > loud - 1.0 && gated < loud; })());

// ---- true peak 4x ----
check("TP sine at fs/4 phase45: sample peak 0.707, TP ~1.0",
  near(V.samplePeakDb([sine(SR / 4, 1, 0.1, Math.PI / 4)]), -3.01, 0.05) &&
  near(V.truePeakDb([sine(SR / 4, 1, 0.1, Math.PI / 4)], SR), 0, 0.15),
  String(V.truePeakDb([sine(SR / 4, 1, 0.1, Math.PI / 4)], SR)));
check("TP >= sample peak always", V.truePeakDb([sine(997, 0.9, 0.5)], SR) >=
  V.samplePeakDb([sine(997, 0.9, 0.5)]) - 1e-9);
check("TP silence floor labelled", V.truePeakDb([silence(0.1)], SR) <= -200);

// ---- crest / correlation / DC ----
check("crest sine = 3.01 dB", near(V.crestDb([sine(997, 0.8, 1)]), 3.01, 0.05),
  String(V.crestDb([sine(997, 0.8, 1)])));
check("crest square-ish (clipped sine) < sine crest",
  V.crestDb([sine(997, 1, 1).map(x => Math.max(-0.3, Math.min(0.3, x)))]) < 2);
check("correlation identical = 1", near(V.correlation(sine(440, 1, 0.5), sine(440, 1, 0.5)), 1, 1e-6));
check("correlation antiphase = -1",
  near(V.correlation(sine(440, 1, 0.5), sine(440, 1, 0.5, Math.PI)), -1, 1e-6));
check("correlation silence = null (not fake 0/1)", V.correlation(silence(0.1), sine(440, 1, 0.1)) === null);
check("DC offset measured", near(V.dcOffset([new Float32Array(1000).fill(0.25)]), 0.25, 1e-9));

// ---- Bark band energies (24 bands) ----
const bark1k = V.barkBandEnergiesDb([sine(1000, 0.8, 1)], SR);
check("bark returns 24 bands", bark1k.length === 24);
const argmax = bark1k.indexOf(Math.max(...bark1k));
check("bark 1kHz sine peaks in band containing 1kHz (8 or 9)", argmax === 8 || argmax === 9, "band " + argmax);
check("bark sine concentrated: peak band >20dB above median band",
  Math.max(...bark1k) - [...bark1k].sort((a, b) => a - b)[12] > 20);
check("bark silence = floor, finite", bark1k.every(Number.isFinite) &&
  V.barkBandEnergiesDb([silence(0.5)], SR).every(v => v <= -200));

// ---- perceptual null test (residual, honestly not PEAQ) ----
const ref = [sine(997, 0.8, 0.5)];
check("null identical = floor residual", V.nullTest(ref, ref).residualDb <= -200);
check("null +1% gain residual ~= -40 dB rel",
  near(V.nullTest(ref, [ref[0].map(x => x * 1.01)]).residualDb, -40, 1),
  String(V.nullTest(ref, [ref[0].map(x => x * 1.01)]).residualDb));
check("null unrelated signal residual ~= 0 dB rel",
  V.nullTest(ref, [sine(3000, 0.8, 0.5)]).residualDb > -6);

// ---- system simulation (own RBJ coefficients) ----
check("system list = 7 named systems", V.SYSTEMS.length === 7 &&
  ["phone", "laptop", "car", "club", "mono", "lowVolume", "bypass"].every(s => V.SYSTEMS.includes(s)));
const bp = V.simulateSystem(ref, SR, "bypass");
check("bypass identity exact", bp[0].every((v, i) => v === ref[0][i]));
const anti = [sine(440, 0.8, 0.5), sine(440, 0.8, 0.5, Math.PI)];
check("mono of antiphase = silence (phase cancellation caught)",
  V.samplePeakDb(V.simulateSystem(anti, SR, "mono")) <= -200);
const phone50 = V.samplePeakDb(V.simulateSystem([sine(50, 0.8, 1)], SR, "phone"));
const phone1k = V.samplePeakDb(V.simulateSystem([sine(1000, 0.8, 1)], SR, "phone"));
check("phone kills 50Hz vs 1kHz by >15dB", phone1k - phone50 > 15, phone50 + " vs " + phone1k);
const car60 = V.samplePeakDb(V.simulateSystem([sine(60, 0.5, 1)], SR, "car"));
check("car boosts 60Hz", car60 > V.samplePeakDb([sine(60, 0.5, 1)]) + 2, String(car60));
check("unknown system throws (fail closed)", (() => {
  try { V.simulateSystem(ref, SR, "spaceship"); return false; } catch { return true; } })());
const simReport = V.systemSimReport([sine(997, 0.5, 1), sine(997, 0.5, 1)], SR);
check("systemSimReport covers all systems with finite deltas",
  simReport.length === 7 && simReport.every(r => Number.isFinite(r.lufsDelta) && Number.isFinite(r.truePeakDb)));

// ---- validate() WARN/FAIL harness ----
const good = V.validate([sine(997, 0.25, 2), sine(997, 0.25, 2)], SR, { targetLufs: -14 });
check("validate returns metrics + per-check status", good && good.metrics &&
  Number.isFinite(good.metrics.lufs) && Array.isArray(good.checks) &&
  good.checks.every(c => ["PASS", "WARN", "FAIL"].includes(c.status)));
check("validate overall is worst check", ["PASS", "WARN", "FAIL"].includes(good.status));
const clipped = V.validate([sine(997, 1.2, 1), sine(997, 1.2, 1)], SR, {});
check("validate over-0dBTP = FAIL + listenRequired",
  clipped.status === "FAIL" && clipped.listenRequired === true);
const antiV = V.validate(anti, SR, {});
check("validate antiphase correlation FAIL/WARN",
  antiV.checks.find(c => c.id === "correlation").status !== "PASS");
const nanV = V.validate([new Float32Array([0, NaN, Infinity, 0.5])], SR, {});
check("validate NaN/Inf = FAIL, counted", nanV.status === "FAIL" && nanV.metrics.nonFinite >= 2);
check("validate silence FAIL (not PASS)", V.validate([silence(1), silence(1)], SR, {}).status === "FAIL");
check("validate bad sample rate FAIL closed", V.validate(ref, 123, {}).status === "FAIL");
check("validate empty FAIL closed", V.validate([], SR, {}).status === "FAIL");

// ---- SafeBoot ----
const store = { d: {}, getItem(k) { return this.d[k] ?? null; }, setItem(k, v) { this.d[k] = v; } };
const sb = V.createSafeBoot({ storage: store });
check("safeboot starts healthy, 0 faults", sb.faults.length === 0 && sb.safeMode === false);
sb.captureError(new Error("boom"), "feature-x");
check("safeboot capture records named fault", sb.faults.length === 1 && sb.faults[0].source === "feature-x");
const lazyOk = await sb.safeLazy(async () => 42, -1, "ok-mod");
const lazyBad = await sb.safeLazy(async () => { throw new Error("nope"); }, -1, "bad-mod");
check("safeLazy success passes value", lazyOk === 42);
check("safeLazy failure returns fallback + records fault", lazyBad === -1 &&
  sb.faults.some(f => f.source === "bad-mod"));
sb.noteCrash(); sb.noteCrash();
check("watchdog below threshold not safe mode", sb.safeMode === false);
sb.noteCrash();
check("watchdog flips safe mode at 3 crashes", sb.safeMode === true && store.d.crashCount === "3");
sb.resetWatchdog();
check("watchdog reset clears", sb.safeMode === false && store.d.crashCount === "0");

// ---- determinism / hostile ----
check("determinism: validate twice identical JSON",
  JSON.stringify(V.validate(ref, SR, {})) === JSON.stringify(V.validate(ref, SR, {})));
check("hostile huge values finite metrics or FAIL",
  (() => { const r = V.validate([new Float32Array([1e30, -1e30, 1e30])], SR, {});
    return r.status === "FAIL"; })());

console.log(`TOTAL ${total - failures}/${total} PASS, FAILs=${failures}`);
process.exit(failures ? 1 : 0);
