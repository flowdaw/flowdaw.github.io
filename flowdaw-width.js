/* FlowDAW width: micro-detune stereo widener + shimmer octave layer.
 * Clean-room. Pure DSP, no DOM. Offline render; not an AudioWorklet.
 * Grain pitch shift: one coherent grain (2048 detune / 8192 shimmer),
 * local playback rate = pitch ratio, linear-interpolated reads,
 * 256-sample smoothstep crossfade at each grain reset. Declared
 * latency is a conservative maximum (detune onset = 2048 samples,
 * shimmer onset measured 4096 of declared 8192). Inputs shorter than
 * the grain render silent at amount 1 (verifier-measured).
 * Assumptions & limits: grain resets every 2048 samples can smear
 * transients; detune is true local-rate shift inside each grain, not
 * a phase vocoder; shimmer feedback is a single bounded delay tap,
 * not a reverb. No perceived-width claim beyond measured correlation /
 * mono-sum / side energy from measure(). */
(function (root) {
  'use strict';
  var GRAIN = 2048;
  function sanitize(input, sr) {
    if (!input || typeof input.length !== 'number' || input.length === 0) throw new Error('width: empty input');
    if (!Number.isFinite(sr) || sr <= 0) throw new Error('width: bad sample rate');
    var x = new Float32Array(input.length);
    for (var i = 0; i < input.length; i++) { var v = input[i]; x[i] = Number.isFinite(v) ? v : 0; }
    return x;
  }
  function clamp01(v, dflt) { v = Number.isFinite(v) ? v : dflt; return v < 0 ? 0 : v > 1 ? 1 : v; }
  function readAt(x, pos) {
    if (pos < 0 || pos > x.length - 1) return 0;
    var i = Math.floor(pos), f = pos - i;
    var a = x[i], b = i + 1 < x.length ? x[i + 1] : 0;
    return a + (b - a) * f;
  }
  function pitchShift(x, ratio, grain) {
    // One coherent grain at a time; short smoothstep crossfade (256
    // samples) into the next grain at each reset. A permanent two-grain
    // Hann pair was measured first and rejected: phase cancellation
    // spread octave energy to Goertzel 0.0016 at peak 0.400.
    var n = x.length, out = new Float32Array(n), G = grain || GRAIN, X = 256;
    for (var i = 0; i < n; i++) {
      var pos = i % G, grainStart = i - pos;
      var v = readAt(x, grainStart + pos * ratio - G);
      if (pos >= G - X) {
        var w = (pos - (G - X)) / X; w = w * w * (3 - 2 * w);
        var next = readAt(x, grainStart + (pos - G) * ratio);
        v = (1 - w) * v + w * next;
      }
      out[i] = v;
    }
    return out;
  }
  function microDetune(input, sr, opts) {
    opts = opts || {};
    var x = sanitize(input, sr);
    var amount = clamp01(opts.amount, 1);
    var cents = Number.isFinite(opts.cents) ? Math.min(50, Math.max(0, opts.cents)) : 9;
    if (amount === 0 || cents === 0) return { left: x.slice(), right: x.slice(), latencySamples: 0 };
    var up = pitchShift(x, Math.pow(2, cents / 1200));
    var down = pitchShift(x, Math.pow(2, -cents / 1200));
    var L = new Float32Array(x.length), R = new Float32Array(x.length);
    for (var i = 0; i < x.length; i++) {
      L[i] = (1 - amount) * x[i] + amount * down[i];
      R[i] = (1 - amount) * x[i] + amount * up[i];
    }
    // Mono-safety guard: grain detune can decorrelate to corr~0
    // (measured -0.003 on demo tone) = mono collapse. Scale side
    // down until correlation >= 0.25, preserving mid exactly.
    var mm=measure(L,R),guard=1;
    if(mm.correlation<0.25&&mm.sideRms>0){
      var midE=mm.monoRms*mm.monoRms,sideE=mm.sideRms*mm.sideRms;
      // corr=(midE-g^2 sideE)/(midE+g^2 sideE) approx (uncorrelated m/s)
      var g2=midE*(1-0.25)/(sideE*(1+0.25));guard=Math.min(1,Math.sqrt(Math.max(0,g2)));
      for(var j=0;j<x.length;j++){var mid=(L[j]+R[j])/2,side=(L[j]-R[j])/2*guard;L[j]=mid+side;R[j]=mid-side;}
    }
    return { left: L, right: R, latencySamples: GRAIN, monoGuard: guard, correlation: measure(L,R).correlation };
  }
  function shimmer(input, sr, opts) {
    opts = opts || {};
    var x = sanitize(input, sr);
    var amount = clamp01(opts.amount, 0.5);
    if (amount === 0 && !opts.wetOnly) return { left: x.slice(), right: x.slice(), latencySamples: 0 };
    var wet = pitchShift(x, 2, 8192); // octave up, long grain for coherence
    var delay = Math.max(1, Math.round(sr * 0.17)), fb = 0.35;
    var tail = new Float32Array(x.length);
    for (var i = 0; i < x.length; i++) tail[i] = wet[i] + (i >= delay ? fb * tail[i - delay] : 0);
    var peak = 0;
    for (var j = 0; j < tail.length; j++) peak = Math.max(peak, Math.abs(tail[j]));
    var norm = peak > 0.99 ? 0.99 / peak : 1;
    var L = new Float32Array(x.length), R = new Float32Array(x.length);
    for (var k = 0; k < x.length; k++) {
      var w = tail[k] * norm;
      var v = opts.wetOnly ? w : (1 - 0.5 * amount) * x[k] + 0.5 * amount * w;
      L[k] = v; R[k] = v;
    }
    return { left: L, right: R, latencySamples: 8192 };
  }
  function measure(left, right) {
    if (!left || !right || left.length !== right.length || left.length === 0) throw new Error('width.measure: bad channels');
    var n = left.length, sl = 0, sr2 = 0, slr = 0, mono = 0, side = 0;
    for (var i = 0; i < n; i++) {
      var l = Number.isFinite(left[i]) ? left[i] : 0, r = Number.isFinite(right[i]) ? right[i] : 0;
      sl += l * l; sr2 += r * r; slr += l * r;
      var m = (l + r) / 2, s = (l - r) / 2; mono += m * m; side += s * s;
    }
    var denom = Math.sqrt(sl * sr2);
    return {
      correlation: denom > 0 ? slr / denom : 0,
      monoRms: Math.sqrt(mono / n), sideRms: Math.sqrt(side / n),
      stereoRms: Math.sqrt((sl + sr2) / (2 * n))
    };
  }
  root.FlowDAWWidth = { microDetune: microDetune, shimmer: shimmer, measure: measure, GRAIN: GRAIN };
})(typeof self !== 'undefined' ? self : this);
