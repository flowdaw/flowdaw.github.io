// FlowDAW Layers: tonal / transient / noise separation (HPSS family).
// Clean-room: median-filtered spectrogram masks (Fitzgerald 2010 HPSS
// concept), soft masks partition unity so layers sum to the input.
// No third-party name/code shipped. Offline render, latency = frame size.
// Hardened 2026-12-18 (v1.1.0): hostile inputs fail closed (null) or
// default, never throw / coerce / inherit. Samples must be a real
// Array/numeric TypedArray (string/array-like/DataView/BigInt views
// rejected), length captured once and capped, spectrogram cells and
// median work capped before any element is read, elements captured
// once (non-number/non-finite -> 0, finite-huge clamped +-1e30 so
// FFT/mask/energy stay finite), opts fields captured exactly once
// (own properties only, throwing getter -> default), frame/hop strict
// integers (falsy -> default, other invalid -> null), median windows
// clamped to MAX_MEDIAN, power clamped to 8. Api frozen.
// Normal-path math unchanged (bit-identical).
(function (root) {
  "use strict";
  var VERSION = "1.1.0";
  var MAX_SAMPLES = 33554432, MAX_MEDIAN = 65;
  var MAX_CELLS = 33554432, MAX_WORK = 1073741824;
  function finite(v) { return typeof v === "number" && isFinite(v); }
  function isChannel(x) {
    try { if (Array.isArray(x)) return true; } catch (e) { return false; }
    // BigInt views rejected by element type, not Symbol.toStringTag
    // (spoofable both ways). An empty BigInt view is rejected by the
    // length rules below.
    try {
      return typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(x) &&
        !(typeof DataView !== "undefined" && x instanceof DataView) &&
        x.BYTES_PER_ELEMENT !== undefined &&
        typeof x[0] !== "bigint";
    } catch (e) { return false; }
  }
  // Own-property field read, exactly once. {ok:false} on throwing
  // getter / revoked proxy; value undefined when absent or inherited
  // (prototype pollution cannot supply opts fields).
  function ownField(obj, key) {
    try {
      if (!Object.prototype.hasOwnProperty.call(obj, key))
        return { ok: true, value: undefined };
      return { ok: true, value: obj[key] };
    } catch (e) { return { ok: false, value: undefined }; }
  }
  function medianWindow(v) {
    if (!finite(v) || v === 0) return 17;
    return Math.max(3, Math.min(MAX_MEDIAN, v) | 1);
  }

  function fft(re, im, invert) {
    var n = re.length;
    for (var i = 1, j = 0; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { var t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (var len = 2; len <= n; len <<= 1) {
      var ang = (invert ? 2 : -2) * Math.PI / len;
      var wr = Math.cos(ang), wi = Math.sin(ang);
      for (var i2 = 0; i2 < n; i2 += len) {
        var cr = 1, ci = 0;
        for (var k = 0; k < len / 2; k++) {
          var ur = re[i2 + k], ui = im[i2 + k];
          var vr = re[i2 + k + len / 2] * cr - im[i2 + k + len / 2] * ci;
          var vi = re[i2 + k + len / 2] * ci + im[i2 + k + len / 2] * cr;
          re[i2 + k] = ur + vr; im[i2 + k] = ui + vi;
          re[i2 + k + len / 2] = ur - vr; im[i2 + k + len / 2] = ui - vi;
          var ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
    if (invert) for (var m = 0; m < n; m++) { re[m] /= n; im[m] /= n; }
  }
  function median(arr) {
    var s = Array.from(arr).sort(function (a, b) { return a - b; });
    return s.length ? s[Math.floor(s.length / 2)] : 0;
  }

  // separate(samples, {frame=2048, hop=512, timeMedian=17, freqMedian=17,
  //   power=2}) -> {tonal, transient, noise, stats} or null fail-closed.
  // Harmonic estimate: median across time (sustained). Percussive:
  // median across frequency (broadband). Noise floor estimate:
  // min(harmonic, percussive) background. Soft masks sum to 1 per bin.
  function separate(samples, opts) {
    var o = opts && (typeof opts === "object" || typeof opts === "function") ? opts : {};
    var frameF = ownField(o, "frame"), hopF = ownField(o, "hop");
    var tMedF = ownField(o, "timeMedian"), fMedF = ownField(o, "freqMedian");
    var powerF = ownField(o, "power");
    var frame = frameF.value || 2048, hop = hopF.value || 512;
    if (!Number.isInteger(frame) || (frame & (frame - 1)) !== 0 ||
        frame < 256 || frame > 8192) return null;
    if (!Number.isInteger(hop) || hop < 64 || hop > frame) return null;
    var tMed = medianWindow(tMedF.value);
    var fMed = medianWindow(fMedF.value);
    var power = finite(powerF.value) && powerF.value > 0 ?
      Math.min(8, powerF.value) : 2;
    if (!isChannel(samples)) return null;
    var len;
    try { len = samples.length; } catch (e) { return null; }
    if (!Number.isInteger(len) || len < 256 || len > MAX_SAMPLES) return null;
    if (len < frame) return null;
    var frameCount = Math.floor((len - frame) / hop) + 1;
    var cells = frameCount * (frame / 2 + 1);
    if (cells > MAX_CELLS || cells * (tMed + fMed) > MAX_WORK) return null;
    var x = new Float64Array(len);
    try {
      for (var ci = 0; ci < len; ci++) {
        var cv = samples[ci];
        x[ci] = finite(cv) ? (cv > 1e30 ? 1e30 : cv < -1e30 ? -1e30 : cv) : 0;
      }
    } catch (e) { return null; }
    var win = new Float64Array(frame);
    for (var i = 0; i < frame; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / frame); // periodic Hann
    var starts = [];
    for (var s = 0; s + frame <= x.length; s += hop) starts.push(s);
    if (!starts.length) return null;
    var bins = frame / 2 + 1, frames = starts.length;
    var mag = [], phaseRe = [], phaseIm = [];
    starts.forEach(function (st) {
      var re = new Float64Array(frame), im = new Float64Array(frame);
      for (var i2 = 0; i2 < frame; i2++) re[i2] = x[st + i2] * win[i2];
      fft(re, im, false);
      var mg = new Float64Array(bins);
      for (var k = 0; k < bins; k++) mg[k] = Math.hypot(re[k], im[k]);
      mag.push(mg); phaseRe.push(re); phaseIm.push(im);
    });
    // median estimates
    var harm = [], perc = [];
    for (var f = 0; f < frames; f++) {
      harm.push(new Float64Array(bins)); perc.push(new Float64Array(bins));
      for (var k2 = 0; k2 < bins; k2++) {
        var tvals = [];
        for (var dt = -((tMed - 1) / 2); dt <= (tMed - 1) / 2; dt++) {
          var ff = Math.min(frames - 1, Math.max(0, f + dt)); tvals.push(mag[ff][k2]);
        }
        harm[f][k2] = median(tvals);
        var fvals = [];
        for (var df = -((fMed - 1) / 2); df <= (fMed - 1) / 2; df++) {
          var kk = Math.min(bins - 1, Math.max(0, k2 + df)); fvals.push(mag[f][kk]);
        }
        perc[f][k2] = median(fvals);
      }
    }
    var outs = { tonal: new Float64Array(x.length), transient: new Float64Array(x.length), noise: new Float64Array(x.length) };
    var norm = new Float64Array(x.length);
    var maskSumErr = 0;
    starts.forEach(function (st, f) {
      var layers = ["tonal", "transient", "noise"].map(function () {
        return { re: new Float64Array(frame), im: new Float64Array(frame) };
      });
      for (var k = 0; k < frame; k++) {
        var bin = k < bins ? k : frame - k;
        var H = Math.pow(harm[f][bin], power), P = Math.pow(perc[f][bin], power);
        var N = Math.pow(Math.min(harm[f][bin], perc[f][bin]), power);
        // tonal/transient compete above shared background floor
        var hEx = Math.max(0, H - N), pEx = Math.max(0, P - N);
        var tot = hEx + pEx + N + 1e-30;
        var masks = [hEx / tot, pEx / tot, N / tot];
        if (k < bins) maskSumErr = Math.max(maskSumErr, Math.abs(masks[0] + masks[1] + masks[2] - 1));
        for (var L = 0; L < 3; L++) {
          layers[L].re[k] = phaseRe[f][k] * masks[L];
          layers[L].im[k] = phaseIm[f][k] * masks[L];
        }
      }
      ["tonal", "transient", "noise"].forEach(function (name, L) {
        fft(layers[L].re, layers[L].im, true);
        for (var i3 = 0; i3 < frame; i3++) outs[name][st + i3] += layers[L].re[i3] * win[i3];
      });
      for (var i4 = 0; i4 < frame; i4++) norm[st + i4] += win[i4] * win[i4];
    });
    ["tonal", "transient", "noise"].forEach(function (name) {
      for (var i5 = 0; i5 < x.length; i5++) outs[name][i5] = norm[i5] > 1e-12 ? outs[name][i5] / norm[i5] : 0;
    });
    function energy(a) { var s2 = 0; for (var i6 = 0; i6 < a.length; i6++) s2 += a[i6] * a[i6]; return s2; }
    var eT = energy(outs.tonal), eP = energy(outs.transient), eN = energy(outs.noise);
    var eSum = eT + eP + eN;
    return { tonal: outs.tonal, transient: outs.transient, noise: outs.noise,
      stats: { frames: frames, frame: frame, hop: hop, maskSumErr: maskSumErr,
        energyFrac: { tonal: eSum ? eT / eSum : 0, transient: eSum ? eP / eSum : 0, noise: eSum ? eN / eSum : 0 } } };
  }

  var api = { separate: separate, VERSION: VERSION,
    MAX_SAMPLES: MAX_SAMPLES, MAX_MEDIAN: MAX_MEDIAN,
    MAX_CELLS: MAX_CELLS, MAX_WORK: MAX_WORK };
  Object.freeze(api);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWLayers = api;
})(typeof self !== "undefined" ? self : this);
