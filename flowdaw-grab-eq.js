// FlowDAW Spectrum Grab EQ + Snapshots A/B/C/D.
// Clean-room feature facts only: click a spectrum peak to create a band,
// one-click snapshot recall. No third-party name/code/presets shipped.
// Hardened 2026-12-18 (v1.1.0): hostile inputs fail closed (null/false)
// or default, never throw / coerce / inherit. Every opts/band/patch/
// spectrum-point/snapshot field captured exactly once (own properties
// only, throwing getter/revoked proxy -> fail-closed or default),
// sampleRate clamped 8000..192000 (huge/tiny cannot poison coeffs),
// band ids always unique positive safe integers (duplicate/hostile/
// post-deserialize collisions reassigned, nextId advanced past max),
// addBand/setBand/grab return copies (no live-reference leak),
// spectrum/process/channel lengths captured once and capped
// (MAX_SPECTRUM/MAX_SAMPLES/MAX_CHANNELS/MAX_TOTAL), process input
// must be a real Array/numeric TypedArray (string/array-like/DataView/
// BigInt views rejected, non-number elements -> 0 without coercion),
// deserialize is atomic incl nextId (any invalid band/snapshot or
// non-plain-object snapshots -> false, prior state byte-identical,
// next id unchanged); axis result bounded within clamped range.
// Api and SNAP_NAMES frozen.
// Normal-path math unchanged (bit-identical, differential-proven).
(function (root) {
  "use strict";
  var VERSION = "1.1.0";
  var MAX_BANDS = 24, SNAP_NAMES = ["A", "B", "C", "D"];
  var MAX_SAMPLES = 33554432, MAX_SPECTRUM = 262144;
  var MAX_CHANNELS = 64, MAX_TOTAL = 67108864, MAX_ID = 2147483647;
  Object.freeze(SNAP_NAMES);
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function finite(v) { return typeof v === "number" && isFinite(v); }
  function isChannel(x) {
    try { if (Array.isArray(x)) return true; } catch (e) { return false; }
    try {
      var tag = Object.prototype.toString.call(x);
      return typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(x) &&
        !(typeof DataView !== "undefined" && x instanceof DataView) &&
        x.BYTES_PER_ELEMENT !== undefined &&
        !(typeof BigInt64Array !== "undefined" && x instanceof BigInt64Array) &&
        !(typeof BigUint64Array !== "undefined" && x instanceof BigUint64Array) &&
        tag !== "[object BigInt64Array]" && tag !== "[object BigUint64Array]" &&
        !(x.length > 0 && typeof x[0] === "bigint");
    } catch (e) { return false; }
  }
  function isPlainObject(x) {
    try {
      if (!x || typeof x !== "object") return false;
      var p = Object.getPrototypeOf(x);
      return p === Object.prototype || p === null;
    } catch (e) { return false; }
  }
  // Own-property field read, exactly once. {ok:false} on throwing
  // getter / revoked proxy / non-object; value undefined when absent
  // or inherited (prototype pollution cannot supply fields).
  function ownField(obj, key) {
    try {
      if (!obj || (typeof obj !== "object" && typeof obj !== "function"))
        return { ok: false, value: undefined };
      if (!Object.prototype.hasOwnProperty.call(obj, key))
        return { ok: true, value: undefined };
      return { ok: true, value: obj[key] };
    } catch (e) { return { ok: false, value: undefined }; }
  }
  function validId(v) { return Number.isSafeInteger(v) && v > 0 && v <= MAX_ID; }

  function createEq(opts) {
    var srF = ownField(opts, "sampleRate");
    var sr = srF.ok && finite(srF.value) && srF.value > 0 ?
      clamp(srF.value, 8000, 192000) : 48000;
    var bands = [], snapshots = {}, nextId = 1;

    // Capture band fields once. Returns sanitized band with id left
    // as captured (possibly invalid); caller assigns a unique id.
    // null on hostile shape / non-finite freq/gain/q.
    function captureBand(b) {
      var idF = ownField(b, "id"), frF = ownField(b, "freq");
      var gaF = ownField(b, "gainDb"), qF = ownField(b, "q");
      var enF = ownField(b, "enabled");
      if (!idF.ok || !frF.ok || !gaF.ok || !qF.ok || !enF.ok) return null;
      if (!finite(frF.value) || !finite(gaF.value) || !finite(qF.value)) return null;
      return {
        id: idF.value,
        freq: clamp(frF.value, 20, 0.49 * sr),
        gainDb: clamp(gaF.value, -24, 24),
        q: clamp(qF.value, 0.3, 18),
        enabled: enF.value !== false
      };
    }
    // Give `band` a unique id within `list`: keep a valid unused id
    // (advancing nextId past it), else assign nextId skipping used.
    function assignId(band, list) {
      var used = {};
      for (var i = 0; i < list.length; i++) used[list[i].id] = true;
      if (validId(band.id) && !used[band.id]) {
        if (band.id >= nextId) nextId = band.id + 1;
        return band;
      }
      if (nextId > MAX_ID) nextId = 1;
      while (used[nextId]) { nextId++; if (nextId > MAX_ID) nextId = 1; }
      band.id = nextId++;
      return band;
    }
    function addBand(b) {
      if (bands.length >= MAX_BANDS) return null;
      var s = captureBand(b); if (!s) return null;
      assignId(s, bands);
      bands.push(s); return Object.assign({}, s);
    }
    function removeBand(id) {
      var i = bands.findIndex(function (b) { return b.id === id; });
      if (i < 0) return false; bands.splice(i, 1); return true;
    }
    function setBand(id, patch) {
      var b = bands.find(function (x) { return x.id === id; });
      if (!b) return null;
      var frF = ownField(patch, "freq"), gaF = ownField(patch, "gainDb");
      var qF = ownField(patch, "q"), enF = ownField(patch, "enabled");
      if (!frF.ok || !gaF.ok || !qF.ok || !enF.ok) return null;
      var merged = captureBand({ id: b.id,
        freq: finite(frF.value) ? frF.value : b.freq,
        gainDb: finite(gaF.value) ? gaF.value : b.gainDb,
        q: finite(qF.value) ? qF.value : b.q,
        enabled: enF.value === undefined ? b.enabled : enF.value });
      if (!merged) return null;
      Object.assign(b, merged); return Object.assign({}, b);
    }
    function listBands() { return bands.map(function (b) { return Object.assign({}, b); }); }

    // Spectrum: array of {freq, magDb}. Click freq -> nearest local peak
    // within +/-0.5 octave; suggested gain opposes deviation from median
    // (peak above median -> cut, dip -> boost), bounded +/-12 dB.
    // Q from peak width at half deviation, bounded. Returns band or null.
    function grab(spectrum, clickFreq) {
      if (!finite(clickFreq) || clickFreq <= 0 || clickFreq > sr) return null;
      var len;
      try {
        if (!Array.isArray(spectrum)) return null;
        len = spectrum.length;
      } catch (e) { return null; }
      if (!Number.isInteger(len) || len < 3 || len > MAX_SPECTRUM) return null;
      var pts = [];
      try {
        for (var i = 0; i < len; i++) {
          var p = spectrum[i];
          var frF = ownField(p, "freq"), mgF = ownField(p, "magDb");
          if (!frF.ok || !mgF.ok) return null;
          if (finite(frF.value) && frF.value > 0 && finite(mgF.value))
            pts.push({ freq: frF.value, magDb: mgF.value });
        }
      } catch (e) { return null; }
      pts.sort(function (a, b) { return a.freq - b.freq; });
      if (pts.length < 3) return null;
      var mags = pts.map(function (p) { return p.magDb; }).sort(function (a, b) { return a - b; });
      var median = mags[Math.floor(mags.length / 2)];
      var lo = clickFreq / Math.SQRT2, hi = clickFreq * Math.SQRT2, best = null;
      for (var i2 = 0; i2 < pts.length; i2++) {
        if (pts[i2].freq < lo || pts[i2].freq > hi) continue;
        var dev = Math.abs(pts[i2].magDb - median);
        if (!best || dev > best.dev) best = { p: pts[i2], dev: dev, i: i2 };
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
      if (!isChannel(input)) return null;
      var len;
      try { len = input.length; } catch (e) { return null; }
      if (!Number.isInteger(len) || len < 0 || len > MAX_SAMPLES) return null;
      var out = new Float64Array(len);
      try {
        for (var i = 0; i < len; i++) {
          var v = input[i];
          out[i] = finite(v) ? v : 0;
        }
      } catch (e) { return null; }
      bands.filter(function (b) { return b.enabled; }).forEach(function (band) {
        var c = coeffs(band), x1 = 0, x2 = 0, y1 = 0, y2 = 0;
        for (var i2 = 0; i2 < out.length; i2++) {
          var x = out[i2], y = c.b0 * x + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
          x2 = x1; x1 = x; y2 = y1; y1 = y; out[i2] = isFinite(y) ? y : 0;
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
    function hasSnapshot(name) {
      return SNAP_NAMES.indexOf(name) >= 0 && !!snapshots[name];
    }
    function serialize() {
      return JSON.stringify({ version: 1, sampleRate: sr, bands: bands, snapshots: snapshots });
    }
    // Capture a band list (real array, length once, <=MAX_BANDS after
    // the historical 24-band truncation for modest oversize; absurd
    // lengths rejected before any element read). null if any entry
    // invalid/hostile. Ids made unique within the list.
    function captureBandList(arr) {
      var len;
      try {
        if (!Array.isArray(arr)) return null;
        len = arr.length;
      } catch (e) { return null; }
      if (!Number.isInteger(len) || len < 0 || len > 4096) return null;
      var n = Math.min(len, MAX_BANDS), out = [];
      try {
        for (var i = 0; i < n; i++) {
          var s = captureBand(arr[i]);
          if (!s) return null;
          assignId(s, out);
          out.push(s);
        }
      } catch (e) { return null; }
      return out;
    }
    function deserialize(json) {
      // Fully atomic incl nextId: captureBandList/assignId advance
      // nextId while validating, so restore it on every failure.
      var savedNextId = nextId;
      function fail() { nextId = savedNextId; return false; }
      try {
        var o = typeof json === "string" ? JSON.parse(json) : json;
        var verF = ownField(o, "version"), bandsF = ownField(o, "bands");
        var snapsF = ownField(o, "snapshots");
        if (!verF.ok || !bandsF.ok || !snapsF.ok) return fail();
        if (verF.value !== 1) return fail();
        var clean = captureBandList(bandsF.value);
        if (!clean) return fail();
        var newSnaps = {};
        if (snapsF.value !== undefined && snapsF.value !== null) {
          if (!isPlainObject(snapsF.value)) return fail();
          for (var i = 0; i < SNAP_NAMES.length; i++) {
            var n = SNAP_NAMES[i], sf = ownField(snapsF.value, n);
            if (!sf.ok) return fail();
            if (sf.value === undefined) continue;
            var list = captureBandList(sf.value);
            if (!list) return fail();
            newSnaps[n] = list;
          }
        }
        // Atomic commit only after every field validated.
        bands = clean; snapshots = newSnaps;
        return true;
      } catch (e) { return fail(); }
    }
    return { addBand: addBand, removeBand: removeBand, setBand: setBand, listBands: listBands,
      grab: grab, responseDb: responseDb, process: process, storeSnapshot: storeSnapshot,
      recallSnapshot: recallSnapshot, hasSnapshot: hasSnapshot, serialize: serialize,
      deserialize: deserialize, sampleRate: sr };
  }

  // Log-frequency axis mapping for spectrum display/click (20 Hz..20 kHz).
  function axisRange(fMin, fMax) {
    var lo = finite(fMin) && fMin > 0 ? clamp(fMin, 1, 1000000) : 20;
    var hi = finite(fMax) && fMax > lo ? clamp(fMax, lo, 10000000) : 20000;
    if (!(hi > lo)) hi = Math.min(10000000, lo * 1000);
    return [lo, hi];
  }
  function xToFreq(x, fMin, fMax) {
    if (!finite(x)) return NaN;
    var r = axisRange(fMin, fMax);
    return clamp(r[0] * Math.pow(r[1] / r[0], clamp(x, 0, 1)), r[0], r[1]);
  }
  function freqToX(freq, fMin, fMax) {
    if (!finite(freq) || freq <= 0) return NaN;
    var r = axisRange(fMin, fMax);
    return clamp(Math.log(freq / r[0]) / Math.log(r[1] / r[0]), 0, 1);
  }

  // Pure worker-dispatchable form: rebuild the EQ from serialized
  // bands (listBands() output) and process every channel. Bit-
  // identical to instance process() per channel (oracle-proven).
  // Hostile shape (non-array/over-cap channels, bad channel, hostile
  // band) -> null fail-closed; empty channel list -> [].
  function applyBands(channels, sampleRate, bands) {
    var count;
    try {
      if (!Array.isArray(channels)) return null;
      count = channels.length;
    } catch (e) { return null; }
    if (!Number.isInteger(count) || count > MAX_CHANNELS) return null;
    var bandLen;
    try {
      if (!Array.isArray(bands)) return null;
      bandLen = bands.length;
    } catch (e) { return null; }
    if (!Number.isInteger(bandLen) || bandLen > 4096) return null;
    var eq = createEq({ sampleRate: sampleRate });
    try {
      var n = Math.min(bandLen, MAX_BANDS);
      for (var i = 0; i < n; i++) {
        if (!eq.addBand(bands[i])) return null;
      }
      var out = [], total = 0;
      for (var c = 0; c < count; c++) {
        var processed = eq.process(channels[c]);
        if (!processed) return null;
        total += processed.length;
        if (total > MAX_TOTAL) return null;
        out.push(processed);
      }
      return out;
    } catch (e) { return null; }
  }

  var api = { createEq: createEq, applyBands: applyBands, xToFreq: xToFreq, freqToX: freqToX,
    MAX_BANDS: MAX_BANDS, SNAP_NAMES: SNAP_NAMES, VERSION: VERSION,
    MAX_SAMPLES: MAX_SAMPLES, MAX_SPECTRUM: MAX_SPECTRUM, MAX_CHANNELS: MAX_CHANNELS };
  Object.freeze(api);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWGrabEq = api;
})(typeof self !== "undefined" ? self : this);
