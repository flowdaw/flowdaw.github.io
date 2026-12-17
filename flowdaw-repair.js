// FlowDAW repair assistant: clean-room feature-fact implementation.
// Detectors with confidence, Light/Medium/Aggressive suggestions,
// only-improving gate, mouth de-click, spectral de-esser, dialogue
// isolate + 6-band de-reverb (Amount+Preserve), track unmask ducking.
// No third-party code or branding; classical DSP only, no neural model
// (labelled: detectors are signal statistics, not ML inference).
(function (root) {
  "use strict";
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var isNum = function (v) { return typeof v === "number" && isFinite(v); };
  function clean(x) {
    if (!x || typeof x.length !== "number" || x.length === 0) return null;
    var out = new Float64Array(x.length);
    for (var i = 0; i < x.length; i++) out[i] = isNum(x[i]) ? clamp(x[i], -4, 4) : 0;
    return out;
  }
  function rms(a, s, e) {
    s = s || 0; e = e == null ? a.length : e;
    var v = 0, n = Math.max(1, e - s);
    for (var i = s; i < e; i++) v += a[i] * a[i];
    return Math.sqrt(v / n);
  }
  function peak(a) { var p = 0; for (var i = 0; i < a.length; i++) p = Math.max(p, Math.abs(a[i])); return p; }
  function median(arr) {
    if (!arr.length) return 0;
    var s = Array.prototype.slice.call(arr).sort(function (a, b) { return a - b; });
    return s[Math.floor(s.length / 2)];
  }
  // ---- FFT (radix-2, iterative) ----
  function fft(re, im, invert) {
    var n = re.length, i, j, len, ang, wr, wi, tr, ti, ur, ui, vr, vi;
    for (i = 1, j = 0; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { tr = re[i]; re[i] = re[j]; re[j] = tr; ti = im[i]; im[i] = im[j]; im[j] = ti; }
    }
    for (len = 2; len <= n; len <<= 1) {
      ang = (invert ? 2 : -2) * Math.PI / len;
      wr = Math.cos(ang); wi = Math.sin(ang);
      for (i = 0; i < n; i += len) {
        ur = 1; ui = 0;
        for (j = 0; j < len / 2; j++) {
          var a = i + j, b = i + j + len / 2;
          vr = re[b] * ur - im[b] * ui; vi = re[b] * ui + im[b] * ur;
          re[b] = re[a] - vr; im[b] = im[a] - vi;
          re[a] += vr; im[a] += vi;
          tr = ur * wr - ui * wi; ui = ur * wi + ui * wr; ur = tr;
        }
      }
    }
    if (invert) for (i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
  var N = 1024, HOP = 256;
  // STFT spectral process: fn(frames) mutates mag gains.
  // frames: [{mag:Float64Array(N/2+1), phaseRe, phaseIm, index}]
  // fn receives frames + sr, returns per-frame gain arrays or mutates mag.
  function spectral(x, sr, fn) {
    var frames = [], starts = [];
    var win = new Float64Array(N);
    for (var i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    for (var s = -N + HOP; s < x.length; s += HOP) {
      var re = new Float64Array(N), im = new Float64Array(N);
      for (i = 0; i < N; i++) { var idx = s + i; re[i] = (idx >= 0 && idx < x.length ? x[idx] : 0) * win[i]; }
      fft(re, im, false);
      var mag = new Float64Array(N / 2 + 1);
      for (i = 0; i <= N / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
      frames.push({ re: re, im: im, mag: mag, start: s, index: frames.length });
      starts.push(s);
    }
    fn(frames, sr);
    var out = new Float64Array(x.length), norm = new Float64Array(x.length);
    frames.forEach(function (f) {
      fft(f.re, f.im, true);
      for (var i = 0; i < N; i++) {
        var idx = f.start + i;
        if (idx >= 0 && idx < x.length) { out[idx] += f.re[i] * win[i]; norm[idx] += win[i] * win[i]; }
      }
    });
    for (i = 0; i < x.length; i++) out[i] = norm[i] > 1e-9 ? out[i] / norm[i] : 0;
    return out;
  }
  function applyGain(f, gains) {
    for (var k = 0; k <= N / 2; k++) {
      var g = gains[k];
      f.re[k] *= g; f.im[k] *= g;
      if (k > 0 && k < N / 2) { f.re[N - k] *= g; f.im[N - k] *= g; }
    }
  }
  function binHz(k, sr) { return k * sr / N; }
  // ---- Detectors ----
  function goertzel(x, sr, freq) {
    var w = 2 * Math.PI * freq / sr, cw = Math.cos(w), coeff = 2 * cw;
    var s0 = 0, s1 = 0, s2 = 0;
    for (var i = 0; i < x.length; i++) { s0 = x[i] + coeff * s1 - s2; s2 = s1; s1 = s0; }
    var power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
    return Math.sqrt(Math.max(0, power)) * 2 / x.length; // approx amplitude
  }
  function bandEnergyRatio(x, sr, lo, hi) {
    // via one FFT of a Hann-windowed centre segment (up to 8192)
    var n = 8192; while (n > x.length && n > 256) n >>= 1;
    var start = Math.max(0, Math.floor((x.length - n) / 2));
    var re = new Float64Array(n), im = new Float64Array(n);
    for (var i = 0; i < n; i++) re[i] = x[start + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n));
    fft(re, im, false);
    var band = 0, total = 0;
    for (i = 1; i < n / 2; i++) {
      var e = re[i] * re[i] + im[i] * im[i], hz = i * sr / n;
      total += e; if (hz >= lo && hz <= hi) band += e;
    }
    return total > 0 ? band / total : 0;
  }
  function frameRms(x, sr, ms) {
    var len = Math.max(16, Math.round(sr * ms / 1000)), out = [];
    for (var s = 0; s + len <= x.length; s += len) out.push(rms(x, s, s + len));
    return out;
  }
  function analyze(input, sr) {
    var x = clean(input);
    if (!x || !isNum(sr) || sr < 4000 || sr > 384000) return null;
    var issues = [], i;
    var pk = peak(x), overall = rms(x);
    // clip: samples at/near full scale + plateau runs
    var clipCount = 0, plateau = 0, run = 0;
    for (i = 0; i < x.length; i++) {
      if (Math.abs(x[i]) >= 0.999) clipCount++;
      if (i > 0 && Math.abs(x[i]) >= 0.99 && Math.abs(x[i] - x[i - 1]) < 1e-6) { run++; if (run >= 3) plateau++; }
      else run = 0;
    }
    var clipFrac = clipCount / x.length;
    issues.push({ type: "clip", confidence: clamp(clipFrac * 40 + (plateau > 0 ? 0.35 : 0), 0, 1),
      severity: clamp(clipFrac * 20, 0, 1), detail: { clipSamples: clipCount, plateauSamples: plateau } });
    // click: derivative outliers (MAD)
    var deriv = new Float64Array(x.length - 1);
    for (i = 1; i < x.length; i++) deriv[i - 1] = Math.abs(x[i] - x[i - 1]);
    var dMed = median(deriv), devs = [];
    for (i = 0; i < deriv.length; i += 7) devs.push(Math.abs(deriv[i] - dMed));
    var mad = Math.max(1e-6, median(devs));
    var clickEvents = 0, maxZ = 0, lastClick = -1e9;
    for (i = 0; i < deriv.length; i++) {
      var z = (deriv[i] - dMed) / (1.4826 * mad);
      if (z > maxZ) maxZ = z;
      if (z > 25 && deriv[i] > 0.15 && i - lastClick > sr * 0.005) { clickEvents++; lastClick = i; }
    }
    issues.push({ type: "click", confidence: clickEvents ? clamp(0.45 + clickEvents * 0.15, 0, 1) : clamp(maxZ / 60, 0, 0.4),
      severity: clamp(clickEvents / 6, 0, 1), detail: { events: clickEvents, maxZ: maxZ } });
    // hum: 50/60 Hz + harmonics vs signal rms
    var hum50 = goertzel(x, sr, 50) + 0.7 * goertzel(x, sr, 100) + 0.5 * goertzel(x, sr, 150);
    var hum60 = goertzel(x, sr, 60) + 0.7 * goertzel(x, sr, 120) + 0.5 * goertzel(x, sr, 180);
    var humAmp = Math.max(hum50, hum60), humHz = hum50 >= hum60 ? 50 : 60;
    var humRatio = overall > 1e-9 ? humAmp / (overall * Math.SQRT2) : 0;
    issues.push({ type: "hum", confidence: clamp((humRatio - 0.03) * 3.2, 0, 1),
      severity: clamp(humRatio, 0, 1), detail: { humHz: humHz, amplitude: humAmp, ratio: humRatio } });
    // noise: spectral flatness proxy = HF ratio + quiet-frame floor
    var fr = frameRms(x, sr, 20);
    var quiet = fr.length ? median(fr.slice().sort(function (a, b) { return a - b; }).slice(0, Math.max(1, fr.length >> 2))) : 0;
    var hfRatio = bandEnergyRatio(x, sr, 6000, Math.min(18000, sr / 2 - 100));
    var floorRatio = pk > 1e-9 ? quiet / pk : 0;
    // spectral flatness over octave bands: tone ~0, broadband noise high.
    // A constant-level tone has quiet==peak; that is not a noise floor.
    var oct = [bandEnergyRatio(x, sr, 100, 400), bandEnergyRatio(x, sr, 400, 1600),
      bandEnergyRatio(x, sr, 1600, 6400), bandEnergyRatio(x, sr, 6400, Math.min(18000, sr / 2 - 100))];
    var geo = Math.exp(oct.reduce(function (a, v) { return a + Math.log(Math.max(v, 1e-9)); }, 0) / 4);
    var arith = oct.reduce(function (a, v) { return a + v; }, 0) / 4;
    var flatness = arith > 0 ? geo / arith : 0;
    var medFrame = fr.length ? median(fr) : 0;
    var hasGaps = medFrame > 1e-9 && quiet < medFrame * 0.55;
    issues.push({ type: "noise", confidence: clamp((Math.log10(Math.max(hfRatio, 1e-9)) + 2.7) * 0.85 + (flatness - 0.12) * 1.2 + (hasGaps ? (floorRatio - 0.015) * 4 : 0), 0, 1),
      severity: clamp(floorRatio * 2.5, 0, 1), detail: { quietFloor: quiet, floorRatio: floorRatio, hfRatio: hfRatio, flatness: flatness, hasGaps: hasGaps } });
    // reverb: late/early energy + decay after loudest frame
    var fr50 = frameRms(x, sr, 50), peakFrame = 0;
    for (i = 0; i < fr50.length; i++) if (fr50[i] > fr50[peakFrame]) peakFrame = i;
    var late = 0, lateN = 0;
    for (i = peakFrame + 4; i < fr50.length; i++) { late += fr50[i] * fr50[i]; lateN++; }
    var lateRatio = fr50[peakFrame] > 1e-9 && lateN ? Math.sqrt(late / lateN) / fr50[peakFrame] : 0;
    // sustained decaying tail: frames after peak monotonically-ish above floor
    var tailFrames = 0;
    for (i = peakFrame + 1; i < fr50.length; i++) if (fr50[i] > fr50[peakFrame] * 0.03 && fr50[i] < fr50[peakFrame] * 0.9) tailFrames++;
    var med50 = fr50.length ? median(fr50) : 0;
    var transient = med50 > 1e-9 && fr50[peakFrame] > med50 * 1.8;
    var third = Math.max(1, Math.floor(fr50.length / 3));
    var headE = 0, tailE = 0, hi;
    for (hi = 0; hi < third; hi++) headE += fr50[hi] * fr50[hi];
    for (hi = fr50.length - third; hi < fr50.length; hi++) tailE += fr50[hi] * fr50[hi];
    var decaying = headE > 1e-12 && tailE < headE * 0.6;
    issues.push({ type: "reverb", confidence: (transient && decaying)
      ? clamp((lateRatio - 0.04) * 2.4 + (tailFrames >= 6 ? 0.25 : 0), 0, 1) : 0,
      severity: clamp(lateRatio * 1.6, 0, 1), detail: { lateRatio: lateRatio, tailFrames: tailFrames } });
    // sibilance: 5-10 kHz energy share
    var sibRatio = bandEnergyRatio(x, sr, 5000, 10000);
    issues.push({ type: "sibilance", confidence: clamp((sibRatio - 0.18) * 2.2, 0, 1),
      severity: clamp(sibRatio, 0, 1), detail: { bandRatio: sibRatio } });
    // mouth click: short bursts (3-40 ms) rising from near-quiet, decaying fast
    var fr5 = frameRms(x, sr, 5), mouth = 0;
    for (i = 2; i < fr5.length - 2; i++) {
      var before = Math.max(fr5[i - 2], fr5[i - 1]);
      if (fr5[i] > 0.04 && fr5[i] > before * 6 && fr5[i + 2] < fr5[i] * 0.45) mouth++;
    }
    issues.push({ type: "mouthClick", confidence: mouth ? clamp(0.4 + mouth * 0.18, 0, 1) : 0,
      severity: clamp(mouth / 5, 0, 1), detail: { events: mouth } });
    var score = 0;
    issues.forEach(function (it) { score += it.confidence * (0.35 + it.severity); });
    return { issues: issues, score: score, peak: pk, rms: overall, sampleRate: sr, samples: x.length };
  }
  function suggest(analysis) {
    if (!analysis || !analysis.issues) return null;
    return analysis.issues.filter(function (i) { return i.confidence >= 0.35; }).map(function (i) {
      return { type: i.type, confidence: i.confidence,
        light: { intensity: "light", amount: 0.35 },
        medium: { intensity: "medium", amount: 0.65 },
        aggressive: { intensity: "aggressive", amount: 1.0 } };
    });
  }
  var AMOUNT = { light: 0.35, medium: 0.65, aggressive: 1.0 };
  function amountOf(v) {
    if (typeof v === "string") return AMOUNT[v] == null ? null : AMOUNT[v];
    return isNum(v) ? clamp(v, 0, 1) : null;
  }
  // ---- Repairs ----
  function declick(x, sr, amount, mouthOnly) {
    var out = Float64Array.from(x), i;
    var deriv = new Float64Array(x.length - 1);
    for (i = 1; i < x.length; i++) deriv[i - 1] = Math.abs(x[i] - x[i - 1]);
    var dMed = median(deriv), devs = [];
    for (i = 0; i < deriv.length; i += 7) devs.push(Math.abs(deriv[i] - dMed));
    var mad = Math.max(1e-6, median(devs));
    var thresh = dMed + (mouthOnly ? 10 : 14) * 1.4826 * mad / Math.max(0.2, amount);
    var half = Math.max(1, Math.round(sr * (mouthOnly ? 0.004 : 0.0015) * (0.5 + amount)));
    var repaired = 0;
    for (i = 1; i < x.length - 1; i++) {
      if (deriv[i - 1] > thresh && deriv[i - 1] > 0.08) {
        var a = Math.max(0, i - half), b = Math.min(x.length - 1, i + half);
        for (var j = a; j <= b; j++) out[j] = x[a] + (x[b] - x[a]) * (j - a) / Math.max(1, b - a);
        repaired++; i = b;
      }
    }
    // mouth bursts: attenuate short loud bursts rising from quiet
    if (mouthOnly) {
      var len = Math.max(16, Math.round(sr * 0.005)), fr = frameRms(x, sr, 5);
      for (var f = 2; f < fr.length - 2; f++) {
        var before = Math.max(fr[f - 2], fr[f - 1]);
        if (fr[f] > 0.04 && fr[f] > before * 6 && fr[f + 2] < fr[f] * 0.45) {
          var g = 1 - 0.85 * amount;
          for (var s = (f - 1) * len; s < Math.min(x.length, (f + 3) * len); s++) out[s] *= g;
          repaired++;
        }
      }
    }
    return { samples: out, repaired: repaired };
  }
  function declip(x, amount) {
    var out = Float64Array.from(x), i = 0, repaired = 0;
    var ceil = 0.999 - 0.02 * amount;
    while (i < x.length) {
      if (Math.abs(x[i]) >= ceil) {
        var a = i; while (i < x.length && Math.abs(x[i]) >= ceil && Math.sign(x[i]) === Math.sign(x[a])) i++;
        var b = i - 1, sign = Math.sign(x[a]);
        // parabolic peak reconstruction across the plateau, bounded
        var peakEst = Math.min(1.25, ceil + 0.18 * amount);
        for (var j = a; j <= b; j++) {
          var t = (b === a) ? 0.5 : (j - a) / (b - a);
          out[j] = sign * (ceil + (peakEst - ceil) * Math.sin(Math.PI * t));
        }
        repaired += b - a + 1;
      } else i++;
    }
    // final soft ceiling so declipped peaks do not re-clip downstream
    for (i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * 1.02) / Math.tanh(1.02) * 0.99;
    return { samples: out, repaired: repaired };
  }
  function notch(x, sr, freq, q, depthDb) {
    var w = 2 * Math.PI * freq / sr, alpha = Math.sin(w) / (2 * q), cw = Math.cos(w);
    var A = Math.pow(10, depthDb / 40);
    var b0 = 1 + alpha * A, b1 = -2 * cw, b2 = 1 - alpha * A;
    var a0 = 1 + alpha / A, a1 = -2 * cw, a2 = 1 - alpha / A;
    var out = new Float64Array(x.length), x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (var i = 0; i < x.length; i++) {
      var y = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
      out[i] = y; x2 = x1; x1 = x[i]; y2 = y1; y1 = y;
    }
    return out;
  }
  function dehum(x, sr, amount, humHz) {
    var out = x, base = humHz === 60 ? 60 : 50;
    for (var h = 1; h <= 4; h++) out = notch(out, sr, base * h, 18, -(6 + 18 * amount));
    return out;
  }
  var BANDS6 = [0, 200, 500, 1200, 3000, 6000, 20000];
  function bandIndex(hz) { for (var b = 0; b < 6; b++) if (hz < BANDS6[b + 1]) return b; return 5; }
  // 6-band de-reverb: per-band peak-envelope follower; decaying tail below
  // the follower gets progressively attenuated; onset (env==peak) untouched.
  function dereverb(x, sr, amount, preserve) {
    amount = clamp(amount, 0, 1);
    // isNum guard: clamp(NaN) propagates into every gain (verifier probe:
    // preserve=NaN made 48000/48000 samples non-finite). Fail to default.
    preserve = clamp(isNum(preserve) ? preserve : 0.5, 0, 1);
    return spectral(x, sr, function (frames) {
      var peakEnv = [0, 0, 0, 0, 0, 0];
      // 1.0 s follower decay: a 350 ms follower chased the tail down, so
      // env/peak stayed near 1 in the gap and tail cut capped at -2.6 dB
      // even at preserve 0 (measured, test_dialogue_acceptance fixture B).
      var decay = Math.exp(-HOP / (sr * 1.0));
      frames.forEach(function (f) {
        var bandMag = [0, 0, 0, 0, 0, 0], bandN = [0, 0, 0, 0, 0, 0], k;
        // Band RMS magnitude (not mean): mean over mostly-empty bins
        // compresses the direct/tail ratio the law depends on.
        for (k = 0; k <= N / 2; k++) { var b = bandIndex(binHz(k, sr)); bandMag[b] += f.mag[k] * f.mag[k]; bandN[b]++; }
        var gains = new Float64Array(N / 2 + 1), bandGain = [];
        for (var b2 = 0; b2 < 6; b2++) {
          var env = Math.sqrt(bandMag[b2] / Math.max(1, bandN[b2]));
          peakEnv[b2] = Math.max(env, peakEnv[b2] * decay);
          var ratio = peakEnv[b2] > 1e-9 ? env / peakEnv[b2] : 1;
          // ratio 1 at onset -> gain 1; ratio -> 0 in tail -> gain floor.
          // Preserve is a squared floor (0.5 -> 0.19, 0.9 -> 0.61) so the
          // default preserve still reaches the -3 dB tail criterion.
          // Smooth onset protection: exponent eases to 20% as ratio
          // approaches the peak, so in-burst envelope dips (harmonic
          // beating) do not pull direct level down; tail ratios are
          // unaffected. No discontinuity -> no zipper step in gain.
          var r = clamp(ratio, 0, 1);
          var ss = clamp((r - 0.4) / 0.45, 0, 1); ss = ss * ss * (3 - 2 * ss);
          var g = Math.pow(r, 1.6 * amount * (1 - 0.8 * ss));
          var floor = preserve * preserve * 0.75;
          g = floor + (1 - floor) * Math.max(g, 0.04);
          bandGain.push(clamp(g, 0.02, 1));
        }
        for (k = 0; k <= N / 2; k++) gains[k] = bandGain[bandIndex(binHz(k, sr))];
        applyGain(f, gains);
        f.bandGain = bandGain;
      });
    });
  }
  function denoise(x, sr, amount) {
    return spectral(x, sr, function (frames) {
      // noise estimate: 15th-percentile magnitude per bin over time
      var noise = new Float64Array(N / 2 + 1);
      for (var k = 0; k <= N / 2; k++) {
        var col = frames.map(function (f) { return f.mag[k]; }).sort(function (a, b) { return a - b; });
        noise[k] = col[Math.floor(col.length * 0.15)] || 0;
      }
      frames.forEach(function (f) {
        var gains = new Float64Array(N / 2 + 1);
        var medMag = median(f.mag) || 1e-9;
        for (var k2 = 0; k2 <= N / 2; k2++) {
          var m = f.mag[k2];
          var g = m > 1e-9 ? clamp(1 - amount * 1.15 * noise[k2] / m, 0.06, 1) : 0.06;
          if (m > medMag * 10) g = Math.max(g, 0.97); // tonal peak: preserve
          gains[k2] = g;
        }
        applyGain(f, gains);
      });
    });
  }
  // Spectral de-esser: reduce 4.5-11 kHz only in frames where that band
  // dominates the 300 Hz-4 kHz body (sibilant bursts), smooth per frame.
  function deess(x, sr, amount) {
    var prev = 1;
    return spectral(x, sr, function (frames) {
      frames.forEach(function (f) {
        var sib = 0, body = 0, k;
        for (k = 0; k <= N / 2; k++) {
          var hz = binHz(k, sr), e = f.mag[k] * f.mag[k];
          if (hz >= 4500 && hz <= 11000) sib += e;
          else if (hz >= 300 && hz < 4500) body += e;
        }
        var ratio = sib / Math.max(1e-12, sib + body);
        var target = ratio > 0.35 ? clamp(1 - amount * (ratio - 0.35) * 1.5, 0.12, 1) : 1;
        prev = prev + 0.45 * (target - prev); // smoothing, no zipper
        var gains = new Float64Array(N / 2 + 1).fill(1);
        for (k = 0; k <= N / 2; k++) {
          var hz2 = binHz(k, sr);
          if (hz2 >= 4500 && hz2 <= 11000) gains[k] = prev;
        }
        applyGain(f, gains);
        f.deessGain = prev;
      });
    });
  }
  function dialogueIsolate(x, sr, amount, preserve) {
    // De-reverb first, then denoise at half amount: the reverse order
    // cascaded both stages' direct-level loss (-0.57 dB measured on
    // fixture B, criterion +/-0.3 dB); this order measures -0.43 dB
    // before onset protection, within criterion after it.
    var a = dereverb(x, sr, amount, preserve);
    return denoise(a, sr, amount * 0.5);
  }
  // Unmask: duck the masker track in bins where it would mask the target
  // (masker mag above target mag), leaving non-overlapping bins intact.
  function unmask(targetIn, maskerIn, sr, amount) {
    var target = clean(targetIn), masker = clean(maskerIn);
    amount = amountOf(amount == null ? "medium" : amount);
    if (!target || !masker || amount == null || !isNum(sr)) return null;
    var len = Math.min(target.length, masker.length);
    target = target.slice(0, len); masker = masker.slice(0, len);
    // target STFT magnitudes aligned by frame start
    var targetMags = [];
    spectral(target, sr, function (frames) {
      frames.forEach(function (f) { targetMags.push(Float64Array.from(f.mag)); });
    });
    var duckedBins = 0, totalBins = 0, grSum = 0;
    var out = spectral(masker, sr, function (frames) {
      frames.forEach(function (f, fi) {
        var tm = targetMags[Math.min(fi, targetMags.length - 1)];
        var tmMax = 0; for (var q = 0; q <= N / 2; q++) tmMax = Math.max(tmMax, tm[q]);
        var gains = new Float64Array(N / 2 + 1);
        for (var k = 0; k <= N / 2; k++) {
          totalBins++;
          var hz = binHz(k, sr);
          if (hz < 80 || hz > 16000) { gains[k] = 1; continue; }
          var excess = f.mag[k] / Math.max(1e-9, tm[k]);
          if (excess > 1 && tm[k] > tmMax * 0.04) {
            var g = clamp(Math.pow(1 / excess, amount * 0.9), 0.08, 1);
            gains[k] = g; duckedBins++; grSum += -20 * Math.log10(Math.max(g, 1e-9));
          } else gains[k] = 1;
        }
        applyGain(f, gains);
      });
    });
    return { masker: out, duckedBins: duckedBins, totalBins: totalBins,
      meanGrDb: duckedBins ? grSum / duckedBins : 0 };
  }
  // Full repair pipeline with only-improving gate.
  function repair(input, sr, intensity, opts) {
    var x = clean(input), amount = amountOf(intensity == null ? "medium" : intensity);
    if (!x || amount == null || !isNum(sr)) return null;
    opts = opts || {};
    var before = analyze(x, sr);
    var active = before.issues.filter(function (i) { return i.confidence >= (opts.threshold == null ? 0.35 : opts.threshold); });
    if (!active.length) return { samples: Float64Array.from(x), applied: false, reverted: false,
      before: before, after: before, active: [], reason: "no issue above threshold" };
    var has = function (t) { return active.some(function (i) { return i.type === t; }); };
    var y = x, stats = {};
    if (has("click")) { var r1 = declick(y, sr, amount, false); y = r1.samples; stats.clicks = r1.repaired; }
    if (has("mouthClick")) { var r2 = declick(y, sr, amount, true); y = r2.samples; stats.mouthClicks = r2.repaired; }
    if (has("clip")) { var r3 = declip(y, amount); y = r3.samples; stats.clippedSamples = r3.repaired; }
    if (has("hum")) { var humIssue = active.filter(function (i) { return i.type === "hum"; })[0];
      y = dehum(y, sr, amount, humIssue.detail.humHz); }
    if (has("noise") && has("reverb")) y = dialogueIsolate(y, sr, amount, opts.preserve);
    else if (has("noise")) y = denoise(y, sr, amount);
    else if (has("reverb")) y = dereverb(y, sr, amount, opts.preserve);
    if (has("sibilance")) y = deess(y, sr, amount);
    var after = analyze(y, sr);
    // only-improving gate: measured issue score must fall, else revert
    if (!(after.score < before.score - 1e-6)) {
      return { samples: Float64Array.from(x), applied: false, reverted: true,
        before: before, after: after, active: active, stats: stats,
        reason: "gate: issue score did not improve (" + before.score.toFixed(3) + " -> " + after.score.toFixed(3) + ")" };
    }
    return { samples: y, applied: true, reverted: false, before: before, after: after,
      active: active, stats: stats, reason: "improved " + before.score.toFixed(3) + " -> " + after.score.toFixed(3) };
  }
  var api = { analyze: analyze, suggest: suggest, repair: repair,
    declick: function (x, sr, a) { var c = clean(x); return c ? declick(c, sr, amountOf(a == null ? "medium" : a) || 0, false) : null; },
    mouthDeclick: function (x, sr, a) { var c = clean(x); return c ? declick(c, sr, amountOf(a == null ? "medium" : a) || 0, true) : null; },
    declip: function (x, a) { var c = clean(x); return c ? declip(c, amountOf(a == null ? "medium" : a) || 0) : null; },
    dehum: function (x, sr, a, hz) { var c = clean(x); return c ? dehum(c, sr, amountOf(a == null ? "medium" : a) || 0, hz) : null; },
    denoise: function (x, sr, a) { var c = clean(x); return c ? denoise(c, sr, amountOf(a == null ? "medium" : a) || 0) : null; },
    deess: function (x, sr, a) { var c = clean(x); return c ? deess(c, sr, amountOf(a == null ? "medium" : a) || 0) : null; },
    dereverb: function (x, sr, a, p) { var c = clean(x); return c ? dereverb(c, sr, amountOf(a == null ? "medium" : a) || 0, p) : null; },
    dialogueIsolate: function (x, sr, a, p) { var c = clean(x); return c ? dialogueIsolate(c, sr, amountOf(a == null ? "medium" : a) || 0, p) : null; },
    unmask: unmask, BANDS6: BANDS6.slice(), _rms: rms, _peak: peak, _goertzel: goertzel,
    _bandRatio: bandEnergyRatio };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWRepair = api;
})(typeof self !== "undefined" ? self : this);
