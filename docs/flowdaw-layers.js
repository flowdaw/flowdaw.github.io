// FlowDAW Layers: tonal / transient / noise separation (HPSS family).
// Clean-room: median-filtered spectrogram masks (Fitzgerald 2010 HPSS
// concept), soft masks partition unity so layers sum to the input.
// No third-party name/code shipped. Offline render, latency = frame size.
(function (root) {
  "use strict";
  function finite(v) { return typeof v === "number" && isFinite(v); }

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
    opts = opts || {};
    if (!samples || typeof samples.length !== "number" || samples.length < 256) return null;
    var frame = opts.frame || 2048, hop = opts.hop || 512;
    if ((frame & (frame - 1)) !== 0 || frame < 256 || frame > 8192) return null;
    if (!finite(hop) || hop < 64 || hop > frame) return null;
    var tMed = Math.max(3, (opts.timeMedian || 17) | 1);
    var fMed = Math.max(3, (opts.freqMedian || 17) | 1);
    var power = finite(opts.power) && opts.power > 0 ? opts.power : 2;
    var x = Float64Array.from(samples, function (v) { return finite(v) ? v : 0; });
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

  var api = { separate: separate };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWLayers = api;
})(typeof self !== "undefined" ? self : this);
