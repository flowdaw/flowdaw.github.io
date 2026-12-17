import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const F = require("../flowdaw-finish.js");
let failures = 0, total = 0;
const check = (n, ok, d = "") => { total++; console.log((ok ? "PASS " : "FAIL ") + n + (d ? " (" + d + ")" : "")); if (!ok) failures++; };
const near = (a, b, e) => Math.abs(a - b) <= e;
const SR = 48000;
const sine = (f, a, sec, ph = 0) => { const n = Math.round(sec * SR), o = new Float64Array(n);
  for (let i = 0; i < n; i++) o[i] = a * Math.sin(2 * Math.PI * f * i / SR + ph); return o; };
const rms = x => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const peak = x => Math.max(...Array.from(x, Math.abs));

// Macro mapping anchors
check("macro 0 dry target null", F.finishMacro(0, "clean", 0).targetLufs === null);
check("macro 50 target -14", F.finishMacro(50, "clean", 0).targetLufs === -14);
check("macro 100 target -9", F.finishMacro(100, "loud", 0).targetLufs === -9);
check("macro 25 target -18.5", near(F.finishMacro(25, "clean", 0).targetLufs, -18.5, 1e-9));
check("macro target not guarantee", F.finishMacro(50, "clean", 0).targetIsGuarantee === false);
check("macro preserve 1 wet 0", F.finishMacro(80, "warm", 1).blendWet === 0);
check("macro unknown vibe falls back clean", F.finishMacro(50, "bogus", 0).vibe === "clean");
check("macro hostile amount clamped", F.finishMacro(9999, "clean", 0).amount === 100);
check("vibes airy air > warm air", F.finishMacro(100, "airy", 0).airDb > F.finishMacro(100, "warm", 0).airDb);

// DC block: 24 dB/oct claim measured — 5 Hz strongly attenuated, 1 kHz passes
const dc5 = rms(F.dcBlock(sine(5, 1, 2), SR, 20).slice(SR));
const dc1k = rms(F.dcBlock(sine(1000, 1, 1), SR, 20).slice(SR / 2));
check("dcBlock 5Hz attenuated >20dB", 20 * Math.log10(dc5 / 0.7071) < -20, (20 * Math.log10(dc5 / 0.7071)).toFixed(1) + "dB");
check("dcBlock 1kHz passes ~unity", near(dc1k, 0.7071, 0.01), dc1k.toFixed(4));
const dcConst = F.dcBlock(new Float64Array(SR).fill(0.5), SR, 20);
check("dcBlock constant settles to ~0", Math.abs(dcConst[SR - 1]) < 0.001, String(dcConst[SR - 1]));

// LR4: -6 dB at fc each side, flat sum
const x120 = sine(120, 1, 2), sp = F.lr4Split(x120, SR, 120);
const tail = a => a.slice(SR);
check("LR4 low at fc -6dB", near(20 * Math.log10(rms(tail(sp.low)) / 0.7071), -6.02, 0.6));
check("LR4 high at fc -6dB", near(20 * Math.log10(rms(tail(sp.high)) / 0.7071), -6.02, 0.6));
const sum = sp.low.map((v, i) => v + sp.high[i]);
check("LR4 sum flat at fc", near(rms(tail(sum)), 0.7071, 0.02), rms(tail(sum)).toFixed(4));

// Sub-mono: antiphase 60 Hz collapses, stereo 2 kHz survives
const anti = F.subMono(sine(60, 0.8, 2), sine(60, 0.8, 2, Math.PI), SR, 120);
check("subMono antiphase 60Hz collapses", rms(tail(anti.left)) < 0.05, rms(tail(anti.left)).toFixed(4));
const hi = F.subMono(sine(2000, 0.8, 1, 0), sine(2000, 0.8, 1, Math.PI / 2), SR, 120);
check("subMono 2kHz stereo preserved", rms(hi.left.slice(SR / 2)) > 0.4);

// Correlation with mean removal: DC offset must not fake correlation
check("correlation identical = 1", near(F.correlation(sine(440, 1, 1), sine(440, 1, 1)), 1, 1e-6));
check("correlation antiphase = -1", near(F.correlation(sine(440, 1, 1), sine(440, 1, 1, Math.PI)), -1, 1e-6));
const dcL = sine(440, 0.1, 1).map(v => v + 5), dcR = sine(440, 0.1, 1, Math.PI).map(v => v + 5);
check("correlation DC offset removed", F.correlation(dcL, dcR) < -0.99, F.correlation(dcL, dcR).toFixed(3));
check("correlation silence = 0", F.correlation(new Float64Array(100), new Float64Array(100)) === 0);

// Delay estimation: R delayed 48 samples = 1 ms
let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648 * 2 - 1;
const base = Float64Array.from({length: SR}, rnd), delayed = new Float64Array(SR);
for (let i = 48; i < SR; i++) delayed[i] = base[i - 48];
const est = F.estimateDelay(base, delayed, SR, 5);
check("estimateDelay finds 48 samples", Math.abs(est.lagSamples - 48) <= 1, String(est.lagSamples));

// Dynamic resonance: loud 320 Hz cut deeper than quiet 320 Hz (genuinely dynamic)
const loud = F.dynamicResonance(sine(320, 0.9, 1), SR, 320, 6, -24);
const quiet = F.dynamicResonance(sine(320, 0.01, 1), SR, 320, 6, -24);
check("dynamicResonance loud cut < -2dB", Math.min(...loud.cutsDb.slice(5)) < -2, Math.min(...loud.cutsDb).toFixed(2));
check("dynamicResonance quiet cut ~0", Math.abs(Math.min(...quiet.cutsDb)) < 0.5, Math.min(...quiet.cutsDb).toFixed(2));

// applyFinish: amount 0 = exact dry; preserve 1 = exact dry
const inL = sine(440, 0.5, 1), inR = sine(440, 0.5, 1, 0.3);
const dry = F.applyFinish(inL, inR, SR, { amount: 0 });
check("applyFinish 0 exact dry", dry.left.every((v, i) => v === inL[i]));
const pres = F.applyFinish(inL, inR, SR, { amount: 100, vibe: "loud", preserve: 1 });
check("applyFinish preserve=1 exact dry", pres.left.every((v, i) => v === inL[i]));
const wet = F.applyFinish(inL, inR, SR, { amount: 50, vibe: "clean", preserve: 0, inputLufs: -23 });
check("applyFinish headroom-limited gain (target unreachable at crest)", wet.headroomLimited===true && wet.appliedGainDb<9 && wet.appliedGainDb>0, String(wet.appliedGainDb));
check("applyFinish finite bounded", wet.left.every(Number.isFinite) && peak(wet.left) <= 1.0, peak(wet.left).toFixed(3));
check("applyFinish peak estimate <= -0.9dB", wet.peakEstimateDb <= -0.9, wet.peakEstimateDb.toFixed(2));
// Hostile
const hostile = F.applyFinish(new Float64Array([NaN, Infinity, 1e9, 0.5]), new Float64Array([0.5, NaN, -1e9, 0.5]), SR, { amount: 80 });
check("applyFinish hostile finite + counted", hostile.left.every(Number.isFinite) && hostile.badSamples >= 3, String(hostile.badSamples));
const sil = F.applyFinish(new Float64Array(1000), new Float64Array(1000), SR, { amount: 100, inputLufs: -70 });
check("applyFinish silence stays silence", peak(sil.left) === 0);
// Determinism
const a = F.applyFinish(inL, inR, SR, { amount: 70, vibe: "warm" });
const b = F.applyFinish(inL, inR, SR, { amount: 70, vibe: "warm" });
check("applyFinish deterministic", a.left.every((v, i) => v === b.left[i]));

console.log(`TOTAL ${total - failures}/${total} FAILs=${failures}`);
process.exit(failures ? 1 : 0);
