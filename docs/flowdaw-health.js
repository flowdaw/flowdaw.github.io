// FlowDAW Health Score — house metric, labelled as such. It is a weighted
// penalty summary of measured quantities (LUFS error, true-peak headroom,
// crest, correlation, Bark deviation), NOT a perceptual quality standard
// and NOT a substitute for listening to WARN/FAIL outliers.
// Fail-closed: missing/non-finite metric => component "unknown", score null.
// Hostile hardening 2026-12-17: metrics must be own properties of a plain
// (non-array) object, read exactly once (throwing getter => unknown);
// physically impossible domains are unknown, never a fake PASS — dB
// quantities within +-400 dB (generous: 10^20 amplitude ratio), crest and
// mean-|deviation| >= 0, correlation within [-1,1] (1e-9 rounding slack).
// COMPONENTS and the api object are frozen: registry mutation cannot leak
// into the score. Normal-path arithmetic unchanged (bit-identical).
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWHealth = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var VERSION = "1.0.0";
  var DB_MAX = 400, EPS = 1e-9;
  function fin(x) { return typeof x === "number" && isFinite(x); }
  function db(x) { return fin(x) && Math.abs(x) <= DB_MAX; }
  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
  // Each component: 100 at ideal, linear penalty to 0 at the stated span.
  var COMPONENTS = [
    { key: "loudness", weight: 0.30, ideal: "within 0.5 LU of target",
      score: function (m) { if (!db(m.lufs) || !db(m.targetLufs)) return null;
        return clamp(100 - Math.max(0, Math.abs(m.lufs - m.targetLufs) - 0.5) * 20, 0, 100); } },
    { key: "truePeak", weight: 0.25, ideal: "<= -1.0 dBTP",
      score: function (m) { if (!db(m.truePeakDb)) return null;
        return m.truePeakDb <= -1 ? 100 : clamp(100 - (m.truePeakDb + 1) * 60, 0, 100); } },
    { key: "crest", weight: 0.15, ideal: ">= 8 dB",
      score: function (m) { if (!db(m.crestDb) || m.crestDb < -EPS) return null;
        return clamp(m.crestDb / 8 * 100, 0, 100); } },
    { key: "correlation", weight: 0.15, ideal: ">= 0.3",
      score: function (m) { if (!fin(m.correlation) ||
          m.correlation < -1 - EPS || m.correlation > 1 + EPS) return null;
        return clamp((m.correlation + 0.2) / 0.5 * 100, 0, 100); } },
    { key: "bark", weight: 0.15, ideal: "mean |deviation| <= 1.5 dB",
      score: function (m) { if (!db(m.barkDeviationDb) || m.barkDeviationDb < -EPS) return null;
        return clamp(100 - Math.max(0, Math.abs(m.barkDeviationDb) - 1.5) * 15, 0, 100); } }
  ];
  COMPONENTS.forEach(function (c) { Object.freeze(c); });
  Object.freeze(COMPONENTS);
  var KEYS = ["lufs", "targetLufs", "truePeakDb", "crestDb", "correlation", "barkDeviationDb"];
  // Snapshot own properties once; inherited/array/getter-trap metrics fail
  // closed as missing instead of scoring or throwing.
  function snapshot(metrics) {
    var m = {};
    try {
      if (!metrics || typeof metrics !== "object" || Array.isArray(metrics)) return m;
    } catch (e) { return m; } // revoked proxy: fail closed
    KEYS.forEach(function (k) {
      try {
        if (Object.prototype.hasOwnProperty.call(metrics, k)) m[k] = metrics[k];
      } catch (e) { /* throwing getter / revoked proxy: stays missing */ }
    });
    return m;
  }
  function healthScore(metrics) {
    var m = snapshot(metrics);
    var parts = {}, total = 0, unknown = [];
    COMPONENTS.forEach(function (c) {
      var s = c.score(m);
      parts[c.key] = { score: s, weight: c.weight, ideal: c.ideal };
      if (s === null) unknown.push(c.key); else total += s * c.weight;
    });
    if (unknown.length)
      return { score: null, grade: "UNKNOWN", listenRequired: true,
        unknown: unknown, components: parts, houseMetric: true, version: VERSION };
    var score = Math.round(total * 10) / 10;
    var grade = score >= 85 ? "PASS" : score >= 65 ? "WARN" : "FAIL";
    return { score: score, grade: grade, listenRequired: grade !== "PASS",
      unknown: [], components: parts, houseMetric: true, version: VERSION };
  }
  return Object.freeze({ VERSION: VERSION, healthScore: healthScore, COMPONENTS: COMPONENTS });
});
