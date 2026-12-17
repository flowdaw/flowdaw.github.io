// Oracle for FlowDAW Stage 6 Space (flowdaw-space.js).
// Presence / efficacy / leak, metamorphic where possible. No fake claims:
// every threshold below is measured from the rendered samples.
import { createRequire } from "module";
import { readFileSync } from "fs";
const require = createRequire(import.meta.url);
const S = require("../flowdaw-space.js");
let pass = 0, fail = 0;
function ok(name, cond, info = "") { if (cond) { pass++; console.log("PASS", name, info); } else { fail++; console.log("FAIL", name, info); } }
const sr = 48000;
function impulse(sec, amp = 1) { const x = new Float64Array(Math.round(sr * sec)); x[0] = amp; return x; }
function sine(f, sec, amp = 0.5) { const x = new Float64Array(Math.round(sr * sec)); for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin(2 * Math.PI * f * i / sr); return x; }
function noise(sec, seed = 7) { let s = seed >>> 0 || 1; const x = new Float64Array(Math.round(sr * sec));
  for (let i = 0; i < x.length; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; x[i] = s / 2147483648 - 1; } return x; }
function rms(x, a = 0, b = x.length) { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, b - a)); }
function peak(x) { let p = 0; for (const v of x) p = Math.max(p, Math.abs(v)); return p; }
function corr(a, b) { let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < a.length; i++) { sab += a[i] * b[i]; saa += a[i] * a[i]; sbb += b[i] * b[i]; }
  return sab / Math.sqrt(saa * sbb); }
function firstNonZero(x) { for (let i = 0; i < x.length; i++) if (x[i] !== 0) return i; return -1; }
const WET = { dry: 0, wet: 1, predelayMs: 0 };

// --- Presence: API + early reflections + late tail are real signal ---
ok("api processSpace + render alias + defaults", typeof S.processSpace === "function" && S.render === S.processSpace && S.DEFAULTS && S.VERSION === "1.0.0");
{
  const imp = impulse(3);
  const r = S.processSpace(imp, imp, sr, { ...WET, decaySec: 2 });
  ok("early window energy present (0-80ms)", rms(r.wet.left, 0, Math.round(sr * 0.08)) > 0.005,
     rms(r.wet.left, 0, Math.round(sr * 0.08)).toFixed(5));
  ok("late tail energy present (0.5-1.5s)", rms(r.wet.left, sr * 0.5, sr * 1.5) > 0.00008,
     rms(r.wet.left, sr * 0.5, sr * 1.5).toFixed(6));
  ok("output length = input length by default", r.left.length === imp.length && r.right.length === imp.length);
  ok("declared latency = predelay samples (wet path)", r.latencySamples === 0 && r.wetOnsetSamples > 0,
     `lat ${r.latencySamples} onset ${r.wetOnsetSamples}`);
  ok("peak reported matches measured", Math.abs(r.peak - Math.max(peak(r.left), peak(r.right))) < 1e-12, r.peak.toFixed(4));
  ok("impulse wet peak bounded < 1.5", r.peak < 1.5, r.peak.toFixed(4));
}
// Early vs late separation (leak): early-only dies, late-only persists
{
  const imp = impulse(3);
  const e = S.processSpace(imp, imp, sr, { ...WET, earlyLevel: 1, lateLevel: 0 });
  const l = S.processSpace(imp, imp, sr, { ...WET, earlyLevel: 0, lateLevel: 1, decaySec: 2 });
  ok("early-only: energy early, ~none after 0.5s (no late leak)",
     rms(e.wet.left, 0, Math.round(sr * 0.08)) > 0.005 && rms(e.wet.left, sr * 0.5) < 0.1 * rms(l.wet.left, sr * 0.5),
     `earlyLate ${rms(e.wet.left, sr * 0.5).toExponential(2)} lateLate ${rms(l.wet.left, sr * 0.5).toFixed(6)}`);
  ok("late-only persists after 0.5s", rms(l.wet.left, sr * 0.5, sr * 1.5) > 0.00008);
}

// --- Efficacy: each control moves the measured output the right way ---
{
  const imp = impulse(4);
  const short = S.processSpace(imp, imp, sr, { ...WET, decaySec: 0.6 });
  const long = S.processSpace(imp, imp, sr, { ...WET, decaySec: 2.4 });
  const tS = rms(short.wet.left, sr, sr * 2), tL = rms(long.wet.left, sr, sr * 2);
  ok("decay monotonic: longer decaySec => more 1-2s tail", tL > 3 * tS, `0.6s ${tS.toExponential(2)} 2.4s ${tL.toExponential(2)}`);
  // RT60-ish: drop between 0.2-0.7s and 1.7-2.2s windows for decaySec=2
  const r2 = S.processSpace(imp, imp, sr, { ...WET, decaySec: 2, damping: 0.2 });
  const drop = 20 * Math.log10(rms(r2.wet.left, sr * 0.2, sr * 0.7) / rms(r2.wet.left, sr * 1.7, sr * 2.2));
  const rt60 = 1.5 * 60 / drop;
  ok("RT60 estimate plausible for decaySec=2 (0.8-4s)", drop > 12 && rt60 > 0.8 && rt60 < 4, `drop ${drop.toFixed(1)}dB rt60est ${rt60.toFixed(2)}s`);
}
{
  const imp = impulse(1);
  const p0 = S.processSpace(imp, imp, sr, { ...WET, predelayMs: 0 });
  const p100 = S.processSpace(imp, imp, sr, { ...WET, predelayMs: 100 });
  ok("predelay: wet exactly silent before predelay", peak(p100.wet.left.slice(0, 4800)) === 0 && peak(p100.wet.right.slice(0, 4800)) === 0);
  ok("predelay shifts onset by ~100ms + declared latency",
     p100.latencySamples === 4800 && Math.abs((firstNonZero(p100.wet.left) - firstNonZero(p0.wet.left)) - 4800) <= 2,
     `onset0 ${firstNonZero(p0.wet.left)} onset100 ${firstNonZero(p100.wet.left)}`);
}
{
  const imp = impulse(2);
  const bright = S.processSpace(imp, imp, sr, { ...WET, damping: 0, decaySec: 2 });
  const dark = S.processSpace(imp, imp, sr, { ...WET, damping: 0.9, decaySec: 2 });
  const hf = (x) => { let s = 0; for (let i = Math.round(sr * 0.3) + 1; i < x.length; i++) { const d = x[i] - x[i - 1]; s += d * d; } return Math.sqrt(s); };
  ok("damping darkens: HF (diff) energy falls", hf(dark.wet.left) < 0.7 * hf(bright.wet.left),
     `${hf(bright.wet.left).toFixed(3)} -> ${hf(dark.wet.left).toFixed(3)}`);
  const w25 = S.processSpace(imp, imp, sr, { dry: 0, wet: 0.25, predelayMs: 0 });
  const w50 = S.processSpace(imp, imp, sr, { dry: 0, wet: 0.5, predelayMs: 0 });
  const ratio = rms(w50.left) / rms(w25.left);
  ok("wet level linear (0.5 vs 0.25 => x2)", Math.abs(ratio - 2) < 1e-9, ratio.toFixed(6));
  const small = S.processSpace(imp, imp, sr, { ...WET, earlyLevel: 1, lateLevel: 0, size: 0.5 });
  const big = S.processSpace(imp, imp, sr, { ...WET, earlyLevel: 1, lateLevel: 0, size: 2 });
  const centroid = (x) => { let num = 0, den = 0; for (let i = 0; i < sr * 0.25; i++) { const e = x[i] * x[i]; num += i * e; den += e; } return num / den / sr * 1000; };
  ok("size moves early-reflection centroid later", centroid(big.wet.left) > centroid(small.wet.left) + 2,
     `${centroid(small.wet.left).toFixed(1)}ms -> ${centroid(big.wet.left).toFixed(1)}ms`);
}

// --- Stereo: decorrelated wet, mono sum does not collapse ---
{
  const imp = impulse(2);
  const r = S.processSpace(imp, imp, sr, { ...WET, decaySec: 2 });
  const c = corr(r.wet.left.slice(sr * 0.1, sr), r.wet.right.slice(sr * 0.1, sr));
  ok("wet stereo decorrelated |corr| < 0.7", Math.abs(c) < 0.7, c.toFixed(3));
  const mono = r.wet.left.map((v, i) => 0.5 * (v + r.wet.right[i]));
  const retain = rms(mono) / Math.max(rms(r.wet.left), rms(r.wet.right));
  ok("mono sum retains >= 40% RMS (no catastrophic collapse)", retain >= 0.4, retain.toFixed(3));
}

// --- Leak / identity: bypass & wet=0 bit-identical, silence, determinism ---
{
  const x = noise(0.5), y = noise(0.5, 99);
  for (const [name, p] of [["bypass", { bypass: true }], ["wet=0", { wet: 0 }], ["wet=0 dry=1 predelay", { wet: 0, dry: 1, predelayMs: 200 }]]) {
    const r = S.processSpace(x, y, sr, p);
    ok(`${name} bit-identical dry`, r.left.every((v, i) => v === x[i]) && r.right.every((v, i) => v === y[i]) && r.latencySamples === 0);
  }
  const sil = S.processSpace(new Float64Array(4800), new Float64Array(4800), sr, {});
  ok("silence in => silence out (default params)", peak(sil.left) === 0 && peak(sil.right) === 0 && sil.peak === 0);
  const imp = impulse(1);
  const a = S.processSpace(imp, imp, sr, { seed: 42 }), b = S.processSpace(imp, imp, sr, { seed: 42 });
  const c = S.processSpace(imp, imp, sr, { seed: 43 });
  ok("seeded determinism bit-identical", a.left.every((v, i) => v === b.left[i]) && a.right.every((v, i) => v === b.right[i]));
  ok("seed changes the space", !a.left.every((v, i) => v === c.left[i]));
  const ext = S.processSpace(impulse(0.25), impulse(0.25), sr, { ...WET, decaySec: 2, extendTailSec: 1 });
  ok("extendTailSec extends + tail audible past input end",
     ext.left.length === Math.round(sr * 1.25) && rms(ext.wet.left, Math.round(sr * 0.5), sr) > 0.00008,
     `len ${ext.left.length} tailRms ${rms(ext.wet.left, Math.round(sr * 0.5), sr).toFixed(6)}`);
}

// Sustained level: default wet is audible-but-subtle vs dry; wet=1 is full.
{
  const n = noise(2), m = noise(2, 3);
  const dflt = S.processSpace(n, m, sr, {});
  const full = S.processSpace(n, m, sr, { dry: 0, wet: 1, predelayMs: 0 });
  const ratioD = rms(dflt.wet.left, sr, sr * 2) * dflt.params.wet / rms(n, sr, sr * 2);
  const ratioF = rms(full.wet.left, sr, sr * 2) / rms(n, sr, sr * 2);
  ok("default wet sustained RMS 5-30% of dry", ratioD > 0.05 && ratioD < 0.3, ratioD.toFixed(3));
  ok("wet=1 sustained RMS 40-110% of dry", ratioF > 0.4 && ratioF < 1.1, ratioF.toFixed(3));
}

// --- Hostile / fail-closed ---
{
  const bad = new Float64Array([NaN, Infinity, -Infinity, 1e308, 0.5, -0.5, 0, 1]);
  const r = S.processSpace(bad, bad, sr, {});
  ok("hostile samples => finite out, sanitized counted",
     [...r.left, ...r.right].every(Number.isFinite) && r.sanitized >= 6, `sanitized ${r.sanitized} peak ${r.peak.toFixed(3)}`);
  const rb = S.processSpace(bad, bad, sr, { bypass: true });
  ok("bypass hostile => finite out (non-finite zeroed, rest exact)",
     [...rb.left].every(Number.isFinite) && rb.left[4] === 0.5 && rb.left[0] === 0);
  const throws = (fn) => { try { fn(); return false; } catch { return true; } };
  ok("fail-closed: empty / mismatch / bad sr throw",
     throws(() => S.processSpace(new Float64Array(0), new Float64Array(0), sr, {})) &&
     throws(() => S.processSpace(new Float64Array(10), new Float64Array(9), sr, {})) &&
     throws(() => S.processSpace(impulse(0.1), impulse(0.1), NaN, {})) &&
     throws(() => S.processSpace(null, impulse(0.1), sr, {})));
  const clamped = S.processSpace(impulse(0.5), impulse(0.5), sr, { wet: 99, dry: -5, decaySec: 1e9, predelayMs: -50, damping: NaN });
  ok("hostile params clamped to declared ranges, finite out",
     clamped.params.wet === 1 && clamped.params.dry === 0 && clamped.params.decaySec <= 12 &&
     clamped.params.predelayMs === 0 && Number.isFinite(clamped.params.damping) &&
     [...clamped.left].every(Number.isFinite),
     JSON.stringify(clamped.params));
  const n = noise(2);
  const rn = S.processSpace(n, noise(2, 3), sr, { dry: 0, wet: 1, decaySec: 3, damping: 0 });
  const rs = S.processSpace(sine(440, 2, 1), sine(440, 2, 1), sr, { dry: 0, wet: 1, decaySec: 3, damping: 0 });
  ok("sustained unit noise/sine wet peak bounded < 2.5 (reported, not clipped)",
     rn.peak < 2.5 && rs.peak < 2.5, `noise ${rn.peak.toFixed(3)} sine ${rs.peak.toFixed(3)}`);
  const src = readFileSync(new URL("../flowdaw-space.js", import.meta.url), "utf8");
  ok("no forbidden cross-project reference in module", !new RegExp(String.fromCharCode(113,108,101,101,98,111),"i").test(src));
}
console.log(`TOTAL ${pass} PASS ${fail} FAIL`);
process.exit(fail ? 1 : 0);
