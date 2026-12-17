// Oracle: FlowDAW vocal assistant + Decay Rate EQ (reverb3).
// Run: node tests/test_vocal_decay.mjs  (exit 1 on any failure)
import { readFileSync } from "node:fs";
import vm from "node:vm";
let fails = 0, total = 0;
const check = (n, ok, d = "") => { total++; console.log((ok ? "PASS " : "FAIL ") + n + (d ? " " + d : "")); if (!ok) fails++; };
const load = (f) => { const s = { console, Math, Number, Float32Array, Float64Array }; s.self = s; s.globalThis = s; vm.createContext(s); vm.runInContext(readFileSync(new URL("../" + f, import.meta.url), "utf8"), s); return s; };
const sr = 48000;
const sine = (f, sec, amp = 0.5) => Float64Array.from({ length: sr * sec }, (_, i) => amp * Math.sin(2 * Math.PI * f * i / sr));
const rms = x => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
const peak = x => x.reduce((a, v) => Math.max(a, Math.abs(v)), 0);

// --- Vocal assistant ---
const V = load("flowdaw-vocal.js").FlowDAWVocal;
check("vocal api present", !!(V && V.buildChain && V.apply && V.PRESETS));
for (const style of ["sung", "rapped", "spoken"]) {
  const c = V.buildChain(style);
  check(`vocal ${style} chain editable steps`, c.style === style && c.steps.length >= 4 && c.ratio > 1 && c.hpHz >= 50, JSON.stringify(c.steps));
}
check("vocal presets differ", V.buildChain("sung").thresholdDb !== V.buildChain("rapped").thresholdDb &&
  V.buildChain("spoken").ratio !== V.buildChain("rapped").ratio);
check("vocal unknown style fail-closed", (() => { try { V.buildChain("nope"); return false; } catch { return true; } })());
{ // bursty vocal-like: loud/quiet alternating 220Hz
  const x = Float64Array.from({ length: sr }, (_, i) => (Math.floor(i / (sr / 4)) % 2 ? 0.08 : 0.85) * Math.sin(2 * Math.PI * 220 * i / sr));
  // Efficacy metric = phrase dynamic range (loud/quiet quarter RMS).
  // Peak/RMS crest was tried first and rejected: on this fixture the
  // dry crest is already 1.99 and makeup+ceiling raise it even when
  // phrase dynamics are correctly compressed (measured, doc note).
  const phrase = a => rms(a.slice(0, sr / 4)) / rms(a.slice(sr / 4, sr / 2));
  const dryPhrase = phrase(x);
  for (const style of ["sung", "rapped", "spoken"]) {
    const r = V.apply([x, x], sr, style);
    check(`vocal ${style} phrase dynamics compressed, finite, ceiling`, phrase(r.channels[0]) < 0.75 * dryPhrase &&
      r.channels[0].every(Number.isFinite) && peak(r.channels[0]) <= 0.9 && r.stats.grMaxDb > 1,
      `phraseDR ${dryPhrase.toFixed(2)}->${phrase(r.channels[0]).toFixed(2)} grMax ${r.stats.grMaxDb.toFixed(1)}dB peak ${peak(r.channels[0]).toFixed(3)}`);
  }
  const r0 = V.apply([x], sr, "sung", { amount: 0 });
  check("vocal amount0 dry exact", r0.channels[0].every((v, i) => v === x[i]));
  const a = V.apply([x], sr, "sung"), b = V.apply([x], sr, "sung", { thresholdDb: -6, ratio: 1.2 });
  check("vocal override changes render (editable)", rms(a.channels[0]) !== rms(b.channels[0]) && b.chain.thresholdDb === -6);
  const a2 = V.apply([x], sr, "sung");
  check("vocal deterministic + input not mutated", a.channels[0].every((v, i) => v === a2.channels[0][i]) && peak(x) > 0.84);
}
{ // HP: 40Hz rumble attenuated vs 300Hz
  const lo = V.apply([sine(40, 1, 0.5)], sr, "spoken", { makeupDb: 0, presenceDb: 0 });
  const mid = V.apply([sine(300, 1, 0.5)], sr, "spoken", { makeupDb: 0, presenceDb: 0 });
  const tail = x => rms(x.slice(sr / 2));
  check("vocal HP rejects 40Hz rumble", tail(lo.channels[0]) < 0.45 * tail(mid.channels[0]),
    `40Hz ${tail(lo.channels[0]).toFixed(3)} 300Hz ${tail(mid.channels[0]).toFixed(3)}`);
  const sil = V.apply([new Float64Array(4800)], sr, "sung");
  check("vocal silence exact", sil.channels[0].every(v => v === 0));
  const hostile = V.apply([Float64Array.from([NaN, Infinity, -Infinity, 5, -5, 0.5])], sr, "rapped");
  check("vocal hostile finite", hostile.channels[0].every(Number.isFinite));
}

// --- Decay Rate EQ in tri-engine reverb ---
const R = load("flowdaw-reverb3.js").FlowDAWReverb3;
check("decay bands exported 6", Array.isArray(R.DECAY_BANDS_HZ) && R.DECAY_BANDS_HZ.length === 6, JSON.stringify(R.DECAY_BANDS_HZ));
const imp = new Float64Array(sr * 3); imp[0] = 1;
const baseOpts = { earlyLevel: 0, lateLevel: 1, subLevel: 0, dryLevel: 0, lateDecaySec: 1.2, damping: 0.2, preDelayMs: 0, seed: 12345 };
const flat = R.render(imp, imp, sr, baseOpts);
const flatEq = R.render(imp, imp, sr, { ...baseOpts, decayRateEq: [1, 1, 1, 1, 1, 1] });
check("decay flat = bit-identical pin", flat.left.every((v, i) => v === flatEq.left[i]) && flat.right.every((v, i) => v === flatEq.right[i]));
// oracle-side RBJ bandpass (constant 0 dB peak gain), Schroeder RT60
function bandRt60(x, f) {
  const w = 2 * Math.PI * f / sr, al = Math.sin(w) / (2 * 5), cw = Math.cos(w); // ~1/3-octave band, cascaded x2
  const b0 = al / (1 + al), b1 = 0, b2 = -al / (1 + al), a1 = -2 * cw / (1 + al), a2 = (1 - al) / (1 + al);
  const y = new Float64Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  let x1b=0,x2b=0,y1b=0,y2b=0; for (let i=0;i<y.length;i++){const v=b0*y[i]+b2*x2b-a1*y1b-a2*y2b;x2b=x1b;x1b=y[i];y2b=y1b;y1b=v;y[i]=v;}
  const edc = new Float64Array(y.length); let acc = 0;
  for (let i = y.length - 1; i >= 0; i--) { acc += y[i] * y[i]; edc[i] = acc; }
  const db = i => 10 * Math.log10(Math.max(edc[i], 1e-30) / edc[0]);
  const pts = [];
  for (let i = 0; i < y.length; i += 240) { const d = db(i); if (d <= -5 && d >= -35) pts.push([i / sr, d]); }
  const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, my = pts.reduce((a, p) => a + p[1], 0) / n;
  const slope = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
  return -60 / slope;
}
const flatRt = bandRt60(flat.left, 500);
for (const mult of [2, 0.5]) {
  const eq = [1, 1, mult, 1, 1, 1];
  const r = R.render(imp, imp, sr, { ...baseOpts, decayRateEq: eq });
  const rt = bandRt60(r.left, 500), ratio = rt / flatRt;
  check(`decay 500Hz x${mult} band RT60 ratio within +-20%`, Math.abs(ratio - mult) <= 0.2 * mult,
    `flatRT60 ${flatRt.toFixed(2)}s eqRT60 ${rt.toFixed(2)}s ratio ${ratio.toFixed(2)} target ${mult}`);
  check(`decay x${mult} finite + mono energy retained`, r.left.every(Number.isFinite) && rms(r.left) > 0);
}
{ // hostile multipliers clamped finite; leak: silence stays silence
  const r = R.render(imp, imp, sr, { ...baseOpts, decayRateEq: [NaN, 999, -5, Infinity, 0, "x"] });
  check("decay hostile clamped finite", r.left.every(Number.isFinite) && r.options.decayRateEq.every(v => v >= 0.25 && v <= 4),
    JSON.stringify(r.options.decayRateEq));
  const s = R.render(new Float64Array(4800), new Float64Array(4800), sr, { ...baseOpts, decayRateEq: [4, 4, 4, 4, 4, 4] });
  check("decay silence exact (no leak)", s.left.every(v => v === 0));
  const d1 = R.render(imp, imp, sr, { ...baseOpts, decayRateEq: [1, 1, 2, 1, 1, 1] });
  const d2 = R.render(imp, imp, sr, { ...baseOpts, decayRateEq: [1, 1, 2, 1, 1, 1] });
  check("decay deterministic bit-identical", d1.left.every((v, i) => v === d2.left[i]));
}
console.log(`TOTAL ${total - fails} PASS, ${fails} FAIL`);
process.exit(fails ? 1 : 0);
