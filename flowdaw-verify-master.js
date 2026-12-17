/* FlowDAW Verify Master: one measured gate for the actual master.
   Combines (a) formula self-test checks supplied by the page and
   (b) measured master checks (gated LUFS, true peak 4x, crest,
   correlation, DC, clipping, finite) via FlowDAWValidation.validate.
   Fail-closed: no audio or missing validation module = FAIL, never a
   fake PASS. Pure function, deterministic, no audio mutation.
   House thresholds: target -14 LUFS, ceiling -1 dBTP (overridable). */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWVerifyMaster = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  function verifyMaster(opts) {
    opts = opts || {};
    var checks = [];
    var formula = Array.isArray(opts.formulaChecks) ? opts.formulaChecks : [];
    formula.forEach(function (c) {
      checks.push({
        id: "formula." + String(c && c.name || "check"),
        status: c && c.ok ? "PASS" : "FAIL",
        detail: String(c && c.name || "check") + (c && c.detail ? " (" + c.detail + ")" : "")
      });
    });
    var metrics = null;
    var chans = opts.channels;
    var hasAudio = Array.isArray(chans) && chans.length > 0 &&
      chans[0] && typeof chans[0].length === "number" && chans[0].length > 0;
    if (!hasAudio) {
      checks.push({ id: "master.input", status: "FAIL",
        detail: "no audio loaded — master not verified (load audio or demo, process, then verify)" });
    } else if (!opts.validation || typeof opts.validation.validate !== "function") {
      checks.push({ id: "master.input", status: "FAIL",
        detail: "validation module missing — master not verified" });
    } else {
      var r = opts.validation.validate(chans, opts.sr, {
        targetLufs: typeof opts.targetLufs === "number" ? opts.targetLufs : -14,
        truePeakCeilingDb: typeof opts.truePeakCeilingDb === "number" ? opts.truePeakCeilingDb : -1,
        skipBark: true
      });
      r.checks.forEach(function (c) {
        checks.push({ id: "master." + c.id, status: c.status, detail: c.detail });
      });
      metrics = r.metrics || null;
    }
    var status = checks.some(function (c) { return c.status === "FAIL"; }) ? "FAIL"
      : checks.some(function (c) { return c.status === "WARN"; }) ? "WARN" : "PASS";
    var pass = checks.filter(function (c) { return c.status === "PASS"; }).length;
    return {
      status: status,
      pass: pass,
      total: checks.length,
      label: String(opts.label || "master"),
      checks: checks,
      metrics: metrics,
      listenRequired: status !== "PASS"
    };
  }
  return { verifyMaster: verifyMaster };
});
