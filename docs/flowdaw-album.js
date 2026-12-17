// FlowDAW Album Montage — loudness report + reversible meta-normalizer.
// Pure planner over measured per-track LUFS/true-peak (caller measures;
// this module claims only exact gain arithmetic). Gain per track targets
// targetLufs, capped so true peak never exceeds ceilingDbTp; capped
// tracks are flagged, never silently over ceiling. Reversible: each row
// carries inverseGainDb restoring the original loudness exactly.
// Caps: 1..64 tracks, finite values, else fail-closed null.
(function (root) {
  "use strict";
  function fin(v) { return typeof v === "number" && isFinite(v); }
  function montage(tracks, opts) {
    opts = opts || {};
    var target = fin(opts.targetLufs) ? opts.targetLufs : -14;
    var ceiling = fin(opts.ceilingDbTp) ? opts.ceilingDbTp : -1;
    if (!Array.isArray(tracks) || tracks.length < 1 || tracks.length > 64) return null;
    for (var i = 0; i < tracks.length; i++) {
      var t = tracks[i];
      if (!t || !fin(t.lufs) || !fin(t.truePeakDb)) return null;
    }
    var rows = tracks.map(function (t, idx) {
      var wanted = target - t.lufs;
      var maxGain = ceiling - t.truePeakDb;
      var gain = Math.min(wanted, maxGain);
      return { index: idx, name: typeof t.name === "string" && t.name ? t.name : "Track " + (idx + 1),
        durationSec: fin(t.durationSec) ? t.durationSec : null,
        lufsBefore: t.lufs, truePeakBeforeDb: t.truePeakDb,
        gainDb: gain, inverseGainDb: -gain, capped: wanted > maxGain + 1e-12,
        lufsAfter: t.lufs + gain, truePeakAfterDb: t.truePeakDb + gain };
    });
    function spread(key) {
      var vals = rows.map(function (r) { return r[key]; });
      return Math.max.apply(null, vals) - Math.min.apply(null, vals);
    }
    var report = { targetLufs: target, ceilingDbTp: ceiling, trackCount: rows.length,
      cappedCount: rows.filter(function (r) { return r.capped; }).length,
      spreadBeforeDb: spread("lufsBefore"), spreadAfterDb: spread("lufsAfter"),
      totalDurationSec: rows.reduce(function (s, r) { return s + (r.durationSec || 0); }, 0) };
    return { rows: rows, report: report };
  }
  function reportText(result) {
    if (!result || !result.rows) return "";
    var r = result.report;
    var lines = ["Album montage — target " + r.targetLufs + " LUFS, ceiling " +
      r.ceilingDbTp + " dBTP, " + r.trackCount + " tracks, capped " + r.cappedCount +
      ", spread " + r.spreadBeforeDb.toFixed(2) + " -> " + r.spreadAfterDb.toFixed(2) + " dB"];
    result.rows.forEach(function (row) {
      lines.push(row.name + ": " + row.lufsBefore.toFixed(2) + " -> " + row.lufsAfter.toFixed(2) +
        " LUFS (gain " + (row.gainDb >= 0 ? "+" : "") + row.gainDb.toFixed(2) + " dB, TP " +
        row.truePeakAfterDb.toFixed(2) + " dBTP" + (row.capped ? ", CAPPED by ceiling" : "") + ")");
    });
    return lines.join("\n");
  }
  var api = { montage: montage, reportText: reportText };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWAlbum = api;
})(typeof self !== "undefined" ? self : this);
