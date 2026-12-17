// FlowDAW oscillators + nonlinear primitives — standalone, browser + Node,
// zero DOM dependency. Clean-room from published equations (Finke PolyBLEP,
// Valimaki DPW, Parker/Zavalishin/Le Bivic ADAA, Zavalishin/Simper TPT SVF,
// RBJ/DC-blocker one-pole). No third-party code copied.
//
// Honest scope, measured 2026-12-17 (see FLOWDAW-OSC.md):
// - PolyBLEP saw/square: alias floor improvement vs naive measured
//   7.8–15.1 dB (f0 440.7–11003 Hz, sr 48 kHz, Hann FFT, max
//   non-harmonic bin). The ">60 dB suppression" claim in supplied
//   material is FALSE as an absolute floor (measured floor -41.9 dB
//   at 440.7 Hz, -19.8 dB at 6133 Hz) and as improvement.
// - DPW as specified (differentiate (2t-1)^2) yields a SAW, not a
//   triangle; alias improvement measured ~4 dB, worse than PolyBLEP.
//   Triangle here uses PolyBLAMP correction instead.
// - ADAA2 tanh: alias floor measured -38.7 dB at 6133 Hz drive 4 vs
//   ADAA1 -26.7, naive -18.8. Exact 1-sample group delay (ADAA1: 0.5).
//   Parallel dry paths MUST be delayed by the same amount or comb
//   filtering results (1-sample misalignment: -11.7 dB at 20 kHz).
// - Additive bank: phase accumulated per sample, never reset per
//   frame; partials fade out (100 Hz cosine) below 0.48*sr and are
//   hard-muted at/above it.
// Deterministic: seeded RNG only (TPDF), no Date/random in DSP paths.
// Hostile input (NaN/Inf/huge) sanitised/clamped, never propagates.
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWOsc = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var VERSION = "1.0.0";
  var MAX_SAMPLE = 16;

  function isFiniteNum(x) { return typeof x === "number" && isFinite(x); }
  function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
  function sanitize(x) {
    if (!isFiniteNum(x)) return 0;
    return clamp(x, -MAX_SAMPLE, MAX_SAMPLE);
  }
  function validRate(sr) { return isFiniteNum(sr) && sr >= 8000 && sr <= 192000; }
  function frac(x) { return x - Math.floor(x); }

  // ---- PolyBLEP correction, discontinuity at phase 0 ----
  // t in [0,1), dt = f0/sr. Subtract from naive saw (falling jump at
  // wrap); add at a rising jump. Wrong sign measured WORSE than naive.
  function polyblep(t, dt) {
    if (!isFiniteNum(t) || !isFiniteNum(dt) || dt <= 0 || dt >= 0.5) return 0;
    t = frac(t);
    if (t < dt) { var u = t / dt; return 2 * u - u * u - 1; }
    if (t > 1 - dt) { var v = (t - 1) / dt; return v * v + 2 * v + 1; }
    return 0;
  }
  // PolyBLAMP kernel for slope discontinuities (triangle peaks).
  function polyblamp(t, dt) {
    if (!isFiniteNum(t) || !isFiniteNum(dt) || dt <= 0 || dt >= 0.5) return 0;
    t = frac(t);
    if (t < dt) { var u = t / dt; return dt * (-(u * u * u) / 3 + u * u - u + 1 / 3); }
    if (t > 1 - dt) { var v = (t - 1) / dt; return dt * ((v * v * v) / 3 + v * v + v + 1 / 3); }
    return 0;
  }

  // ---- Stateful oscillator: saw / square / dpw-saw / triangle ----
  // Square is corrected at BOTH edges; sign(polySaw) is NOT a
  // bandlimited square (measured alias floor = naive square).
  function Osc(sr) {
    this.sr = validRate(sr) ? sr : 48000;
    this.phase = 0;
    this.prevP = 1; // DPW parabolic state at phase 0: (2*0-1)^2 = 1
    this.freq = 440;
  }
  Osc.prototype.setFreq = function (f) {
    // Fail closed above Nyquist guard: clamp, never alias by design.
    this.freq = isFiniteNum(f) ? clamp(f, 0, 0.49 * this.sr) : 440;
    return this.freq;
  };
  Osc.prototype.reset = function (phase) {
    this.phase = isFiniteNum(phase) ? frac(phase) : 0;
    var p = 2 * this.phase - 1;
    this.prevP = p * p;
  };
  Osc.prototype.next = function (wave) {
    var dt = this.freq / this.sr;
    var t = this.phase;
    var y;
    if (wave === "square") {
      y = (t < 0.5 ? 1 : -1) + polyblep(t, dt) - polyblep(t + 0.5, dt);
    } else if (wave === "dpw") {
      var p = (2 * t - 1) * (2 * t - 1);
      // Scaling 1/(4*dt*(1-dt)) measured: peak 1.000, saw polarity.
      y = dt > 0 ? (p - this.prevP) / (4 * dt * (1 - dt)) : 0;
      this.prevP = p;
      y = clamp(sanitize(y), -1.5, 1.5);
    } else if (wave === "triangle") {
      y = 2 * Math.abs(2 * t - 1) - 1
        - 4 * polyblamp(t, dt) + 4 * polyblamp(t - 0.5, dt);
    } else { // saw (default, unknown waves fall back here, documented)
      y = 2 * t - 1 - polyblep(t, dt);
    }
    this.phase = frac(t + dt);
    return sanitize(y);
  };
  Osc.prototype.render = function (wave, n, freq) {
    if (freq !== undefined) this.setFreq(freq);
    n = isFiniteNum(n) ? clamp(Math.floor(n), 0, 1 << 24) : 0;
    var out = new Float32Array(n);
    for (var i = 0; i < n; i++) out[i] = this.next(wave);
    return out;
  };
  // Pure entry point for worker dispatch (global-path jobs cannot carry
  // an Osc instance): bit-identical to new Osc(sr).setFreq(freq)
  // .render(wave, n), including hostile clamps. Unknown wave = saw.
  function renderPreview(wave, freq, sr, n) {
    var osc = new Osc(sr);
    osc.setFreq(freq);
    return osc.render(wave, n);
  }

  // ---- Additive (DDSP-style) harmonic bank ----
  // Phase accumulated per sample from instantaneous f0; never reset.
  // Nyquist guard: cosine fade over [0.48*sr-100, 0.48*sr], mute above.
  function nyquistGuardGain(freqHz, sr) {
    if (!isFiniteNum(freqHz) || !validRate(sr)) return 0;
    var edge = 0.48 * sr, fade = 100;
    if (freqHz >= edge) return 0;
    if (freqHz <= edge - fade) return 1;
    return 0.5 + 0.5 * Math.cos(Math.PI * (freqHz - (edge - fade)) / fade);
  }
  function AdditiveBank(sr, amps) {
    this.sr = validRate(sr) ? sr : 48000;
    this.amps = [];
    this.phases = [];
    if (amps && typeof amps.length === "number") {
      for (var i = 0; i < Math.min(amps.length, 512); i++) {
        this.amps.push(isFiniteNum(amps[i]) ? clamp(amps[i], -4, 4) : 0);
        this.phases.push(0);
      }
    }
  }
  AdditiveBank.prototype.next = function (f0) {
    if (!isFiniteNum(f0) || f0 <= 0) return 0;
    var y = 0;
    for (var k = 0; k < this.amps.length; k++) {
      var fk = (k + 1) * f0;
      var g = nyquistGuardGain(fk, this.sr);
      if (g > 0 && this.amps[k] !== 0) {
        y += this.amps[k] * g * Math.sin(this.phases[k]);
      }
      // Accumulate even when muted so re-entry is phase-continuous.
      this.phases[k] = (this.phases[k] + 2 * Math.PI * fk / this.sr) % (2 * Math.PI);
    }
    return sanitize(y);
  };
  AdditiveBank.prototype.render = function (f0, n) {
    n = isFiniteNum(n) ? clamp(Math.floor(n), 0, 1 << 24) : 0;
    var out = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      out[i] = this.next(typeof f0 === "function" ? f0(i) : f0);
    }
    return out;
  };

  // ---- ADAA tanh, order 1 and 2 ----
  // f(x)=tanh(x); F1=log(cosh x); F2 = integral of F1 (odd function):
  // |x|>=0.25: sign*(a^2/2 - a*ln2 + pi^2/24 + Li2(-e^{-2a})/2),
  // else Taylor. Derivative verified vs log(cosh): max err 4.2e-7.
  function logCosh(x) {
    var a = Math.abs(x);
    return a - Math.LN2 + Math.log1p(Math.exp(-2 * a));
  }
  function li2NegExp(a) { // Li2(-e^{-2a}), a>=0.25, series |z|<=0.61
    var z = -Math.exp(-2 * a), s = 0, term = z;
    for (var k = 1; k <= 80; k++) { s += term / (k * k); term *= z; }
    return s;
  }
  function F2(x) {
    var a = Math.abs(x);
    if (a < 0.25) {
      var x2 = x * x;
      return x * x2 * (1 / 6 + x2 * (-1 / 60 + x2 * (1 / 315
        + x2 * (-17 / 22680 + x2 * (31 / 155925)))));
    }
    return (x < 0 ? -1 : 1) * (a * a / 2 - a * Math.LN2
      + Math.PI * Math.PI / 24 + 0.5 * li2NegExp(a));
  }
  // Order 1: delay 0.5 sample. Order 2: delay exactly 1 sample.
  function AdaaTanh(order, drive) {
    this.order = order === 2 ? 2 : 1;
    this.drive = isFiniteNum(drive) ? clamp(drive, 0, 64) : 1;
    this.delaySamples = this.order === 2 ? 1 : 0.5;
    this.x1 = 0; this.x2 = 0; this.primed = false;
  }
  AdaaTanh.prototype.reset = function () {
    this.x1 = 0; this.x2 = 0; this.primed = false;
  };
  AdaaTanh.prototype.next = function (input) {
    var x = sanitize(input) * this.drive;
    if (!this.primed) { this.x1 = x; this.x2 = x; this.primed = true; }
    var y, d, d1, d2, t1, t2;
    if (this.order === 1) {
      d = x - this.x1;
      y = Math.abs(d) > 1e-8
        ? (logCosh(x) - logCosh(this.x1)) / d
        : Math.tanh((x + this.x1) / 2);
    } else {
      d1 = this.x1 - this.x2;
      d2 = x - this.x1;
      d = x - this.x2;
      t1 = Math.abs(d1) > 1e-6
        ? (F2(this.x1) - F2(this.x2)) / d1
        : logCosh((this.x1 + this.x2) / 2);
      t2 = Math.abs(d2) > 1e-6
        ? (F2(x) - F2(this.x1)) / d2
        : logCosh((x + this.x1) / 2);
      y = Math.abs(d) > 1e-6 ? 2 * (t2 - t1) / d : Math.tanh(this.x1);
    }
    this.x2 = this.x1; this.x1 = x;
    return clamp(sanitize(y), -1, 1);
  };
  AdaaTanh.prototype.render = function (input) {
    var n = input && typeof input.length === "number" ? input.length : 0;
    var out = new Float32Array(n);
    for (var i = 0; i < n; i++) out[i] = this.next(input[i]);
    return out;
  };

  // ---- TPT (ZDF) state-variable filter, Simper/Zavalishin form ----
  // g=tan(pi*fc/sr), k=1/Q, a1=1/(1+g*(g+k)), a2=g*a1, a3=g*a2.
  // Stable under audio-rate fc sweep 20 Hz..20 kHz measured at
  // Q=0.707/10/30 (finite, bounded peak) — "unconditional" is still
  // bounded here by clamping fc to [10, 0.49*sr], Q to [0.5, 30].
  function TptSvf(sr) {
    this.sr = validRate(sr) ? sr : 48000;
    this.ic1 = 0; this.ic2 = 0;
    this.set(1000, 0.7071067811865476);
  }
  TptSvf.prototype.set = function (fc, Q) {
    this.fc = isFiniteNum(fc) ? clamp(fc, 10, 0.49 * this.sr) : 1000;
    this.Q = isFiniteNum(Q) ? clamp(Q, 0.5, 30) : 0.7071067811865476;
    var g = Math.tan(Math.PI * this.fc / this.sr), k = 1 / this.Q;
    this.g = g; this.k = k;
    this.a1 = 1 / (1 + g * (g + k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
    return this;
  };
  TptSvf.prototype.reset = function () { this.ic1 = 0; this.ic2 = 0; };
  // Returns {low, band, high}; band is the k-scaled? No: v1 is the
  // bandpass with peak gain Q at fc (Simper form), declared honestly.
  TptSvf.prototype.next = function (input) {
    var x = sanitize(input);
    var v3 = x - this.ic2;
    var v1 = this.a1 * this.ic1 + this.a2 * v3;
    var v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = sanitize(2 * v1 - this.ic1);
    this.ic2 = sanitize(2 * v2 - this.ic2);
    return { low: sanitize(v2), band: sanitize(v1), high: sanitize(x - this.k * v1 - v2) };
  };

  // ---- DC blocker, 1st-order highpass (stage 1, before nonlinearity)
  // Even +0.01 DC into tanh(2x) measured: H2 -42.4 dB (vs -213 dB
  // without), output mean 0.009. DC removal first is not optional.
  function DcBlocker(sr, fc) {
    this.sr = validRate(sr) ? sr : 48000;
    var f = isFiniteNum(fc) ? clamp(fc, 1, 100) : 8;
    this.R = 1 - 2 * Math.PI * f / this.sr;
    this.x1 = 0; this.y1 = 0;
  }
  DcBlocker.prototype.reset = function () { this.x1 = 0; this.y1 = 0; };
  DcBlocker.prototype.next = function (input) {
    var x = sanitize(input);
    var y = x - this.x1 + this.R * this.y1;
    this.x1 = x; this.y1 = sanitize(y);
    return this.y1;
  };

  // ---- Integer delay for parallel-path alignment ----
  // Wet path delay (ADAA2 = 1, oversampling FIR = its group delay)
  // must be matched on the dry path sample-exactly, else comb:
  // first notch at sr/(2*D) for misalignment D samples.
  function DelayLine(maxSamples) {
    this.max = isFiniteNum(maxSamples) ? clamp(Math.floor(maxSamples), 0, 1 << 20) : 0;
    this.buf = new Float32Array(this.max + 1);
    this.pos = 0; this.delay = 0;
  }
  DelayLine.prototype.setDelay = function (d) {
    this.delay = isFiniteNum(d) ? clamp(Math.floor(d), 0, this.max) : 0;
    return this.delay;
  };
  DelayLine.prototype.next = function (input) {
    var x = sanitize(input);
    this.buf[this.pos] = x;
    var read = (this.pos - this.delay + this.buf.length) % this.buf.length;
    var y = this.buf[read];
    this.pos = (this.pos + 1) % this.buf.length;
    return y;
  };
  function combFirstNotchHz(misalignSamples, sr) {
    if (!isFiniteNum(misalignSamples) || misalignSamples <= 0 || !validRate(sr)) return Infinity;
    return sr / (2 * misalignSamples);
  }

  // ---- Seeded TPDF dither, +/-1 LSB, final quantisation only ----
  // Sum of two uniforms: triangular, mean 0, variance LSB^2/6
  // (measured 0.16678 for LSB=1). Apply once, last, on bit reduction.
  function makeRng(seed) {
    var s = (isFiniteNum(seed) ? Math.floor(seed) : 1) >>> 0;
    if (s === 0) s = 1;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function tpdf(rng, lsb) {
    var r = typeof rng === "function" ? rng : makeRng(1);
    var L = isFiniteNum(lsb) && lsb > 0 ? lsb : 1;
    return (r() - r()) * L;
  }

  return {
    VERSION: VERSION,
    polyblep: polyblep,
    polyblamp: polyblamp,
    Osc: Osc,
    renderPreview: renderPreview,
    AdditiveBank: AdditiveBank,
    nyquistGuardGain: nyquistGuardGain,
    AdaaTanh: AdaaTanh,
    logCosh: logCosh,
    F2: F2,
    TptSvf: TptSvf,
    DcBlocker: DcBlocker,
    DelayLine: DelayLine,
    combFirstNotchHz: combFirstNotchHz,
    makeRng: makeRng,
    tpdf: tpdf,
    sanitize: sanitize
  };
});
