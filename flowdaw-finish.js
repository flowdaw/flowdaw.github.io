// FlowDAW FINISH macro + Stage 1/2 conditioning — standalone, browser + Node.
// Clean-room: RBJ Audio EQ Cookbook equations, Linkwitz-Riley = cascaded
// Butterworth sections. No third-party framework code.
// Honest labels: FINISH amount maps to a TARGET loudness (-14 LUFS at 50,
// -9 at 100); achieved loudness depends on input and is only claimed when
// the caller supplies a measured input LUFS and re-measures the output.
// The ceiling here is a 4x-oversampled peak-estimate gain trim, NOT a
// lookahead true-peak limiter. Dynamic resonance is genuinely dynamic:
// a band-energy detector drives the cut depth per block (static EQ with a
// "dynamic" label was a defect in the supplied material, corrected here).
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWFinish = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var VERSION = "1.0.0";
  function fin(x, d) { return (typeof x === "number" && isFinite(x)) ? x : d; }
  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
  function sanitize(ch) {
    var out = new Float64Array(ch ? ch.length : 0), bad = 0;
    for (var i = 0; i < out.length; i++) {
      var v = ch[i];
      if (typeof v !== "number" || !isFinite(v)) { bad++; out[i] = 0; }
      else out[i] = clamp(v, -16, 16);
    }
    return { data: out, bad: bad };
  }
  // RBJ biquad coefficients, normalised a0=1.
  function rbj(type, sr, f, q, gainDb) {
    f = clamp(fin(f, 1000), 10, sr * 0.49); q = clamp(fin(q, 0.7071), 0.1, 18);
    var A = Math.pow(10, fin(gainDb, 0) / 40), w = 2 * Math.PI * f / sr;
    var cw = Math.cos(w), sw = Math.sin(w), al = sw / (2 * q), b0, b1, b2, a0, a1, a2;
    if (type === "highpass") { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    else if (type === "lowpass") { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    else if (type === "peaking") { b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; }
    else if (type === "highshelf") {
      var s = 2 * Math.sqrt(A) * al;
      b0 = A * ((A + 1) + (A - 1) * cw + s); b1 = -2 * A * ((A - 1) + (A + 1) * cw);
      b2 = A * ((A + 1) + (A - 1) * cw - s); a0 = (A + 1) - (A - 1) * cw + s;
      a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - s;
    } else if (type === "bandpass") { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    else throw new RangeError("unknown biquad type " + type);
    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }
  function runBiquad(c, x) {
    var y = new Float64Array(x.length), x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (var i = 0; i < x.length; i++) {
      var v = c.b0 * x[i] + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
      if (!isFinite(v)) v = 0;
      y[i] = v; x2 = x1; x1 = x[i]; y2 = y1; y1 = v;
    }
    return y;
  }
  function cascade(coeffs, x) { var y = x; for (var i = 0; i < coeffs.length; i++) y = runBiquad(coeffs[i], y); return y; }
  // 4th-order Butterworth highpass = 24 dB/oct: two sections, Q 0.5412/1.3066.
  // (One biquad is 12 dB/oct — supplied-material correction.)
  function dcBlock(x, sr, fc) {
    fc = clamp(fin(fc, 20), 5, 100);
    return cascade([rbj("highpass", sr, fc, 0.5412), rbj("highpass", sr, fc, 1.3066)], x);
  }
  // LR4 crossover: two cascaded Butterworth (Q=1/sqrt2) sections per side.
  // Magnitude sum LP+HP is flat, each -6 dB at fc, in phase.
  function lr4Split(x, sr, fc) {
    var lp = [rbj("lowpass", sr, fc, Math.SQRT1_2), rbj("lowpass", sr, fc, Math.SQRT1_2)];
    var hp = [rbj("highpass", sr, fc, Math.SQRT1_2), rbj("highpass", sr, fc, Math.SQRT1_2)];
    return { low: cascade(lp, x), high: cascade(hp, x) };
  }
  function subMono(L, R, sr, fc) {
    fc = clamp(fin(fc, 120), 40, 200);
    var a = lr4Split(L, sr, fc), b = lr4Split(R, sr, fc);
    var oL = new Float64Array(L.length), oR = new Float64Array(R.length);
    for (var i = 0; i < L.length; i++) {
      var mono = 0.5 * (a.low[i] + b.low[i]);
      oL[i] = mono + a.high[i]; oR[i] = mono + b.high[i];
    }
    return { left: oL, right: oR };
  }
  // Pearson correlation with mean removal (supplied accumulator omitted it).
  function correlation(L, R) {
    var n = Math.min(L.length, R.length); if (!n) return 0;
    var mL = 0, mR = 0, i;
    for (i = 0; i < n; i++) { mL += L[i]; mR += R[i]; }
    mL /= n; mR /= n;
    var sLR = 0, sL = 0, sR = 0;
    for (i = 0; i < n; i++) { var a = L[i] - mL, b = R[i] - mR; sLR += a * b; sL += a * a; sR += b * b; }
    var d = Math.sqrt(sL * sR);
    return d > 1e-12 ? clamp(sLR / d, -1, 1) : 0;
  }
  // Cross-correlation lag estimate, +/- maxMs. Positive lag = R delayed vs L.
  function estimateDelay(L, R, sr, maxMs) {
    var maxLag = Math.min(Math.round(sr * clamp(fin(maxMs, 5), 0.1, 20) / 1000), Math.floor(Math.min(L.length, R.length) / 2));
    var best = 0, bestVal = -Infinity;
    for (var lag = -maxLag; lag <= maxLag; lag++) {
      var s = 0, n = 0;
      for (var i = maxLag; i < Math.min(L.length, R.length) - maxLag; i += 2) { s += L[i] * R[i + lag]; n++; }
      var v = n ? s / n : 0;
      if (v > bestVal) { bestVal = v; best = lag; }
    }
    return { lagSamples: best, lagMs: best / sr * 1000 };
  }
  // Genuinely dynamic resonance suppression: band detector -> cut depth.
  function dynamicResonance(x, sr, freq, maxCutDb, thresholdDb) {
    freq = clamp(fin(freq, 320), 60, 12000);
    maxCutDb = clamp(fin(maxCutDb, 4), 0, 12);
    thresholdDb = clamp(fin(thresholdDb, -24), -60, 0);
    var det = runBiquad(rbj("bandpass", sr, freq, 1.4), x);
    var block = Math.max(64, Math.round(sr * 0.01)), out = new Float64Array(x.length);
    var state = { x1: 0, x2: 0, y1: 0, y2: 0 }, cuts = [];
    for (var start = 0; start < x.length; start += block) {
      var end = Math.min(x.length, start + block), e = 0;
      for (var i = start; i < end; i++) e += det[i] * det[i];
      var rmsDb = 10 * Math.log10(e / Math.max(1, end - start) + 1e-12);
      var over = clamp((rmsDb - thresholdDb) / 18, 0, 1);
      var cut = -maxCutDb * over; cuts.push(cut);
      var c = rbj("peaking", sr, freq, 1.4, cut);
      for (var j = start; j < end; j++) {
        var v = c.b0 * x[j] + c.b1 * state.x1 + c.b2 * state.x2 - c.a1 * state.y1 - c.a2 * state.y2;
        if (!isFinite(v)) v = 0;
        out[j] = v; state.x2 = state.x1; state.x1 = x[j]; state.y2 = state.y1; state.y1 = v;
      }
    }
    return { data: out, cutsDb: cuts };
  }
  var VIBES = {
    clean: { drive: 0.15, airDb: 0.5, glue: 1.5, resonance: 1.0 },
    warm:  { drive: 0.7,  airDb: -0.5, glue: 2.0, resonance: 0.8 },
    loud:  { drive: 0.45, airDb: 1.0, glue: 3.0, resonance: 1.0 },
    airy:  { drive: 0.2,  airDb: 3.5, glue: 1.5, resonance: 0.9 }
  };
  // Macro matrix. amount 0..100, preserve 0..1 (1 = fully dry guard).
  function finishMacro(amount, vibe, preserve) {
    amount = clamp(fin(amount, 0), 0, 100);
    var v = VIBES[vibe] || VIBES.clean;
    var t = amount / 100;
    var targetLufs = amount === 0 ? null
      : amount <= 50 ? -23 + (amount / 50) * 9      // 0+..50 -> -23..-14
      : -14 + ((amount - 50) / 50) * 5;             // 50..100 -> -14..-9
    return {
      amount: amount, vibe: VIBES[vibe] ? vibe : "clean",
      targetLufs: targetLufs, targetIsGuarantee: false,
      resonanceScale: v.resonance * t, drive: v.drive * t,
      airDb: v.airDb * t, glueRatio: 1 + (v.glue - 1) * t,
      tpCeilingDb: -1.0, blendWet: clamp(1 - fin(preserve, 0), 0, 1)
    };
  }
  function oversampledPeakDb(L, R) {
    // 4x Catmull-Rom interpolation peak estimate (labelled estimate).
    var peak = 0;
    [L, R].forEach(function (x) {
      for (var i = 0; i < x.length; i++) {
        peak = Math.max(peak, Math.abs(x[i]));
        if (i > 0 && i < x.length - 2) {
          for (var p = 1; p < 4; p++) {
            var t = p / 4, t2 = t * t, t3 = t2 * t;
            var v = 0.5 * ((2 * x[i]) + (-x[i - 1] + x[i + 1]) * t +
              (2 * x[i - 1] - 5 * x[i] + 4 * x[i + 1] - x[i + 2]) * t2 +
              (-x[i - 1] + 3 * x[i] - 3 * x[i + 1] + x[i + 2]) * t3);
            peak = Math.max(peak, Math.abs(v));
          }
        }
      }
    });
    return peak > 0 ? 20 * Math.log10(peak) : -240;
  }
  function applyFinish(Lin, Rin, sr, opts) {
    opts = opts || {}; sr = clamp(fin(sr, 48000), 8000, 192000);
    var sL = sanitize(Lin), sR = sanitize(Rin);
    var n = Math.min(sL.data.length, sR.data.length);
    var dryL = sL.data.slice(0, n), dryR = sR.data.slice(0, n);
    var m = finishMacro(opts.amount, opts.vibe, opts.preserve);
    if (m.amount === 0 || m.blendWet === 0)
      return { left: dryL, right: dryR, macro: m, badSamples: sL.bad + sR.bad, appliedGainDb: 0, ceilingTrimDb: 0 };
    var L = dcBlock(dryL, sr, 20), R = dcBlock(dryR, sr, 20);
    var sm = subMono(L, R, sr, 120); L = sm.left; R = sm.right;
    L = dynamicResonance(L, sr, 320, 4 * m.resonanceScale, -24).data;
    R = dynamicResonance(R, sr, 320, 4 * m.resonanceScale, -24).data;
    L = dynamicResonance(L, sr, 3500, 3 * m.resonanceScale, -26).data;
    R = dynamicResonance(R, sr, 3500, 3 * m.resonanceScale, -26).data;
    if (m.airDb !== 0) {
      var air = rbj("highshelf", sr, 12500, 0.7071, m.airDb);
      L = runBiquad(air, L); R = runBiquad(air, R);
    }
    // Saturation + glue: tanh drive, then feedforward gain reduction.
    var k = 1 + m.drive * 3, norm = Math.tanh(k);
    var i, env = 0, atk = Math.exp(-1 / (sr * 0.003)), rel = Math.exp(-1 / (sr * 0.12));
    var thr = Math.pow(10, -14 / 20);
    for (i = 0; i < n; i++) {
      L[i] = Math.tanh(k * L[i]) / norm; R[i] = Math.tanh(k * R[i]) / norm;
      var det = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      env = det > env ? atk * env + (1 - atk) * det : rel * env + (1 - rel) * det;
      var gr = env > thr ? Math.pow(thr / env, 1 - 1 / m.glueRatio) : 1;
      L[i] *= gr; R[i] *= gr;
    }
    var gainDb = 0, headroomLimited = false;
    if (isFinite(opts.inputLufs) && m.targetLufs !== null) {
      gainDb = clamp(m.targetLufs - opts.inputLufs, -12, 18);
      // Reserve headroom: never gain past the TP ceiling; report
      // when the LUFS target is unreachable at this crest factor
      // instead of gaining then trimming it all back off.
      var tpPre = oversampledPeakDb(L, R);
      var maxGain = m.tpCeilingDb - tpPre;
      if (gainDb > maxGain) { gainDb = Math.max(-12, maxGain); headroomLimited = true; }
    }
    var g = Math.pow(10, gainDb / 20);
    for (i = 0; i < n; i++) { L[i] *= g; R[i] *= g; }
    var tp = oversampledPeakDb(L, R), trimDb = Math.min(0, m.tpCeilingDb - tp);
    var tg = Math.pow(10, trimDb / 20);
    var oL = new Float64Array(n), oR = new Float64Array(n), w = m.blendWet;
    for (i = 0; i < n; i++) {
      oL[i] = dryL[i] * (1 - w) + L[i] * tg * w;
      oR[i] = dryR[i] * (1 - w) + R[i] * tg * w;
      if (!isFinite(oL[i])) oL[i] = 0;
      if (!isFinite(oR[i])) oR[i] = 0;
    }
    // Preserve blend can re-exceed ceiling (dry may be hot): final
    // safety trim after blend, measured and reported.
    var tpFinal = oversampledPeakDb(oL, oR), finalTrimDb = Math.min(0, m.tpCeilingDb - tpFinal);
    if (finalTrimDb < 0) { var fg = Math.pow(10, finalTrimDb / 20);
      for (i = 0; i < n; i++) { oL[i] *= fg; oR[i] *= fg; } }
    return { left: oL, right: oR, macro: m, badSamples: sL.bad + sR.bad,
      appliedGainDb: gainDb, ceilingTrimDb: trimDb + finalTrimDb,
      headroomLimited: headroomLimited,
      peakEstimateDb: oversampledPeakDb(oL, oR) };
  }
  return { VERSION: VERSION, rbj: rbj, runBiquad: runBiquad, dcBlock: dcBlock,
    lr4Split: lr4Split, subMono: subMono, correlation: correlation,
    estimateDelay: estimateDelay, dynamicResonance: dynamicResonance,
    finishMacro: finishMacro, applyFinish: applyFinish,
    oversampledPeakDb: oversampledPeakDb, VIBES: VIBES };
});
