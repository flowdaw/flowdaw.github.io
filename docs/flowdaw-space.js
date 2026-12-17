/* FlowDAW Stage 6 Space — standalone, browser + Node. Clean-room.
 *
 * Real space for the main chain, offline stereo render:
 *   wet = early reflections + late FDN tail, fed through a pre-delay.
 *   out = dry * x + wet * wetSignal        (additive insert law)
 *
 * Early: 8 seeded tapped reflections per channel (different L/R tap
 * times, geometric spacing scaled by `size`, exponential tap gains,
 * energy-normalised) diffused by two series Schroeder allpasses
 * (y = -g*x + x[n-D] + g*y[n-D], |g| < 1) plus 15% crossfeed.
 * Late: 8-line feedback delay network, Householder feedback matrix
 * (orthogonal, energy-preserving), per-line gain set from the RT60
 * target g = 10^(-3*D/(decaySec*sr)) (-60 dB at decaySec), one-pole
 * damping in the loop, orthogonal Walsh-sign output vectors for L/R
 * (decorrelated wet, mono sum keeps half the lines by construction).
 * No third-party code, presets or impulse responses.
 *
 * Honest labels: offline render, not an AudioWorklet / realtime path.
 * Dry path latency is 0; `latencySamples` declares the wet-path
 * pre-delay and `wetOnsetSamples` the first possible wet sample
 * (pre-delay + first early tap). decaySec is the FDN design RT60;
 * damping adds extra high-frequency decay on top, so measured RT60
 * is shorter at high damping. Output length equals input length
 * unless extendTailSec > 0 (tail is otherwise truncated at the
 * buffer end — pad upstream if the tail must ring past it).
 * No limiter/clipping inside: peak is measured and reported, the
 * downstream output stage owns the ceiling.
 *
 * Identity / fail-closed contract:
 * - bypass, or wet = 0 with dry = 1: bit-identical copy for finite
 *   samples with |x| <= 16; non-finite samples become 0 and samples
 *   beyond +-16 are clamped (both counted in `sanitized`).
 * - Active path: non-finite -> 0, input clamped to +-4 (counted).
 * - Structural misuse (empty/mismatched channels, bad sample rate)
 *   throws. Hostile parameter values are clamped to declared ranges.
 * - Deterministic: same seed + params + input => bit-identical out.
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWSpace = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var VERSION = "1.0.0";
  var DEFAULTS = {
    wet: 0.18, dry: 1, decaySec: 1.8, predelayMs: 12, damping: 0.35,
    size: 1, earlyLevel: 0.55, lateLevel: 1, seed: 20261217,
    extendTailSec: 0, bypass: false
  };
  function fin(x, d) { return (typeof x === "number" && isFinite(x)) ? x : d; }
  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
  function rng(seed) {
    var s = (seed >>> 0) || 1;
    return function () {
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }
  function normalizeParams(p) {
    p = (p && typeof p === "object") ? p : {};
    var decay = fin(p.decaySec, fin(p.rt60Sec, fin(p.decay, DEFAULTS.decaySec)));
    var pre = fin(p.predelayMs, fin(p.preDelayMs, DEFAULTS.predelayMs));
    return {
      wet: clamp(fin(p.wet, DEFAULTS.wet), 0, 1),
      dry: clamp(fin(p.dry, DEFAULTS.dry), 0, 1),
      decaySec: clamp(decay, 0.2, 12),
      predelayMs: clamp(pre, 0, 250),
      damping: clamp(fin(p.damping, DEFAULTS.damping), 0, 0.95),
      size: clamp(fin(p.size, DEFAULTS.size), 0.5, 2),
      earlyLevel: clamp(fin(p.earlyLevel, DEFAULTS.earlyLevel), 0, 1),
      lateLevel: clamp(fin(p.lateLevel, DEFAULTS.lateLevel), 0, 1),
      seed: (typeof p.seed === "number" && isFinite(p.seed)) ? (p.seed >>> 0) : DEFAULTS.seed,
      extendTailSec: clamp(fin(p.extendTailSec, 0), 0, 15),
      bypass: p.bypass === true,
      components: p.components === true
    };
  }
  // Copy with fail-closed sanitising; `limit` clamps magnitude.
  function sanitize(ch, n, limit) {
    var out = new Float64Array(n), bad = 0;
    for (var i = 0; i < ch.length; i++) {
      var v = ch[i];
      if (typeof v !== "number" || !isFinite(v)) { bad++; out[i] = 0; }
      else if (v > limit) { bad++; out[i] = limit; }
      else if (v < -limit) { bad++; out[i] = -limit; }
      else out[i] = v;
    }
    return { data: out, bad: bad };
  }
  function allpassInPlace(x, D, g) {
    var buf = new Float64Array(D), idx = 0;
    for (var i = 0; i < x.length; i++) {
      var d = buf[idx];
      var v = -g * x[i] + d;
      buf[idx] = x[i] + g * v;
      x[i] = v;
      idx = (idx + 1) % D;
    }
  }
  // Early reflections for one channel from the pre-delayed input.
  // Returns {data, firstTap} — firstTap is the earliest wet sample
  // relative to the pre-delayed input.
  function earlyChannel(x, sr, size, rand, mirror) {
    var n = x.length, out = new Float64Array(n);
    var taps = 8, times = [], gains = [], energy = 0, firstTap = Infinity;
    for (var t = 0; t < taps; t++) {
      // Geometric spacing 3.1ms..~87ms at size 1; R channel mirrored
      // spacing so L/R reflection patterns differ for mono input.
      var frac = mirror ? (taps - 1 - t) / (taps - 1) : t / (taps - 1);
      var ms = 3.1 * Math.pow(28, t / (taps - 1)) * size * (0.94 + 0.12 * rand());
      if (mirror) ms *= 1.13;
      var D = Math.max(1, Math.round(ms * sr / 1000));
      var g = Math.exp(-ms / (30 * size)) * (t === 0 ? 1 : (rand() < 0.5 ? -1 : 1));
      times.push(D); gains.push(g); energy += g * g;
      if (D < firstTap) firstTap = D;
      void frac;
    }
    // Energy-normalise: sum of squared tap gains = 0.6^2, so an
    // impulse's early energy is fixed regardless of seed/size.
    var norm = 0.6 / Math.sqrt(energy);
    for (var k = 0; k < taps; k++) {
      var Dk = times[k], gk = gains[k] * norm;
      for (var i = Dk; i < n; i++) out[i] += gk * x[i - Dk];
    }
    // Diffusion: two series allpasses, seeded lengths around 1.7/2.9ms.
    allpassInPlace(out, Math.max(1, Math.round(0.0017 * size * sr * (0.9 + 0.2 * rand()))), 0.45);
    allpassInPlace(out, Math.max(1, Math.round(0.0029 * size * sr * (0.9 + 0.2 * rand()))), -0.35);
    return { data: out, firstTap: firstTap };
  }
  // Late FDN. inL/inR already pre-delayed. No allocation in the loop.
  function lateFDN(inL, inR, sr, opts, rand) {
    var N = 8;
    var baseMs = [27.3, 31.7, 36.1, 40.9, 46.3, 52.7, 59.9, 67.1];
    var bufs = [], idx = new Int32Array(N), gains = new Float64Array(N);
    var dampState = new Float64Array(N), outs = new Float64Array(N);
    for (var k = 0; k < N; k++) {
      var D = Math.max(16, Math.round(baseMs[k] * opts.size * sr / 1000 * (0.96 + 0.08 * rand())));
      bufs.push(new Float64Array(D));
      gains[k] = Math.pow(10, -3 * D / (opts.decaySec * sr));
    }
    var damp = opts.damping;
    // Input gain falls as decay lengthens so sustained-input wet level
    // stays bounded instead of building up ~1/(1-g^2) unchecked.
    var inGain = 0.5 / Math.sqrt(1 + opts.decaySec);
    var outGain = 1.15 / Math.sqrt(N);
    // Orthogonal Walsh output vectors (rows 1 and 2 of Hadamard-8):
    // L/R wet decorrelated; (L+R)/2 keeps 4 of 8 lines exactly.
    var signL = [1, -1, 1, -1, 1, -1, 1, -1];
    var signR = [1, 1, -1, -1, 1, 1, -1, -1];
    var yL = new Float64Array(inL.length), yR = new Float64Array(inR.length);
    for (var i = 0; i < inL.length; i++) {
      var sum = 0, accL = 0, accR = 0;
      for (var a = 0; a < N; a++) {
        var o = bufs[a][idx[a]];
        outs[a] = o; sum += o; accL += signL[a] * o; accR += signR[a] * o;
      }
      var mean = sum / N;
      for (var b = 0; b < N; b++) {
        var fb = outs[b] - 2 * mean; // Householder reflection
        dampState[b] = (1 - damp) * fb + damp * dampState[b];
        if (Math.abs(dampState[b]) < 1e-18) dampState[b] = 0; // flush subnormal tail
        var inp = (b % 2 === 0 ? inL[i] : inR[i]) * inGain * (b % 4 < 2 ? 1 : -1);
        bufs[b][idx[b]] = inp + gains[b] * dampState[b];
        idx[b] = (idx[b] + 1) % bufs[b].length;
      }
      yL[i] = accL * outGain;
      yR[i] = accR * outGain;
    }
    return { left: yL, right: yR };
  }

  function processSpace(chL, chR, sr, params) {
    if (!chL || !chR || typeof chL.length !== "number" || typeof chR.length !== "number" ||
        chL.length === 0 || chR.length === 0)
      throw new Error("space: empty input");
    if (chL.length !== chR.length)
      throw new Error("space: channel length mismatch");
    if (!Number.isFinite(sr) || sr < 8000 || sr > 384000)
      throw new Error("space: bad sample rate");
    var opts = normalizeParams(params);
    var nIn = chL.length;

    // Identity path: bypass or wet = 0 (dry still applied if != 1).
    if (opts.bypass || opts.wet === 0) {
      var dryGain = opts.bypass ? 1 : opts.dry;
      var cL = sanitize(chL, nIn, 16), cR = sanitize(chR, nIn, 16);
      var oL = cL.data, oR = cR.data, pk = 0;
      for (var i = 0; i < nIn; i++) {
        oL[i] *= dryGain; oR[i] *= dryGain;
        pk = Math.max(pk, Math.abs(oL[i]), Math.abs(oR[i]));
      }
      var zeroL = new Float64Array(nIn), zeroR = new Float64Array(nIn);
      return {
        left: oL, right: oR, wet: { left: zeroL, right: zeroR },
        latencySamples: 0, wetOnsetSamples: -1, peak: pk, wetPeak: 0,
        sanitized: cL.bad + cR.bad, params: opts, version: VERSION
      };
    }

    var ext = Math.round(opts.extendTailSec * sr);
    var n = nIn + ext;
    var sL = sanitize(chL, n, 4), sR = sanitize(chR, n, 4);
    var pre = Math.round(opts.predelayMs * sr / 1000);
    var inL = new Float64Array(n), inR = new Float64Array(n);
    for (var j = pre; j < n; j++) { inL[j] = sL.data[j - pre]; inR[j] = sR.data[j - pre]; }

    var rand = rng(opts.seed);
    var eL = earlyChannel(inL, sr, opts.size, rand, false);
    var eR = earlyChannel(inR, sr, opts.size, rand, true);
    var late = lateFDN(inL, inR, sr, opts, rand);

    var wetL = new Float64Array(n), wetR = new Float64Array(n);
    var outL = new Float64Array(n), outR = new Float64Array(n);
    var peak = 0, wetPeak = 0;
    for (var m = 0; m < n; m++) {
      var earlyL = eL.data[m] + 0.15 * eR.data[m];
      var earlyR = eR.data[m] + 0.15 * eL.data[m];
      var wL = opts.earlyLevel * earlyL + opts.lateLevel * late.left[m];
      var wR = opts.earlyLevel * earlyR + opts.lateLevel * late.right[m];
      if (!isFinite(wL)) wL = 0;
      if (!isFinite(wR)) wR = 0;
      wetL[m] = wL; wetR[m] = wR;
      outL[m] = opts.dry * sL.data[m] + opts.wet * wL;
      outR[m] = opts.dry * sR.data[m] + opts.wet * wR;
      peak = Math.max(peak, Math.abs(outL[m]), Math.abs(outR[m]));
      wetPeak = Math.max(wetPeak, Math.abs(wL), Math.abs(wR));
    }
    var result = {
      left: outL, right: outR, wet: { left: wetL, right: wetR },
      latencySamples: pre,
      wetOnsetSamples: pre + Math.min(eL.firstTap, eR.firstTap),
      peak: peak, wetPeak: wetPeak,
      sanitized: sL.bad + sR.bad, params: opts, version: VERSION
    };
    if (opts.components) {
      result.early = { left: eL.data, right: eR.data };
      result.late = late;
    }
    return result;
  }

  return {
    VERSION: VERSION, DEFAULTS: DEFAULTS,
    processSpace: processSpace, render: processSpace
  };
});
