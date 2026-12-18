// FlowDAW Density — circuit-style saturation, product-native clean-room.
// Voicings console/tube/tape are own curves (tanh family, bias, HF loss),
// no third-party code/presets. Offline: wet is peak-matched to the input
// peak (declared makeup in stats) so RMS density gain is measured at
// bounded peak — that is the claim, nothing about perceived loudness
// beyond measured RMS/peak (caller may re-measure LUFS).
// amount 0 = exact dry. Silence = exact zero. Latency 0.
// Hardened 2026-12-18 (v1.1.0): hostile inputs fail closed or default,
// never throw / coerce / inherit a voicing curve. Channels must be real
// Arrays/TypedArrays (DataView/string/array-like rejected), lengths
// captured once and capped; opts fields captured once, throwing getters
// fall back to defaults. Normal-path math unchanged.
(function (root) {
  "use strict";
  var VERSION = "1.1.0";
  var MAX_CHANNELS = 8, MAX_SAMPLES = 33554432, MAX_TOTAL = 67108864;
  var VOICINGS = {
    console: { drive: 3.2, bias: 0, hfLoss: 0 },
    tube: { drive: 2.6, bias: 0.22, hfLoss: 0.08 },
    tape: { drive: 2.2, bias: 0.05, hfLoss: 0.35 }
  };
  Object.keys(VOICINGS).forEach(function (k) { Object.freeze(VOICINGS[k]); });
  Object.freeze(VOICINGS);
  function fin(v, d) { return typeof v === "number" && isFinite(v) ? v : d; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function isChannel(x) {
    return Array.isArray(x) ||
      (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(x) &&
       !(typeof DataView !== "undefined" && x instanceof DataView));
  }
  // Returns cleaned Float64Array, or null on any hostile shape.
  function clean(x) {
    try {
      if (!isChannel(x)) return null;
      var len = x.length;                       // captured exactly once
      if (!Number.isInteger(len) || len < 1 || len > MAX_SAMPLES) return null;
      var o = new Float64Array(len);
      for (var i = 0; i < len; i++) {
        var v = x[i];                           // read exactly once
        o[i] = typeof v === "number" && isFinite(v) ? clamp(v, -2, 2) : 0;
      }
      return o;
    } catch (e) { return null; }
  }
  function readChannels(channels) {
    try {
      if (!Array.isArray(channels)) return null;
      var count = channels.length;              // captured exactly once
      if (!Number.isInteger(count) || count < 1 || count > MAX_CHANNELS) return null;
      var out = [], total = 0;
      for (var i = 0; i < count; i++) {
        var c = clean(channels[i]);
        if (!c) return null;
        total += c.length;
        if (total > MAX_TOTAL) return null;
        out.push(c);
      }
      return out;
    } catch (e) { return null; }
  }
  function statsOf(chans) {
    var peak = 0, sum = 0, n = 0;
    chans.forEach(function (c) {
      for (var i = 0; i < c.length; i++) { peak = Math.max(peak, Math.abs(c[i])); sum += c[i] * c[i]; n++; }
    });
    return { peak: peak, rmsDb: n ? 10 * Math.log10(sum / n + 1e-15) : -150 };
  }
  function process(channels, sampleRate, opts) {
    var o = opts && (typeof opts === "object" || typeof opts === "function") ? opts : {};
    var amountRaw, voicingRaw;
    try { amountRaw = o.amount; } catch (e) { amountRaw = undefined; }
    try { voicingRaw = o.voicing; } catch (e) { voicingRaw = undefined; }
    var sr = clamp(fin(sampleRate, 48000), 8000, 192000);
    var amount = clamp(fin(amountRaw, 50), 0, 100);
    var name = typeof voicingRaw === "string" ? voicingRaw : "console";
    var dry = readChannels(channels);
    if (!dry) {
      return { applied: false, channels: [], latencySamples: 0,
        stats: { rmsGainDb: 0, peakDeltaDb: 0, makeupDb: 0, amount: amount, voicing: name } };
    }
    if (!Object.prototype.hasOwnProperty.call(VOICINGS, name)) {
      return { applied: false, channels: dry, latencySamples: 0,
        stats: { rmsGainDb: 0, peakDeltaDb: 0, makeupDb: 0, amount: amount, voicing: name } };
    }
    var inStats = statsOf(dry);
    if (amount === 0 || inStats.peak === 0) {
      return { applied: amount > 0, channels: dry, latencySamples: 0,
        stats: { rmsGainDb: 0, peakDeltaDb: 0, makeupDb: 0, amount: amount, voicing: name,
          peakIn: inStats.peak, peakOut: inStats.peak } };
    }
    var v = VOICINGS[name], a = amount / 100;
    var k = 1 + a * v.drive;                       // waveshaper drive
    var bias = v.bias * a;
    var norm = Math.tanh(k * Math.max(inStats.peak, 0.05) + bias);
    var wet = dry.map(function (x) {
      var y = new Float64Array(x.length), lp = 0, dcX = 0, dcY = 0;
      var R = 1 - 2 * Math.PI * 10 / sr;           // DC blocker (bias voicings)
      for (var i = 0; i < x.length; i++) {
        var s = Math.tanh(k * x[i] + bias) - Math.tanh(bias);
        s /= Math.max(norm, 1e-9);
        if (v.hfLoss > 0) { lp += (1 - v.hfLoss * a) * (s - lp); s = s * (1 - v.hfLoss * a * 0.5) + lp * v.hfLoss * a * 0.5; }
        var d = s - dcX + R * dcY; dcX = s; dcY = d;
        y[i] = (1 - a) * x[i] + a * d;             // parallel density blend
      }
      return y;
    });
    // Declared peak-match makeup: output peak = min(input peak, 0.99).
    var wetStats = statsOf(wet);
    var targetPeak = Math.min(inStats.peak, 0.99);
    var makeup = wetStats.peak > 1e-12 ? targetPeak / wetStats.peak : 1;
    // Never boost makeup beyond +6 dB (quiet input stays quiet-ish, honest).
    makeup = clamp(makeup, 0.25, 2);
    wet.forEach(function (c) { for (var i = 0; i < c.length; i++) c[i] = clamp(c[i] * makeup, -1, 1); });
    var outStats = statsOf(wet);
    return { applied: true, channels: wet, latencySamples: 0,
      stats: { amount: amount, voicing: name, drive: k,
        rmsGainDb: outStats.rmsDb - inStats.rmsDb,
        peakDeltaDb: 20 * Math.log10(Math.max(outStats.peak, 1e-12) / Math.max(inStats.peak, 1e-12)),
        makeupDb: 20 * Math.log10(makeup), peakIn: inStats.peak, peakOut: outStats.peak,
        rmsDbIn: inStats.rmsDb, rmsDbOut: outStats.rmsDb } };
  }
  var api = { process: process, VOICINGS: Object.freeze(Object.keys(VOICINGS)),
    VERSION: VERSION, MAX_CHANNELS: MAX_CHANNELS, MAX_SAMPLES: MAX_SAMPLES };
  Object.freeze(api);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWDensity = api;
})(typeof self !== "undefined" ? self : this);
