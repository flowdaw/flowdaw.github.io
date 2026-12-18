// FlowDAW Learn v2 + Target Blender — clean-room reference profiling.
// profile(): 8-band spectral shape (4096 FFT, Hann, <=16 frames), crest,
// stereo correlation, vocal-band (300-3400 Hz) energy ratio, RMS dB.
// RMS is labelled RMS, never LUFS. blendProfiles(): 1-3 refs, weights
// normalized, exact weighted mean. buildChain(): editable plain-object
// chain (EQ bands clamped +-6 dB at 0.5 damping, dynamics, width,
// loudness target) — user edits steps, applyEq() renders the EQ part
// with RBJ peaking biquads. Silence profile = null (fail-closed).
// Hardened 2026-12-18 (v2.1.0): hostile inputs fail closed or default,
// never throw / coerce / inherit. Channels must be real Arrays/numeric
// TypedArrays (DataView/string/array-like/BigInt views rejected),
// counts/lengths captured once and capped, profile channels must be
// equal length; every opts/profile/ref/band field captured exactly
// once (own properties only), bandDb must be 8 finite in-domain dB,
// weights scaled only outside the exact-arithmetic range. Api and
// BAND_CENTERS frozen. Normal-path math unchanged (bit-identical).
(function (root) {
  "use strict";
  var VERSION = "2.1.0";
  var MAX_CHANNELS = 8, MAX_SAMPLES = 33554432, MAX_TOTAL = 67108864;
  var MAX_EQ_BANDS = 64;
  var BAND_CENTERS = [60, 150, 400, 1000, 2500, 5000, 10000, 16000];
  Object.freeze(BAND_CENTERS);
  function fin(v, d) { return typeof v === "number" && isFinite(v) ? v : d; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function isChannel(x) {
    try { if (Array.isArray(x)) return true; } catch (e) { return false; }
    // BigInt views rejected by element type, not Symbol.toStringTag
    // (spoofable both ways). An empty BigInt view carries no samples
    // and is rejected by the length rules wherever it matters.
    try {
      return typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(x) &&
        !(typeof DataView !== "undefined" && x instanceof DataView) &&
        x.BYTES_PER_ELEMENT !== undefined &&
        !(x.length > 0 && typeof x[0] === "bigint");
    } catch (e) { return false; }
  }
  // Returns cleaned Float64Array, or null on any hostile shape.
  // Length and each element read exactly once; non-number/non-finite
  // elements become 0 without coercion (Symbol/BigInt/string/bool).
  function clean(x) {
    try {
      if (!isChannel(x)) return null;
      var len = x.length;
      if (!Number.isInteger(len) || len < 0 || len > MAX_SAMPLES) return null;
      var o = new Float64Array(len);
      for (var i = 0; i < len; i++) {
        var v = x[i];
        o[i] = typeof v === "number" && isFinite(v) ? clamp(v, -4, 4) : 0;
      }
      return o;
    } catch (e) { return null; }
  }
  // Captures the channel list exactly once. null on hostile shape.
  function readChannels(channels, allowEmpty) {
    try {
      if (!Array.isArray(channels)) return null;
      var count = channels.length;
      if (!Number.isInteger(count) || count > MAX_CHANNELS ||
          count < (allowEmpty ? 0 : 1)) return null;
      var out = [], total = 0;
      for (var i = 0; i < count; i++) {
        var c = clean(channels[i]);
        if (!c) return null;
        total += c.length;
        if (total > MAX_TOTAL) return null;
        out.push(c);
      }
      return out;
    } catch (e) { return null; }
  }
  // Own-property field read, exactly once. {ok:false} on throwing
  // getter / revoked proxy; value undefined when absent or inherited
  // (prototype pollution cannot supply profile/opts/band fields).
  function ownField(obj, key) {
    try {
      if (!obj || (typeof obj !== "object" && typeof obj !== "function"))
        return { ok: false, value: undefined };
      if (!Object.prototype.hasOwnProperty.call(obj, key))
        return { ok: true, value: undefined };
      return { ok: true, value: obj[key] };
    } catch (e) { return { ok: false, value: undefined }; }
  }
  function scalarIn(v, lo, hi) {
    return typeof v === "number" && isFinite(v) && v >= lo && v <= hi ? v : null;
  }
  // Snapshot of a profile-like object, or null. bandDb is strict:
  // own real Array, length 8 captured once, each element read once,
  // finite dB in [-200, 200]. Scalars are sanitized to null when
  // absent/hostile/out of domain (correlation null = mono, as before).
  function readProfile(p) {
    var bandField = ownField(p, "bandDb");
    if (!bandField.ok || !Array.isArray(bandField.value)) return null;
    var bandDb;
    try {
      var len = bandField.value.length;
      if (len !== 8) return null;
      bandDb = [];
      for (var i = 0; i < 8; i++) {
        var v = bandField.value[i];
        if (scalarIn(v, -200, 200) === null) return null;
        bandDb.push(v);
      }
    } catch (e) { return null; }
    var crest = ownField(p, "crestDb"), corr = ownField(p, "correlation");
    var vocal = ownField(p, "vocalRatioDb"), rms = ownField(p, "rmsDb");
    if (!crest.ok || !corr.ok || !vocal.ok || !rms.ok) return null;
    return { bandDb: bandDb,
      crestDb: scalarIn(crest.value, 0, 300),
      correlation: scalarIn(corr.value, -1, 1),
      vocalRatioDb: scalarIn(vocal.value, -200, 200),
      rmsDb: scalarIn(rms.value, -300, 200) };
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
    var chans = readChannels(channels, false);
    if (!chans) return null;
    var n = chans[0].length;
    if (n < 512) return null;
    for (var ci = 1; ci < chans.length; ci++)
      if (chans[ci].length !== n) return null;
    var sr = clamp(fin(sampleRate, 48000), 8000, 192000);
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
    var count;
    try {
      if (!Array.isArray(refs)) return null;
      count = refs.length;
    } catch (e) { return null; }
    if (!Number.isInteger(count) || count < 1 || count > 3) return null;
    var snaps = [], weights = [], wsum = 0, wmax = 0;
    for (var i = 0; i < count; i++) {
      var ref;
      try { ref = refs[i]; } catch (e) { return null; }
      var profField = ownField(ref, "profile");
      var weightField = ownField(ref, "weight");
      if (!profField.ok || !weightField.ok) return null;
      var snap = readProfile(profField.value);
      var weight = weightField.value;
      if (!snap || typeof weight !== "number" || !isFinite(weight) || !(weight > 0))
        return null;
      snaps.push(snap); weights.push(weight);
      wsum += weight; if (weight > wmax) wmax = weight;
    }
    // Exact original arithmetic in the normal weight range; rescale
    // only when products/sums would overflow or underflow (huge/tiny
    // finite weights previously gave NaN / 0 means).
    var rescale = wmax > 1e150 || wmax < 1e-150;
    var ws = weights.map(function (w) { return rescale ? w / wmax : w; });
    var wsumS = 0;
    ws.forEach(function (w) { wsumS += w; });
    function mean(key) {
      var s = 0, w = 0;
      snaps.forEach(function (snap, ri) {
        var v = snap[key];
        if (v !== null) { s += v * ws[ri]; w += ws[ri]; }
      });
      return w ? s / w : null;
    }
    return { bandDb: BAND_CENTERS.map(function (_, bi) {
        var s = 0;
        snaps.forEach(function (snap, ri) { s += snap.bandDb[bi] * ws[ri]; });
        return s / wsumS; }),
      bandCenters: BAND_CENTERS.slice(), crestDb: mean("crestDb"),
      correlation: mean("correlation"),
      vocalRatioDb: mean("vocalRatioDb"),
      rmsDb: mean("rmsDb"), refCount: count };
  }
  function buildChain(source, target, opts) {
    var src = readProfile(source), tgt = readProfile(target);
    if (!src || !tgt) return null;
    var amountRaw, targetRaw;
    var o = opts && (typeof opts === "object" || typeof opts === "function") ? opts : {};
    var amountField = ownField(o, "amount");
    amountRaw = amountField.ok ? amountField.value : undefined;
    var targetField = ownField(o, "targetLufs");
    targetRaw = targetField.ok ? targetField.value : undefined;
    var amount = clamp(fin(amountRaw, 1), 0, 1);
    var eqBands = BAND_CENTERS.map(function (f, i) {
      return { freq: f, q: 1.0, gainDb: clamp((tgt.bandDb[i] - src.bandDb[i]) * 0.5 * amount, -6, 6) };
    });
    var crestDiff = ((tgt.crestDb === null ? 12 : tgt.crestDb) -
                     (src.crestDb === null ? 12 : src.crestDb)) * amount;
    var dynamics = { type: "dynamics",
      thresholdDb: clamp(-18 + crestDiff, -36, -3),
      ratio: clamp(2 + Math.max(0, -crestDiff) * 0.25, 1, 8) };
    var width = { type: "width", targetCorrelation: tgt.correlation };
    var targetLufs = clamp(fin(targetRaw, tgt.rmsDb === null ? -14 : tgt.rmsDb), -24, -6);
    var steps = [{ type: "eq", bands: eqBands }, dynamics, width,
      { type: "loudness", targetLufs: targetLufs, note: "target from blended RMS proxy unless caller sets LUFS" }];
    return { steps: steps, eqBands: eqBands, dynamics: dynamics, width: width,
      targetLufs: targetLufs, amount: amount,
      meters: { vocalRatioDb: src.vocalRatioDb, crestDb: src.crestDb,
        correlation: src.correlation } };
  }
  function applyEq(channels, sampleRate, eqBands) {
    var chans = readChannels(channels, true);
    if (!chans) return [];
    var bandCount;
    if (eqBands === null || eqBands === undefined) bandCount = 0;
    else try {
      if (!Array.isArray(eqBands)) return [];
      bandCount = eqBands.length;
    } catch (e) { return []; }
    if (!Number.isInteger(bandCount) || bandCount < 0 || bandCount > MAX_EQ_BANDS) return [];
    var sr = clamp(fin(sampleRate, 48000), 8000, 192000);
    var coeffs = [];
    for (var bi = 0; bi < bandCount; bi++) {
      var band;
      try { band = eqBands[bi]; } catch (e) { return []; }
      if (!band) continue;
      if (typeof band !== "object" && typeof band !== "function") return [];
      var gainField = ownField(band, "gainDb");
      var freqField = ownField(band, "freq");
      var qField = ownField(band, "q");
      if (!gainField.ok || !freqField.ok || !qField.ok) return [];
      var gainDb = gainField.value;
      if (typeof gainDb !== "number" || !isFinite(gainDb) ||
          Math.abs(gainDb) <= 0.001) continue;
      var f = clamp(fin(freqField.value, 1000), 20, sr * 0.49);
      var q = clamp(fin(qField.value, 1), 0.3, 8);
      var A = Math.pow(10, clamp(gainDb, -18, 18) / 40);
      var w = 2 * Math.PI * f / sr, al = Math.sin(w) / (2 * q), cw = Math.cos(w);
      var a0 = 1 + al / A;
      coeffs.push({ b0: (1 + al * A) / a0, b1: -2 * cw / a0, b2: (1 - al * A) / a0,
        a1: -2 * cw / a0, a2: (1 - al / A) / a0 });
    }
    return chans.map(function (ch) {
      var y = ch;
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
    applyEq: applyEq, BAND_CENTERS: BAND_CENTERS, VERSION: VERSION,
    MAX_CHANNELS: MAX_CHANNELS, MAX_SAMPLES: MAX_SAMPLES, MAX_EQ_BANDS: MAX_EQ_BANDS };
  Object.freeze(api);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWLearn = api;
})(typeof self !== "undefined" ? self : this);
