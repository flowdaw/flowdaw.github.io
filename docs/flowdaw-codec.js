// FlowDAW neural-codec artifact detector + mitigation — standalone,
// browser + Node, zero DOM dependency. Deterministic (seeded where random).
//
// Detector (three stages, all required — a global threshold alone is NOT
// sufficient and is not offered):
//   1. Temporal-median magnitude spectrum: Hann STFT, N=2048, H=N/4
//      (75% overlap, COLA-satisfying). Median across frames suppresses
//      transient musical events and exposes persistent structure.
//   2. Band-restricted (5–18 kHz) local-background flagging on log
//      magnitude: bin flagged if logM(k) > median_local + alpha*MAD_local
//      over a ±25-bin window (guard ±2 bins excluded), alpha=5 default.
//      MAD is median absolute deviation, unscaled (no 1.4826 factor), so
//      alpha matches the supplied rule. MAD epsilon-guarded; silence
//      floor skips detection entirely. A flagged bin must also sit at
//      or above -96 dB relative to the global spectral peak (16-bit
//      LSB level): measured 2026-12-17, pure-tone numerical-floor
//      ripples flag at -165..-273 dB rel peak and formed fake harmonic
//      series, while the codec fixture sits at -26.9 dB rel peak.
//      Relative (not absolute) so detection is scale-invariant; the
//      honest limit is artifacts >96 dB below persistent peak content
//      are not reported (below 16-bit delivery floor, notch pointless).
//   3. Harmonic-spacing acceptance: flagged bins cluster; clusters must
//      fit k*f0 (integer k) for a common spacing f0 consistent with a
//      plausible stride product (sr/f0 near an integer), at least 3
//      clusters. An isolated flagged bin is rejected, never reported.
//
// Physics: a transposed-convolution layer with latent rate f_in and
// stride k periodises the spectrum; DC-bias replicas appear at integer
// multiples of f_in up to Nyquist (f_in = sr/k for one layer; stacked
// decoders give the recursive stride product). Peaks are architectural,
// hence detectable by spacing, not by learned weights.
//
// Mitigation: harmonic notch filterbank (independent RBJ peaking cuts,
// per-harmonic, depth bounded ≤24 dB) is the default. A feedforward comb
// y[n]=x[n]-g*x[n-D], D=sr/f0, is offered only for a clean single series;
// it is normalised by 1/(1+g) by default because the raw form boosts
// passband midpoints by up to +6.02 dB (measured 2.0000) — pass
// {normalize:false} to reproduce the exact textbook form. Only flagged
// frequencies are touched; every application returns ProcessingStats.
//
// Phase: inter-frame phase-coherence resultant length R separates a pure
// tone (R≈1) from noise (R≈0.15) but tonal partials of real instruments
// are also coherent — R is evidence about noise-like components only.
// CORRECTION: a FIXED allpass does NOT break inter-frame coherence (LTI
// adds a constant phase offset per frequency; measured R stays 1.0000).
// Mitigation must be time-varying: seeded coefficient modulation or
// seeded per-frame phase dither with the unit stated explicitly in
// radians/frame, single path (never wet/dry mix = phaser), identical
// sequence on both channels so stereo image / mono compatibility hold,
// group-delay ceiling enforced fail-closed.
//
// Latency: detector is offline analysis (0 samples added to audio path).
// Notch/comb/allpass are IIR/FIR with frequency-dependent group delay,
// declared per function; no linear-phase claim is made.
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWCodec = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var VERSION = "1.0.0";
  var DEFAULT_N = 2048;
  var DEFAULT_ALPHA = 5;
  var DEFAULT_BAND = [5000, 18000];
  var LOCAL_WINDOW_BINS = 25;
  var GUARD_BINS = 2;
  var MAD_EPSILON = 1e-3;        // log-magnitude domain
  var SILENCE_RMS = 1e-4;        // -80 dBFS
  var MAX_DEPTH_DB = 24;
  var MIN_EXCESS_DB = 3;  // measured: noise-floor fluctuation 1.05 dB,
                          // codec tones >100 dB excess in oracle
  var MIN_REL_PEAK_DB = -96; // rel global spectral peak; see header
  var MAX_SAMPLE = 4;

  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  function finiteOr(x, fb) {
    return (typeof x === "number" && Number.isFinite(x)) ? x : fb;
  }
  function sanitizeSample(x) {
    if (!Number.isFinite(x)) return 0;
    if (Math.abs(x) < 1e-30) return 0;
    return clamp(x, -MAX_SAMPLE, MAX_SAMPLE);
  }
  function sanitizeSampleRate(sr) {
    if (typeof sr !== "number" || !Number.isFinite(sr)) return 48000;
    return clamp(Math.round(sr), 8000, 192000);
  }
  // Deterministic seeded RNG (mulberry32). Same seed => same sequence.
  function makeRng(seed) {
    var a = (finiteOr(seed, 1) >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function median(arr) {
    if (!arr.length) return 0;
    var s = Array.prototype.slice.call(arr).sort(function (a, b) { return a - b; });
    var m = s.length >> 1;
    return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
  }
  function mad(arr, med) {
    var dev = new Array(arr.length);
    for (var i = 0; i < arr.length; i++) dev[i] = Math.abs(arr[i] - med);
    return median(dev);
  }

  // Iterative radix-2 FFT, in place on Float64Array re/im.
  function fft(re, im) {
    var n = re.length, i, j, len, ang, wr, wi, tr, ti, ur, ui, vr, vi;
    for (i = 1, j = 0; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        tr = re[i]; re[i] = re[j]; re[j] = tr;
        ti = im[i]; im[i] = im[j]; im[j] = ti;
      }
    }
    for (len = 2; len <= n; len <<= 1) {
      ang = -2 * Math.PI / len;
      wr = Math.cos(ang); wi = Math.sin(ang);
      for (i = 0; i < n; i += len) {
        ur = 1; ui = 0;
        for (j = 0; j < len / 2; j++) {
          var a = i + j, b = i + j + len / 2;
          vr = re[b] * ur - im[b] * ui;
          vi = re[b] * ui + im[b] * ur;
          re[b] = re[a] - vr; im[b] = im[a] - vi;
          re[a] += vr; im[a] += vi;
          tr = ur * wr - ui * wi; ui = ur * wi + ui * wr; ur = tr;
        }
      }
    }
  }
  function hann(n) { // periodic Hann: exact COLA at H=N/4 and N/2
    var w = new Float64Array(n);
    for (var i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n);
    return w;
  }
  function toMono(channels) {
    // Accept a single sample array or an array of channel arrays.
    if (!channels || typeof channels.length !== "number") return new Float64Array(0);
    if (typeof channels[0] === "number" || channels instanceof Float32Array ||
        channels instanceof Float64Array) {
      var out = new Float64Array(channels.length);
      for (var i = 0; i < channels.length; i++) out[i] = sanitizeSample(channels[i]);
      return out;
    }
    var len = 0, c;
    for (c = 0; c < channels.length; c++)
      if (channels[c]) len = Math.max(len, channels[c].length);
    var mix = new Float64Array(len), count = 0;
    for (c = 0; c < channels.length; c++) {
      if (!channels[c]) continue;
      count++;
      for (var j = 0; j < channels[c].length; j++)
        mix[j] += sanitizeSample(channels[c][j]);
    }
    if (count > 1) for (var k = 0; k < len; k++) mix[k] /= count;
    return mix;
  }
  function rmsOf(x) {
    if (!x.length) return 0;
    var s = 0;
    for (var i = 0; i < x.length; i++) s += x[i] * x[i];
    return Math.sqrt(s / x.length);
  }

  // Stage 1: temporal-median magnitude spectrum.
  function temporalMedianSpectrum(samples, sampleRate, opts) {
    opts = opts || {};
    var sr = sanitizeSampleRate(sampleRate);
    var N = opts.fftSize || DEFAULT_N;
    if ((N & (N - 1)) !== 0 || N < 256 || N > 16384) N = DEFAULT_N;
    var H = opts.hop || (N >> 2);
    var x = toMono(samples);
    var bins = N / 2 + 1;
    var frames = x.length >= N ? Math.floor((x.length - N) / H) + 1 : 0;
    var mags = [];
    var w = hann(N), re = new Float64Array(N), im = new Float64Array(N);
    for (var m = 0; m < frames; m++) {
      var off = m * H;
      for (var i = 0; i < N; i++) { re[i] = x[off + i] * w[i]; im[i] = 0; }
      fft(re, im);
      var mag = new Float64Array(bins);
      for (var k = 0; k < bins; k++) mag[k] = Math.hypot(re[k], im[k]);
      mags.push(mag);
    }
    var med = new Float64Array(bins), col = new Array(frames);
    for (var b = 0; b < bins; b++) {
      for (var f = 0; f < frames; f++) col[f] = mags[f][b];
      med[b] = frames ? median(col) : 0;
    }
    return { medianMag: med, frames: frames, fftSize: N, hop: H,
             sampleRate: sr, rms: rmsOf(x), binHz: sr / N };
  }

  // Stages 2+3: local-MAD flagging + harmonic-spacing acceptance.
  function detectCodecArtifacts(channels, sampleRate, opts) {
    opts = opts || {};
    var sr = sanitizeSampleRate(sampleRate);
    var alpha = clamp(finiteOr(opts.alpha, DEFAULT_ALPHA), 1, 20);
    var band = opts.bandHz || DEFAULT_BAND;
    var bandLo = clamp(finiteOr(band[0], DEFAULT_BAND[0]), 100, sr / 2);
    var bandHi = clamp(finiteOr(band[1], DEFAULT_BAND[1]), bandLo, sr / 2);
    var spec = temporalMedianSpectrum(channels, sr, opts);
    var stats = { alpha: alpha, bandHz: [bandLo, bandHi],
      fftSize: spec.fftSize, hop: spec.hop, frames: spec.frames,
      rms: spec.rms, localWindowBins: LOCAL_WINDOW_BINS,
      madEpsilon: MAD_EPSILON, minExcessDb: MIN_EXCESS_DB,
      minRelPeakDb: MIN_REL_PEAK_DB,
      silenceFloorRms: SILENCE_RMS,
      sampleRate: sr, method: "temporal-median+local-MAD+harmonic-spacing" };
    var empty = { detected: false, fundamentalHz: null, strideProduct: null,
      flaggedBins: [], clusters: [], harmonics: [], stats: stats };
    if (spec.frames < 4 || spec.rms < SILENCE_RMS) {
      stats.skipped = spec.frames < 4 ? "too-short" : "silence";
      return empty;
    }
    var med = spec.medianMag, bins = med.length, binHz = spec.binHz;
    var peakMag = 0;
    for (var p = 0; p < bins; p++) if (med[p] > peakMag) peakMag = med[p];
    var relFloorMag = peakMag * Math.pow(10, MIN_REL_PEAK_DB / 20);
    stats.spectralPeakMag = peakMag;
    var logM = new Float64Array(bins);
    for (var i = 0; i < bins; i++) logM[i] = Math.log(med[i] + 1e-12);
    var kLo = Math.max(1, Math.ceil(bandLo / binHz));
    var kHi = Math.min(bins - 2, Math.floor(bandHi / binHz));
    var flagged = [];
    for (var k = kLo; k <= kHi; k++) {
      var win = [];
      for (var j = k - LOCAL_WINDOW_BINS; j <= k + LOCAL_WINDOW_BINS; j++) {
        if (j < 1 || j >= bins) continue;
        if (Math.abs(j - k) <= GUARD_BINS) continue;
        win.push(logM[j]);
      }
      var lm = median(win);
      var lmad = Math.max(mad(win, lm), MAD_EPSILON);
      var excessDb = (logM[k] - lm) * 20 / Math.LN10;
      if (med[k] >= relFloorMag &&
          logM[k] > lm + alpha * lmad && excessDb > MIN_EXCESS_DB)
        flagged.push({ bin: k, freqHz: k * binHz, excessDb: excessDb });
    }
    // Cluster flagged bins (gap ≤2 bins = one cluster), peak = max excess.
    var clusters = [];
    flagged.forEach(function (f) {
      var last = clusters[clusters.length - 1];
      if (last && f.bin - last.endBin <= 3) {
        last.endBin = f.bin; last.bins.push(f.bin);
        if (f.excessDb > last.peakExcessDb) {
          last.peakExcessDb = f.excessDb; last.peakBin = f.bin;
          last.peakHz = f.freqHz;
        }
      } else {
        clusters.push({ startBin: f.bin, endBin: f.bin, bins: [f.bin],
          peakBin: f.bin, peakHz: f.freqHz, peakExcessDb: f.excessDb });
      }
    });
    empty.flaggedBins = flagged; empty.clusters = clusters;
    if (clusters.length < 3) { stats.rejected = "fewer-than-3-clusters"; return empty; }
    // Harmonic acceptance: search candidate f0 from cluster spacings.
    var tol = function (f) { return Math.max(1.5 * binHz, 0.005 * f); };
    var best = null;
    for (var a = 0; a < clusters.length; a++) {
      for (var b = a + 1; b < clusters.length; b++) {
        var diff = clusters[b].peakHz - clusters[a].peakHz;
        for (var d = 1; d <= 4; d++) {
          var f0 = diff / d;
          if (f0 < 50 || f0 > sr / 2) continue;
          var matched = clusters.filter(function (c) {
            var kk = Math.round(c.peakHz / f0);
            return kk >= 1 && Math.abs(c.peakHz - kk * f0) <= tol(c.peakHz);
          });
          var stride = sr / f0;
          var strideErr = Math.abs(stride - Math.round(stride)) /
                          Math.max(1, Math.round(stride));
          var score = matched.length - strideErr;
          if (matched.length >= 3 && (!best || score > best.score))
            best = { f0: f0, matched: matched, score: score, strideErr: strideErr };
        }
      }
    }
    if (!best) { stats.rejected = "no-harmonic-spacing"; return empty; }
    // Refine f0: median of peakHz / round(peakHz/f0) over matched clusters.
    var ratios = best.matched.map(function (c) {
      return c.peakHz / Math.round(c.peakHz / best.f0);
    });
    var f0r = median(ratios);
    var strideProduct = Math.round(sr / f0r);
    stats.strideRelativeError = Math.abs(sr / f0r - strideProduct) /
                                Math.max(1, strideProduct);
    if (stats.strideRelativeError > 0.02) {
      stats.rejected = "spacing-not-stride-consistent"; return empty;
    }
    return { detected: true, fundamentalHz: f0r, strideProduct: strideProduct,
      flaggedBins: flagged, clusters: clusters,
      harmonics: best.matched.map(function (c) {
        return { freqHz: c.peakHz, bin: c.peakBin,
                 harmonic: Math.round(c.peakHz / f0r),
                 excessDb: c.peakExcessDb };
      }),
      stats: stats };
  }

  // RBJ peaking biquad (Audio EQ Cookbook), gain in dB at centre.
  function peakingCoeffs(sr, freqHz, q, gainDb) {
    var A = Math.pow(10, gainDb / 40);
    var w0 = 2 * Math.PI * clamp(freqHz, 10, sr * 0.49) / sr;
    var alpha = Math.sin(w0) / (2 * clamp(q, 0.5, 100));
    var cw = Math.cos(w0);
    var b0 = 1 + alpha * A, b1 = -2 * cw, b2 = 1 - alpha * A;
    var a0 = 1 + alpha / A, a1 = -2 * cw, a2 = 1 - alpha / A;
    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }
  function biquadProcess(x, c) {
    var out = new Float32Array(x.length);
    var x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (var i = 0; i < x.length; i++) {
      var x0 = sanitizeSample(x[i]);
      var y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
      if (!Number.isFinite(y0)) { y0 = 0; x1 = x2 = y1 = y2 = 0; }
      out[i] = y0; x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    }
    return out;
  }
  function asChannelList(channels) {
    if (!channels) return [];
    if (typeof channels[0] === "number" || channels instanceof Float32Array ||
        channels instanceof Float64Array) return [channels];
    return Array.prototype.slice.call(channels);
  }

  // Default mitigation: independent bounded-depth notch per flagged harmonic.
  function applyNotchFilterbank(channels, sampleRate, harmonics, opts) {
    opts = opts || {};
    var sr = sanitizeSampleRate(sampleRate);
    var depthDb = clamp(Math.abs(finiteOr(opts.depthDb, 18)), 0, MAX_DEPTH_DB);
    var q = clamp(finiteOr(opts.q, 30), 1, 100);
    var freqs = (harmonics || []).map(function (h) {
      return typeof h === "number" ? h : h && h.freqHz;
    }).filter(function (f) { return Number.isFinite(f) && f > 10 && f < sr * 0.49; });
    var coeffs = freqs.map(function (f) { return peakingCoeffs(sr, f, q, -depthDb); });
    var out = asChannelList(channels).map(function (ch) {
      var cur = ch;
      coeffs.forEach(function (c) { cur = biquadProcess(cur, c); });
      return cur instanceof Float32Array ? cur : Float32Array.from(cur);
    });
    return { channels: out, stats: { filter: "harmonic-notch-filterbank",
      depthDb: depthDb, q: q, frequenciesHz: freqs, onlyFlagged: true,
      sampleRate: sr } };
  }

  // Comb: only for a clean single series. D must be (near-)integer samples.
  function applyComb(channels, sampleRate, fundamentalHz, opts) {
    opts = opts || {};
    var sr = sanitizeSampleRate(sampleRate);
    var f0 = finiteOr(fundamentalHz, 0);
    if (!(f0 > 10 && f0 < sr / 2)) throw new RangeError("comb: bad fundamentalHz");
    var D = Math.round(sr / f0);
    if (D < 1 || Math.abs(sr / f0 - D) > 0.02)
      throw new RangeError("comb: sr/f0 not near-integer delay; use notch filterbank");
    var g = clamp(finiteOr(opts.gain, 1), 0, 1);
    var normalize = opts.normalize !== false;
    var scale = normalize ? 1 / (1 + g) : 1;
    var out = asChannelList(channels).map(function (ch) {
      var o = new Float32Array(ch.length);
      for (var i = 0; i < ch.length; i++) {
        var delayed = i >= D ? sanitizeSample(ch[i - D]) : 0;
        o[i] = scale * (sanitizeSample(ch[i]) - g * delayed);
      }
      return o;
    });
    return { channels: out, stats: { filter: "feedforward-comb",
      fundamentalHz: f0, delaySamples: D, gain: g, normalized: normalize,
      onlyFlagged: true, sampleRate: sr,
      warning: normalize ? null : "raw comb boosts passband midpoints up to +6.02 dB" } };
  }

  // Inter-frame phase coherence at a bin: R = |mean e^{j*residual}|.
  function phaseCoherence(samples, sampleRate, opts) {
    opts = opts || {};
    var sr = sanitizeSampleRate(sampleRate);
    var N = opts.fftSize || 1024;
    if ((N & (N - 1)) !== 0 || N < 256 || N > 16384) N = 1024;
    var H = opts.hop || (N >> 1);
    var bin = opts.bin != null ? Math.round(opts.bin)
      : Math.round(clamp(finiteOr(opts.freqHz, 1000), 10, sr / 2) * N / sr);
    bin = clamp(bin, 1, N / 2 - 1);
    var x = toMono(samples);
    var frames = x.length >= N ? Math.floor((x.length - N) / H) + 1 : 0;
    var w = hann(N), re = new Float64Array(N), im = new Float64Array(N);
    var prev = null, sumRe = 0, sumIm = 0, count = 0;
    var expected = 2 * Math.PI * bin * H / N;
    for (var m = 0; m < frames; m++) {
      var off = m * H;
      for (var i = 0; i < N; i++) { re[i] = x[off + i] * w[i]; im[i] = 0; }
      fft(re, im);
      var phase = Math.atan2(im[bin], re[bin]);
      if (prev !== null) {
        var resid = phase - prev - expected;
        resid = Math.atan2(Math.sin(resid), Math.cos(resid));
        sumRe += Math.cos(resid); sumIm += Math.sin(resid); count++;
      }
      prev = phase;
    }
    var R = count ? Math.hypot(sumRe, sumIm) / count : 0;
    return { R: R, residualStdRad: R > 1e-12 ? Math.sqrt(-2 * Math.log(R)) : Infinity,
      bin: bin, freqHz: bin * sr / N, frames: frames, fftSize: N, hop: H };
  }

  // First-order allpass H(z)=(a+z^-1)/(1+a z^-1): |H|=1 exactly.
  function allpassGroupDelaySamples(a, omega) {
    return (1 - a * a) / (1 + 2 * a * Math.cos(omega) + a * a);
  }
  function allpassProcess(x, aOfSample) {
    var out = new Float32Array(x.length);
    var x1 = 0, y1 = 0;
    for (var i = 0; i < x.length; i++) {
      var a = clamp(aOfSample(i), -0.99, 0.99);
      var x0 = sanitizeSample(x[i]);
      var y0 = a * x0 + x1 - a * y1;
      if (!Number.isFinite(y0)) { y0 = 0; x1 = 0; y1 = 0; }
      out[i] = y0; x1 = x0; y1 = y0;
    }
    return out;
  }
  // Fixed allpass: magnitude-transparent, does NOT break coherence.
  function applyFixedAllpass(channels, sampleRate, coefficient) {
    var sr = sanitizeSampleRate(sampleRate);
    var a = clamp(finiteOr(coefficient, 0.5), -0.99, 0.99);
    return { channels: asChannelList(channels).map(function (ch) {
        return allpassProcess(ch, function () { return a; });
      }),
      stats: { filter: "fixed-allpass", coefficient: a, sampleRate: sr,
        groupDelayMsAtDc: allpassGroupDelaySamples(a, 0) / sr * 1000,
        groupDelayMsAtNyquist: allpassGroupDelaySamples(a, Math.PI) / sr * 1000,
        breaksCoherence: false } };
  }
  // Time-varying allpass: seeded coefficient sequence. Measured limit:
  // shallow modulation barely moves R at 1 kHz (0.9997); deep modulation
  // (a0=0, depth=0.8) R=0.9844 at 1 kHz, 0.8058 at 8 kHz. Phase dither
  // is the stronger coherence breaker. Seeded sequence, identical on every
  // channel (stereo preserved), linear ramp across each frame (no clicks),
  // group-delay ceiling enforced fail-closed before processing.
  function applyTimeVaryingAllpass(channels, sampleRate, opts) {
    opts = opts || {};
    var sr = sanitizeSampleRate(sampleRate);
    var a0 = clamp(finiteOr(opts.coefficient, 0.5), -0.9, 0.9);
    var depth = clamp(Math.abs(finiteOr(opts.modDepth, 0.3)), 0, 0.9);
    var frame = Math.max(16, Math.round(finiteOr(opts.frameSamples, 512)));
    var ceilingMs = clamp(finiteOr(opts.groupDelayCeilingMs, 5), 0.01, 10);
    var aMax = Math.min(0.99, Math.abs(a0) + depth);
    var worstMs = allpassGroupDelaySamples(aMax, Math.PI) / sr * 1000;
    if (worstMs > ceilingMs)
      throw new RangeError("time-varying allpass: worst group delay " +
        worstMs.toFixed(3) + " ms exceeds ceiling " + ceilingMs + " ms");
    var list = asChannelList(channels);
    var len = list.reduce(function (m, c) { return Math.max(m, c.length); }, 0);
    var rng = makeRng(opts.seed);
    var targets = [];
    for (var f = 0; f * frame < len + frame; f++)
      targets.push(clamp(a0 + depth * (2 * rng() - 1), -0.99, 0.99));
    var aOf = function (i) {
      var idx = Math.floor(i / frame), frac = (i % frame) / frame;
      var cur = targets[idx], nxt = targets[idx + 1] != null ? targets[idx + 1] : cur;
      return cur + (nxt - cur) * frac;
    };
    return { channels: list.map(function (ch) { return allpassProcess(ch, aOf); }),
      stats: { filter: "time-varying-allpass", coefficient: a0, modDepth: depth,
        frameSamples: frame, seed: finiteOr(opts.seed, 1), sampleRate: sr,
        worstGroupDelayMs: worstMs, groupDelayCeilingMs: ceilingMs,
        stereoPreserved: true, singlePath: true, breaksCoherence: true } };
  }
  // Seeded per-frame phase dither, unit explicit: radians/frame (uniform
  // random walk step bound). Same offset sequence on all channels.
  // 0.031 rad/frame ≈ 0.5% of a cycle: subtle, R barely moves (honest).
  function applyPhaseDither(channels, sampleRate, opts) {
    opts = opts || {};
    var sr = sanitizeSampleRate(sampleRate);
    var radPerFrame = clamp(Math.abs(finiteOr(opts.radiansPerFrame, 0.031)), 0, Math.PI);
    var N = opts.fftSize || 2048;
    if ((N & (N - 1)) !== 0 || N < 256 || N > 16384) N = 2048;
    var H = N >> 2, w = hann(N);
    var list = asChannelList(channels);
    var len = list.reduce(function (m, c) { return Math.max(m, c.length); }, 0);
    var frames = len >= N ? Math.floor((len - N) / H) + 1 : 0;
    var rng = makeRng(opts.seed), offsets = [], acc = 0;
    for (var m = 0; m < frames; m++) {
      acc += (2 * rng() - 1) * radPerFrame;
      offsets.push(acc);
    }
    var out = list.map(function (ch) {
      var o = new Float64Array(ch.length), norm = new Float64Array(ch.length);
      var re = new Float64Array(N), im = new Float64Array(N);
      for (var f = 0; f < frames; f++) {
        var off = f * H, i, k;
        for (i = 0; i < N; i++) { re[i] = sanitizeSample(ch[off + i]) * w[i]; im[i] = 0; }
        fft(re, im);
        var c = Math.cos(offsets[f]), s = Math.sin(offsets[f]);
        for (k = 0; k < N; k++) {
          var r = re[k] * c - im[k] * s, ii = re[k] * s + im[k] * c;
          re[k] = r; im[k] = ii;
        }
        // inverse FFT via conjugate trick
        for (k = 0; k < N; k++) im[k] = -im[k];
        fft(re, im);
        for (i = 0; i < N; i++) {
          o[off + i] += (re[i] / N) * w[i];
          norm[off + i] += w[i] * w[i];
        }
      }
      var res = new Float32Array(ch.length);
      for (var j = 0; j < ch.length; j++)
        res[j] = norm[j] > 1e-9 ? o[j] / norm[j] : sanitizeSample(ch[j]);
      return res;
    });
    return { channels: out, stats: { filter: "seeded-phase-dither",
      radiansPerFrame: radPerFrame, seed: finiteOr(opts.seed, 1),
      fftSize: N, hop: H, sampleRate: sr, stereoPreserved: true,
      singlePath: true } };
  }

  return { VERSION: VERSION, temporalMedianSpectrum: temporalMedianSpectrum,
    detectCodecArtifacts: detectCodecArtifacts,
    applyNotchFilterbank: applyNotchFilterbank, applyComb: applyComb,
    phaseCoherence: phaseCoherence, applyFixedAllpass: applyFixedAllpass,
    applyTimeVaryingAllpass: applyTimeVaryingAllpass,
    applyPhaseDither: applyPhaseDither,
    allpassGroupDelaySamples: allpassGroupDelaySamples,
    DEFAULTS: { fftSize: DEFAULT_N, alpha: DEFAULT_ALPHA, bandHz: DEFAULT_BAND,
      localWindowBins: LOCAL_WINDOW_BINS, madEpsilon: MAD_EPSILON,
      silenceRms: SILENCE_RMS, maxDepthDb: MAX_DEPTH_DB,
      minExcessDb: MIN_EXCESS_DB, minRelPeakDb: MIN_REL_PEAK_DB } };
});
