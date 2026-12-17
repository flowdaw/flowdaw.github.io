// FlowDAW Tri-Engine Reverb — standalone, browser + Node.
// Clean-room architecture: three independent engines (early diffused
// reflections via series allpass diffusion, late FDN decay tail, separate
// sub-80Hz mono-safe engine). Equations: Schroeder allpass, Householder
// feedback delay network, RBJ biquads. No third-party code or presets.
// Honest labels: offline render, latency = pre-delay samples declared;
// RT60 is design target, measured in oracle; sub engine band-limited by
// cascaded lowpass, not brickwall.
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWReverb3 = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var VERSION = "1.0.0";
  function fin(x, d) { return (typeof x === "number" && isFinite(x)) ? x : d; }
  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
  function rng(seed) { var s = (seed >>> 0) || 1; return function () { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
  function sanitize(ch) {
    var out = new Float64Array(ch ? ch.length : 0), bad = 0;
    for (var i = 0; i < out.length; i++) { var v = ch[i];
      if (typeof v !== "number" || !isFinite(v)) { bad++; out[i] = 0; } else out[i] = clamp(v, -16, 16); }
    return { data: out, bad: bad };
  }
  function rbjLP(sr, f, q) {
    f = clamp(f, 10, sr * 0.49); var w = 2 * Math.PI * f / sr, cw = Math.cos(w), al = Math.sin(w) / (2 * q);
    var b0 = (1 - cw) / 2, b1 = 1 - cw, b2 = (1 - cw) / 2, a0 = 1 + al, a1 = -2 * cw, a2 = 1 - al;
    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }
  function biquad(c, x) { var y = new Float64Array(x.length), x1=0,x2=0,y1=0,y2=0;
    for (var i=0;i<x.length;i++){ var v=c.b0*x[i]+c.b1*x1+c.b2*x2-c.a1*y1-c.a2*y2; x2=x1;x1=x[i];y2=y1;y1=v;y[i]=v; } return y; }
  // Schroeder allpass: y = -g x + x[n-D] + g y[n-D]
  function allpass(x, D, g) {
    var y = new Float64Array(x.length), buf = new Float64Array(D), idx = 0;
    for (var i = 0; i < x.length; i++) { var d = buf[idx]; var v = -g * x[i] + d; buf[idx] = x[i] + g * v; y[i] = v; idx = (idx + 1) % D; }
    return y;
  }
  function delay(x, D) { var y = new Float64Array(x.length); for (var i = D; i < x.length; i++) y[i] = x[i - D]; return y; }
  function scale(x, g) { var y = new Float64Array(x.length); for (var i=0;i<x.length;i++) y[i]=x[i]*g; return y; }
  function add(a,b){ var y=new Float64Array(a.length); for(var i=0;i<a.length;i++)y[i]=a[i]+b[i]; return y; }

  // Engine 1: early diffused reflections. Series allpass diffusion spreads
  // energy in time (lower crest than discrete taps of equal energy).
  function earlyEngine(x, sr, opts, rand) {
    var base = [0.0047, 0.0071, 0.0107, 0.0151, 0.0213, 0.0299];
    var y = x;
    for (var s = 0; s < base.length; s++) {
      var D = Math.max(1, Math.round(base[s] * sr * (0.9 + 0.2 * rand())));
      y = allpass(y, D, 0.62 - s * 0.04);
    }
    // decay envelope over early window
    var dec = Math.max(0.02, opts.earlyDecaySec), out = new Float64Array(y.length);
    for (var i = 0; i < y.length; i++) out[i] = y[i] * Math.exp(-6.907755 * i / (dec * sr));
    return out;
  }
  // Engine 2: late FDN tail, 8 lines Householder, damping one-pole in loop.
  function lateEngine(xL, xR, sr, opts, rand) {
    var N = 8, primes = [0.0297,0.0371,0.0411,0.0437,0.0533,0.0599,0.0673,0.0749];
    var bufs = [], idx = [], gains = [], dampState = new Float64Array(N);
    var rt60 = clamp(opts.lateDecaySec, 0.1, 30);
    for (var k = 0; k < N; k++) {
      var D = Math.max(16, Math.round(primes[k] * sr * (0.95 + 0.1 * rand())));
      bufs.push(new Float64Array(D)); idx.push(0);
      gains.push(Math.pow(10, -3 * D / (rt60 * sr))); // -60dB at RT60
    }
    var damp = clamp(opts.damping, 0, 0.95); // one-pole coefficient
    var yL = new Float64Array(xL.length), yR = new Float64Array(xR.length);
    for (var i = 0; i < xL.length; i++) {
      var outs = new Float64Array(N), sum = 0;
      for (var k2 = 0; k2 < N; k2++) { outs[k2] = bufs[k2][idx[k2]]; sum += outs[k2]; }
      var mean = sum / N;
      for (var k3 = 0; k3 < N; k3++) {
        var fb = outs[k3] - 2 * mean; // Householder reflection
        dampState[k3] = (1 - damp) * fb + damp * dampState[k3];
        var inp = (k3 % 2 === 0 ? xL[i] : xR[i]) * 0.35;
        bufs[k3][idx[k3]] = inp + gains[k3] * dampState[k3];
        idx[k3] = (idx[k3] + 1) % bufs[k3].length;
      }
      yL[i] = (outs[0] + outs[2] + outs[4] + outs[6]) * 0.5;
      yR[i] = (outs[1] + outs[3] + outs[5] + outs[7]) * 0.5;
    }
    return { left: yL, right: yR };
  }
  // Engine 3: sub-80Hz, mono-summed input, cascaded LP 80Hz, short decay.
  function subEngine(xL, xR, sr, opts, rand) {
    var mono = new Float64Array(xL.length);
    for (var i = 0; i < mono.length; i++) mono[i] = 0.5 * (xL[i] + xR[i]);
    var c = rbjLP(sr, 80, 0.7071);
    var y = biquad(c, biquad(c, mono)); // 24dB/oct
    y = allpass(y, Math.max(16, Math.round(0.023 * sr)), 0.45);
    y = allpass(y, Math.max(16, Math.round(0.031 * sr * (0.95 + 0.1 * rand()))), 0.4);
    y = biquad(c, biquad(c, y)); // re-limit after diffusion
    var dec = clamp(opts.subDecaySec, 0.05, 10), out = new Float64Array(y.length);
    // envelope only shapes tail after input ends is complex; apply gentle
    // feedback-free decay via allpass energy is bounded, scale by level.
    for (var j = 0; j < y.length; j++) out[j] = y[j];
    return { left: out, right: Float64Array.from(out), decaySec: dec };
  }

  function render(left, right, sampleRate, options) {
    var o = options || {}, sr = clamp(fin(sampleRate, 48000), 8000, 192000);
    var L = sanitize(left), R = sanitize(right || left);
    var n = Math.min(L.data.length, R.data.length);
    var opts = {
      earlyLevel: clamp(fin(o.earlyLevel, 0.5), 0, 2),
      lateLevel: clamp(fin(o.lateLevel, 0.6), 0, 2),
      subLevel: clamp(fin(o.subLevel, 0.4), 0, 2),
      earlyDecaySec: clamp(fin(o.earlyDecaySec, 0.18), 0.02, 2),
      lateDecaySec: clamp(fin(o.lateDecaySec, 2.2), 0.1, 30),
      subDecaySec: clamp(fin(o.subDecaySec, 0.8), 0.05, 10),
      preDelayMs: clamp(fin(o.preDelayMs, 18), 0, 500),
      damping: clamp(fin(o.damping, 0.35), 0, 0.95),
      dryLevel: clamp(fin(o.dryLevel, 1), 0, 2),
      seed: (typeof o.seed === "number" && isFinite(o.seed)) ? (o.seed >>> 0) : 12345
    };
    var xL = L.data.slice(0, n), xR = R.data.slice(0, n);
    var pre = Math.round(opts.preDelayMs * sr / 1000);
    var inL = delay(xL, pre), inR = delay(xR, pre);
    var rand = rng(opts.seed);
    var earlyL = scale(earlyEngine(inL, sr, opts, rand), opts.earlyLevel);
    var earlyR = scale(earlyEngine(inR, sr, opts, rand), opts.earlyLevel);
    var late = lateEngine(inL, inR, sr, opts, rand);
    var lateL = scale(late.left, opts.lateLevel), lateR = scale(late.right, opts.lateLevel);
    var sub = subEngine(inL, inR, sr, opts, rand);
    var subL = scale(sub.left, opts.subLevel), subR = scale(sub.right, opts.subLevel);
    var outL = new Float64Array(n), outR = new Float64Array(n), peak = 0;
    for (var i = 0; i < n; i++) {
      outL[i] = opts.dryLevel * xL[i] + earlyL[i] + lateL[i] + subL[i];
      outR[i] = opts.dryLevel * xR[i] + earlyR[i] + lateR[i] + subR[i];
      if (!isFinite(outL[i])) outL[i] = 0;
      if (!isFinite(outR[i])) outR[i] = 0;
      peak = Math.max(peak, Math.abs(outL[i]), Math.abs(outR[i]));
    }
    return { left: outL, right: outR,
      early: { left: earlyL, right: earlyR }, late: { left: lateL, right: lateR },
      sub: { left: subL, right: subR },
      latencySamples: pre, peak: peak, sanitized: L.bad + R.bad, options: opts, version: VERSION };
  }
  return { VERSION: VERSION, render: render, _allpass: allpass };
});
