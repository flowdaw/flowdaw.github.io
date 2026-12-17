/* FlowDAW true-peak limiter — Stage 7 output stage replacement for the
 * hard ceiling (+/-1.0 sample clip). Clean-room, pure DSP, no DOM.
 * Browser global FlowDAWTruePeak + Node module.exports. Offline render
 * (sample-aligned output); not an AudioWorklet/realtime processor.
 *
 * Detector: 4x polyphase oversampling, windowed-sinc FIR phases
 * 1/4, 1/2, 3/4 (phase 0 = the sample itself), 48 taps each side,
 * Kaiser window (beta 5), each phase normalised to unity DC gain.
 * Same method family as flowdaw-validation.js truePeakDb (4x
 * windowed sinc); differences, deliberate and measured: longer
 * kernel with a narrower-mainlobe window (validation's Blackman
 * 16 taps/side under-reads white-noise true peak by 0.79 dB vs a
 * 16x/96-tap reference, Blackman 24/side by 0.62 dB; Kaiser beta 5
 * at 48/side under-reads by 0.10 dB — see FLOWDAW-TRUEPEAK.md),
 * parabolic refinement of oversampled local extrema
 * (recovers most of the between-phase peak a 4x grid misses), and
 * zero-padded edges instead of skipped edges (a peak in the first or
 * last samples of a file is still a peak; signal outside the file is
 * assumed silent). It is an estimate, not a certified BS.1770 Annex 2
 * meter; the oracle checks it against an independent 8x meter.
 *
 * Limiter: per-sample required gain from the stereo-linked (all
 * channels share one gain) oversampled peak envelope, one-pole
 * attack/release smoothing, gain applied with lookahead: the gain
 * envelope at sample i is the smoothed gain at i+lookaheadSamples,
 * so attack is already settled when the peak arrives. No hard
 * clipping anywhere; the only nonlinearity is the smooth gain.
 * When limiting actually engages, the internal target sits
 * safetyMarginDb (default 0.2 dB) under the ceiling, and a
 * verify-and-correct pass re-measures the rendered output with the
 * detector and, if it still reads over the ceiling, deepens the
 * gain reduction proportionally in dB (gain^(1+alpha), so unity-
 * gain regions and release recovery are untouched; max 4
 * iterations). The required-gain envelope uses a peak-hold
 * (sliding maximum of the detector envelope, radius = max
 * (lookahead, 1 ms)) so gain does not ripple within a waveform
 * cycle. A signal whose
 * measured true peak is already at/below the ceiling is returned
 * bit-identical with gain exactly 1 (clean samples; hostile samples
 * are sanitised, see below).
 *
 * Declared latency: latencySamples = lookaheadSamples + holdSamples
 * + 48 (detector FIR half-length) — what a realtime version would
 * need for PDC (240 samples = 5 ms at defaults, 48 kHz).
 * Offline output here is sample-aligned (no shift).
 *
 * Hostile input fails closed: NaN/Inf samples become 0 and are
 * counted (stats.nonFiniteCount); finite samples beyond +/-16 are
 * clamped to +/-16 and counted (stats.clampedCount) before limiting.
 * Structural problems (no channels, empty/mismatched channels, bad
 * sample rate) throw. ceilingDb is clamped to [-24, 0] — a ceiling
 * above 0 dBTP is not honoured. Deterministic: no Date/random.
 *
 * Cost: ~3 detector passes worst case (input envelope + output
 * verify + correction), 288 MAC/sample/channel/pass. Offline only;
 * a realtime version needs a streaming detector + delay line and is
 * NOT provided here. */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWTruePeak = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var VERSION = "1.0.0";
  var FLOOR_DB = -240;        // silence floor, matches validation truePeakDb
  var MAX_SAMPLE = 16;        // sanity clamp, matches validation
  var HALF = 48;              // detector FIR taps each side
  var DEFAULT_CEILING_DB = -1.0;
  var DEFAULT_LOOKAHEAD_MS = 2.0;
  var DEFAULT_RELEASE_MS = 100;
  var DEFAULT_MARGIN_DB = 0.2; // measured 4x-vs-8x meter disagreement ~0.1 dB

  function isFiniteNum(x) { return typeof x === "number" && isFinite(x); }
  function ampDb(a) {
    if (!isFiniteNum(a) || a <= 0) return FLOOR_DB;
    var d = 20 * Math.log10(a);
    return d < FLOOR_DB ? FLOOR_DB : d;
  }
  function clamp(v, lo, hi, dflt) {
    if (!isFiniteNum(v)) return dflt;
    return v < lo ? lo : v > hi ? hi : v;
  }

  // Polyphase kernels for phases 1/4, 1/2, 3/4. Kernel index t maps to
  // input sample offset k = t - HALF + 1 relative to base sample i;
  // interpolated point is i + frac, distance d = frac - k.
  function besselI0(x) {
    var sum = 1, term = 1, k;
    for (k = 1; k < 25; k++) { term *= (x / (2 * k)) * (x / (2 * k)); sum += term; }
    return sum;
  }
  var KAISER_BETA = 5, KAISER_I0 = besselI0(KAISER_BETA);
  var KERNELS = [0.25, 0.5, 0.75].map(function (frac) {
    var k = new Float64Array(2 * HALF), sum = 0, t, d, sinc, w, u;
    for (t = 0; t < 2 * HALF; t++) {
      d = frac - (t - HALF + 1);
      sinc = Math.abs(d) < 1e-12 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d);
      u = d / HALF;
      w = Math.abs(u) >= 1 ? 0
        : besselI0(KAISER_BETA * Math.sqrt(1 - u * u)) / KAISER_I0;
      k[t] = sinc * w; sum += k[t];
    }
    for (t = 0; t < 2 * HALF; t++) k[t] /= sum;
    return k;
  });

  function validateChannels(channels, sr) {
    if (!isFiniteNum(sr) || sr < 8000 || sr > 192000)
      throw new RangeError("truepeak: bad sample rate " + sr);
    if (!channels || typeof channels.length !== "number" || channels.length === 0)
      throw new TypeError("truepeak: no channels");
    var n = -1, c;
    for (c = 0; c < channels.length; c++) {
      var ch = channels[c];
      if (!ch || typeof ch.length !== "number" || ch.length === 0)
        throw new TypeError("truepeak: empty channel " + c);
      if (n < 0) n = ch.length;
      else if (ch.length !== n)
        throw new RangeError("truepeak: channel length mismatch");
    }
    return n;
  }

  // Sanitise into Float64 working copies; count hostile samples.
  function sanitise(channels, n, counts) {
    var out = [], c, i, v;
    for (c = 0; c < channels.length; c++) {
      var ch = channels[c], w = new Float64Array(n);
      for (i = 0; i < n; i++) {
        v = ch[i];
        if (!isFiniteNum(v)) { counts.nonFinite++; w[i] = 0; }
        else if (v > MAX_SAMPLE) { counts.clamped++; w[i] = MAX_SAMPLE; }
        else if (v < -MAX_SAMPLE) { counts.clamped++; w[i] = -MAX_SAMPLE; }
        else w[i] = v;
      }
      out.push(w);
    }
    return out;
  }

  // Oversampled peak envelope: env[i] = largest |interpolated value|
  // (with parabolic refinement) whose position rounds to base sample
  // i, maximised across channels. Also returns the overall peak.
  // Streaming per channel: only the last 3 oversampled values are kept.
  function peakEnvelope(chans, n) {
    var env = new Float64Array(n), peak = 0, c, i, p, t;
    for (c = 0; c < chans.length; c++) {
      var ch = chans[c];
      var y0 = 0, y1 = 0, pos1 = -1, have = 0; // last oversampled values
      for (i = 0; i < n; i++) {
        for (p = 0; p < 4; p++) {
          var y, pos = i + p / 4;
          if (p === 0) y = ch[i];
          else {
            var kern = KERNELS[p - 1], acc = 0;
            var base = i - HALF + 1;
            var t0 = base < 0 ? -base : 0;
            var t1 = base + 2 * HALF > n ? n - base : 2 * HALF;
            for (t = t0; t < t1; t++) acc += ch[base + t] * kern[t];
            y = acc;
          }
          var a = Math.abs(y);
          var idx = Math.round(pos);
          if (idx >= n) idx = n - 1;
          if (a > env[idx]) env[idx] = a;
          if (a > peak) peak = a;
          // Parabolic refinement of the previous oversampled point
          // once its right neighbour exists.
          if (have >= 2) {
            var a1 = Math.abs(y1);
            if (a1 >= Math.abs(y0) && a1 >= a) {
              var den = y0 - 2 * y1 + y;
              if (den * y1 < 0) {
                var delta = 0.5 * (y0 - y) / den;
                if (delta > 1) delta = 1; else if (delta < -1) delta = -1;
                var vertex = Math.abs(y1 - 0.25 * (y0 - y) * delta);
                var vidx = Math.round(pos1 + delta / 4);
                if (vidx < 0) vidx = 0; else if (vidx >= n) vidx = n - 1;
                if (vertex > env[vidx]) env[vidx] = vertex;
                if (vertex > peak) peak = vertex;
              }
            }
          }
          y0 = y1; y1 = y; pos1 = pos; have++;
        }
      }
    }
    return { env: env, peak: peak };
  }

  function measureTruePeakDb(channels, sr) {
    var n = validateChannels(channels, sr);
    var counts = { nonFinite: 0, clamped: 0 };
    var chans = sanitise(channels, n, counts);
    return ampDb(peakEnvelope(chans, n).peak);
  }

  function measureSamplePeakDb(channels) {
    if (!channels || typeof channels.length !== "number" || channels.length === 0)
      throw new TypeError("truepeak: no channels");
    var peak = 0, c, i, v;
    for (c = 0; c < channels.length; c++) {
      var ch = channels[c];
      if (!ch || typeof ch.length !== "number") throw new TypeError("truepeak: bad channel");
      for (i = 0; i < ch.length; i++) {
        v = ch[i];
        if (isFiniteNum(v)) {
          if (v > MAX_SAMPLE) v = MAX_SAMPLE; else if (v < -MAX_SAMPLE) v = -MAX_SAMPLE;
          var a = Math.abs(v); if (a > peak) peak = a;
        }
      }
    }
    return ampDb(peak);
  }

  function processTruePeakLimiter(channels, sr, opts) {
    opts = opts || {};
    var n = validateChannels(channels, sr);
    var ceilingDb = clamp(opts.ceilingDb, -24, 0, DEFAULT_CEILING_DB);
    var lookaheadMs = clamp(opts.lookaheadMs, 0, 50, DEFAULT_LOOKAHEAD_MS);
    var releaseMs = clamp(opts.releaseMs, 1, 1000, DEFAULT_RELEASE_MS);
    var marginDb = clamp(opts.safetyMarginDb, 0, 1, DEFAULT_MARGIN_DB);
    var lookahead = Math.round(lookaheadMs / 1000 * sr);
    var hold = Math.max(lookahead, Math.round(sr / 1000));
    var latencySamples = lookahead + hold + HALF;
    var ceilingLin = Math.pow(10, ceilingDb / 20);

    var counts = { nonFinite: 0, clamped: 0 };
    var work = sanitise(channels, n, counts);
    var det = peakEnvelope(work, n);
    var inputTpDb = ampDb(det.peak);

    var samplePeakIn = 0, c, i;
    for (c = 0; c < work.length; c++)
      for (i = 0; i < n; i++) {
        var av = Math.abs(work[c][i]); if (av > samplePeakIn) samplePeakIn = av;
      }

    var gain = new Float64Array(n);
    var stats = {
      ceilingDb: ceilingDb,
      lookaheadMs: lookaheadMs,
      releaseMs: releaseMs,
      safetyMarginDb: marginDb,
      lookaheadSamples: lookahead,
      holdSamples: hold,
      latencySamples: latencySamples,
      inputTruePeakDb: inputTpDb,
      outputTruePeakDb: inputTpDb,
      inputSamplePeakDb: ampDb(samplePeakIn),
      outputSamplePeakDb: ampDb(samplePeakIn),
      maxGainReductionDb: 0,
      meanGainReductionDb: 0,
      nonFiniteCount: counts.nonFinite,
      clampedCount: counts.clamped,
      corrections: 0,
      correctionDb: 0,
      limiting: false
    };

    function renderOut(g) {
      // Preserve Float32Array in/out so below-ceiling copies are
      // bit-identical; other inputs render Float64Array.
      return channels.map(function (src, chIdx) {
        var w = work[chIdx], out, j;
        if (src instanceof Float32Array) {
          out = new Float32Array(n);
          for (j = 0; j < n; j++) out[j] = g[j] === 1 ? src[j] === src[j] && Math.abs(src[j]) <= MAX_SAMPLE ? src[j] : w[j] : w[j] * g[j];
        } else {
          out = new Float64Array(n);
          for (j = 0; j < n; j++) out[j] = g[j] === 1 ? w[j] : w[j] * g[j];
        }
        return out;
      });
    }

    if (det.peak <= ceilingLin) {
      // Below ceiling: exact identity, gain exactly 1.
      for (i = 0; i < n; i++) gain[i] = 1;
      return { channels: renderOut(gain), gain: gain,
               latencySamples: latencySamples, stats: stats };
    }

    stats.limiting = true;
    var targetLin = ceilingLin * Math.pow(10, -marginDb / 20);

    // Peak-hold: sliding maximum of the detector envelope over
    // [i-hold, i+hold] (deque, O(n)) so required gain does not
    // ripple within a waveform cycle.
    var envHold = new Float64Array(n);
    var deque = [], head = 0, enter;
    for (i = 0; i < n; i++) {
      enter = i + hold;
      if (enter < n) {
        while (deque.length > head && det.env[deque[deque.length - 1]] <= det.env[enter])
          deque.pop();
        deque.push(enter);
      }
      if (i === 0) { // prime window [0, hold]
        deque.length = 0; head = 0;
        for (enter = 0; enter <= Math.min(hold, n - 1); enter++) {
          while (deque.length > head && det.env[deque[deque.length - 1]] <= det.env[enter])
            deque.pop();
          deque.push(enter);
        }
      }
      while (deque[head] < i - hold) head++;
      envHold[i] = det.env[deque[head]];
    }

    // Required gain per sample from the linked peak envelope.
    var gReq = new Float64Array(n + lookahead);
    for (i = 0; i < n; i++)
      gReq[i] = envHold[i] > targetLin ? targetLin / envHold[i] : 1;
    for (i = n; i < n + lookahead; i++) gReq[i] = gReq[n - 1]; // hold

    // One-pole attack/release smoothing. Attack tau = lookahead/5 so
    // the gain is >99% settled by the time the peak sample arrives;
    // minimum tau 1 sample when lookahead is 0.
    var attackTau = Math.max(1, lookahead / 5);
    var attackCoeff = 1 - Math.exp(-1 / attackTau);
    var releaseCoeff = 1 - Math.exp(-1 / Math.max(1, releaseMs / 1000 * sr));
    var gSmooth = new Float64Array(n + lookahead);
    var g = 1;
    for (i = 0; i < n + lookahead; i++) {
      var coeff = gReq[i] < g ? attackCoeff : releaseCoeff;
      g += (gReq[i] - g) * coeff;
      if (g > 1) g = 1; else if (g < 0) g = 0;
      gSmooth[i] = g;
    }
    // Lookahead: sample i gets the smoothed gain from i+lookahead.
    for (i = 0; i < n; i++) gain[i] = gSmooth[i + lookahead];

    // Verify-and-correct: re-measure rendered output with the same
    // detector; if gain modulation created peaks the envelope model
    // missed, deepen GR proportionally in dB (gain^(1+alpha)) so
    // unity-gain regions and release recovery stay untouched.
    var outChans = renderOut(gain);
    var outPeak = peakEnvelope(
      outChans.map(function (ch) { return Float64Array.from(ch); }), n).peak;
    var iter = 0;
    while (outPeak > ceilingLin && iter < 4) {
      var neededDb = ampDb(outPeak) - (ceilingDb - marginDb);
      var maxGrDb = 0;
      for (i = 0; i < n; i++)
        if (gain[i] > 0 && gain[i] < 1)
          maxGrDb = Math.max(maxGrDb, -20 * Math.log10(gain[i]));
      var alpha = maxGrDb > 0.01 ? neededDb / maxGrDb : 1;
      if (alpha > 2) alpha = 2;
      for (i = 0; i < n; i++) if (gain[i] < 1) gain[i] = Math.pow(gain[i], 1 + alpha);
      stats.corrections++;
      stats.correctionDb += neededDb;
      outChans = renderOut(gain);
      outPeak = peakEnvelope(
        outChans.map(function (ch) { return Float64Array.from(ch); }), n).peak;
      iter++;
    }

    var samplePeakOut = 0, grSum = 0, grMax = 0;
    for (c = 0; c < outChans.length; c++)
      for (i = 0; i < n; i++) {
        var ao = Math.abs(outChans[c][i]); if (ao > samplePeakOut) samplePeakOut = ao;
      }
    for (i = 0; i < n; i++) {
      var gr = gain[i] > 0 ? -20 * Math.log10(gain[i]) : 0;
      if (gr > grMax) grMax = gr;
      grSum += gr;
    }
    stats.outputTruePeakDb = ampDb(outPeak);
    stats.outputSamplePeakDb = ampDb(samplePeakOut);
    stats.maxGainReductionDb = grMax;
    stats.meanGainReductionDb = grSum / n;

    return { channels: outChans, gain: gain,
             latencySamples: latencySamples, stats: stats };
  }

  return {
    VERSION: VERSION,
    FLOOR_DB: FLOOR_DB,
    DETECTOR_HALF_TAPS: HALF,
    OVERSAMPLING: 4,
    DEFAULTS: {
      ceilingDb: DEFAULT_CEILING_DB,
      lookaheadMs: DEFAULT_LOOKAHEAD_MS,
      releaseMs: DEFAULT_RELEASE_MS,
      safetyMarginDb: DEFAULT_MARGIN_DB
    },
    measureTruePeakDb: measureTruePeakDb,
    measureSamplePeakDb: measureSamplePeakDb,
    processTruePeakLimiter: processTruePeakLimiter
  };
});
