/* FlowDAW Vocal Assistant: one-click sung/rapped/spoken chain,
 * fully editable. Clean-room feature facts only: rumble high-pass,
 * presence peaking EQ, feed-forward soft-knee compression with
 * linked stereo envelope, makeup gain, soft ceiling. Product-native
 * names; no third-party code, presets or branding. Offline render,
 * declared latency 0 samples (minimum-phase biquads + envelope).
 * Limits: no pitch correction, no de-esser band, no noise gate;
 * ceiling is a tanh soft clip, not a true-peak limiter. */
(function (root) {
  'use strict';
  var PRESETS = {
    sung:   { hpHz: 75, presenceHz: 3500, presenceDb: 3, thresholdDb: -18, ratio: 3,   attackMs: 8,  releaseMs: 140, makeupDb: 3, ceilingDb: -1 },
    rapped: { hpHz: 85, presenceHz: 4500, presenceDb: 4, thresholdDb: -16, ratio: 4,   attackMs: 2,  releaseMs: 90,  makeupDb: 4, ceilingDb: -1 },
    spoken: { hpHz: 65, presenceHz: 3000, presenceDb: 2, thresholdDb: -22, ratio: 3.5, attackMs: 6, releaseMs: 180, makeupDb: 4, ceilingDb: -1 }
  };
  function fin(v, d) { return Number.isFinite(v) ? v : d; }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function buildChain(style, overrides) {
    if (!Object.prototype.hasOwnProperty.call(PRESETS, style)) throw new Error('vocal: unknown style ' + style);
    var p = PRESETS[style], o = overrides || {};
    var c = {
      style: style,
      hpHz: clamp(fin(o.hpHz, p.hpHz), 30, 300),
      presenceHz: clamp(fin(o.presenceHz, p.presenceHz), 1000, 9000),
      presenceDb: clamp(fin(o.presenceDb, p.presenceDb), -12, 12),
      thresholdDb: clamp(fin(o.thresholdDb, p.thresholdDb), -48, 0),
      ratio: clamp(fin(o.ratio, p.ratio), 1, 20),
      attackMs: clamp(fin(o.attackMs, p.attackMs), 0.1, 200),
      releaseMs: clamp(fin(o.releaseMs, p.releaseMs), 10, 1000),
      makeupDb: clamp(fin(o.makeupDb, p.makeupDb), -12, 24),
      ceilingDb: clamp(fin(o.ceilingDb, p.ceilingDb), -12, 0),
      amount: clamp(fin(o.amount, 1), 0, 1)
    };
    c.steps = ['rumble high-pass ' + c.hpHz + ' Hz',
      'presence +' + c.presenceDb + ' dB @ ' + c.presenceHz + ' Hz',
      'compressor ' + c.thresholdDb + ' dB ' + c.ratio + ':1',
      'makeup +' + c.makeupDb + ' dB',
      'soft ceiling ' + c.ceilingDb + ' dB'];
    return c;
  }
  function biquad(kind, fc, q, gainDb, sr) {
    var w = 2 * Math.PI * clamp(fc, 10, sr * 0.49) / sr, cw = Math.cos(w), al = Math.sin(w) / (2 * q);
    var b0, b1, b2, a0 = 1 + al, a1 = -2 * cw, a2 = 1 - al;
    if (kind === 'highpass') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2; }
    else { var A = Math.pow(10, gainDb / 40); b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a2 = 1 - al / A; }
    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0, x1: 0, x2: 0, y1: 0, y2: 0 };
  }
  function run(f, x) {
    var y = f.b0 * x + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2;
    f.x2 = f.x1; f.x1 = x; f.y2 = f.y1; f.y1 = y;
    return Number.isFinite(y) ? y : 0;
  }
  function apply(channels, sr, style, overrides) {
    if (!channels || !channels.length || !channels[0] || !channels[0].length) throw new Error('vocal: empty input');
    if (!Number.isFinite(sr) || sr <= 0) throw new Error('vocal: bad sample rate');
    var chain = buildChain(style, overrides);
    var n = channels[0].length, nCh = Math.min(2, channels.length);
    var dry = [], i, c;
    for (c = 0; c < nCh; c++) { dry.push(new Float64Array(n));
      for (i = 0; i < n; i++) { var v = channels[c][i]; dry[c][i] = Number.isFinite(v) ? clamp(v, -8, 8) : 0; } }
    if (chain.amount === 0) return { channels: dry, chain: chain, latencySamples: 0,
      stats: { peakIn: 0, peakOut: 0, rmsIn: 0, rmsOut: 0, grMaxDb: 0 } };
    var wet = dry.map(function (ch) {
      var hp = biquad('highpass', chain.hpHz, 0.7071, 0, sr);
      var hp2 = biquad('highpass', chain.hpHz, 0.7071, 0, sr); // 24 dB/oct rumble cut
      var pk = biquad('peaking', chain.presenceHz, 0.9, chain.presenceDb, sr);
      var out = new Float64Array(n);
      for (var j = 0; j < n; j++) out[j] = run(pk, run(hp2, run(hp, ch[j])));
      return out;
    });
    // Linked feed-forward soft-knee (6 dB) compressor.
    var aAtt = Math.exp(-1 / (chain.attackMs / 1000 * sr));
    var aRel = Math.exp(-1 / (chain.releaseMs / 1000 * sr));
    var envMs = 0, envDb = -90, grMaxDb = 0, gains = new Float64Array(n);
    var aShort = Math.exp(-1 / (0.003 * sr));
    for (i = 0; i < n; i++) {
      // RMS detector: 3 ms mean-square, then attack/release smoothing
      // in the dB domain (release = dB-gap time constant; smoothing
      // mean-square directly recovers ~3x slower and pumps phrases).
      var det = 0; for (c = 0; c < nCh; c++) det = Math.max(det, wet[c][i] * wet[c][i]);
      envMs = aShort * envMs + (1 - aShort) * det;
      var targetDb = 10 * Math.log10(Math.max(envMs, 1e-18));
      var a = targetDb > envDb ? aAtt : aRel;
      envDb += (1 - a) * (targetDb - envDb);
      var over = envDb - chain.thresholdDb, knee = 6, grDb = 0;
      if (over > knee / 2) grDb = over * (1 - 1 / chain.ratio);
      else if (over > -knee / 2) grDb = (1 - 1 / chain.ratio) * Math.pow(over + knee / 2, 2) / (2 * knee);
      grMaxDb = Math.max(grMaxDb, grDb);
      gains[i] = Math.pow(10, -grDb / 20);
    }
    var makeup = Math.pow(10, chain.makeupDb / 20);
    var ceil = Math.pow(10, chain.ceilingDb / 20);
    var peakIn = 0, peakOut = 0, sumIn = 0, sumOut = 0;
    var outCh = wet.map(function (ch, ci) {
      var out = new Float64Array(n);
      for (var j = 0; j < n; j++) {
        var v = ch[j] * gains[j] * makeup, knee = 0.7 * ceil, av = Math.abs(v);
        var y = av <= knee ? v : Math.sign(v) * (knee + (ceil - knee) * Math.tanh((av - knee) / (ceil - knee)));
        out[j] = (1 - chain.amount) * dry[ci][j] + chain.amount * y;
        if (!Number.isFinite(out[j])) out[j] = 0;
      }
      return out;
    });
    for (c = 0; c < nCh; c++) for (i = 0; i < n; i++) {
      peakIn = Math.max(peakIn, Math.abs(dry[c][i])); peakOut = Math.max(peakOut, Math.abs(outCh[c][i]));
      sumIn += dry[c][i] * dry[c][i]; sumOut += outCh[c][i] * outCh[c][i];
    }
    var denom = Math.max(1, n * nCh);
    return { channels: outCh, chain: chain, latencySamples: 0,
      stats: { peakIn: peakIn, peakOut: peakOut, rmsIn: Math.sqrt(sumIn / denom),
        rmsOut: Math.sqrt(sumOut / denom), grMaxDb: grMaxDb } };
  }
  root.FlowDAWVocal = { PRESETS: PRESETS, buildChain: buildChain, apply: apply };
})(typeof self !== 'undefined' ? self : this);
