// FlowDAW translation audition — house approximations of playback systems
// using our own RBJ biquad chains. Not measured device responses, not copied
// from any prior-art product. Purpose: catch translation failures (sub that
// vanishes on laptop, harshness on earbuds, mono cancellation), not to
// certify how a specific device sounds.
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWTranslation = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var VERSION = "1.0.0";
  function fin(x, d) { return (typeof x === "number" && isFinite(x)) ? x : d; }
  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
  function rbj(type, sr, f, q, gainDb) {
    sr = clamp(fin(sr, 48000), 8000, 192000);
    f = clamp(fin(f, 1000), 10, sr * 0.49); q = clamp(fin(q, 0.7071), 0.1, 18);
    var A = Math.pow(10, clamp(fin(gainDb, 0), -48, 48) / 40), w = 2 * Math.PI * f / sr;
    var cw = Math.cos(w), sw = Math.sin(w), al = sw / (2 * q), b0, b1, b2, a0, a1, a2, s;
    if (type === "highpass") { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    else if (type === "lowpass") { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    else if (type === "peaking") { b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; }
    else if (type === "highshelf") { s = 2 * Math.sqrt(A) * al;
      b0 = A * ((A + 1) + (A - 1) * cw + s); b1 = -2 * A * ((A - 1) + (A + 1) * cw);
      b2 = A * ((A + 1) + (A - 1) * cw - s); a0 = (A + 1) - (A - 1) * cw + s;
      a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - s; }
    else if (type === "lowshelf") { s = 2 * Math.sqrt(A) * al;
      b0 = A * ((A + 1) - (A - 1) * cw + s); b1 = 2 * A * ((A - 1) - (A + 1) * cw);
      b2 = A * ((A + 1) - (A - 1) * cw - s); a0 = (A + 1) + (A - 1) * cw + s;
      a1 = -2 * ((A - 1) + (A + 1) * cw); a2 = (A + 1) + (A - 1) * cw - s; }
    else throw new RangeError("unknown biquad type " + String(type));
    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }
  // Chain definitions: [type, freq, Q, gainDb]. House approximations.
  var SYSTEMS = {
    bypass:  { label: "Bypass (reference)", mono: false, gainDb: 0, chain: [] },
    airpods: { label: "Earbuds / AirPods-class", mono: false, gainDb: 0, chain: [
      ["highpass", 60, 0.7071, 0], ["peaking", 250, 1.0, -2],
      ["peaking", 3000, 1.2, 3], ["highshelf", 9000, 0.7071, 2] ] },
    laptop:  { label: "Laptop speakers", mono: false, gainDb: 0, chain: [
      ["highpass", 280, 0.9, 0], ["peaking", 1200, 1.0, 3],
      ["peaking", 4000, 1.4, 2], ["lowpass", 12000, 0.7071, 0] ] },
    car:     { label: "Car audio", mono: false, gainDb: 0, chain: [
      ["lowshelf", 90, 0.7071, 5], ["peaking", 500, 1.0, -3],
      ["peaking", 8000, 1.2, 2] ] },
    club:    { label: "Club PA", mono: true, gainDb: 0, chain: [
      ["lowshelf", 60, 0.7071, 7], ["peaking", 250, 1.0, -2],
      ["highshelf", 10000, 0.7071, 2] ] },
    mono:    { label: "Mono sum", mono: true, gainDb: -3.01, chain: [] },
    phone:   { label: "Phone speaker", mono: true, gainDb: 0, chain: [
      ["highpass", 500, 0.9, 0], ["peaking", 2000, 1.0, 4],
      ["lowpass", 9000, 0.7071, 0] ] }
  };
  Object.keys(SYSTEMS).forEach(function (k) {
    SYSTEMS[k].chain.forEach(function (stage) { Object.freeze(stage); });
    Object.freeze(SYSTEMS[k].chain); Object.freeze(SYSTEMS[k]);
  });
  Object.freeze(SYSTEMS);
  function defOf(system) {
    if (!Object.prototype.hasOwnProperty.call(SYSTEMS, system))
      throw new RangeError("unknown system " + String(system));
    return SYSTEMS[system];
  }
  function coeffs(system, sr) {
    var def = defOf(system);
    return def.chain.map(function (s) { return rbj(s[0], sr, s[1], s[2], s[3]); });
  }
  function run(c, x) {
    var y = new Float64Array(x.length), x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (var i = 0; i < x.length; i++) {
      var v = c.b0 * x[i] + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
      if (!isFinite(v)) v = 0;
      y[i] = v; x2 = x1; x1 = x[i]; y2 = y1; y1 = v;
    }
    return y;
  }
  function sanitize(ch) {
    if (!Array.isArray(ch) && !ArrayBuffer.isView(ch)) return new Float64Array(0);
    var out = new Float64Array(ch.length || 0);
    for (var i = 0; i < out.length; i++) {
      var v = ch[i];
      out[i] = (typeof v === "number" && isFinite(v)) ? clamp(v, -16, 16) : 0;
    }
    return out;
  }
  function process(system, Lin, Rin, sr) {
    var def = defOf(system);
    sr = clamp(fin(sr, 48000), 8000, 192000);
    var L = sanitize(Lin), R = sanitize(Rin), n = Math.min(L.length, R.length);
    L = L.slice(0, n); R = R.slice(0, n);
    if (def.mono) {
      var m = new Float64Array(n);
      for (var i = 0; i < n; i++) m[i] = 0.5 * (L[i] + R[i]);
      L = m; R = m.slice();
    }
    var cs = coeffs(system, sr);
    cs.forEach(function (c) { L = run(c, L); R = run(c, R); });
    var g = Math.pow(10, def.gainDb / 20);
    if (g !== 1) for (var j = 0; j < n; j++) { L[j] *= g; R[j] *= g; }
    return { left: L, right: R, system: system, label: def.label };
  }
  // Magnitude response of the chain at freq, dB (mono/gain included).
  function responseDbAt(system, sr, freq) {
    var def = defOf(system);
    sr = clamp(fin(sr, 48000), 8000, 192000);
    freq = clamp(fin(freq, 1000), 10, sr * 0.49);
    var w = 2 * Math.PI * freq / sr, db = def.gainDb;
    coeffs(system, sr).forEach(function (c) {
      var nr = c.b0 + c.b1 * Math.cos(w) + c.b2 * Math.cos(2 * w);
      var ni = -(c.b1 * Math.sin(w) + c.b2 * Math.sin(2 * w));
      var dr = 1 + c.a1 * Math.cos(w) + c.a2 * Math.cos(2 * w);
      var di = -(c.a1 * Math.sin(w) + c.a2 * Math.sin(2 * w));
      var mag = Math.sqrt((nr * nr + ni * ni) / Math.max(1e-18, dr * dr + di * di));
      db += 20 * Math.log10(Math.max(1e-9, mag));
    });
    return db;
  }
  return { VERSION: VERSION, SYSTEMS: SYSTEMS, process: process,
    responseDbAt: responseDbAt, rbj: rbj };
});
