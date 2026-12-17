// FlowDAW Studio: modal instrument, track-FX insert, waveform edit.
// Clean-room simple real DSP. Offline renders, declared, no fake controls.
(function (root) {
  "use strict";
  function fin(v, d) { return typeof v === "number" && isFinite(v) ? v : d; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function clean(x) {
    if (!x || typeof x.length !== "number" || !x.length) return null;
    var o = new Float64Array(x.length);
    for (var i = 0; i < x.length; i++) o[i] = isFinite(x[i]) ? clamp(x[i], -8, 8) : 0;
    return o;
  }
  // Modal instrument: struck resonator bank, inharmonic partials, exp decay.
  function renderModal(freq, seconds, sampleRate, opts) {
    opts = opts || {};
    var sr = clamp(fin(sampleRate, 48000), 8000, 192000);
    var f0 = clamp(fin(freq, 220), 20, 8000);
    var n = Math.max(1, Math.round(clamp(fin(seconds, 1.5), 0.05, 10) * sr));
    var bright = clamp(fin(opts.brightness, 0.5), 0, 1);
    var decay = clamp(fin(opts.decaySec, 1.2), 0.05, 8);
    var ratios = [1, 2.76, 5.40, 8.93, 13.34];
    var out = new Float64Array(n), peak = 0;
    for (var m = 0; m < ratios.length; m++) {
      var f = f0 * ratios[m];
      if (f >= 0.48 * sr) break;
      var amp = Math.pow(bright, m) / (m + 1);
      var tau = decay / (1 + m * 0.9);
      for (var i = 0; i < n; i++) {
        var t = i / sr;
        out[i] += amp * Math.sin(2 * Math.PI * f * t) * Math.exp(-t / tau) *
          Math.min(1, i / Math.max(1, 0.002 * sr));
      }
    }
    for (var j = 0; j < n; j++) peak = Math.max(peak, Math.abs(out[j]));
    if (peak > 0) for (var k = 0; k < n; k++) out[k] = out[k] / peak * 0.7;
    return { samples: out, sampleRate: sr, freq: f0, peak: peak ? 0.7 : 0 };
  }
  // Track-FX insert: RBJ lowpass -> ADAA-ish tanh drive -> feedback delay mix.
  function trackFx(input, sampleRate, opts) {
    var x = clean(input); if (!x) return null;
    opts = opts || {};
    var sr = clamp(fin(sampleRate, 48000), 8000, 192000);
    var fc = clamp(fin(opts.cutoffHz, 8000), 100, 0.49 * sr);
    var drive = clamp(fin(opts.drive, 1), 0, 20);
    var delayMs = clamp(fin(opts.delayMs, 0), 0, 1000);
    var delayMix = clamp(fin(opts.delayMix, 0), 0, 0.9);
    var w = 2 * Math.PI * fc / sr, al = Math.sin(w) / (2 * 0.7071), cw = Math.cos(w);
    var b0 = (1 - cw) / 2 / (1 + al), b1 = (1 - cw) / (1 + al), b2 = b0;
    var a1 = -2 * cw / (1 + al), a2 = (1 - al) / (1 + al);
    var out = new Float64Array(x.length), x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    var dlen = Math.max(1, Math.round(delayMs * sr / 1000));
    var buf = new Float64Array(dlen), di = 0;
    for (var i = 0; i < x.length; i++) {
      var y = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = isFinite(y) ? y : 0;
      var sat = drive > 0 ? Math.tanh(y1 * drive) / Math.tanh(Math.min(drive, 3)) * 0.9 : y1;
      var wet = buf[di];
      var v = sat + delayMix * wet;
      buf[di] = clamp(sat + delayMix * 0.35 * wet, -2, 2);
      di = (di + 1) % dlen;
      out[i] = isFinite(v) ? clamp(v, -1.5, 1.5) : 0;
    }
    return { samples: out, cutoffHz: fc, drive: drive, delayMs: delayMs, delayMix: delayMix };
  }
  // Waveform edit: trim fractions, fades, reverse, normalize. Exact lengths.
  function waveformEdit(input, opts) {
    var x = clean(input); if (!x) return null;
    opts = opts || {};
    var a = clamp(fin(opts.startFrac, 0), 0, 0.99), b = clamp(fin(opts.endFrac, 1), a + 0.001, 1);
    var s = Math.floor(a * x.length), e = Math.max(s + 1, Math.floor(b * x.length));
    var out = x.slice(s, e);
    if (opts.reverse) out.reverse();
    var fade = clamp(fin(opts.fadeFrac, 0), 0, 0.5);
    var fn = Math.floor(fade * out.length);
    for (var i = 0; i < fn; i++) {
      var g = fn > 1 ? i / (fn - 1) : 1;
      out[i] *= g; out[out.length - 1 - i] *= g;
    }
    var peak = 0;
    for (var j = 0; j < out.length; j++) peak = Math.max(peak, Math.abs(out[j]));
    var gainDb = 0;
    if (opts.normalize && peak > 1e-12 && peak < 0.99) {
      var g2 = 0.99 / peak; gainDb = 20 * Math.log10(g2);
      for (var k = 0; k < out.length; k++) out[k] *= g2;
      peak = 0.99;
    }
    return { samples: out, startSample: s, endSample: e, peak: peak, normalizeGainDb: gainDb };
  }
  var api = { renderModal: renderModal, trackFx: trackFx, waveformEdit: waveformEdit };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWStudio = api;
})(typeof self !== "undefined" ? self : this);
