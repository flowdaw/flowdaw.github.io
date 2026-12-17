// FlowDAW listening modes: master / bypass / delta (residual solo).
// Generic lesson distilled 2026-12-17: one derived mode, single gain law,
// delta = wet - dry requires latency alignment or it is comb, not residual.
(function (root) {
  "use strict";
  function modeGains(mode) {
    if (mode === "delta") return { wet: 1, dry: -1 };
    if (mode === "bypass") return { wet: 0, dry: 1 };
    if (mode === "master") return { wet: 1, dry: 0 };
    return null; // fail closed on unknown mode
  }
  function mixSample(wet, dry, mode) {
    var g = modeGains(mode); if (!g) return NaN;
    if (!isFinite(wet) || !isFinite(dry)) return NaN;
    return g.wet * wet + g.dry * dry;
  }
  // Residual with integer latency compensation: dry delayed by wetLatency.
  function residual(wet, dry, wetLatency) {
    if (!wet || !dry || wet.length !== dry.length) return null;
    var d = Math.max(0, Math.floor(wetLatency || 0)), out = new Float64Array(wet.length);
    for (var i = 0; i < wet.length; i++) {
      var dv = i - d >= 0 ? dry[i - d] : 0;
      out[i] = (isFinite(wet[i]) ? wet[i] : 0) - (isFinite(dv) ? dv : 0);
    }
    return out;
  }
  function rms(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s / Math.max(1, a.length)); }
  var api = { modeGains: modeGains, mixSample: mixSample, residual: residual, rms: rms };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWListen = api;
})(typeof window !== "undefined" ? window : globalThis);
