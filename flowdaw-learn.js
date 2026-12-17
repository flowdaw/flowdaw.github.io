// FlowDAW Learn v2 + Target Blender — clean-room reference profiling.
// profile(): 8-band spectral shape (4096 FFT, Hann, <=16 frames), crest,
// stereo correlation, vocal-band (300-3400 Hz) energy ratio, RMS dB.
// RMS is labelled RMS, never LUFS. blendProfiles(): 1-3 refs, weights
// normalized, exact weighted mean. buildChain(): editable plain-object
// chain (EQ bands clamped +-6 dB at 0.5 damping, dynamics, width,
// loudness target) — user edits steps, applyEq() renders the EQ part
// with RBJ peaking biquads. Silence profile = null (fail-closed).
(function (root) {
  "use strict";
  var BAND_CENTERS = [60, 150, 400, 1000, 2500, 5000, 10000, 16000];
  function fin(v, d) { return typeof v === "number" && isFinite(v) ? v : d; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function clean(x) {
    var o = new Float64Array(x && x.length ? x.length : 0);
    for (var i = 0; i < o.length; i++) o[i] = isFinite(x[i]) ? clamp(x[i], -4, 4) : 0;
    return o;
  }
  function fft(re, im) {
    var n = re.length;
    for (var i = 1, j = 0; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { var t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (var len = 2; len <= n; len <<= 1) {
      var ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (var s = 0; s < n; s += len) {
        var cr = 1, ci = 0;
        for (var k = 0; k < len / 2; k++) {
          var ur = re[s + k], ui = im[s + k];
          var vr = re[s + k + len / 2] * cr - im[s + k + len / 2] * ci;
          var vi = re[s + k + len / 2] * ci + im[s + k + len / 2] * cr;
          re[s + k] = ur + vr; im[s + k] = ui + vi;
          re[s + k + len / 2] = ur - vr; im[s + k + len / 2] = ui - vi;
          var ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
  }
  function profile(channels, sampleRate) {
    if (!Array.isArray(channels) || !channels.length || !channels[0] || channels[0].length < 512) return null;
    var sr = clamp(fin(sampleRate, 48000), 8000, 192000);
    var chans = channels.map(clean), n = chans[0].length;
    var peak = 0, sum = 0;
    chans.forEach(function (c) { for (var i = 0; i < c.length; i++) { peak = Math.max(peak, Math.abs(c[i])); sum += c[i] * c[i]; } });
    var rms = Math.sqrt(sum / (n * chans.length));
    if (peak < 1e-9 || rms < 1e-12) return null;
    var mono = new Float64Array(n);
    chans.forEach(function (c) { for (var i = 0; i < n; i++) mono[i] += c[i] / chans.length; });
    var N = 4096, frames = Math.min(16, Math.max(1, Math.floor(n / N)));
    var power = new Float64Array(N / 2);
    for (var f = 0; f < frames; f++) {
      var start = frames === 1 ? 0 : Math.floor(f * (n - N) / Math.max(1, frames - 1));
      var re = new Float64Array(N), im = new Float64Array(N);
      for (var i = 0; i < N; i++) {
        var idx = start + i;
        var w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
        re[i] = (idx < n ? mono[idx] : 0) * w;
      }
      fft(re, im);
      for (var b = 1; b < N / 2; b++) power[b] += re[b] * re[b] + im[b] * im[b];
    }
    var edges = [20];
    for (var e = 0; e < BAND_CENTERS.length - 1; e++)
      edges.push(Math.sqrt(BAND_CENTERS[e] * BAND_CENTERS[e + 1]));
    edges.push(20000);
    var total = 0, vocal = 0;
    for (var b2 = 1; b2 < N / 2; b2++) {
      var freq = b2 * sr / N;
      if (freq >= 20 && freq <= 20000) total += power[b2];
      if (freq >= 300 && freq <= 3400) vocal += power[b2];
    }
    if (total <= 0) return null;
    var bandDb = BAND_CENTERS.map(function (_, bi) {
      var p = 0;
      for (var b3 = 1; b3 < N / 2; b3++) {
        var fq = b3 * sr / N;
        if (fq >= edges[bi] && fq < edges[bi + 1]) p += power[b3];
      }
      return 10 * Math.log10(Math.max(p, total * 1e-12) / total);
    });
    var corr = null;
    if (chans.length > 1) {
      var ml = 0, mr = 0;
      for (var i2 = 0; i2 < n; i2++) { ml += chans[0][i2]; mr += chans[1][i2]; }
      ml /= n; mr /= n;
      var cov = 0, vl = 0, vr2 = 0;
      for (var i3 = 0; i3 < n; i3++) {
        var dl = chans[0][i3] - ml, dr = chans[1][i3] - mr;
        cov += dl * dr; vl += dl * dl; vr2 += dr * dr;
      }
      corr = vl > 0 && vr2 > 0 ? clamp(cov / Math.sqrt(vl * vr2), -1, 1) : null;
    }
    return { bandDb: bandDb, bandCenters: BAND_CENTERS.slice(),
      crestDb: 20 * Math.log10(peak / rms), correlation: corr,
      vocalRatioDb: 10 * Math.log10(Math.max(vocal, total * 1e-12) / total),
      rmsDb: 20 * Math.log10(rms), peakDb: 20 * Math.log10(peak), sampleRate: sr };
  }
  function blendProfiles(refs) {
    if (!Array.isArray(refs) || refs.length < 1 || refs.length > 3) return null;
    var wsum = 0;
    for (var i = 0; i < refs.length; i++) {
      if (!refs[i] || !refs[i].profile || !Array.isArray(refs[i].profile.bandDb) ||
          refs[i].profile.bandDb.length !== 8 || !(fin(refs[i].weight, 0) > 0)) return null;
      wsum += refs[i].weight;
    }
    function mean(get) {
      var s = 0, w = 0;
      refs.forEach(function (r) { var v = get(r.profile); if (typeof v === "number" && isFinite(v)) { s += v * r.weight; w += r.weight; } });
      return w ? s / w : null;
    }
    return { bandDb: BAND_CENTERS.map(function (_, bi) {
        return refs.reduce(function (s, r) { return s + r.profile.bandDb[bi] * r.weight; }, 0) / wsum; }),
      bandCenters: BAND_CENTERS.slice(), crestDb: mean(function (p) { return p.crestDb; }),
      correlation: mean(function (p) { return p.correlation; }),
      vocalRatioDb: mean(function (p) { return p.vocalRatioDb; }),
      rmsDb: mean(function (p) { return p.rmsDb; }), refCount: refs.length };
  }
  function buildChain(source, target, opts) {
    if (!source || !target || !Array.isArray(source.bandDb) || !Array.isArray(target.bandDb)) return null;
    opts = opts || {};
    var amount = clamp(fin(opts.amount, 1), 0, 1);
    var eqBands = BAND_CENTERS.map(function (f, i) {
      return { freq: f, q: 1.0, gainDb: clamp((target.bandDb[i] - source.bandDb[i]) * 0.5 * amount, -6, 6) };
    });
    var crestDiff = (fin(target.crestDb, 12) - fin(source.crestDb, 12)) * amount;
    var dynamics = { type: "dynamics",
      thresholdDb: clamp(-18 + crestDiff, -36, -3),
      ratio: clamp(2 + Math.max(0, -crestDiff) * 0.25, 1, 8) };
    var width = { type: "width", targetCorrelation: target.correlation };
    var targetLufs = clamp(fin(opts.targetLufs, fin(target.rmsDb, -14)), -24, -6);
    var steps = [{ type: "eq", bands: eqBands }, dynamics, width,
      { type: "loudness", targetLufs: targetLufs, note: "target from blended RMS proxy unless caller sets LUFS" }];
    return { steps: steps, eqBands: eqBands, dynamics: dynamics, width: width,
      targetLufs: targetLufs, amount: amount,
      meters: { vocalRatioDb: source.vocalRatioDb, crestDb: source.crestDb,
        correlation: source.correlation } };
  }
  function applyEq(channels, sampleRate, eqBands) {
    var sr = clamp(fin(sampleRate, 48000), 8000, 192000);
    var coeffs = (eqBands || []).filter(function (b) { return b && Math.abs(fin(b.gainDb, 0)) > 0.001; })
      .map(function (b) {
        var f = clamp(fin(b.freq, 1000), 20, sr * 0.49), q = clamp(fin(b.q, 1), 0.3, 8);
        var A = Math.pow(10, clamp(b.gainDb, -18, 18) / 40);
        var w = 2 * Math.PI * f / sr, al = Math.sin(w) / (2 * q), cw = Math.cos(w);
        var a0 = 1 + al / A;
        return { b0: (1 + al * A) / a0, b1: -2 * cw / a0, b2: (1 - al * A) / a0,
          a1: -2 * cw / a0, a2: (1 - al / A) / a0 };
      });
    return (channels || []).map(function (ch) {
      var y = clean(ch);
      coeffs.forEach(function (c) {
        var x1 = 0, x2 = 0, y1 = 0, y2 = 0, out = new Float64Array(y.length);
        for (var i = 0; i < y.length; i++) {
          var v = c.b0 * y[i] + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
          if (!isFinite(v)) v = 0;
          out[i] = clamp(v, -4, 4); x2 = x1; x1 = y[i]; y2 = y1; y1 = out[i];
        }
        y = out;
      });
      return y;
    });
  }
  var api = { profile: profile, blendProfiles: blendProfiles, buildChain: buildChain,
    applyEq: applyEq, BAND_CENTERS: BAND_CENTERS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWLearn = api;
})(typeof self !== "undefined" ? self : this);
