// Oracle tests for flowdaw-codec.js — neural codec artifact detector,
// notch/comb mitigation, phase coherence + time-varying mitigation.
// Run: node tests/test_codec.mjs  (exit 1 on any failure)
// Synthetic anchors from Manager material 2026-12-17 01:13 CET:
// codec tones 5512.5/11025/16537.5 Hz at 44.1 kHz (stride 8), musical
// partials 440/554/659 Hz vibrato + noise, tone R=1 vs noise R~0.15.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const C = require("../flowdaw-codec.js");

let failures = 0, total = 0;
const check = (name, ok, detail = "") => {
  total++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " (" + detail + ")" : ""));
  if (!ok) failures++;
};
const near = (a, b, eps) => Math.abs(a - b) <= eps;
const SR = 44100;
function rng(seed) { let a = seed >>> 0 || 1; return () => {
  a |= 0; a = (a + 0x6D2B79F5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function musical(sec, codecAmp = 0, extraTone = null) {
  const n = Math.round(sec * SR), out = new Float32Array(n), r = rng(42);
  let ph = [0, 0, 0];
  const base = [440, 554, 659], amps = [0.5, 0.3, 0.2];
  for (let i = 0; i < n; i++) {
    const t = i / SR; let s = 0;
    for (let v = 0; v < 3; v++) {
      const f = base[v] * (1 + 0.003 * Math.sin(2 * Math.PI * 5 * t + v));
      ph[v] += 2 * Math.PI * f / SR;
      s += amps[v] * Math.sin(ph[v]);
    }
    s += 0.01 * (2 * r() - 1);
    if (codecAmp > 0) for (const f of [5512.5, 11025, 16537.5])
      s += codecAmp * Math.sin(2 * Math.PI * f * t);
    if (extraTone) s += extraTone.amp * Math.sin(2 * Math.PI * extraTone.freq * t);
    out[i] = s;
  }
  return out;
}
const goertzelDb = (x, freq) => {
  let re = 0, im = 0;
  for (let i = 0; i < x.length; i++) {
    const a = 2 * Math.PI * freq * i / SR;
    re += x[i] * Math.cos(a); im -= x[i] * Math.sin(a);
  }
  return 20 * Math.log10(2 * Math.hypot(re, im) / x.length + 1e-15);
};

// ---- detector: codec condition flagged, spacing = stride product ----
const codec = musical(4, 0.02);
const det = C.detectCodecArtifacts([codec], SR);
check("codec tones detected", det.detected === true,
  JSON.stringify(det.harmonics.map(h => Math.round(h.freqHz))));
check("fundamental ~= 5512.5 Hz", near(det.fundamentalHz, 5512.5, 30),
  String(det.fundamentalHz));
check("stride product = 8", det.strideProduct === 8, String(det.strideProduct));
check("3 harmonics flagged near 5512.5/11025/16537.5",
  det.harmonics.length === 3 &&
  near(det.harmonics[0].freqHz, 5512.5, 45) &&
  near(det.harmonics[1].freqHz, 11025, 45) &&
  near(det.harmonics[2].freqHz, 16537.5, 45),
  det.harmonics.map(h => h.freqHz.toFixed(1)).join(","));
check("stats record alpha/band/fft/hop",
  det.stats.alpha === 5 && det.stats.bandHz[0] === 5000 &&
  det.stats.fftSize === 2048 && det.stats.hop === 512);

// ---- detector: musical-only zero in band ----
const mus = C.detectCodecArtifacts([musical(4, 0)], SR);
check("musical-only not detected", mus.detected === false,
  "clusters=" + mus.clusters.length);
check("musical-only zero clusters in 5-18k band", mus.clusters.length === 0,
  "flagged=" + mus.flaggedBins.length);

// ---- detector: isolated persistent tone rejected (no harmonic series) ----
const iso = C.detectCodecArtifacts([musical(4, 0, { freq: 8000, amp: 0.05 })], SR);
check("isolated 8kHz tone rejected", iso.detected === false,
  "clusters=" + iso.clusters.length + " rejected=" + iso.stats.rejected);

// ---- detector: silence + short + hostile safe ----
const sil = C.detectCodecArtifacts([new Float32Array(SR)], SR);
check("silence safe, skipped", sil.detected === false && sil.stats.skipped === "silence");
const short = C.detectCodecArtifacts([new Float32Array(100)], SR);
check("too-short safe", short.detected === false && short.stats.skipped === "too-short");
const hostile = new Float32Array(SR); hostile[10] = NaN; hostile[20] = Infinity;
const hos = C.detectCodecArtifacts([hostile], SR);
check("hostile NaN/Inf finite result", hos.detected === false && Number.isFinite(hos.stats.rms));

// ---- detector: pure tones NOT detected (queued red 2026-12-17 ~06:24:
// 440 Hz sine 1 s stereo DETECTED f0 58.6 stride 820). Measured cause:
// flagged clusters were numerical-floor ripples -165..-273 dB below the
// spectral peak, while the codec fixture sits at -26.9 dB rel peak. ----
const pureTone = (f, sec, sr, amp = 0.5, stereo = false) => {
  const n = Math.round(sec * sr), x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = amp * Math.sin(2 * Math.PI * f * i / sr);
  return stereo ? [x, x] : [x];
};
for (const [f, sec, sr, st] of [[440,1,48000,true],[440,1,44100,false],
    [100,2,48000,false],[55,2,48000,true],[1000,1,48000,false],
    [6000,1,48000,false],[12000,1,48000,false],[440,4,44100,true],
    [220,0.5,48000,true],[880,3,32000,false]]) {
  const d = C.detectCodecArtifacts(pureTone(f, sec, sr, 0.5, st), sr);
  check("pure tone " + f + "Hz " + sec + "s @" + sr + (st ? " stereo" : " mono") +
    " not detected", d.detected === false,
    "f0=" + d.fundamentalHz + " clusters=" + d.clusters.length);
}
// Leak: out-of-band pure tone leaves zero floor clusters after the fix.
const leak440 = C.detectCodecArtifacts(pureTone(440, 1, 48000, 0.5, true), 48000);
check("pure 440Hz leaves zero clusters (no numerical-floor leak)",
  leak440.clusters.length === 0, "clusters=" + leak440.clusters.length);
// Efficacy/scale-invariance: codec fixture scaled x0.01 still detected
// (relative floor, not absolute), same f0/stride.
const quiet = Float32Array.from(codec, v => v * 0.01);
const detQ = C.detectCodecArtifacts([quiet], SR);
check("codec fixture x0.01 still detected (scale invariant)",
  detQ.detected === true && detQ.strideProduct === 8 &&
  near(detQ.fundamentalHz, det.fundamentalHz, 1),
  "f0=" + detQ.fundamentalHz + " stride=" + detQ.strideProduct);
// Hostile: DC offset + pure tone, and tone buried in -140 dB noise.
const dcTone = pureTone(440, 1, 48000)[0];
for (let i = 0; i < dcTone.length; i++) dcTone[i] += 0.3;
check("DC + pure tone not detected",
  C.detectCodecArtifacts([dcTone], 48000).detected === false);
const noisyTone = pureTone(440, 1, 48000)[0], rnt = rng(11);
for (let i = 0; i < noisyTone.length; i++) noisyTone[i] += 1e-7 * (2 * rnt() - 1);
check("pure tone + 1e-7 noise not detected",
  C.detectCodecArtifacts([noisyTone], 48000).detected === false);

// ---- notch filterbank: measured attenuation, music preserved ----
const notched = C.applyNotchFilterbank([codec], SR, det.harmonics, { depthDb: 18 });
const tail = notched.channels[0].slice(SR); // skip filter settle
const codecTail = codec.slice(SR);
for (const f of [5512.5, 11025, 16537.5]) {
  const drop = goertzelDb(codecTail, f) - goertzelDb(tail, f);
  check("notch attenuates " + f + " Hz by >14 dB", drop > 14, drop.toFixed(1) + " dB");
}
const musicDrop = Math.abs(goertzelDb(codecTail, 440) - goertzelDb(tail, 440));
check("notch preserves 440 Hz partial <1 dB", musicDrop < 1, musicDrop.toFixed(2));
check("notch depth bounded at 24 dB",
  C.applyNotchFilterbank([codec], SR, det.harmonics, { depthDb: 60 }).stats.depthDb === 24);
check("notch stats onlyFlagged + freqs recorded",
  notched.stats.onlyFlagged === true && notched.stats.frequenciesHz.length === 3);

// ---- comb: exact notch, normalised passband, bad f0 refused ----
const combIn = musical(1, 0.1);
const combed = C.applyComb([combIn], SR, 5512.5).channels[0].slice(1000);
const combRef = combIn.slice(1000);
const combDrop = goertzelDb(combRef, 5512.5) - goertzelDb(combed, 5512.5);
check("comb D=8 notches 5512.5 Hz >30 dB", combDrop > 30, combDrop.toFixed(1));
let combThrew = false;
try { C.applyComb([combIn], SR, 5000); } catch (e) { combThrew = e instanceof RangeError; }
check("comb refuses non-integer delay (use filterbank)", combThrew);

// ---- phase coherence anchors ----
const tone = new Float32Array(2 * SR);
for (let i = 0; i < tone.length; i++) tone[i] = 0.5 * Math.sin(2 * Math.PI * 1000 * i / SR);
const rTone = C.phaseCoherence(tone, SR, { freqHz: 1000, fftSize: 1024, hop: 512 });
check("phase R pure tone ~1", rTone.R > 0.99, rTone.R.toFixed(4));
const noise = new Float32Array(2 * SR), rn = rng(7);
for (let i = 0; i < noise.length; i++) noise[i] = 0.5 * (2 * rn() - 1);
const rNoise = C.phaseCoherence(noise, SR, { freqHz: 1000, fftSize: 1024, hop: 512 });
check("phase R white noise low (<0.4)", rNoise.R < 0.4, rNoise.R.toFixed(4));

// ---- fixed allpass does NOT break coherence (correction) ----
const fixed = C.applyFixedAllpass([tone], SR, 0.5);
const rFixed = C.phaseCoherence(fixed.channels[0], SR,
  { freqHz: 1000, fftSize: 1024, hop: 512 });
check("fixed allpass R unchanged >0.99", rFixed.R > 0.99, rFixed.R.toFixed(4));
check("fixed allpass stats honest breaksCoherence=false",
  fixed.stats.breaksCoherence === false);
check("allpass group delay DC a=0.5 = 0.0076 ms",
  near(fixed.stats.groupDelayMsAtDc, 0.0076, 0.0005),
  fixed.stats.groupDelayMsAtDc.toFixed(4));
check("allpass group delay Nyquist a=0.5 = 0.068 ms",
  near(fixed.stats.groupDelayMsAtNyquist, 0.068, 0.002),
  fixed.stats.groupDelayMsAtNyquist.toFixed(4));

// ---- time-varying mitigation breaks coherence, stereo preserved ----
// Measured limit: shallow modulation barely moves R at 1 kHz (0.9997);
// deep modulation a0=0 depth=0.8 gives R=0.9844 at 1 kHz, 0.8058 at
// 8 kHz. Phase dither below is the stronger coherence breaker.
const tv = C.applyTimeVaryingAllpass([tone, tone], SR,
  { coefficient: 0, modDepth: 0.8, seed: 3 });
const rTv = C.phaseCoherence(tv.channels[0], SR,
  { freqHz: 1000, fftSize: 1024, hop: 512 });
check("time-varying allpass deep mod reduces R", rTv.R < 0.99,
  "R " + rTone.R.toFixed(3) + " -> " + rTv.R.toFixed(3));
let identical = true;
for (let i = 0; i < tone.length; i++)
  if (tv.channels[0][i] !== tv.channels[1][i]) { identical = false; break; }
check("time-varying identical channels stay identical (stereo preserved)", identical);
let ceilingThrew = false;
try {
  C.applyTimeVaryingAllpass([tone], SR,
    { coefficient: 0.9, modDepth: 0.09, groupDelayCeilingMs: 0.05 });
} catch (e) { ceilingThrew = e instanceof RangeError; }
check("group-delay ceiling fail-closed", ceilingThrew);

const dith = C.applyPhaseDither([tone, tone], SR,
  { radiansPerFrame: 1.0, seed: 5 });
const rDith = C.phaseCoherence(dith.channels[0], SR,
  { freqHz: 1000, fftSize: 1024, hop: 512 });
check("phase dither 1.0 rad/frame reduces R", rDith.R < 0.9, rDith.R.toFixed(3));
check("phase dither unit explicit in stats",
  dith.stats.radiansPerFrame === 1.0 && dith.stats.stereoPreserved === true);

// ---- determinism ----
const d1 = C.detectCodecArtifacts([codec], SR);
check("detector deterministic repeat",
  d1.fundamentalHz === det.fundamentalHz && d1.harmonics.length === det.harmonics.length);
const tv2 = C.applyTimeVaryingAllpass([tone], SR,
  { coefficient: 0, modDepth: 0.8, seed: 3 });
let det2 = true;
for (let i = 0; i < tone.length; i++)
  if (tv2.channels[0][i] !== tv.channels[0][i]) { det2 = false; break; }
check("seeded time-varying deterministic bit-identical", det2);

console.log("TOTAL " + (total - failures) + "/" + total + " PASS, FAILs=" + failures);
process.exit(failures ? 1 : 0);
