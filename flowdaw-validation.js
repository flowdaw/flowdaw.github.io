// FlowDAW validation harness + SafeBoot — standalone, browser + Node,
// zero DOM dependency in the measurement core.
//
// What this is, honestly: the automatable part of a mastering/DAW
// validation harness. Integrated loudness (BS.1770 K-weighting + absolute
// and relative gating; coefficients derived per sample rate from the
// analogue prototypes, anchor: 997 Hz 0 dBFS sine one channel =
// -3.01 LKFS), true peak (4x windowed-sinc oversampling estimate, not a
// certified BS.1770 Annex 2 meter), crest factor, 24 critical-band
// (Bark) energies via FFT, stereo correlation, residual null test
// (sample residual, NOT PEAQ/ViSQOL perceptual grading), multi-system
// playback simulation with our own RBJ biquad chains (phone/laptop/car/
// club/mono/low-volume/bypass — house approximations, not copied from
// any prior-art product), and a PASS/WARN/FAIL report whose thresholds
// are house defaults to calibrate against reference masters.
// What it cannot do: genre intent, musical dynamics, novel artefacts,
// emotional impact. validate() sets listenRequired on WARN/FAIL.
//
// SafeBoot: fault capture, safeLazy feature loading with fallback, and
// a crash-count watchdog (safe mode at 3). The static shell itself is
// plain HTML in index.html and renders with zero JavaScript.
//
// Deterministic: no Date/random in measurement paths. Hostile input
// (NaN/Inf/huge/empty/bad rate) fails closed as FAIL, never fake PASS.
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWValidation = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var VERSION = "1.0.0";
  var FLOOR_DB = -240;
  var MAX_SAMPLE = 16; // sanity ceiling; beyond = hostile, counted

  function isFiniteNum(x) { return typeof x === "number" && isFinite(x); }
  function ampDb(a) {
    if (!isFiniteNum(a) || a <= 0) return FLOOR_DB;
    var d = 20 * Math.log10(a);
    return d < FLOOR_DB ? FLOOR_DB : d;
  }
  function sanitize(x) {
    if (!isFiniteNum(x)) return 0;
    if (x > MAX_SAMPLE) return MAX_SAMPLE;
    if (x < -MAX_SAMPLE) return -MAX_SAMPLE;
    return x;
  }
  function validRate(sr) { return isFiniteNum(sr) && sr >= 8000 && sr <= 192000; }
  function channelList(channels) {
    if (!channels || typeof channels.length !== "number" || channels.length === 0) return null;
    var out = [];
    for (var c = 0; c < channels.length; c++) {
      var ch = channels[c];
      if (!ch || typeof ch.length !== "number" || ch.length === 0) return null;
      out.push(ch);
    }
    return out;
  }

  // ---------- RBJ biquad (Audio EQ Cookbook formulas) ----------
  function rbj(kind, fc, q, gainDb, sr) {
    fc = Math.min(Math.max(fc, 10), sr * 0.45);
    var w0 = 2 * Math.PI * fc / sr, alpha = Math.sin(w0) / (2 * q),
        cw = Math.cos(w0), A = Math.pow(10, gainDb / 40), b0, b1, b2, a0, a1, a2;
    if (kind === "lowpass") {
      b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    } else if (kind === "highpass") {
      b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    } else if (kind === "peaking") {
      b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
    } else if (kind === "lowshelf") {
      var s = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) - (A - 1) * cw + s);
      b1 = 2 * A * ((A - 1) - (A + 1) * cw);
      b2 = A * ((A + 1) - (A - 1) * cw - s);
      a0 = (A + 1) + (A - 1) * cw + s;
      a1 = -2 * ((A - 1) + (A + 1) * cw);
      a2 = (A + 1) + (A - 1) * cw - s;
    } else { // highshelf
      var s2 = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) + (A - 1) * cw + s2);
      b1 = -2 * A * ((A - 1) + (A + 1) * cw);
      b2 = A * ((A + 1) + (A - 1) * cw - s2);
      a0 = (A + 1) - (A - 1) * cw + s2;
      a1 = 2 * ((A - 1) - (A + 1) * cw);
      a2 = (A + 1) - (A - 1) * cw - s2;
    }
    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0,
             x1: 0, x2: 0, y1: 0, y2: 0 };
  }
  function biquadRun(f, x) {
    var y = f.b0 * x + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2;
    f.x2 = f.x1; f.x1 = x; f.y2 = f.y1; f.y1 = y;
    return isFiniteNum(y) ? y : 0;
  }

  // ---------- BS.1770 K-weighting + gated integrated loudness ----------
  // Stage 1 shelf + stage 2 RLB high-pass, analogue prototypes bilinear-
  // transformed per sample rate (same derivation family as libebur128).
  function kFilters(sr) {
    var f1 = 1681.974450955533, G = 3.999843853973347, Q1 = 0.7071752369554196;
    var K1 = Math.tan(Math.PI * f1 / sr), Vh = Math.pow(10, G / 20),
        Vb = Math.pow(Vh, 0.4996667741545416), a01 = 1 + K1 / Q1 + K1 * K1;
    var shelf = {
      b0: (Vh + Vb * K1 / Q1 + K1 * K1) / a01,
      b1: 2 * (K1 * K1 - Vh) / a01,
      b2: (Vh - Vb * K1 / Q1 + K1 * K1) / a01,
      a1: 2 * (K1 * K1 - 1) / a01,
      a2: (1 - K1 / Q1 + K1 * K1) / a01, x1: 0, x2: 0, y1: 0, y2: 0
    };
    var f2 = 38.13547087602444, Q2 = 0.5003270373238773;
    var K2 = Math.tan(Math.PI * f2 / sr), a02 = 1 + K2 / Q2 + K2 * K2;
    var hp = { // numerator stays [1,-2,1]; scaling it costs 0.043 dB
      b0: 1, b1: -2, b2: 1,
      a1: 2 * (K2 * K2 - 1) / a02,
      a2: (1 - K2 / Q2 + K2 * K2) / a02, x1: 0, x2: 0, y1: 0, y2: 0
    };
    return [shelf, hp];
  }

  function integratedLufs(channels, sr) {
    var chans = channelList(channels);
    if (!chans || !validRate(sr)) return -Infinity;
    var n = chans[0].length;
    // K-weighted mean square per 100 ms hop, 400 ms blocks (75% overlap).
    var hop = Math.max(1, Math.round(sr * 0.1));
    var blockLen = Math.max(1, Math.round(sr * 0.4));
    var filtered = chans.map(function (ch) {
      var fs = kFilters(sr), out = new Float64Array(ch.length);
      for (var i = 0; i < ch.length; i++)
        out[i] = biquadRun(fs[1], biquadRun(fs[0], sanitize(ch[i])));
      return out;
    });
    var weights = chans.map(function (_, c) { return c < 2 ? 1.0 : 1.41; });
    var blockPowers = [];
    if (n < blockLen) {
      var sum = 0;
      filtered.forEach(function (ch, c) {
        var s = 0; for (var i = 0; i < ch.length; i++) s += ch[i] * ch[i];
        sum += weights[c] * s / ch.length;
      });
      blockPowers.push(sum);
    } else {
      for (var start = 0; start + blockLen <= n; start += hop) {
        var p = 0;
        filtered.forEach(function (ch, c) {
          var s = 0;
          for (var i = start; i < start + blockLen; i++) s += ch[i] * ch[i];
          p += weights[c] * s / blockLen;
        });
        blockPowers.push(p);
      }
    }
    function loudness(powers) {
      if (!powers.length) return -Infinity;
      var mean = powers.reduce(function (a, b) { return a + b; }, 0) / powers.length;
      return mean > 0 ? -0.691 + 10 * Math.log10(mean) : -Infinity;
    }
    var absGated = blockPowers.filter(function (p) {
      return p > 0 && -0.691 + 10 * Math.log10(p) > -70;
    });
    if (!absGated.length) return -Infinity;
    var ungated = loudness(absGated);
    var relGated = absGated.filter(function (p) {
      return -0.691 + 10 * Math.log10(p) > ungated - 10;
    });
    return loudness(relGated.length ? relGated : absGated);
  }

  // ---------- peaks ----------
  function samplePeakDb(channels) {
    var chans = channelList(channels);
    if (!chans) return FLOOR_DB;
    var peak = 0;
    chans.forEach(function (ch) {
      for (var i = 0; i < ch.length; i++) {
        var a = Math.abs(sanitize(ch[i]));
        if (a > peak) peak = a;
      }
    });
    return ampDb(peak);
  }

  // 4x oversampling estimate: windowed-sinc interpolation at 1/4, 1/2,
  // 3/4 offsets, 16 taps each side, Blackman window.
  function truePeakDb(channels, sr) {
    var chans = channelList(channels);
    if (!chans || !validRate(sr)) return FLOOR_DB;
    var TAPS = 16, peak = 0;
    var kernels = [0.25, 0.5, 0.75].map(function (frac) {
      var k = [], sum = 0;
      for (var t = -TAPS; t < TAPS; t++) {
        var x = t - frac;
        var sinc = Math.abs(x) < 1e-12 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
        var u = (t + TAPS) / (2 * TAPS);
        var win = 0.42 - 0.5 * Math.cos(2 * Math.PI * u) + 0.08 * Math.cos(4 * Math.PI * u);
        k.push(sinc * win); sum += sinc * win;
      }
      return k.map(function (v) { return v / sum; });
    });
    chans.forEach(function (ch) {
      var n = ch.length;
      for (var i = 0; i < n; i++) {
        var a = Math.abs(sanitize(ch[i]));
        if (a > peak) peak = a;
      }
      for (var j = TAPS; j < n - TAPS; j++) {
        for (var f = 0; f < 3; f++) {
          var acc = 0, kern = kernels[f];
          for (var t = 0; t < 2 * TAPS; t++) acc += sanitize(ch[j - TAPS + t]) * kern[t];
          var aa = Math.abs(acc);
          if (aa > peak) peak = aa;
        }
      }
    });
    return ampDb(peak);
  }

  function crestDb(channels) {
    var chans = channelList(channels);
    if (!chans) return 0;
    var peak = 0, sum = 0, count = 0;
    chans.forEach(function (ch) {
      for (var i = 0; i < ch.length; i++) {
        var x = sanitize(ch[i]), a = Math.abs(x);
        if (a > peak) peak = a;
        sum += x * x; count++;
      }
    });
    if (peak <= 0 || sum <= 0) return 0;
    return ampDb(peak) - ampDb(Math.sqrt(sum / count));
  }

  function correlation(left, right) {
    if (!left || !right || !left.length || !right.length) return null;
    var n = Math.min(left.length, right.length), ml = 0, mr = 0, i;
    for (i = 0; i < n; i++) { ml += sanitize(left[i]); mr += sanitize(right[i]); }
    ml /= n; mr /= n;
    var cov = 0, vl = 0, vr = 0;
    for (i = 0; i < n; i++) {
      var dl = sanitize(left[i]) - ml, dr = sanitize(right[i]) - mr;
      cov += dl * dr; vl += dl * dl; vr += dr * dr;
    }
    if (vl <= 0 || vr <= 0) return null;
    var r = cov / Math.sqrt(vl * vr);
    return Math.max(-1, Math.min(1, r));
  }

  function dcOffset(channels) {
    var chans = channelList(channels);
    if (!chans) return 0;
    var sum = 0, count = 0;
    chans.forEach(function (ch) {
      for (var i = 0; i < ch.length; i++) { sum += sanitize(ch[i]); count++; }
    });
    return count ? sum / count : 0;
  }

  // ---------- 24 critical-band (Bark) energies ----------
  var BARK_EDGES = [0, 100, 200, 300, 400, 510, 630, 770, 920, 1080, 1270,
    1480, 1720, 2000, 2320, 2700, 3150, 3700, 4400, 5300, 6400, 7700,
    9500, 12000, 15500]; // 24 bands, top band extends to Nyquist

  function fft(re, im) {
    var n = re.length, i, j, len;
    for (i = 1, j = 0; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        var tr = re[i]; re[i] = re[j]; re[j] = tr;
        var ti = im[i]; im[i] = im[j]; im[j] = ti;
      }
    }
    for (len = 2; len <= n; len <<= 1) {
      var ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (i = 0; i < n; i += len) {
        var cr = 1, ci = 0;
        for (j = 0; j < len / 2; j++) {
          var ur = re[i + j], ui = im[i + j];
          var vr = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci;
          var vi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
          re[i + j] = ur + vr; im[i + j] = ui + vi;
          re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi;
          var ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
  }

  function barkBandEnergiesDb(channels, sr) {
    var out = new Array(24).fill(FLOOR_DB);
    var chans = channelList(channels);
    if (!chans || !validRate(sr)) return out;
    var N = 4096, hop = N / 2, power = new Float64Array(24), frames = 0;
    chans.forEach(function (ch) {
      for (var start = 0; start + N <= ch.length; start += hop) {
        var re = new Float64Array(N), im = new Float64Array(N);
        for (var i = 0; i < N; i++) {
          var w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N); // periodic Hann
          re[i] = sanitize(ch[start + i]) * w;
        }
        fft(re, im);
        for (var k = 1; k < N / 2; k++) {
          var freq = k * sr / N, band = 23;
          for (var b = 0; b < 24; b++) {
            var hi = b < 23 ? BARK_EDGES[b + 1] : Infinity;
            if (freq >= BARK_EDGES[b] && freq < hi) { band = b; break; }
          }
          power[band] += re[k] * re[k] + im[k] * im[k];
        }
        frames++;
      }
    });
    if (!frames) return out;
    for (var b = 0; b < 24; b++) {
      var p = power[b] / frames;
      out[b] = p > 0 ? Math.max(FLOOR_DB, 10 * Math.log10(p / (N * N / 4))) : FLOOR_DB;
    }
    return out;
  }

  // ---------- residual null test ----------
  function nullTest(reference, candidate) {
    var a = channelList(reference), b = channelList(candidate);
    if (!a || !b) return { residualDb: 0, maxResidual: Infinity, valid: false };
    var nCh = Math.min(a.length, b.length), refPow = 0, resPow = 0,
        maxRes = 0, count = 0;
    for (var c = 0; c < nCh; c++) {
      var n = Math.min(a[c].length, b[c].length);
      for (var i = 0; i < n; i++) {
        var r = sanitize(a[c][i]), d = sanitize(b[c][i]) - r;
        refPow += r * r; resPow += d * d; count++;
        if (Math.abs(d) > maxRes) maxRes = Math.abs(d);
      }
    }
    var residualDb = (refPow > 0 && resPow > 0)
      ? Math.max(FLOOR_DB, 10 * Math.log10(resPow / refPow))
      : (resPow === 0 ? FLOOR_DB : 0);
    return { residualDb: residualDb, maxResidual: maxRes, valid: true, samples: count };
  }

  // ---------- multi-system simulation (own RBJ chains) ----------
  // House approximations of playback systems. Not measured device
  // responses, not copied from any prior-art product.
  var SYSTEMS = ["phone", "laptop", "car", "club", "mono", "lowVolume", "bypass"];
  var SYSTEM_CHAINS = {
    phone:     [["highpass", 400, 0.7071, 0], ["lowpass", 6000, 0.7071, 0],
                ["peaking", 3000, 1.0, 4]],
    laptop:    [["highpass", 250, 0.7071, 0], ["lowpass", 12000, 0.7071, 0],
                ["peaking", 4000, 1.0, 2]],
    car:       [["highpass", 40, 0.7071, 0], ["lowshelf", 80, 0.7071, 6],
                ["peaking", 250, 1.0, -3]],
    club:      [["highpass", 30, 0.7071, 0], ["lowshelf", 60, 0.7071, 8],
                ["highshelf", 8000, 0.7071, 2]],
    lowVolume: [["lowshelf", 100, 0.7071, -8], ["highshelf", 6000, 0.7071, -4]]
    // mono + bypass handled structurally below
  };

  function simulateSystem(channels, sr, system) {
    var chans = channelList(channels);
    if (!chans || !validRate(sr)) throw new RangeError("invalid audio or sample rate");
    if (SYSTEMS.indexOf(system) < 0) throw new RangeError("unknown system: " + system);
    if (system === "bypass")
      return chans.map(function (ch) { return Float32Array.from(ch, sanitize); });
    if (system === "mono") {
      var n = chans[0].length, mono = new Float32Array(n);
      chans.forEach(function (ch) {
        for (var i = 0; i < n; i++) mono[i] += sanitize(ch[i]) / chans.length;
      });
      return chans.map(function () { return Float32Array.from(mono); });
    }
    return chans.map(function (ch) {
      var filters = SYSTEM_CHAINS[system].map(function (s) {
        return rbj(s[0], s[1], s[2], s[3], sr);
      });
      var out = new Float32Array(ch.length);
      for (var i = 0; i < ch.length; i++) {
        var x = sanitize(ch[i]);
        for (var f = 0; f < filters.length; f++) x = biquadRun(filters[f], x);
        out[i] = x;
      }
      return out;
    });
  }

  function systemSimReport(channels, sr) {
    var baseLufs = integratedLufs(channels, sr);
    return SYSTEMS.map(function (system) {
      var sim = simulateSystem(channels, sr, system);
      var lufs = integratedLufs(sim, sr);
      return {
        system: system,
        lufs: lufs,
        lufsDelta: (isFiniteNum(lufs) && isFiniteNum(baseLufs)) ? lufs - baseLufs : FLOOR_DB,
        truePeakDb: truePeakDb(sim, sr),
        correlation: sim.length > 1 ? correlation(sim[0], sim[1]) : null
      };
    });
  }

  // ---------- PASS / WARN / FAIL harness ----------
  // Thresholds are house defaults. Calibrate targetLufs/ceilings against
  // 3-5 reference masters you have listened to; then listen only to
  // WARN/FAIL outliers (listenRequired).
  function validate(channels, sr, profile) {
    profile = profile || {};
    var targetLufs = isFiniteNum(profile.targetLufs) ? profile.targetLufs : -14;
    var tpCeiling = isFiniteNum(profile.truePeakCeilingDb) ? profile.truePeakCeilingDb : -1;
    var chans = channelList(channels);
    var checks = [];
    function add(id, status, value, detail) {
      checks.push({ id: id, status: status, value: value, detail: detail });
    }
    if (!chans || !validRate(sr)) {
      add("input", "FAIL", null, "empty/invalid audio or sample rate");
      return { status: "FAIL", checks: checks, metrics: { nonFinite: 0 },
               listenRequired: true, version: VERSION };
    }
    var nonFinite = 0, overCeiling = 0, total = 0;
    chans.forEach(function (ch) {
      for (var i = 0; i < ch.length; i++) {
        total++;
        if (!isFiniteNum(ch[i]) || Math.abs(ch[i]) > MAX_SAMPLE) nonFinite++;
        if (isFiniteNum(ch[i]) && Math.abs(ch[i]) > 1) overCeiling++;
      }
    });
    var lufs = integratedLufs(chans, sr);
    var tp = truePeakDb(chans, sr);
    var crest = crestDb(chans);
    var corr = chans.length > 1 ? correlation(chans[0], chans[1]) : null;
    var dc = dcOffset(chans);
    var bark = profile.skipBark ? null : barkBandEnergiesDb(chans, sr);

    add("finite", nonFinite === 0 ? "PASS" : "FAIL", nonFinite,
        nonFinite + " non-finite/hostile samples of " + total);
    if (!isFiniteNum(lufs)) add("lufs", "FAIL", null, "silence or below absolute gate");
    else {
      var d = Math.abs(lufs - targetLufs);
      add("lufs", d <= 1 ? "PASS" : d <= 2.5 ? "WARN" : "FAIL", lufs,
          lufs.toFixed(2) + " LUFS vs target " + targetLufs);
    }
    add("truePeak", tp <= tpCeiling ? "PASS" : tp <= 0 ? "WARN" : "FAIL", tp,
        tp.toFixed(2) + " dBTP vs ceiling " + tpCeiling);
    add("crest", crest >= 6 ? "PASS" : crest >= 3 ? "WARN" : "FAIL", crest,
        crest.toFixed(2) + " dB crest (genre-dependent, calibrate)");
    if (corr === null) add("correlation", "WARN", null, "mono/silent channel, unmeasured");
    else add("correlation", corr >= 0 ? "PASS" : corr >= -0.2 ? "WARN" : "FAIL",
             corr, "stereo correlation " + corr.toFixed(3));
    add("dc", Math.abs(dc) <= 0.001 ? "PASS" : Math.abs(dc) <= 0.01 ? "WARN" : "FAIL",
        dc, "DC offset " + dc.toFixed(5));
    add("clipping", overCeiling === 0 ? "PASS" : "FAIL", overCeiling,
        overCeiling + " samples over 0 dBFS");

    var status = checks.some(function (c) { return c.status === "FAIL"; }) ? "FAIL"
      : checks.some(function (c) { return c.status === "WARN"; }) ? "WARN" : "PASS";
    return {
      status: status,
      checks: checks,
      metrics: {
        lufs: isFiniteNum(lufs) ? lufs : null,
        truePeakDb: tp, samplePeakDb: samplePeakDb(chans), crestDb: crest,
        correlation: corr, dcOffset: dc, barkBandEnergiesDb: bark,
        nonFinite: nonFinite, overCeiling: overCeiling,
        channels: chans.length, sampleRate: sr,
        durationSec: chans[0].length / sr
      },
      listenRequired: status !== "PASS",
      version: VERSION
    };
  }

  // ---------- SafeBoot ----------
  function createSafeBoot(env) {
    env = env || {};
    var storage = env.storage || null;
    var threshold = isFiniteNum(env.crashThreshold) ? env.crashThreshold : 3;
    var faults = [];
    function readCount() {
      if (!storage) return 0;
      var v = parseInt(storage.getItem("crashCount"), 10);
      return isFiniteNum(v) && v > 0 ? v : 0;
    }
    var boot = {
      faults: faults,
      get safeMode() { return readCount() >= threshold; },
      get crashCount() { return readCount(); },
      captureError: function (err, source) {
        faults.push({
          source: source || "unknown",
          message: err && err.message ? String(err.message) : String(err),
          stack: err && err.stack ? String(err.stack) : null
        });
        return faults[faults.length - 1];
      },
      safeLazy: function (loader, fallback, source) {
        return Promise.resolve()
          .then(loader)
          .catch(function (err) {
            boot.captureError(err, source || "safeLazy");
            return fallback;
          });
      },
      noteCrash: function () {
        var n = readCount() + 1;
        if (storage) storage.setItem("crashCount", String(n));
        return n;
      },
      resetWatchdog: function () {
        if (storage) storage.setItem("crashCount", "0");
      },
      statusLine: function () {
        return boot.safeMode
          ? "SafeBoot Active • SAFE MODE (" + faults.length + " faults, crashCount " + readCount() + ")"
          : "SafeBoot Active • System Healthy (" + faults.length + " faults)";
      }
    };
    return boot;
  }

  return {
    VERSION: VERSION,
    FLOOR_DB: FLOOR_DB,
    BARK_EDGES: BARK_EDGES,
    SYSTEMS: SYSTEMS,
    integratedLufs: integratedLufs,
    truePeakDb: truePeakDb,
    samplePeakDb: samplePeakDb,
    crestDb: crestDb,
    correlation: correlation,
    dcOffset: dcOffset,
    barkBandEnergiesDb: barkBandEnergiesDb,
    nullTest: nullTest,
    simulateSystem: simulateSystem,
    systemSimReport: systemSimReport,
    validate: validate,
    createSafeBoot: createSafeBoot
  };
});
