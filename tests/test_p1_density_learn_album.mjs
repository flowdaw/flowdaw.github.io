// Oracle: Density (circuit saturation), Learn v2/Target Blender, Album Montage.
// Presence/efficacy/leak + hostile + determinism. Run: node tests/test_p1_density_learn_album.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let failures = 0, total = 0;
const check = (n, ok, d = "") => { total++; console.log((ok ? "PASS " : "FAIL ") + n + (d ? " (" + d + ")" : "")); if (!ok) failures++; };
const sr = 48000;
const sine = (f, amp, n = sr) => Float64Array.from({ length: n }, (_, i) => amp * Math.sin(2 * Math.PI * f * i / sr));
const musicish = (n = sr) => Float64Array.from({ length: n }, (_, i) => {
  const t = i / sr, env = 0.55 + 0.45 * Math.sin(2 * Math.PI * 2 * t);
  return env * (0.42 * Math.sin(2 * Math.PI * 110 * t) + 0.28 * Math.sin(2 * Math.PI * 440 * t) + 0.16 * Math.sin(2 * Math.PI * 1320 * t));
});
const peak = x => Math.max(...Array.from(x, Math.abs));
const rmsDb = x => 20 * Math.log10(Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length) + 1e-15);

let Density, Learn, Album;
try { Density = require("../flowdaw-density.js"); } catch (e) { check("density module loads", false, e.message); }
try { Learn = require("../flowdaw-learn.js"); } catch (e) { check("learn module loads", false, e.message); }
try { Album = require("../flowdaw-album.js"); } catch (e) { check("album module loads", false, e.message); }
if (!Density || !Learn || !Album) { console.log(`TOTAL ${total - failures}/${total} PASS, FAILs=${failures}`); process.exit(1); }

// ---- Density ----
{
  const x = musicish();
  const dry = Density.process([x, x], sr, { amount: 0, voicing: "console" });
  check("density amount0 exact dry", dry.channels[0].every((v, i) => v === x[i]));
  const sil = Density.process([new Float64Array(4096)], sr, { amount: 80, voicing: "tube" });
  check("density silence exact zero", sil.channels[0].every(v => v === 0));
  for (const voicing of ["console", "tube", "tape"]) {
    const r = Density.process([x, x], sr, { amount: 70, voicing });
    const pg = rmsDb(r.channels[0]) - rmsDb(x), pk = 20 * Math.log10(peak(r.channels[0]) / peak(x));
    check(`density ${voicing} RMS gain at bounded peak`, pg > 0.8 && pk < 0.3 && peak(r.channels[0]) <= 1.0,
      `rmsGain ${pg.toFixed(2)}dB peakDelta ${pk.toFixed(2)}dB peak ${peak(r.channels[0]).toFixed(3)}`);
    check(`density ${voicing} stats measured match`, Math.abs(r.stats.rmsGainDb - pg) < 0.05 && Math.abs(r.stats.peakDeltaDb - pk) < 0.05);
  }
  const lo = Density.process([x], sr, { amount: 25, voicing: "console" });
  const hi = Density.process([x], sr, { amount: 90, voicing: "console" });
  check("density amount monotonic RMS", rmsDb(hi.channels[0]) > rmsDb(lo.channels[0]) + 0.3,
    `${rmsDb(lo.channels[0]).toFixed(2)} -> ${rmsDb(hi.channels[0]).toFixed(2)}`);
  // harmonics: 440 sine gains odd harmonic energy vs dry (leak: not just gain)
  const s = sine(440, 0.5), sat = Density.process([s], sr, { amount: 80, voicing: "console" }).channels[0];
  const goertzel = (y, f) => { let re = 0, im = 0; for (let i = 0; i < y.length; i++) { const a = 2 * Math.PI * f * i / sr; re += y[i] * Math.cos(a); im -= y[i] * Math.sin(a); } return Math.hypot(re, im) / y.length * 2; };
  check("density adds 3rd harmonic", goertzel(sat, 1320) > 0.01 && goertzel(s, 1320) < 1e-6,
    `h3 ${goertzel(sat, 1320).toFixed(4)}`);
  check("density tube DC bounded", Math.abs(Density.process([s], sr, { amount: 90, voicing: "tube" }).channels[0]
    .reduce((a, v) => a + v, 0) / sr) < 0.01);
  const hostile = Density.process([Float64Array.from([NaN, Infinity, -Infinity, 1e9, 0, 0.5])], sr, { amount: 100, voicing: "tape" });
  check("density hostile finite bounded", hostile.channels[0].every(v => Number.isFinite(v) && Math.abs(v) <= 1.0));
  const a = Density.process([x], sr, { amount: 60, voicing: "tape" }).channels[0];
  const b = Density.process([x], sr, { amount: 60, voicing: "tape" }).channels[0];
  check("density deterministic + input unmutated", a.every((v, i) => v === b[i]) && x[100] === musicish()[100]);
  check("density invalid voicing fail-closed dry", (() => { const r = Density.process([x], sr, { amount: 50, voicing: "nope" }); return r.applied === false && r.channels[0][100] === x[100]; })());
}

// ---- Learn v2 / Target Blender ----
{
  const bright = sine(4000, 0.4), dark = sine(200, 0.4);
  const pb = Learn.profile([bright, bright], sr), pd = Learn.profile([dark, dark], sr);
  check("learn profile bands 8 + meters", pb.bandDb.length === 8 && Number.isFinite(pb.crestDb) && pb.correlation > 0.99,
    `crest ${pb.crestDb.toFixed(2)} corr ${pb.correlation.toFixed(3)} vocal ${pb.vocalRatioDb.toFixed(1)}`);
  const argmax = a => a.indexOf(Math.max(...a));
  check("learn bright band above dark band", argmax(pb.bandDb) > argmax(pd.bandDb),
    `bright band ${argmax(pb.bandDb)} dark band ${argmax(pd.bandDb)} centers ${Learn.BAND_CENTERS.join(",")}`);
  const blend = Learn.blendProfiles([{ profile: pb, weight: 1 }, { profile: pd, weight: 1 }]);
  check("learn blend exact midpoint", blend.bandDb.every((v, i) => Math.abs(v - (pb.bandDb[i] + pd.bandDb[i]) / 2) < 1e-9));
  const w = Learn.blendProfiles([{ profile: pb, weight: 3 }, { profile: pd, weight: 1 }]);
  check("learn blend weights normalized 3:1", Math.abs(w.bandDb[0] - (0.75 * pb.bandDb[0] + 0.25 * pd.bandDb[0])) < 1e-9);
  check("learn 0 refs and 4 refs rejected", Learn.blendProfiles([]) === null &&
    Learn.blendProfiles([pb, pd, pb, pd].map(p => ({ profile: p, weight: 1 }))) === null);
  const chain = Learn.buildChain(pd, blend, { amount: 1 });
  check("learn chain editable steps bounded", chain.steps.length >= 3 && chain.steps.every(s => s && s.type) &&
    chain.eqBands.every(b => Math.abs(b.gainDb) <= 6.0001) && Number.isFinite(chain.targetLufs),
    chain.steps.map(s => s.type).join(">") + " eq " + chain.eqBands.map(b => b.gainDb.toFixed(1)).join(","));
  check("learn chain amount0 EQ flat", Learn.buildChain(pd, blend, { amount: 0 }).eqBands.every(b => b.gainDb === 0));
  // Apply EQ: boosting 1k band raises 1k sine, leaves silence silent
  const eq = Learn.BAND_CENTERS.map(f => ({ freq: f, gainDb: f === 1000 ? 6 : 0, q: 1.0 }));
  const boosted = Learn.applyEq([sine(1000, 0.2)], sr, eq);
  check("learn applyEq +6dB at fc", Math.abs(20 * Math.log10(peak(boosted[0].slice(sr / 2)) / 0.2) - 6) < 0.6,
    (20 * Math.log10(peak(boosted[0].slice(sr / 2)) / 0.2)).toFixed(2) + "dB");
  check("learn applyEq silence exact + hostile finite",
    Learn.applyEq([new Float64Array(1024)], sr, eq)[0].every(v => v === 0) &&
    Learn.applyEq([Float64Array.from([NaN, Infinity, 5])], sr, eq)[0].every(Number.isFinite));
  check("learn silence profile fail-closed", Learn.profile([new Float64Array(4096)], sr) === null);
}

// ---- Album Montage ----
{
  const tracks = Array.from({ length: 12 }, (_, i) => ({
    name: "Track " + (i + 1), lufs: -20 + i * 0.7, truePeakDb: -10 + (i % 4) * 0.5, durationSec: 180 + i }));
  const r = Album.montage(tracks, { targetLufs: -14, ceilingDbTp: -1 });
  check("album 12 tracks all matched -14 (peak headroom allows)", r.rows.length === 12 &&
    r.rows.every(row => Math.abs(row.lufsAfter - (-14)) < 1e-9 && row.truePeakAfterDb <= -1 + 1e-9),
    r.rows.map(x => x.gainDb.toFixed(1)).join(","));
  check("album gains exact + reversible", r.rows.every((row, i) =>
    Math.abs(row.gainDb - (-14 - tracks[i].lufs)) < 1e-9 && Math.abs(row.inverseGainDb + row.gainDb) < 1e-12 &&
    Math.abs(row.lufsAfter + row.inverseGainDb - tracks[i].lufs) < 1e-9));
  check("album report spread before>after=0", r.report.spreadBeforeDb > 7 && r.report.spreadAfterDb < 1e-9 && r.report.cappedCount === 0,
    `spread ${r.report.spreadBeforeDb.toFixed(2)} -> ${r.report.spreadAfterDb.toFixed(4)}`);
  const capped = Album.montage([{ name: "Hot", lufs: -20, truePeakDb: -0.5, durationSec: 10 }], { targetLufs: -14, ceilingDbTp: -1 });
  check("album ceiling caps gain + flags", capped.rows[0].capped === true &&
    Math.abs(capped.rows[0].gainDb - (-0.5)) < 1e-9 && capped.rows[0].truePeakAfterDb <= -1 + 1e-9 &&
    capped.report.cappedCount === 1, JSON.stringify(capped.rows[0]));
  check("album invalid tracks rejected fail-closed", Album.montage([], {}) === null &&
    Album.montage([{ name: "x", lufs: NaN, truePeakDb: -3 }], {}) === null &&
    Album.montage(Array.from({ length: 65 }, () => ({ name: "t", lufs: -14, truePeakDb: -3 })), {}) === null);
  const txt = Album.reportText(r);
  check("album report text names tracks+target", txt.includes("Track 12") && txt.includes("-14") && txt.split("\n").length >= 13);
  check("album input unmutated", tracks[0].lufs === -20 && !("gainDb" in tracks[0]));
}
console.log(`TOTAL ${total - failures}/${total} PASS, FAILs=${failures}`);
process.exit(failures ? 1 : 0);
