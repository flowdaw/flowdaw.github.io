// FlowDAW Health Score — house metric, labelled as such. It is a weighted
// penalty summary of measured quantities (LUFS error, true-peak headroom,
// crest, correlation, Bark deviation), NOT a perceptual quality standard
// and NOT a substitute for listening to WARN/FAIL outliers.
// Fail-closed: missing/non-finite metric => component "unknown", score null.
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWHealth = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var VERSION = "1.0.0";
  function fin(x) { return typeof x === "number" && isFinite(x); }
  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
  // Each component: 100 at ideal, linear penalty to 0 at the stated span.
  var COMPONENTS = [
    { key: "loudness", weight: 0.30, ideal: "within 0.5 LU of target",
      score: function (m) { if (!fin(m.lufs) || !fin(m.targetLufs)) return null;
        return clamp(100 - Math.max(0, Math.abs(m.lufs - m.targetLufs) - 0.5) * 20, 0, 100); } },
    { key: "truePeak", weight: 0.25, ideal: "<= -1.0 dBTP",
      score: function (m) { if (!fin(m.truePeakDb)) return null;
        return m.truePeakDb <= -1 ? 100 : clamp(100 - (m.truePeakDb + 1) * 60, 0, 100); } },
    { key: "crest", weight: 0.15, ideal: ">= 8 dB",
      score: function (m) { if (!fin(m.crestDb)) return null;
        return clamp(m.crestDb / 8 * 100, 0, 100); } },
    { key: "correlation", weight: 0.15, ideal: ">= 0.3",
      score: function (m) { if (!fin(m.correlation)) return null;
        return clamp((m.correlation + 0.2) / 0.5 * 100, 0, 100); } },
    { key: "bark", weight: 0.15, ideal: "mean |deviation| <= 1.5 dB",
      score: function (m) { if (!fin(m.barkDeviationDb)) return null;
        return clamp(100 - Math.max(0, Math.abs(m.barkDeviationDb) - 1.5) * 15, 0, 100); } }
  ];
  function healthScore(metrics) {
    metrics = metrics || {};
    var parts = {}, total = 0, unknown = [];
    COMPONENTS.forEach(function (c) {
      var s = c.score(metrics);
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
  return { VERSION: VERSION, healthScore: healthScore, COMPONENTS: COMPONENTS };
});
