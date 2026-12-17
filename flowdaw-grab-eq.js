// FlowDAW Spectrum Grab EQ + Snapshots A/B/C/D.
// Clean-room feature facts only: click a spectrum peak to create a band,
// one-click snapshot recall. No third-party name/code/presets shipped.
(function (root) {
  "use strict";
  var MAX_BANDS = 24, SNAP_NAMES = ["A", "B", "C", "D"];
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function finite(v) { return typeof v === "number" && isFinite(v); }

  function createEq(opts) {
    opts = opts || {};
    var sr = finite(opts.sampleRate) && opts.sampleRate > 0 ? opts.sampleRate : 48000;
    var bands = [], snapshots = {}, nextId = 1;

    function sanitizeBand(b) {
      if (!b || !finite(b.freq) || !finite(b.gainDb) || !finite(b.q)) return null;
      return {
        id: b.id || nextId++,
        freq: clamp(b.freq, 20, 0.49 * sr),
        gainDb: clamp(b.gainDb, -24, 24),
        q: clamp(b.q, 0.3, 18),
        enabled: b.enabled !== false
      };
    }
    function addBand(b) {
      if (bands.length >= MAX_BANDS) return null;
      var s = sanitizeBand(b); if (!s) return null;
      bands.push(s); return s;
    }
    function removeBand(id) {
      var i = bands.findIndex(function (b) { return b.id === id; });
      if (i < 0) return false; bands.splice(i, 1); return true;
    }
    function setBand(id, patch) {
      var b = bands.find(function (x) { return x.id === id; });
      if (!b || !patch) return null;
      var merged = sanitizeBand({ id: b.id, freq: finite(patch.freq) ? patch.freq : b.freq,
        gainDb: finite(patch.gainDb) ? patch.gainDb : b.gainDb,
        q: finite(patch.q) ? patch.q : b.q,
        enabled: patch.enabled === undefined ? b.enabled : patch.enabled });
      if (!merged) return null;
      Object.assign(b, merged); return b;
    }
    function listBands() { return bands.map(function (b) { return Object.assign({}, b); }); }

    // Spectrum: array of {freq, magDb}. Click freq -> nearest local peak
    // within +/-0.5 octave; suggested gain opposes deviation from median
    // (peak above median -> cut, dip -> boost), bounded +/-12 dB.
    // Q from peak width at half deviation, bounded. Returns band or null.
    function grab(spectrum, clickFreq) {
      if (!Array.isArray(spectrum) || spectrum.length < 3 || !finite(clickFreq) || clickFreq <= 0) return null;
      var pts = spectrum.filter(function (p) { return p && finite(p.freq) && p.freq > 0 && finite(p.magDb); })
        .sort(function (a, b) { return a.freq - b.freq; });
      if (pts.length < 3) return null;
      var mags = pts.map(function (p) { return p.magDb; }).sort(function (a, b) { return a - b; });
      var median = mags[Math.floor(mags.length / 2)];
      var lo = clickFreq / Math.SQRT2, hi = clickFreq * Math.SQRT2, best = null;
      for (var i = 0; i < pts.length; i++) {
        if (pts[i].freq < lo || pts[i].freq > hi) continue;
        var dev = Math.abs(pts[i].magDb - median);
        if (!best || dev > best.dev) best = { p: pts[i], dev: dev, i: i };
      }
      if (!best) return null;
      var peak = best.p, devSigned = peak.magDb - median;
      // width: contiguous region where |dev| >= half peak deviation
      var half = Math.abs(devSigned) / 2, a = best.i, b = best.i;
      while (a > 0 && Math.abs(pts[a - 1].magDb - median) >= half) a--;
      while (b < pts.length - 1 && Math.abs(pts[b + 1].magDb - median) >= half) b++;
      var widthOct = Math.max(0.05, Math.log2(pts[b].freq / pts[a].freq));
      var q = clamp(1 / (2 * Math.sinh(Math.LN2 / 2 * widthOct)), 0.3, 18);
      return addBand({ freq: peak.freq, gainDb: clamp(-devSigned, -12, 12), q: q });
    }

    // RBJ peaking biquad coefficients (Audio EQ Cookbook equations).
    function coeffs(band) {
      var A = Math.pow(10, band.gainDb / 40), w = 2 * Math.PI * band.freq / sr;
      var alpha = Math.sin(w) / (2 * band.q), cw = Math.cos(w);
      var b0 = 1 + alpha * A, b1 = -2 * cw, b2 = 1 - alpha * A;
      var a0 = 1 + alpha / A, a1 = -2 * cw, a2 = 1 - alpha / A;
      return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
    }
    function responseDb(freq) {
      if (!finite(freq) || freq <= 0) return NaN;
      var w = 2 * Math.PI * Math.min(freq, 0.499 * sr) / sr, total = 0;
      for (var i = 0; i < bands.length; i++) {
        if (!bands[i].enabled) continue;
        var c = coeffs(bands[i]);
        var nr = c.b0 + c.b1 * Math.cos(w) + c.b2 * Math.cos(2 * w);
        var ni = -(c.b1 * Math.sin(w) + c.b2 * Math.sin(2 * w));
        var dr = 1 + c.a1 * Math.cos(w) + c.a2 * Math.cos(2 * w);
        var di = -(c.a1 * Math.sin(w) + c.a2 * Math.sin(2 * w));
        total += 10 * Math.log10((nr * nr + ni * ni) / Math.max(1e-30, dr * dr + di * di));
      }
      return total;
    }
    function process(input) {
      if (!input || typeof input.length !== "number") return null;
      var out = Float64Array.from(input, function (v) { return finite(v) ? v : 0; });
      bands.filter(function (b) { return b.enabled; }).forEach(function (band) {
        var c = coeffs(band), x1 = 0, x2 = 0, y1 = 0, y2 = 0;
        for (var i = 0; i < out.length; i++) {
          var x = out[i], y = c.b0 * x + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
          x2 = x1; x1 = x; y2 = y1; y1 = y; out[i] = isFinite(y) ? y : 0;
        }
      });
      return out;
    }

    function storeSnapshot(name) {
      if (SNAP_NAMES.indexOf(name) < 0) return false;
      snapshots[name] = listBands(); return true;
    }
    function recallSnapshot(name) { // one click: exact deep-copy restore
      if (SNAP_NAMES.indexOf(name) < 0 || !snapshots[name]) return false;
      bands = snapshots[name].map(function (b) { return Object.assign({}, b); });
      return true;
    }
    function hasSnapshot(name) { return !!snapshots[name]; }
    function serialize() {
      return JSON.stringify({ version: 1, sampleRate: sr, bands: bands, snapshots: snapshots });
    }
    function deserialize(json) {
      try {
        var o = typeof json === "string" ? JSON.parse(json) : json;
        if (!o || o.version !== 1 || !Array.isArray(o.bands)) return false;
        var clean = o.bands.slice(0, MAX_BANDS).map(sanitizeBand).filter(Boolean);
        if (clean.length !== Math.min(o.bands.length, MAX_BANDS)) return false;
        bands = clean; snapshots = {};
        if (o.snapshots) SNAP_NAMES.forEach(function (n) {
          if (Array.isArray(o.snapshots[n]))
            snapshots[n] = o.snapshots[n].slice(0, MAX_BANDS).map(sanitizeBand).filter(Boolean);
        });
        return true;
      } catch (e) { return false; }
    }
    return { addBand: addBand, removeBand: removeBand, setBand: setBand, listBands: listBands,
      grab: grab, responseDb: responseDb, process: process, storeSnapshot: storeSnapshot,
      recallSnapshot: recallSnapshot, hasSnapshot: hasSnapshot, serialize: serialize,
      deserialize: deserialize, sampleRate: sr };
  }

  // Log-frequency axis mapping for spectrum display/click (20 Hz..20 kHz).
  function xToFreq(x, fMin, fMax) {
    if (!finite(x)) return NaN;
    fMin = finite(fMin) && fMin > 0 ? fMin : 20;
    fMax = finite(fMax) && fMax > fMin ? fMax : 20000;
    return fMin * Math.pow(fMax / fMin, clamp(x, 0, 1));
  }
  function freqToX(freq, fMin, fMax) {
    if (!finite(freq) || freq <= 0) return NaN;
    fMin = finite(fMin) && fMin > 0 ? fMin : 20;
    fMax = finite(fMax) && fMax > fMin ? fMax : 20000;
    return clamp(Math.log(freq / fMin) / Math.log(fMax / fMin), 0, 1);
  }

  // Pure worker-dispatchable form: rebuild the EQ from serialized
  // bands (listBands() output) and process every channel. Bit-
  // identical to instance process() per channel (oracle-proven).
  function applyBands(channels, sampleRate, bands) {
    var eq = createEq({ sampleRate: sampleRate });
    (Array.isArray(bands) ? bands.slice(0, MAX_BANDS) : []).forEach(function (b) { eq.addBand(b); });
    return (Array.isArray(channels) ? channels : []).map(function (c) {
      return eq.process(Float64Array.from(c || []));
    });
  }

  var api = { createEq: createEq, applyBands: applyBands, xToFreq: xToFreq, freqToX: freqToX, MAX_BANDS: MAX_BANDS, SNAP_NAMES: SNAP_NAMES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWGrabEq = api;
})(typeof self !== "undefined" ? self : this);
