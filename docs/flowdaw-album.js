// FlowDAW Album Montage — loudness report + reversible meta-normalizer.
// Pure planner over measured per-track LUFS/true-peak (caller measures;
// this module claims only exact gain arithmetic). Gain per track targets
// targetLufs, capped so true peak never exceeds ceilingDbTp; capped
// tracks are flagged, never silently over ceiling. Reversible: each row
// carries inverseGainDb restoring the original loudness exactly.
// Caps: 1..64 tracks, finite values, else fail-closed null.
// Hardened 2026-12-18 (v1.1.0): every field captured exactly once inside
// try/catch (throwing getters/proxies fail closed for tracks, to
// defaults for opts; changing getters cannot break the ceiling);
// impossible domains rejected (LUFS/TP outside [-120,20] dB -> null,
// target/ceiling clamped [-60,6], duration outside [0,86400]s -> null)
// so gains/spreads/totals are always finite; names control-stripped and
// capped at 120 chars so a name cannot spoof report lines; reportText
// validates its input and returns "" instead of throwing.
(function (root) {
  "use strict";
  var MAX_TRACKS = 64, MAX_NAME = 120, MAX_DURATION_SEC = 86400;
  function fin(v) { return typeof v === "number" && isFinite(v); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function opt(o, k, d) {
    try { var v = o[k]; return fin(v) ? clamp(v, -60, 6) : d; } catch (e) { return d; }
  }
  function cleanName(v, idx) {
    if (typeof v !== "string") return "Track " + (idx + 1);
    var s = v.slice(0, MAX_NAME).replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029\u202a-\u202e]/g, " ");
    if (/[\ud800-\udbff]$/.test(s)) s = s.slice(0, -1); // no lone surrogate
    return s.trim() ? s : "Track " + (idx + 1);
  }
  function montage(tracks, opts) {
    var o = opts && (typeof opts === "object" || typeof opts === "function") ? opts : {};
    var target = opt(o, "targetLufs", -14);
    var ceiling = opt(o, "ceilingDbTp", -1);
    var clean;
    try {
      if (!Array.isArray(tracks)) return null;
      var len = tracks.length; // captured once
      if (typeof len !== "number" || Math.floor(len) !== len || len < 1 || len > MAX_TRACKS) return null;
      clean = [];
      for (var i = 0; i < len; i++) {
        var t = tracks[i]; // each element + field read exactly once
        if (!t || (typeof t !== "object" && typeof t !== "function")) return null;
        var lufs = t.lufs, tp = t.truePeakDb, name = t.name, dur = t.durationSec;
        if (!fin(lufs) || lufs < -120 || lufs > 20) return null;
        if (!fin(tp) || tp < -120 || tp > 20) return null;
        clean.push({ name: cleanName(name, i),
          durationSec: fin(dur) && dur >= 0 && dur <= MAX_DURATION_SEC ? dur : null,
          lufs: lufs, truePeakDb: tp });
      }
    } catch (e) { return null; }
    var rows = clean.map(function (t, idx) {
      var wanted = target - t.lufs;
      var maxGain = ceiling - t.truePeakDb;
      var gain = Math.min(wanted, maxGain);
      return { index: idx, name: t.name, durationSec: t.durationSec,
        lufsBefore: t.lufs, truePeakBeforeDb: t.truePeakDb,
        gainDb: gain, inverseGainDb: -gain, capped: wanted > maxGain + 1e-12,
        lufsAfter: t.lufs + gain, truePeakAfterDb: t.truePeakDb + gain };
    });
    function spread(key) {
      var lo = Infinity, hi = -Infinity;
      for (var i = 0; i < rows.length; i++) {
        if (rows[i][key] < lo) lo = rows[i][key];
        if (rows[i][key] > hi) hi = rows[i][key];
      }
      return hi - lo;
    }
    var report = { targetLufs: target, ceilingDbTp: ceiling, trackCount: rows.length,
      cappedCount: rows.filter(function (r) { return r.capped; }).length,
      spreadBeforeDb: spread("lufsBefore"), spreadAfterDb: spread("lufsAfter"),
      totalDurationSec: rows.reduce(function (s, r) { return s + (r.durationSec || 0); }, 0) };
    return { rows: rows, report: report };
  }
  function reportText(result) {
    try {
      if (!result || typeof result !== "object") return "";
      var rows = result.rows, r = result.report;
      if (!Array.isArray(rows)) return "";
      var n = rows.length; // captured once: growing-length proxy cannot loop
      if (typeof n !== "number" || Math.floor(n) !== n || n < 1 || n > MAX_TRACKS) return "";
      if (!r || typeof r !== "object") return "";
      var target = r.targetLufs, ceiling = r.ceilingDbTp, count = r.trackCount,
        capped = r.cappedCount, before = r.spreadBeforeDb, after = r.spreadAfterDb;
      if (![target, ceiling, count, capped, before, after].every(fin)) return "";
      if (count !== n || Math.floor(capped) !== capped || capped < 0 || capped > n ||
          before < 0 || after < 0) return ""; // forged header rejected
      var lines = ["Album montage — target " + target + " LUFS, ceiling " +
        ceiling + " dBTP, " + count + " tracks, capped " + capped +
        ", spread " + before.toFixed(2) + " -> " + after.toFixed(2) + " dB"];
      for (var i = 0; i < n; i++) {
        var row = rows[i];
        if (!row || typeof row !== "object") return "";
        var name = row.name, lb = row.lufsBefore, la = row.lufsAfter,
          gain = row.gainDb, tpa = row.truePeakAfterDb, cap = row.capped;
        if (typeof name !== "string" || ![lb, la, gain, tpa].every(fin)) return "";
        lines.push(cleanName(name, i) + ": " + lb.toFixed(2) + " -> " + la.toFixed(2) +
          " LUFS (gain " + (gain >= 0 ? "+" : "") + gain.toFixed(2) + " dB, TP " +
          tpa.toFixed(2) + " dBTP" + (cap ? ", CAPPED by ceiling" : "") + ")");
      }
      return lines.join("\n");
    } catch (e) { return ""; }
  }
  var api = { montage: montage, reportText: reportText,
    VERSION: "1.1.0", MAX_TRACKS: MAX_TRACKS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWAlbum = api;
})(typeof self !== "undefined" ? self : this);
