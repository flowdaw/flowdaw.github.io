// FlowDAW P1 acceptance oracle: Dialogue Isolate + 6-band De-Reverb +
// Mouth De-Click + Spectral De-Esser (FLOWDAW-PRIORITY-QUEUE.md P1 row).
// Queue criterion, measured not asserted: tail -3 dB, direct +/-0.3 dB.
// Fixture is synthetic and labelled as such: harmonic voice bursts +
// delayed-copy reverb tail + seeded stationary noise. Direct level is
// measured against the dry direct-only reference in burst-middle windows;
// tail level in the inter-burst gap where only tail+noise exist.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const R = require("../flowdaw-repair.js");

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  " + extra : ""));
  cond ? pass++ : fail++;
};
const sr = 48000, len = Math.round(sr * 2.5);
let seed = 1234567;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x40000000 - 1; };
const rmsWin = (x, a, b) => R._rms(x.slice(Math.round(sr * a), Math.round(sr * b)));
const db = (a, b) => 20 * Math.log10(Math.max(a, 1e-12) / Math.max(b, 1e-12));

// Dry direct: two harmonic voice bursts (f0 140 Hz, 1/k harmonics).
const dry = new Float64Array(len);
for (const [t0, t1] of [[0.1, 0.5], [1.3, 1.7]]) {
  for (let i = Math.round(t0 * sr); i < Math.round(t1 * sr); i++) {
    const t = i / sr, ramp = Math.min(1, (t - t0) / 0.01, (t1 - t) / 0.01);
    let v = 0;
    for (let k = 1; k <= 12; k++) v += Math.sin(2 * Math.PI * 140 * k * t) / k;
    dry[i] = 0.32 * ramp * v;
  }
}
// Wet: direct + delayed-copy reverb tail + stationary noise.
const wet = Float64Array.from(dry);
for (const [d, g] of [[0.07, 0.5], [0.13, 0.42], [0.21, 0.34], [0.31, 0.26], [0.43, 0.19], [0.57, 0.14], [0.73, 0.1]])
  for (let i = 0; i < len; i++) { const j = i + Math.round(d * sr); if (j < len) wet[j] += dry[i] * g; }
seed = 987654;
for (let i = 0; i < len; i++) wet[i] += 0.015 * rnd();

const directDb = (out) => db(
  Math.hypot(rmsWin(out, 0.15, 0.45), rmsWin(out, 1.35, 1.65)),
  Math.hypot(rmsWin(dry, 0.15, 0.45), rmsWin(dry, 1.35, 1.65)));
const tailDb = (out) => db(rmsWin(out, 0.75, 1.25), rmsWin(wet, 0.75, 1.25));

// Presence: fixture really has a tail above the noise floor.
ok("fixture tail present in gap", rmsWin(wet, 0.75, 1.25) > 3 * 0.015,
  "gapRms=" + rmsWin(wet, 0.75, 1.25).toFixed(4));

// De-reverb acceptance (aggressive, preserve 0.3).
const drv = R.dereverb(wet, sr, "aggressive", 0.3);
ok("dereverb tail <= -3 dB", tailDb(drv) <= -3, "tail " + tailDb(drv).toFixed(2) + " dB");
ok("dereverb direct within +/-0.3 dB of dry", Math.abs(directDb(drv)) <= 0.3,
  "direct " + directDb(drv).toFixed(2) + " dB");

// Dialogue isolate acceptance (denoise + de-reverb).
const iso = R.dialogueIsolate(wet, sr, "aggressive", 0.3);
ok("dialogue tail <= -3 dB", tailDb(iso) <= -3, "tail " + tailDb(iso).toFixed(2) + " dB");
ok("dialogue direct within +/-0.3 dB of dry", Math.abs(directDb(iso)) <= 0.3,
  "direct " + directDb(iso).toFixed(2) + " dB");

// Efficacy / metamorphic: more amount -> no less tail reduction;
// more preserve -> no less tail kept; light keeps direct at least as well.
const tailLight = tailDb(R.dereverb(wet, sr, "light", 0.3));
const tailMed = tailDb(R.dereverb(wet, sr, "medium", 0.3));
ok("amount monotonic tail", tailLight >= tailMed - 1e-9 && tailMed >= tailDb(drv) - 1e-9,
  [tailLight, tailMed, tailDb(drv)].map(v => v.toFixed(2)).join(" >= "));
const tailPreserveHi = tailDb(R.dereverb(wet, sr, "aggressive", 0.9));
ok("preserve monotonic tail", tailPreserveHi >= tailDb(drv) - 1e-9,
  tailPreserveHi.toFixed(2) + " >= " + tailDb(drv).toFixed(2));

// De-esser: sibilant band down >=3 dB in burst, voice body +/-0.3 dB.
const sib = new Float64Array(len);
for (let i = 0; i < len; i++) sib[i] = 0.3 * Math.sin(2 * Math.PI * 220 * i / sr);
seed = 4242;
for (let i = Math.round(sr * 0.9); i < Math.round(sr * 1.3); i++)
  sib[i] += 0.4 * Math.sin(2 * Math.PI * 7000 * i / sr) + 0.12 * rnd();
const de = R.deess(sib, sr, "aggressive");
const sibAmp = x => R._goertzel(x.slice(Math.round(sr * 0.95), Math.round(sr * 1.25)), sr, 7000);
const bodyAmp = x => R._goertzel(x.slice(Math.round(sr * 0.2), Math.round(sr * 0.8)), sr, 220);
ok("deess sibilant <= -3 dB", db(sibAmp(de), sibAmp(sib)) <= -3,
  db(sibAmp(de), sibAmp(sib)).toFixed(2) + " dB");
ok("deess body within +/-0.3 dB", Math.abs(db(bodyAmp(de), bodyAmp(sib))) <= 0.3,
  db(bodyAmp(de), bodyAmp(sib)).toFixed(2) + " dB");

// Mouth de-click: click peak down >=6 dB, underlying tone +/-0.3 dB.
const mouth = new Float64Array(len);
for (let i = 0; i < len; i++) mouth[i] = 0.25 * Math.sin(2 * Math.PI * 300 * i / sr);
seed = 777;
for (const t of [0.6, 1.1, 1.6]) {
  const s = Math.round(t * sr);
  for (let i = 0; i < sr * 0.01; i++)
    mouth[s + i] += (0.55 * Math.sin(2 * Math.PI * 1100 * i / sr) + 0.3 * rnd()) * Math.exp(-i / (sr * 0.0025));
}
const dm = R.mouthDeclick(mouth, sr, "aggressive");
ok("mouth declick peak <= -6 dB vs clicked", db(R._peak(dm.samples), R._peak(mouth)) <= -6,
  db(R._peak(dm.samples), R._peak(mouth)).toFixed(2) + " dB repaired=" + dm.repaired);
const toneAmp = x => R._goertzel(x.slice(Math.round(sr * 0.15), Math.round(sr * 0.5)), sr, 300);
ok("mouth declick tone within +/-0.3 dB", Math.abs(db(toneAmp(dm.samples), toneAmp(mouth))) <= 0.3,
  db(toneAmp(dm.samples), toneAmp(mouth)).toFixed(2) + " dB");

// Leak / hostile / determinism.
const silence = new Float64Array(sr);
ok("silence exact zero (dialogue)", R.dialogueIsolate(silence, sr, "aggressive", 0.3).every(v => v === 0));
const hostile = new Float64Array([NaN, Infinity, -Infinity, 0.5, -0.5, 1e9, 0, 0]);
ok("hostile finite (dialogue)", R.dialogueIsolate(hostile, sr, "medium", 0.5).every(v => Number.isFinite(v)));
// Bogus intensity maps to amount 0 in the api wrapper: it must not
// process (tail essentially untouched), never silently aggressive.
const bogus = R.dereverb(wet, sr, "bogus", 0.3);
ok("bogus intensity does not process", Math.abs(tailDb(bogus)) < 0.1,
  "tail " + tailDb(bogus).toFixed(3) + " dB");

// Fixture B (robustness): f0 95 Hz, longer/denser tail, default preserve.
const dryB = new Float64Array(len);
for (const [t0, t1] of [[0.1, 0.45], [1.25, 1.6]]) {
  for (let i = Math.round(t0 * sr); i < Math.round(t1 * sr); i++) {
    const t = i / sr, ramp = Math.min(1, (t - t0) / 0.01, (t1 - t) / 0.01);
    let v = 0;
    for (let k = 1; k <= 16; k++) v += Math.sin(2 * Math.PI * 95 * k * t + 0.3 * k) / k;
    dryB[i] = 0.3 * ramp * v;
  }
}
const wetB = Float64Array.from(dryB);
for (const [d, g] of [[0.05, 0.55], [0.11, 0.48], [0.19, 0.4], [0.29, 0.32], [0.41, 0.25], [0.55, 0.19], [0.71, 0.14], [0.89, 0.1]])
  for (let i = 0; i < len; i++) { const j = i + Math.round(d * sr); if (j < len) wetB[j] += dryB[i] * g; }
seed = 13579;
for (let i = 0; i < len; i++) wetB[i] += 0.02 * rnd();
const directDbB = out => db(
  Math.hypot(rmsWin(out, 0.15, 0.4), rmsWin(out, 1.3, 1.55)),
  Math.hypot(rmsWin(dryB, 0.15, 0.4), rmsWin(dryB, 1.3, 1.55)));
const tailDbB = out => db(rmsWin(out, 0.7, 1.2), rmsWin(wetB, 0.7, 1.2));
const isoB = R.dialogueIsolate(wetB, sr, "aggressive"); // preserve default 0.5
ok("fixtureB dialogue tail <= -3 dB (default preserve)", tailDbB(isoB) <= -3,
  "tail " + tailDbB(isoB).toFixed(2) + " dB");
ok("fixtureB dialogue direct within +/-0.3 dB", Math.abs(directDbB(isoB)) <= 0.3,
  "direct " + directDbB(isoB).toFixed(2) + " dB");
ok("hostile preserve NaN/string finite", [NaN, "x", Infinity, -5].every(p =>
  R.dereverb(wet, sr, "aggressive", p).every(v => Number.isFinite(v))));
const a1 = R.dereverb(wet, sr, "medium", 0.4), a2 = R.dereverb(wet, sr, "medium", 0.4);
ok("determinism repeat bit-identical", a1.every((v, i) => v === a2[i]));

console.log(`TOTAL PASS=${pass} FAIL=${fail}`);
process.exit(fail ? 1 : 0);
