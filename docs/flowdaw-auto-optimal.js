/* FlowDAW AUTO OPTIMAL — one-button measured orchestration.
 * Manager strict hierarchy (2026-12-17), never reordered:
 *  [0] trim/DC  [1] repair  [2] phase/stereo/mono-bass
 *  [3] corrective EQ/compensation (30 Hz sub + 16 kHz air, compensated)
 *  [4] saturation  [5] dynamics/sidechain (spectral limiter; sidechain
 *      only with a real supplied key — never an invented key)
 *  [6] width/reverb  [7] glue + true-peak limiter + optional dither
 * Tier invariants block later moves: every candidate must stay finite,
 * same length, bounded peak, DC not worse, correlation not collapsed,
 * mono loss not materially worse — and the measured house score
 * (LUFS-to-target, TP over ceiling, correlation, DC, crest floor)
 * must not worsen, else the stage is reverted and logged as such.
 * Each stage logs measured before/after. Deterministic, no DOM.
 * FINISH macro is deliberately NOT stuffed into stage 7: it contains
 * drive/air/EQ that belong to earlier tiers. Stage 7 borrows only its
 * glue ratio. Dither applies only when explicitly requested (float
 * output otherwise; dithering float audio is noise for nothing). */
(function (root, factory) {
  "use strict";
  var api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.FlowDAWAutoOptimal = api;
})(typeof self !== "undefined" ? self : this, function (root) {
  "use strict";
  var VERSION = "1.0.0";
  var STAGES = [
    { tier: 0, id: "trim-dc", label: "Trim / DC" },
    { tier: 1, id: "repair", label: "Repair" },
    { tier: 2, id: "phase-stereo", label: "Phase / stereo / mono bass" },
    { tier: 3, id: "compensation", label: "Corrective EQ / compensation" },
    { tier: 4, id: "saturation", label: "Saturation" },
    { tier: 5, id: "dynamics", label: "Dynamics / sidechain" },
    { tier: 6, id: "width-reverb", label: "Width / reverb" },
    { tier: 7, id: "glue-tp-dither", label: "Glue / true-peak / dither" }
  ];
  /* Optimal-on-load defaults: single source of truth, applied by the UI
   * at boot and asserted by the oracle. Rationale: export gain matches
   * the -1 dBTP ceiling; saturation/limiter-drive/width start neutral
   * (AUTO adds them only when measured improving); space is a hint,
   * not a wash; FINISH 50 = -14 LUFS house target. */
  var OPTIMAL_DEFAULTS = {
    gain: -1, drive: 0, spaceWet: 12, spaceDecay: 1.8, spacePredelay: 12,
    tpCeiling: -1, finishAmt: 50, finishPreserve: 0, specThr: -9,
    specDrive: 0, widthAmt: 35, widthCents: 9, widthShimmer: 0,
    subCut: 30, subAmt: 100, airCut: 16000, airAmt: 100,
    albumTarget: -14, scLookahead: 5
  };
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function fin(v, d) { return typeof v === "number" && isFinite(v) ? v : d; }
  function depsOf(opts) {
    var d = (opts && opts.deps) || {};
    function pick(name, globalName) {
      return d[name] || (root && root[globalName]) || null;
    }
    return {
      validation: pick("validation", "FlowDAWValidation"),
      repair: pick("repair", "FlowDAWRepair"),
      subcomp: pick("subcomp", "FlowDAWSubComp"),
      spectral: pick("spectral", "FlowDAWSpectralLimiter"),
      sidechain: pick("sidechain", "FlowDAWSidechainEq"),
      finish: pick("finish", "FlowDAWFinish"),
      truepeak: pick("truepeak", "FlowDAWTruePeak"),
      width: pick("width", "FlowDAWWidth"),
      space: pick("space", "FlowDAWSpace")
    };
  }
  function sanitize(chans) {
    var bad = 0;
    var out = chans.map(function (c) {
      var o = new Float64Array(c.length);
      for (var i = 0; i < c.length; i++) {
        var v = c[i];
        if (!isFinite(v)) { bad++; o[i] = 0; } else o[i] = clamp(v, -8, 8);
      }
      return o;
    });
    return { chans: out, bad: bad };
  }
  function measure(chans, sr, deps) {
    var n = chans[0] ? chans[0].length : 0;
    var peak = 0, sumSq = 0, dcSum = 0, nonFinite = 0, count = 0;
    var sl = 0, srr = 0, slr = 0, monoSq = 0;
    for (var c = 0; c < chans.length; c++) {
      for (var i = 0; i < chans[c].length; i++) {
        var v = chans[c][i];
        if (!isFinite(v)) { nonFinite++; v = 0; }
        peak = Math.max(peak, Math.abs(v));
        sumSq += v * v; dcSum += v; count++;
      }
    }
    if (chans.length >= 2) {
      for (var j = 0; j < n; j++) {
        var l = isFinite(chans[0][j]) ? chans[0][j] : 0;
        var r = isFinite(chans[1][j]) ? chans[1][j] : 0;
        sl += l * l; srr += r * r; slr += l * r;
        var m = (l + r) / 2; monoSq += m * m;
      }
    }
    var rms = count ? Math.sqrt(sumSq / count) : 0;
    var monoRms = n && chans.length >= 2 ? Math.sqrt(monoSq / n) : rms;
    var lufs = null, tp = null;
    if (deps && deps.validation) {
      try { lufs = deps.validation.integratedLufs(chans, sr); } catch (e) { lufs = null; }
      try { tp = deps.validation.truePeakDb(chans, sr); } catch (e) { tp = null; }
    }
    if (lufs !== null && !isFinite(lufs)) lufs = null; /* silence */
    if (tp === null || !isFinite(tp)) tp = peak > 0 ? 20 * Math.log10(peak) : -240;
    return {
      peak: peak, rms: rms,
      lufs: lufs, lufsIsProxy: lufs === null,
      loudnessDb: lufs !== null ? lufs : (rms > 0 ? 20 * Math.log10(rms) : -240),
      truePeakDb: tp,
      crestDb: rms > 0 && peak > 0 ? 20 * Math.log10(peak / rms) : 0,
      correlation: sl > 0 && srr > 0 ? slr / Math.sqrt(sl * srr) : null,
      dc: count ? dcSum / count : 0,
      monoLossDb: rms > 0 && monoRms > 0 ? 20 * Math.log10(rms / monoRms) : 0,
      nonFinite: nonFinite, samples: n
    };
  }
  /* House score, lower is better. Silence scores on TP/DC only so a
   * silent input is never "improved" into noise. */
  function score(m, targetLufs, ceilingDb) {
    var s = 0;
    if (m.rms > 1e-9) s += Math.abs(m.loudnessDb - targetLufs);
    s += Math.max(0, m.truePeakDb - ceilingDb) * 4;
    if (m.correlation !== null) s += Math.max(0, -m.correlation) * 2;
    s += Math.abs(m.dc) * 20;
    s += m.nonFinite > 0 ? 10 : 0;
    if (m.rms > 1e-9) s += Math.max(0, 6 - m.crestDb) * 0.3;
    return s;
  }
  function invariantViolation(before, cand, n) {
    if (!cand || cand.samples !== n) return "length changed";
    if (cand.nonFinite > 0) return "non-finite samples";
    if (cand.peak > 8) return "peak unbounded " + cand.peak.toFixed(2);
    if (Math.abs(cand.dc) > Math.abs(before.dc) + 0.01) return "DC worsened";
    if (before.correlation !== null && cand.correlation !== null &&
        cand.correlation < before.correlation - 0.35)
      return "correlation collapsed " + before.correlation.toFixed(2) +
             " -> " + cand.correlation.toFixed(2);
    if (cand.monoLossDb > before.monoLossDb + 1.5)
      return "mono loss worsened " + before.monoLossDb.toFixed(2) +
             " -> " + cand.monoLossDb.toFixed(2) + " dB";
    return null;
  }
  function clone(chans) {
    return chans.map(function (c) { return Float64Array.from(c); });
  }
  function gainChans(chans, g) {
    return chans.map(function (c) {
      var o = new Float64Array(c.length);
      for (var i = 0; i < c.length; i++) o[i] = c[i] * g;
      return o;
    });
  }
  /* Deterministic TPDF dither to 16-bit grid; only on explicit request. */
  function dither16(chans, seed) {
    var s = (seed >>> 0) || 0x9e3779b9;
    function rnd() { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }
    var lsb = 1 / 32768;
    return chans.map(function (c) {
      var o = new Float64Array(c.length);
      for (var i = 0; i < c.length; i++)
        o[i] = Math.round((c[i] + (rnd() - rnd()) * lsb) / lsb) * lsb;
      return o;
    });
  }
  function loudnessMatchGainDb(fromDb, toDb) {
    if (!isFinite(fromDb) || !isFinite(toDb)) return 0;
    return clamp(toDb - fromDb, -12, 12);
  }

  function* stagePlan(chansIn, sr, opts) {
    opts = opts || {};
    var deps = depsOf(opts);
    var targetLufs = clamp(fin(opts.targetLufs, -14), -24, -6);
    var ceilingDb = clamp(fin(opts.ceilingDb, -1), -24, 0);
    if (!chansIn || !chansIn.length || !chansIn[0] || !chansIn[0].length)
      throw new Error("auto-optimal: empty input");
    if (!isFinite(sr) || sr < 8000 || sr > 192000)
      throw new Error("auto-optimal: bad sample rate");
    var n = chansIn[0].length;
    var stereo = chansIn.length >= 2;
    var cur = sanitize(chansIn.slice(0, 2)).chans;
    if (!stereo) cur = [cur[0], Float64Array.from(cur[0])];
    var inputMeasure = measure(cur, sr, deps);
    var log = [], curMeasure = inputMeasure;
    function attempt(tier, makeCandidate, note) {
      var before = curMeasure;
      var beforeScore = score(before, targetLufs, ceilingDb);
      var entry = { tier: tier, id: STAGES[tier].id, label: STAGES[tier].label,
        before: before, scoreBefore: beforeScore };
      var cand = null;
      try { cand = makeCandidate(clone(cur)); }
      catch (e) { entry.decision = "skipped"; entry.reason = "error: " + (e && e.message || e); }
      if (cand && cand.skip) {
        entry.decision = "skipped"; entry.reason = cand.skip;
        entry.after = before; entry.scoreAfter = beforeScore; log.push(entry); return entry;
      }
      if (cand) {
        var candChans = cand.channels || cand;
        var after = measure(candChans, sr, deps);
        var afterScore = score(after, targetLufs, ceilingDb);
        var viol = invariantViolation(before, after, n);
        entry.after = after; entry.scoreAfter = afterScore;
        if (viol) { entry.decision = "reverted"; entry.reason = "invariant: " + viol; }
        else if (afterScore <= beforeScore + 1e-9) {
          entry.decision = "applied"; entry.reason = note || "measured improving";
          if (cand.detail) entry.detail = cand.detail;
          cur = clone(candChans); curMeasure = after;
        } else {
          entry.decision = "reverted";
          entry.reason = "score would worsen " + beforeScore.toFixed(3) +
                         " -> " + afterScore.toFixed(3);
        }
      } else { entry.after = before; entry.scoreAfter = beforeScore; }
      log.push(entry); return entry;
    }

    /* [0] trim/DC */
    yield attempt(0, function (c) {
      var m = measure(c, sr, deps), changed = [];
      if (Math.abs(m.dc) > 1e-4) {
        c = c.map(function (ch) {
          var mean = 0; for (var i = 0; i < ch.length; i++) mean += ch[i];
          mean /= ch.length;
          return Float64Array.from(ch, function (v) { return v - mean; });
        });
        changed.push("DC removed (" + m.dc.toFixed(5) + ")");
      }
      var m2 = measure(c, sr, deps);
      if (m2.peak > 0.99) {
        c = gainChans(c, 0.99 / m2.peak);
        changed.push("trim to 0.99 peak");
      }
      if (!changed.length) return { skip: "DC and peak already clean" };
      return { channels: c, detail: changed.join("; ") };
    });

    /* [1] repair (own only-improving gate inside the module) */
    yield attempt(1, function (c) {
      if (!deps.repair) return { skip: "repair module missing" };
      var details = [], any = false;
      var out = c.map(function (ch) {
        var r = deps.repair.repair(ch, sr, "medium", {});
        if (!r) return ch;
        details.push(r.reason);
        if (r.applied) any = true;
        return Float64Array.from(r.samples);
      });
      if (!any) return { skip: "no repair applied: " + details.join(" | ") };
      return { channels: out, detail: details.join(" | ") };
    });

    /* [2] phase/stereo/mono bass */
    yield attempt(2, function (c) {
      var m = measure(c, sr, deps), notes = [];
      if (m.correlation !== null && m.correlation < 0) {
        c = [c[0], Float64Array.from(c[1], function (v) { return -v; })];
        notes.push("polarity flip R (corr was " + m.correlation.toFixed(2) + ")");
      }
      if (deps.finish && deps.finish.subMono) {
        var sm = deps.finish.subMono(c[0], c[1], sr, 120);
        c = [Float64Array.from(sm.left), Float64Array.from(sm.right)];
        notes.push("mono bass <120 Hz");
      } else return { skip: "finish/subMono module missing" };
      return { channels: c, detail: notes.join("; ") };
    });

    /* [3] corrective EQ / compensation: sub then air, each compensated */
    yield attempt(3, function (c) {
      if (!deps.subcomp) return { skip: "subcomp module missing" };
      var r1 = deps.subcomp.process(c, sr, { cutoffHz: 30, amount: 1, ceilingDb: ceilingDb });
      if (!r1 || !r1.channels) return { skip: "sub compensation not applied" };
      return { channels: r1.channels.map(function (x) { return Float64Array.from(x); }),
               detail: "sub30 compensated" };
    });
    yield attempt(3, function (c) {
      if (!deps.subcomp) return { skip: "subcomp module missing" };
      var r2 = deps.subcomp.processAir(c, sr, { cutoffHz: 16000, amount: 1, ceilingDb: ceilingDb });
      if (!r2 || !r2.channels) return { skip: "air compensation not applied" };
      return { channels: r2.channels.map(function (x) { return Float64Array.from(x); }),
               detail: "air16k compensated" };
    });

    /* [4] saturation: only when crest says there is room */
    yield attempt(4, function (c) {
      var m = measure(c, sr, deps);
      if (m.rms <= 1e-9) return { skip: "silence" };
      if (m.crestDb < 10) return { skip: "crest " + m.crestDb.toFixed(1) + " dB — no room, saturation would only squash" };
      var drive = 1.2, norm = Math.tanh(drive);
      var out = c.map(function (ch) {
        return Float64Array.from(ch, function (v) {
          return 0.5 * v + 0.5 * Math.tanh(drive * v) / norm * 0.99;
        });
      });
      return { channels: out, detail: "tanh drive 1.2, 50% blend" };
    });

    /* [5] dynamics/sidechain */
    yield attempt(5, function (c) {
      var notes = [], out = c;
      if (opts.sidechainKey && deps.sidechain) {
        var sc = deps.sidechain.process(out, sr, {
          bands: [{ freq: 80, q: 1, thresholdDb: -24, ratio: 4, attackMs: 5,
                    releaseMs: 150, rangeDb: 9, source: "external" }],
          externalKey: opts.sidechainKey, lookaheadMs: 5
        });
        if (sc && sc.applied) { out = sc.channels.map(function (x) { return Float64Array.from(x); }); notes.push("sidechain duck 80 Hz (supplied key)"); }
      } else notes.push("sidechain skipped: no key supplied (never invented)");
      if (!deps.spectral) return notes.length > 1 ? { channels: out, detail: notes.join("; ") }
                                                  : { skip: "spectral module missing; " + notes[0] };
      var sp = deps.spectral.process(out, sr, { mode: "transparent",
        thresholdDb: -9, ceilingDb: ceilingDb, makeup: false });
      if (!sp || !sp.applied) return { skip: "spectral limiter not applied; " + notes.join("; ") };
      var grMax = Math.max.apply(null, sp.grMaxDb || [0]);
      notes.push("spectral limiter GR max " + grMax.toFixed(2) + " dB");
      return { channels: sp.channels.map(function (x) { return Float64Array.from(x); }),
               detail: notes.join("; ") };
    });

    /* [6] width then reverb, separate measured candidates */
    yield attempt(6, function (c) {
      var m = measure(c, sr, deps);
      if (m.correlation === null || m.correlation <= 0.85)
        return { skip: "width skipped: corr " +
          (m.correlation === null ? "n/a" : m.correlation.toFixed(2)) + " already wide" };
      if (!deps.width) return { skip: "width module missing" };
      var mid = Float64Array.from(c[0], function (v, i) { return (v + c[1][i]) / 2; });
      var w = deps.width.microDetune(mid, sr, { amount: 0.35, cents: 9 });
      var out = [0, 1].map(function (ch) {
        var wet = ch === 0 ? w.left : w.right;
        return Float64Array.from(c[ch], function (v, i) { return 0.7 * v + 0.3 * wet[i]; });
      });
      return { channels: out, detail: "width micro-detune 35% (corr was " + m.correlation.toFixed(2) + ")" };
    });
    yield attempt(6, function (c) {
      if (!deps.space) return { skip: "reverb skipped: space module missing" };
      if (n / sr > 180) return { skip: "reverb skipped: file >180 s" };
      var sp = deps.space.processSpace(c[0], c[1], sr,
        { wet: 0.08, decaySec: 1.8, predelayMs: 12 });
      return { channels: [Float64Array.from(sp.left.slice(0, n)),
                          Float64Array.from(sp.right.slice(0, n))],
               detail: "space wet 8% candidate" };
    });

    /* [7] glue + loudness-to-target within TP headroom + TP limiter */
    yield attempt(7, function (c) {
      var m = measure(c, sr, deps);
      if (m.rms <= 1e-9) return { skip: "silence — nothing to glue or limit" };
      var ratio = 1.5;
      if (deps.finish && deps.finish.finishMacro)
        ratio = deps.finish.finishMacro(50, "clean", 0).glueRatio || ratio;
      var thr = Math.pow(10, -18 / 20), atk = Math.exp(-1 / (0.01 * sr)),
          rel = Math.exp(-1 / (0.15 * sr)), env = 0;
      var out = [new Float64Array(n), new Float64Array(n)];
      for (var i = 0; i < n; i++) {
        var det = Math.max(Math.abs(c[0][i]), Math.abs(c[1][i]));
        env = det > env ? atk * env + (1 - atk) * det : rel * env + (1 - rel) * det;
        var gr = env > thr ? Math.pow(thr / env, 1 - 1 / ratio) : 1;
        out[0][i] = c[0][i] * gr; out[1][i] = c[1][i] * gr;
      }
      var notes = ["glue ratio " + ratio.toFixed(2)];
      var m2 = measure(out, sr, deps);
      var wantDb = clamp(targetLufs - m2.loudnessDb, -12, 18);
      var headDb = ceilingDb - m2.truePeakDb;
      var gainDb = Math.min(wantDb, Math.max(headDb, -12));
      if (Math.abs(gainDb) > 0.05) {
        out = gainChans(out, Math.pow(10, gainDb / 20));
        notes.push("loudness gain " + gainDb.toFixed(2) + " dB toward " +
                   targetLufs + " LUFS (TP headroom " + headDb.toFixed(2) + " dB)");
      }
      if (deps.truepeak) {
        var tp = deps.truepeak.processTruePeakLimiter(out, sr,
          { ceilingDb: ceilingDb });
        if (tp && tp.channels) {
          out = tp.channels.map(function (x) { return Float64Array.from(x.slice(0, n)); });
          notes.push("TP limiter ceiling " + ceilingDb + " dBTP, GR max " +
            (tp.stats ? tp.stats.maxGainReductionDb.toFixed(2) : "?") + " dB");
        }
      } else notes.push("TP limiter module missing — ceiling is gain-only");
      if (opts.dither === true) { out = dither16(out, opts.ditherSeed); notes.push("TPDF dither 16-bit (explicit)"); }
      return { channels: out, detail: notes.join("; ") };
    });

    var finalMeasure = measure(cur, sr, deps);
    return {
      applied: true, channels: cur, sampleRate: sr,
      targetLufs: targetLufs, ceilingDb: ceilingDb,
      input: inputMeasure, output: finalMeasure,
      scoreBefore: score(inputMeasure, targetLufs, ceilingDb),
      scoreAfter: score(finalMeasure, targetLufs, ceilingDb),
      /* A/B: play the ORIGINAL at this gain to loudness-match AUTO */
      abOriginalGainDb: loudnessMatchGainDb(inputMeasure.loudnessDb, finalMeasure.loudnessDb),
      stages: log, version: VERSION
    };
  }

  function runAutoOptimal(chans, sr, opts) {
    var gen = stagePlan(chans, sr, opts), step;
    do { step = gen.next(); } while (!step.done);
    return step.value;
  }
  /* Chunked between stages: real stage progress (k of 8), cancellable
   * between stages. In the page this runs inside the worker queue;
   * cancellation there terminates/respawns per the queue contract. */
  function runAutoOptimalAsync(chans, sr, opts, hooks) {
    hooks = hooks || {};
    var gen = stagePlan(chans, sr, opts);
    function next() {
      if (hooks.token && hooks.token.cancelled) {
        var e = new Error("auto-optimal cancelled");
        e.code = "FLOWDAW_CANCELLED"; throw e;
      }
      var step = gen.next();
      if (step.done) return Promise.resolve(step.value);
      if (hooks.onStage) hooks.onStage(step.value);
      return new Promise(function (res) { setTimeout(res, 0); }).then(next);
    }
    return Promise.resolve().then(next);
  }
  /* Apply OPTIMAL_DEFAULTS through a getter; returns applied ids. */
  function applyOptimalDefaults(getEl) {
    var applied = [];
    Object.keys(OPTIMAL_DEFAULTS).forEach(function (id) {
      var el = getEl && getEl(id);
      if (el) { el.value = String(OPTIMAL_DEFAULTS[id]); applied.push(id); }
    });
    return applied;
  }
  return { VERSION: VERSION, STAGES: STAGES,
    OPTIMAL_DEFAULTS: OPTIMAL_DEFAULTS,
    applyOptimalDefaults: applyOptimalDefaults,
    measure: measure, score: score, dither16: dither16,
    loudnessMatchGainDb: loudnessMatchGainDb,
    runAutoOptimal: runAutoOptimal,
    runAutoOptimalAsync: runAutoOptimalAsync };
});
