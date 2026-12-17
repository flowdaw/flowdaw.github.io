// FlowDAW spectral limiter — 32 psychoacoustic (Bark) bands, standalone,
// browser + Node, zero DOM dependency.
//
// What this is, honestly: an offline STFT spectral limiter. 2048-point
// Hann STFT, 512 hop (75% overlap, COLA), bins grouped into 32 bands of
// equal width on the Bark scale between 20 Hz and 20 kHz. Per-band peak
// detector: only bands whose peak exceeds their effective threshold get
// gain reduction, so a kick band does not duck a vocal band. Masking
// model (Schroeder spreading function): a band's effective threshold is
// max(threshold, masked threshold from neighbouring bands), so a quiet
// band masked by a loud neighbour is not limited — limiting inaudible
// content only adds artefacts. Gain is smoothed across frames
// (attack/release per band) and interpolated across Bark between band
// centres to avoid musical noise. Two modes: "transparent" (spectral
// only, capped GR, ceiling trim) and "loud" (deeper spectral GR plus a
// soft clipper). GR is reported per band (mean and max), not just total.
//
// Latency, honestly: a real-time version of this STFT needs one frame
// (2048 samples) of latency. This offline implementation pads and trims
// so output is sample-aligned with input; latencySamples declares the
// real-time equivalent. The ceiling stage is a sample-peak trim/clip,
// NOT a true-peak limiter — inter-sample peaks can exceed it; pair with
// the validation harness true-peak estimate before export. Makeup gain
// to the ceiling is optional and reported, never hidden.
//
// Deterministic: no Date/random. Hostile input fails closed (returns
// sanitised copy with applied:false), never fake GR numbers.
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWSpectralLimiter = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var VERSION = "1.0.0";
  var N_BANDS = 32;
  var FFT_N = 2048;
  var HOP = 512;
  var FLOOR_DB = -240;
  var MAX_SAMPLE = 16;

  function isFiniteNum(x) { return typeof x === "number" && isFinite(x); }
  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  function ampDb(a) {
    if (!isFiniteNum(a) || a <= 0) return FLOOR_DB;
    var d = 20 * Math.log10(a);
    return d < FLOOR_DB ? FLOOR_DB : d;
  }
  function dbAmp(d) { return Math.pow(10, d / 20); }
  function sanitize(x) {
    if (!isFiniteNum(x)) return 0;
    return clamp(x, -MAX_SAMPLE, MAX_SAMPLE);
  }
  function validRate(sr) { return isFiniteNum(sr) && sr >= 8000 && sr <= 192000; }

  // ---- Bark scale (Traunmueller form) and inverse by bisection ----
  function hzToBark(f) {
    if (!isFiniteNum(f) || f <= 0) return 0;
    return 13 * Math.atan(0.00076 * f) + 3.5 * Math.atan(Math.pow(f / 7500, 2));
  }
  function barkToHz(z) {
    var lo = 1, hi = 96000;
    for (var i = 0; i < 60; i++) {
      var mid = 0.5 * (lo + hi);
      if (hzToBark(mid) < z) lo = mid; else hi = mid;
    }
    return 0.5 * (lo + hi);
  }

  // 32 bands, equal Bark width, 20 Hz..20 kHz. Edges + centres.
  function bandLayout() {
    var zLo = hzToBark(20), zHi = hzToBark(20000);
    var edges = [], centers = [], centerBark = [];
    for (var i = 0; i <= N_BANDS; i++) {
      edges.push(barkToHz(zLo + (zHi - zLo) * i / N_BANDS));
    }
    for (var b = 0; b < N_BANDS; b++) {
      var zc = zLo + (zHi - zLo) * (b + 0.5) / N_BANDS;
      centerBark.push(zc);
      centers.push(barkToHz(zc));
    }
    return { edgesHz: edges, centersHz: centers, centersBark: centerBark,
             bandWidthBark: (zHi - zLo) / N_BANDS };
  }

  // Schroeder spreading function SF(dz) in dB (<= ~0): how much a masker
  // at Bark distance dz raises the masked threshold. Asymmetric in
  // effect because dz sign enters the formula (upward masking stronger).
  function spreadingDb(dz) {
    var t = dz + 0.474;
    return 15.81 + 7.5 * t - 17.5 * Math.sqrt(1 + t * t);
  }

  // Masked threshold per band from OTHER bands' levels.
  // levelsDb: array 32. Returns array 32 (FLOOR_DB if no masker).
  function maskedThresholdsDb(levelsDb) {
    var layout = bandLayout();
    var out = new Array(N_BANDS);
    for (var i = 0; i < N_BANDS; i++) {
      var best = FLOOR_DB;
      for (var j = 0; j < N_BANDS; j++) {
        if (j === i) continue;
        var lv = levelsDb[j];
        if (!isFiniteNum(lv) || lv <= FLOOR_DB + 1) continue;
        var cand = lv + spreadingDb(layout.centersBark[i] - layout.centersBark[j]);
        if (cand > best) best = cand;
      }
      out[i] = best;
    }
    return out;
  }

  // ---- iterative radix-2 FFT (in place, Float64) ----
  function fft(re, im, invert) {
    var n = re.length;
    for (var i = 1, j = 0; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        var tr = re[i]; re[i] = re[j]; re[j] = tr;
        var ti = im[i]; im[i] = im[j]; im[j] = ti;
      }
    }
    for (var len = 2; len <= n; len <<= 1) {
      var ang = 2 * Math.PI / len * (invert ? 1 : -1);
      var wr = Math.cos(ang), wi = Math.sin(ang);
      for (var k = 0; k < n; k += len) {
        var cwr = 1, cwi = 0;
        for (var m = 0; m < len / 2; m++) {
          var ur = re[k + m], ui = im[k + m];
          var vr = re[k + m + len / 2] * cwr - im[k + m + len / 2] * cwi;
          var vi = re[k + m + len / 2] * cwi + im[k + m + len / 2] * cwr;
          re[k + m] = ur + vr; im[k + m] = ui + vi;
          re[k + m + len / 2] = ur - vr; im[k + m + len / 2] = ui - vi;
          var nwr = cwr * wr - cwi * wi;
          cwi = cwr * wi + cwi * wr; cwr = nwr;
        }
      }
    }
    if (invert) for (var q = 0; q < n; q++) { re[q] /= n; im[q] /= n; }
  }

  var MODES = {
    transparent: { maxGrDb: 8, ratio: 1.0, clipper: false,
                   attackMs: 2, releaseMs: 120 },
    loud:        { maxGrDb: 12, ratio: 1.0, clipper: true,
                   attackMs: 1, releaseMs: 80 }
  };

  // process(channels, sampleRate, opts)
  // opts: mode ("transparent"|"loud"), thresholdDb (default -9),
  //       ceilingDb (default -1), makeup (bool, default true: raise to
  //       ceiling after limiting, reported), masking (bool default true)
  // Returns { applied, channels, mode, latencySamples, grMeanDb[32],
  //   grMaxDb[32], bandCentersHz[32], makeupDb, peakInDb, peakOutDb,
  //   clippedSamples, frames }
  function process(channels, sampleRate, opts) {
    opts = opts || {};
    var modeName = MODES[opts.mode] ? opts.mode : "transparent";
    var mode = MODES[modeName];
    var thresholdDb = isFiniteNum(opts.thresholdDb) ? clamp(opts.thresholdDb, -60, 0) : -9;
    var ceilingDb = isFiniteNum(opts.ceilingDb) ? clamp(opts.ceilingDb, -24, 0) : -1;
    var makeup = opts.makeup !== false;
    var useMasking = opts.masking !== false;
    var layout = bandLayout();

    function failClosed() {
      var copy = [];
      if (channels && typeof channels.length === "number") {
        for (var c = 0; c < channels.length; c++) {
          var ch = channels[c], o = new Float32Array(ch && ch.length ? ch.length : 0);
          for (var i = 0; i < o.length; i++) o[i] = sanitize(ch[i]);
          copy.push(o);
        }
      }
      return { applied: false, channels: copy, mode: modeName,
               latencySamples: FFT_N, grMeanDb: zeros(), grMaxDb: zeros(),
               bandCentersHz: layout.centersHz, makeupDb: 0,
               peakInDb: FLOOR_DB, peakOutDb: FLOOR_DB,
               clippedSamples: 0, frames: 0 };
    }
    function zeros() { var a = []; for (var i = 0; i < N_BANDS; i++) a.push(0); return a; }

    if (!validRate(sampleRate) || !channels || !channels.length ||
        !channels[0] || !channels[0].length) return failClosed();
    var nCh = Math.min(channels.length, 2);
    var len = channels[0].length;
    var driveDb = isFiniteNum(opts.driveDb) ? clamp(opts.driveDb, -24, 24) : 0;
    if (driveDb !== 0) {
      var dg = dbAmp(driveDb), driven = [];
      for (var cd = 0; cd < nCh; cd++) {
        var dc = new Float32Array(len);
        for (var sd = 0; sd < len; sd++) dc[sd] = sanitize(channels[cd][sd]) * dg;
        driven.push(dc);
      }
      channels = driven;
    }
    for (var c0 = 0; c0 < nCh; c0++) {
      if (!channels[c0] || channels[c0].length !== len) return failClosed();
    }

    // bin -> band index (bins above 20 kHz / below 20 Hz clamp to edge band)
    var binBand = new Int16Array(FFT_N / 2 + 1);
    var binBark = new Float64Array(FFT_N / 2 + 1);
    for (var k = 0; k <= FFT_N / 2; k++) {
      var f = k * sampleRate / FFT_N;
      binBark[k] = hzToBark(Math.max(f, 1));
      var b = 0;
      while (b < N_BANDS - 1 && f >= layout.edgesHz[b + 1]) b++;
      binBand[k] = b;
    }

    // periodic Hann, COLA at hop N/4 (sum = 2, normalised in OLA)
    var win = new Float64Array(FFT_N);
    for (var w = 0; w < FFT_N; w++) win[w] = 0.5 - 0.5 * Math.cos(2 * Math.PI * w / FFT_N);

    var pad = FFT_N;
    var total = len + 2 * pad;
    var out = [], olaNorm = new Float64Array(total);
    for (var c1 = 0; c1 < nCh; c1++) out.push(new Float64Array(total));

    var attackCoef = Math.exp(-HOP / (sampleRate * mode.attackMs / 1000));
    var releaseCoef = Math.exp(-HOP / (sampleRate * mode.releaseMs / 1000));
    var grState = zeros(); // current smoothed GR dB (<=0) per band
    var grSum = zeros(), grMax = zeros();
    var frames = 0;
    var peakIn = 0;
    for (var c2 = 0; c2 < nCh; c2++)
      for (var s = 0; s < len; s++) {
        var av = Math.abs(sanitize(channels[c2][s]));
        if (av > peakIn) peakIn = av;
      }

    var re = [], im = [];
    for (var c3 = 0; c3 < nCh; c3++) { re.push(new Float64Array(FFT_N)); im.push(new Float64Array(FFT_N)); }

    function analyseFrame(start) {
      for (var c4 = 0; c4 < nCh; c4++) {
        for (var n = 0; n < FFT_N; n++) {
          var idx = start + n - pad;
          var x = (idx >= 0 && idx < len) ? sanitize(channels[c4][idx]) : 0;
          re[c4][n] = x * win[n]; im[c4][n] = 0;
        }
        fft(re[c4], im[c4], false);
      }
      var levels = new Array(N_BANDS);
      for (var b0 = 0; b0 < N_BANDS; b0++) levels[b0] = FLOOR_DB;
      for (var kk = 1; kk <= FFT_N / 2; kk++) {
        var mag2 = 0;
        for (var c5 = 0; c5 < nCh; c5++) mag2 += re[c5][kk] * re[c5][kk] + im[c5][kk] * im[c5][kk];
        var db = ampDb(Math.sqrt(mag2 / nCh) / (FFT_N / 4));
        var bb = binBand[kk];
        if (db > levels[bb]) levels[bb] = db;
      }
      return levels;
    }

    // Pass 1: levels per frame, target GR, lookahead attack smoothing
    // (offline: GR ramps BEFORE the transient frame, declared latency
    // covers this in real time), release smoothing forward.
    var starts = [];
    for (var st = 0; st + FFT_N <= total + HOP; st += HOP) {
      starts.push(st);
      if (st + FFT_N >= total) break;
    }
    var targetGr = [];
    for (var fi = 0; fi < starts.length; fi++) {
      var levels = analyseFrame(starts[fi]);
      var masked = useMasking ? maskedThresholdsDb(levels)
        : zeros().map(function () { return FLOOR_DB; });
      var row = zeros();
      for (var b1 = 0; b1 < N_BANDS; b1++) {
        var effThr = Math.max(thresholdDb, masked[b1]);
        var excess = levels[b1] - effThr;
        row[b1] = excess > 0 ? -Math.min(mode.maxGrDb, excess * mode.ratio) : 0;
      }
      targetGr.push(row);
    }
    // lookahead: each frame GR = min over next LOOK frames (attack ramp)
    var LOOK = 3;
    var grTraj = targetGr.map(function (row, fi2) {
      var outRow = zeros();
      for (var b2 = 0; b2 < N_BANDS; b2++) {
        var m = row[b2];
        for (var d = 1; d <= LOOK && fi2 + d < targetGr.length; d++) {
          // linear ramp toward future target
          var cand = targetGr[fi2 + d][b2] * (1 - d / (LOOK + 1)) + row[b2] * (d / (LOOK + 1));
          if (cand < m) m = cand;
        }
        outRow[b2] = m;
      }
      return outRow;
    });
    // release smoothing forward (attack already lookahead-shaped)
    for (var fi3 = 1; fi3 < grTraj.length; fi3++) {
      for (var b3 = 0; b3 < N_BANDS; b3++) {
        if (grTraj[fi3][b3] > grTraj[fi3 - 1][b3]) {
          grTraj[fi3][b3] = releaseCoef * grTraj[fi3 - 1][b3] +
            (1 - releaseCoef) * grTraj[fi3][b3];
        }
      }
    }
    for (var fi4 = 0; fi4 < grTraj.length; fi4++) {
      frames++;
      for (var b4 = 0; b4 < N_BANDS; b4++) {
        grSum[b4] += -grTraj[fi4][b4];
        if (-grTraj[fi4][b4] > grMax[b4]) grMax[b4] = -grTraj[fi4][b4];
      }
    }

    // Pass 2: apply
    for (var fj = 0; fj < starts.length; fj++) {
      var start = starts[fj];
      analyseFrame(start);
      var grState = grTraj[fj];
      for (var k2 = 0; k2 <= FFT_N / 2; k2++) {
        var z = binBark[k2];
        var pos = (z - layout.centersBark[0]) / layout.bandWidthBark;
        var i0 = clamp(Math.floor(pos), 0, N_BANDS - 1);
        var i1 = Math.min(i0 + 1, N_BANDS - 1);
        var frac = clamp(pos - i0, 0, 1);
        var gDb = grState[i0] * (1 - frac) + grState[i1] * frac;
        if (gDb === 0) continue;
        var g = dbAmp(gDb);
        for (var c6 = 0; c6 < nCh; c6++) {
          re[c6][k2] *= g; im[c6][k2] *= g;
          if (k2 > 0 && k2 < FFT_N / 2) {
            re[c6][FFT_N - k2] *= g; im[c6][FFT_N - k2] *= g;
          }
        }
      }
      for (var c7 = 0; c7 < nCh; c7++) {
        fft(re[c7], im[c7], true);
        for (var n2 = 0; n2 < FFT_N; n2++) {
          var pos2 = start + n2;
          if (pos2 < total) out[c7][pos2] += re[c7][n2] * win[n2];
        }
      }
      for (var n3 = 0; n3 < FFT_N; n3++) {
        var pos3 = start + n3;
        if (pos3 < total) olaNorm[pos3] += win[n3] * win[n3];
      }
    }

    // trim padding, normalise WOLA
    var result = [];
    var peak = 0;
    for (var c8 = 0; c8 < nCh; c8++) {
      var chOut = new Float32Array(len);
      for (var s2 = 0; s2 < len; s2++) {
        var norm = olaNorm[s2 + pad];
        var v = norm > 1e-9 ? out[c8][s2 + pad] / norm : 0;
        chOut[s2] = v;
        if (Math.abs(v) > peak) peak = Math.abs(v);
      }
      result.push(chOut);
    }

    // makeup to ceiling (reported) — only upward if peak below ceiling
    var ceiling = dbAmp(ceilingDb);
    var makeupDb = 0;
    if (makeup && peak > 1e-12 && peak < ceiling) {
      makeupDb = ampDb(ceiling / peak);
      var mg = ceiling / peak;
      peak = ceiling;
      for (var c9 = 0; c9 < nCh; c9++)
        for (var s3 = 0; s3 < len; s3++) result[c9][s3] *= mg;
    }

    // ceiling stage: loud = soft clipper, transparent = trim only.
    // Sample-peak stage, not true-peak (labelled in header).
    var clipped = 0;
    if (peak > ceiling) {
      if (mode.clipper) {
        for (var c10 = 0; c10 < nCh; c10++) {
          for (var s4 = 0; s4 < len; s4++) {
            var x2 = result[c10][s4];
            if (Math.abs(x2) > ceiling) clipped++;
            // cubic soft clip, unity slope at 0, asymptote ceiling*1.5
            // scaled so |y| <= ceiling: y = c * tanh(x/c) is smoother;
            // tanh slope 1 at 0 and bounded by c exactly.
            result[c10][s4] = ceiling * Math.tanh(x2 / ceiling);
          }
        }
      } else {
        // residual peak stage: lookahead gain dips ONLY where the
        // spectral sum still exceeds ceiling (not a broadband trim,
        // which would negate the spectral advantage)
        var need = new Float64Array(len);
        for (var s5 = 0; s5 < len; s5++) {
          var pk = 0;
          for (var c11 = 0; c11 < nCh; c11++) pk = Math.max(pk, Math.abs(result[c11][s5]));
          need[s5] = pk > ceiling ? ceiling / pk : 1;
        }
        var look = Math.round(sampleRate * 0.001);
        var rel = Math.exp(-1 / (sampleRate * 0.05));
        var genv = 1;
        var gain = new Float64Array(len);
        for (var s7 = len - 1; s7 >= 0; s7--) { // lookahead attack
          var tgt = need[s7];
          genv = tgt < genv ? tgt + (genv - tgt) * Math.exp(-1 / Math.max(1, look)) : genv;
          gain[s7] = Math.min(genv, need[s7] === 1 ? genv : need[s7]);
          if (need[s7] < gain[s7]) gain[s7] = need[s7];
        }
        genv = 1;
        for (var s8 = 0; s8 < len; s8++) { // release
          genv = gain[s8] < genv ? gain[s8] : rel * genv + (1 - rel) * gain[s8];
          var gg = Math.min(genv, need[s8]);
          for (var c13 = 0; c13 < nCh; c13++) result[c13][s8] *= gg;
        }
      }
      peak = 0;
      for (var c12 = 0; c12 < nCh; c12++)
        for (var s6 = 0; s6 < len; s6++)
          if (Math.abs(result[c12][s6]) > peak) peak = Math.abs(result[c12][s6]);
    }

    if (makeup && peak > 1e-12 && peak < ceiling) {
      var mg2 = ceiling / peak;
      makeupDb += ampDb(mg2);
      for (var c14 = 0; c14 < nCh; c14++)
        for (var s11 = 0; s11 < len; s11++) result[c14][s11] *= mg2;
      peak = ceiling;
    }
    var grMean = grSum.map(function (v) { return frames ? v / frames : 0; });
    return { applied: true, channels: result, mode: modeName,
             latencySamples: FFT_N, grMeanDb: grMean, grMaxDb: grMax,
             bandCentersHz: layout.centersHz, makeupDb: makeupDb,
             peakInDb: ampDb(peakIn), peakOutDb: ampDb(peak),
             clippedSamples: clipped, frames: frames, driveDb: driveDb };
  }

  // Broadband limiter baseline (for honest A/B): peak detector,
  // attack/release gain envelope, same ceiling + makeup policy.
  function broadbandBaseline(channels, sampleRate, opts) {
    opts = opts || {};
    var ceilingDb = isFiniteNum(opts.ceilingDb) ? clamp(opts.ceilingDb, -24, 0) : -1;
    var ceiling = dbAmp(ceilingDb);
    if (!validRate(sampleRate) || !channels || !channels[0] || !channels[0].length)
      return { applied: false, channels: [], makeupDb: 0, grMaxDb: 0 };
    var nCh = Math.min(channels.length, 2), len = channels[0].length;
    var need = new Float64Array(len), grMax = 0;
    var out = [];
    for (var c = 0; c < nCh; c++) out.push(new Float32Array(len));
    for (var s = 0; s < len; s++) {
      var peak = 0;
      for (var c2 = 0; c2 < nCh; c2++)
        peak = Math.max(peak, Math.abs(sanitize(channels[c2][s])));
      need[s] = peak > ceiling ? ceiling / peak : 1;
    }
    var look = Math.max(1, Math.round(sampleRate * 0.001));
    var rel = Math.exp(-1 / (sampleRate * 0.12));
    var gain = new Float64Array(len), genv = 1;
    for (var s9 = len - 1; s9 >= 0; s9--) {
      genv = need[s9] < genv ? need[s9] + (genv - need[s9]) * Math.exp(-1 / look) : genv;
      gain[s9] = Math.min(genv, need[s9]);
    }
    genv = 1;
    for (var s10 = 0; s10 < len; s10++) {
      genv = gain[s10] < genv ? gain[s10] : rel * genv + (1 - rel) * gain[s10];
      var g = Math.min(genv, need[s10]);
      if (-ampDb(g) > grMax) grMax = -ampDb(g);
      for (var c3 = 0; c3 < nCh; c3++) out[c3][s10] = sanitize(channels[c3][s10]) * g;
    }
    var peakOut = 0;
    for (var c4 = 0; c4 < nCh; c4++)
      for (var s2 = 0; s2 < len; s2++)
        peakOut = Math.max(peakOut, Math.abs(out[c4][s2]));
    var makeupDb = 0;
    if (opts.makeup !== false && peakOut > 1e-12 && peakOut < ceiling) {
      makeupDb = ampDb(ceiling / peakOut);
      var mg = ceiling / peakOut;
      for (var c5 = 0; c5 < nCh; c5++)
        for (var s3 = 0; s3 < len; s3++) out[c5][s3] *= mg;
    }
    return { applied: true, channels: out, makeupDb: makeupDb, grMaxDb: grMax };
  }

  return {
    VERSION: VERSION, N_BANDS: N_BANDS, FFT_N: FFT_N, HOP: HOP,
    hzToBark: hzToBark, barkToHz: barkToHz, bandLayout: bandLayout,
    spreadingDb: spreadingDb, maskedThresholdsDb: maskedThresholdsDb,
    process: process, broadbandBaseline: broadbandBaseline,
    MODES: Object.keys(MODES)
  };
});
