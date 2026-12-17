// FlowDAW listening modes: master / bypass / delta (residual solo).
// Generic lesson distilled 2026-12-17: one derived mode, single gain law,
// delta = wet - dry requires latency alignment or it is comb, not residual.
// Hostile hardening 2026-12-17, fail-closed: samples must be numbers (no
// string/null/bool/boxed coercion; Symbol/BigInt => NaN/null, never throw);
// residual/rms accept plain Arrays and numeric TypedArrays only (array-like,
// string, DataView rejected); non-number elements reject the whole call,
// non-finite numeric samples sanitize to 0 in residual and NaN in rms;
// latency must be a finite number >= 0 (undefined = 0); finite-input
// overflow saturates to +-Number.MAX_VALUE instead of Infinity; rms uses
// max-abs prescaling only outside [1e-150, 1e150] so the normal path stays
// bit-identical while 1e200/1e-200 stay exact. Api object frozen.
(function (root) {
  "use strict";
  function fin(x) { return typeof x === "number" && isFinite(x); }
  function sat(x) { return x === Infinity ? Number.MAX_VALUE :
    x === -Infinity ? -Number.MAX_VALUE : x; }
  function modeGains(mode) {
    if (mode === "delta") return { wet: 1, dry: -1 };
    if (mode === "bypass") return { wet: 0, dry: 1 };
    if (mode === "master") return { wet: 1, dry: 0 };
    return null; // fail closed on unknown mode
  }
  function mixSample(wet, dry, mode) {
    var g = modeGains(mode); if (!g) return NaN;
    if (!fin(wet) || !fin(dry)) return NaN;
    return sat(g.wet * wet + g.dry * dry);
  }
  function isSamples(a) {
    try { if (Array.isArray(a)) return true; } catch (e) { return false; }
    // Numeric TypedArrays only: DataView has no indexed samples, BigInt
    // views hold BigInts (typeof element !== "number" would reject anyway,
    // but reject up front so length checks stay honest).
    try { return ArrayBuffer.isView(a) && !(a instanceof DataView) &&
      typeof a[0] !== "bigint" && a.BYTES_PER_ELEMENT !== undefined &&
      Object.prototype.toString.call(a).indexOf("Big") === -1;
    } catch (e) { return false; }
  }
  // Residual with integer latency compensation: dry delayed by wetLatency.
  function residual(wet, dry, wetLatency) {
    if (!isSamples(wet) || !isSamples(dry) || wet.length !== dry.length) return null;
    if (wetLatency === undefined) wetLatency = 0;
    if (!fin(wetLatency) || wetLatency < 0) return null;
    var d = Math.floor(wetLatency), out = new Float64Array(wet.length);
    try {
      for (var i = 0; i < wet.length; i++) {
        var w = wet[i], dv = i - d >= 0 ? dry[i - d] : 0;
        if (typeof w !== "number" || typeof dv !== "number") return null;
        out[i] = sat((isFinite(w) ? w : 0) - (isFinite(dv) ? dv : 0));
      }
      // Dry tail beyond the delay window is never read above when d > 0;
      // validate its element types too so a hostile tail cannot hide.
      for (var j = Math.max(0, wet.length - d); j < dry.length; j++)
        if (typeof dry[j] !== "number") return null;
    } catch (e) { return null; } // throwing getter etc: fail closed
    return out;
  }
  function rms(a) {
    if (!isSamples(a) || a.length === 0) return NaN;
    var s = 0, peak = 0;
    try {
      for (var i = 0; i < a.length; i++) {
        var x = a[i];
        if (!fin(x)) return NaN;
        s += x * x;
        var ax = Math.abs(x); if (ax > peak) peak = ax;
      }
    } catch (e) { return NaN; }
    if (peak === 0) return 0;
    if (peak <= 1e150 && peak >= 1e-150)
      return Math.sqrt(s / a.length); // normal path: original arithmetic
    var t = 0;
    for (var k = 0; k < a.length; k++) { var y = a[k] / peak; t += y * y; }
    return peak * Math.sqrt(t / a.length);
  }
  // Whole-file delta for the worker queue: per-channel residual over the
  // COMMON length (wet/dry may differ after Process/FINISH trims; legacy
  // handler fed unequal lengths to residual -> null -> playChans crash).
  // Dry channel clamped to last dry channel (mono dry, stereo wet), as the
  // legacy handler did. Equal lengths = bit-identical to residual+rms.
  // Hostile/empty -> null fail-closed, never a fake report.
  function deltaReport(wetChans, dryChans, wetLatency) {
    try {
      if (!Array.isArray(wetChans) || !Array.isArray(dryChans)) return null;
      if (wetChans.length === 0 || dryChans.length === 0) return null;
      if (wetLatency === undefined) wetLatency = 0;
      if (!fin(wetLatency) || wetLatency < 0) return null;
      var chans = [], frames = -1;
      for (var c = 0; c < wetChans.length; c++) {
        var w = wetChans[c], d = dryChans[Math.min(c, dryChans.length - 1)];
        if (!isSamples(w) || !isSamples(d)) return null;
        var n = Math.min(w.length, d.length);
        if (n === 0) return null;
        if (frames === -1) frames = n; else if (n !== frames) n = Math.min(n, frames);
        var wv = typeof w.subarray === "function" ? w.subarray(0, n) : w.slice(0, n);
        var dv = typeof d.subarray === "function" ? d.subarray(0, n) : d.slice(0, n);
        var r = residual(wv, dv, wetLatency);
        if (r === null) return null;
        chans.push(r);
      }
      // Channels may have differed: trim all to the shortest common length.
      var common = chans[0].length;
      for (var k = 1; k < chans.length; k++) common = Math.min(common, chans[k].length);
      if (common === 0) return null;
      for (var m = 0; m < chans.length; m++)
        if (chans[m].length !== common) chans[m] = chans[m].subarray(0, common);
      return { chans: chans, rms: rms(chans[0]), frames: common };
    } catch (e) { return null; } // throwing getter/proxy: fail closed
  }
  var api = Object.freeze({ modeGains: modeGains, mixSample: mixSample, residual: residual, rms: rms, deltaReport: deltaReport });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWListen = api;
})(typeof self !== "undefined" ? self : this);
