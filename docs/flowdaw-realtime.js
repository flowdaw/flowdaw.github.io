// FlowDAW realtime insert preview (WebAudio).
//
// HONEST SCOPE: this is a *preview* chain only. It lets a listener hear an
// approximate EQ + dynamics insert while audio plays. It is NOT the render:
// the offline Apply path remains the render truth, and what is heard here
// must never be claimed sample-identical to an offline render (different
// biquad/compressor implementations, no lookahead, no true-peak stage).
// Spectral processing and repair are NOT realtime here and are not offered
// by this module at all.
//
// Wet path graph order (the insert):
//   source -> inputGain -> eq (BiquadFilter) -> compressor
//          (DynamicsCompressor) -> wetGain -> analyser -> masterGain
// Bypass is a true dry path, not a neutralised wet path:
//   inputGain -> dryGain -> analyser
// Bypass crossfades wetGain/dryGain with setTargetAtTime (exponential
// smoothing, tau = BYPASS_TAU_SEC) so toggling does not click. Every
// parameter change likewise uses setTargetAtTime; no AudioParam .value is
// assigned directly after creation, so no change is instantaneous.
//
// Latency is declared, never invented: baseLatency/outputLatency are read
// from the context only when the context actually provides finite,
// non-negative numbers; otherwise they are null (unknown). The insert's own
// group delay (biquad phase, compressor behaviour) is frequency/level
// dependent and is not exposed by WebAudio, so it is reported as null too.
(function (root) {
  "use strict";

  var PARAM_TAU_SEC = 0.02;   // smoothing time constant for parameter moves
  var BYPASS_TAU_SEC = 0.02;  // ~5 tau = 100 ms to settle a bypass toggle

  var EQ_TYPES = ["peaking", "lowshelf", "highshelf", "lowpass", "highpass", "bandpass", "notch", "allpass"];

  var RANGES = {
    inputGainDb: [-48, 24],
    masterGainDb: [-60, 12],
    eqFrequencyHz: [20, 20000],
    eqGainDb: [-24, 24],
    eqQ: [0.1, 18],
    compThresholdDb: [-60, 0],
    compRatio: [1, 20],
    compAttackSec: [0, 1],
    compReleaseSec: [0, 1],
    compKneeDb: [0, 40],
    analyserSmoothing: [0, 1]
  };

  var DEFAULTS = {
    inputGainDb: 0,
    masterGainDb: 0,
    bypassed: false,
    eq: { type: "peaking", frequencyHz: 1000, gainDb: 0, q: 1 },
    compressor: { thresholdDb: -24, ratio: 4, attackSec: 0.003, releaseSec: 0.25, kneeDb: 30 },
    analyser: { fftSize: 2048, smoothingTimeConstant: 0.8 }
  };

  var LIMITS = Object.freeze({
    previewOnly: true,
    renderTruth: "offline-apply",
    sampleIdenticalToRender: false,
    spectralRealtime: false,
    repairRealtime: false,
    truePeakRealtime: false,
    insertLatencyKnown: false
  });

  var GRAPH_ORDER = Object.freeze([
    "source", "inputGain", "eq", "compressor", "wetGain", "analyser", "masterGain"
  ]);
  var BYPASS_PATH = Object.freeze(["inputGain", "dryGain", "analyser"]);

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function inRange(v, range) { return isNum(v) && v >= range[0] && v <= range[1]; }
  function dbToLinear(db) { return Math.pow(10, db / 20); }

  // Reject unknown keys: a typo'd option must fail closed, not silently
  // preview something other than what was asked for.
  function keysOk(obj, allowed) {
    var ks = Object.keys(obj);
    for (var i = 0; i < ks.length; i++) if (allowed.indexOf(ks[i]) === -1) return false;
    return true;
  }

  function validFftSize(v) {
    return typeof v === "number" && isFinite(v) && Math.floor(v) === v &&
      v >= 32 && v <= 32768 && (v & (v - 1)) === 0;
  }

  // Merge + validate options atomically. Returns a complete config or null.
  // Nothing is created or mutated when this returns null.
  function validateConfig(opts, sampleRate) {
    if (opts === undefined) opts = {};
    if (!isObj(opts)) return null;
    if (!keysOk(opts, ["inputGainDb", "masterGainDb", "bypassed", "eq", "compressor", "analyser"])) return null;

    var cfg = {
      inputGainDb: DEFAULTS.inputGainDb,
      masterGainDb: DEFAULTS.masterGainDb,
      bypassed: DEFAULTS.bypassed,
      eq: { type: DEFAULTS.eq.type, frequencyHz: DEFAULTS.eq.frequencyHz, gainDb: DEFAULTS.eq.gainDb, q: DEFAULTS.eq.q },
      compressor: {
        thresholdDb: DEFAULTS.compressor.thresholdDb, ratio: DEFAULTS.compressor.ratio,
        attackSec: DEFAULTS.compressor.attackSec, releaseSec: DEFAULTS.compressor.releaseSec,
        kneeDb: DEFAULTS.compressor.kneeDb
      },
      analyser: { fftSize: DEFAULTS.analyser.fftSize, smoothingTimeConstant: DEFAULTS.analyser.smoothingTimeConstant }
    };

    if (opts.inputGainDb !== undefined) {
      if (!inRange(opts.inputGainDb, RANGES.inputGainDb)) return null;
      cfg.inputGainDb = opts.inputGainDb;
    }
    if (opts.masterGainDb !== undefined) {
      if (!inRange(opts.masterGainDb, RANGES.masterGainDb)) return null;
      cfg.masterGainDb = opts.masterGainDb;
    }
    if (opts.bypassed !== undefined) {
      if (typeof opts.bypassed !== "boolean") return null;
      cfg.bypassed = opts.bypassed;
    }
    if (opts.eq !== undefined) {
      if (!isObj(opts.eq) || !keysOk(opts.eq, ["type", "frequencyHz", "gainDb", "q"])) return null;
      if (opts.eq.type !== undefined) {
        if (EQ_TYPES.indexOf(opts.eq.type) === -1) return null;
        cfg.eq.type = opts.eq.type;
      }
      if (opts.eq.frequencyHz !== undefined) {
        if (!inRange(opts.eq.frequencyHz, RANGES.eqFrequencyHz)) return null;
        cfg.eq.frequencyHz = opts.eq.frequencyHz;
      }
      if (opts.eq.gainDb !== undefined) {
        if (!inRange(opts.eq.gainDb, RANGES.eqGainDb)) return null;
        cfg.eq.gainDb = opts.eq.gainDb;
      }
      if (opts.eq.q !== undefined) {
        if (!inRange(opts.eq.q, RANGES.eqQ)) return null;
        cfg.eq.q = opts.eq.q;
      }
    }
    // A biquad at/above Nyquist is not the filter that was asked for.
    if (isNum(sampleRate) && sampleRate > 0 && cfg.eq.frequencyHz >= sampleRate / 2) return null;

    if (opts.compressor !== undefined) {
      var c = opts.compressor;
      if (!isObj(c) || !keysOk(c, ["thresholdDb", "ratio", "attackSec", "releaseSec", "kneeDb"])) return null;
      if (c.thresholdDb !== undefined) { if (!inRange(c.thresholdDb, RANGES.compThresholdDb)) return null; cfg.compressor.thresholdDb = c.thresholdDb; }
      if (c.ratio !== undefined) { if (!inRange(c.ratio, RANGES.compRatio)) return null; cfg.compressor.ratio = c.ratio; }
      if (c.attackSec !== undefined) { if (!inRange(c.attackSec, RANGES.compAttackSec)) return null; cfg.compressor.attackSec = c.attackSec; }
      if (c.releaseSec !== undefined) { if (!inRange(c.releaseSec, RANGES.compReleaseSec)) return null; cfg.compressor.releaseSec = c.releaseSec; }
      if (c.kneeDb !== undefined) { if (!inRange(c.kneeDb, RANGES.compKneeDb)) return null; cfg.compressor.kneeDb = c.kneeDb; }
    }
    if (opts.analyser !== undefined) {
      var a = opts.analyser;
      if (!isObj(a) || !keysOk(a, ["fftSize", "smoothingTimeConstant"])) return null;
      if (a.fftSize !== undefined) { if (!validFftSize(a.fftSize)) return null; cfg.analyser.fftSize = a.fftSize; }
      if (a.smoothingTimeConstant !== undefined) {
        if (!inRange(a.smoothingTimeConstant, RANGES.analyserSmoothing)) return null;
        cfg.analyser.smoothingTimeConstant = a.smoothingTimeConstant;
      }
    }
    return cfg;
  }

  // Declared latency only. A component the context does not provide as a
  // finite, non-negative number is null; the total is null unless BOTH
  // components are known (a partial sum would understate the truth).
  function estimateLatency(ctx) {
    var base = null, output = null;
    if (isObj(ctx) || (ctx !== null && typeof ctx === "object")) {
      if (isNum(ctx.baseLatency) && ctx.baseLatency >= 0) base = ctx.baseLatency;
      if (isNum(ctx.outputLatency) && ctx.outputLatency >= 0) output = ctx.outputLatency;
    }
    var both = base !== null && output !== null;
    return {
      baseLatencySec: base,
      outputLatencySec: output,
      totalSec: both ? base + output : null,
      known: both,
      partial: !both && (base !== null || output !== null),
      // The insert's own delay is not exposed by WebAudio: unknown, not 0.
      insertLatencySec: null,
      insertLatencyKnown: false,
      source: both ? "AudioContext.baseLatency+outputLatency" : "unknown"
    };
  }

  function paramOk(p) {
    return isObj(p) && typeof p.setTargetAtTime === "function" &&
      typeof p.setValueAtTime === "function";
  }
  function nodeOk(n) {
    return n !== null && typeof n === "object" &&
      typeof n.connect === "function" && typeof n.disconnect === "function";
  }
  function safeDisconnect(node, arg) {
    try { if (arg !== undefined) node.disconnect(arg); else node.disconnect(); } catch (e) { /* keep disposing the rest */ }
  }

  function createInsertChain(ctx, opts) {
    // Fail closed on a hostile/absent context before creating anything.
    if (ctx === null || typeof ctx !== "object") return null;
    if (typeof ctx.createGain !== "function" ||
        typeof ctx.createBiquadFilter !== "function" ||
        typeof ctx.createDynamicsCompressor !== "function" ||
        typeof ctx.createAnalyser !== "function") return null;
    if (!isNum(ctx.currentTime) || ctx.currentTime < 0) return null;

    var cfg = validateConfig(opts, ctx.sampleRate);
    if (!cfg) return null;

    var created = [];
    function track(node) { created.push(node); return node; }
    function cleanup() {
      for (var i = created.length - 1; i >= 0; i--) safeDisconnect(created[i]);
      created = [];
    }

    var input, eq, comp, wet, dry, analyser, master;
    try {
      input = track(ctx.createGain());
      eq = track(ctx.createBiquadFilter());
      comp = track(ctx.createDynamicsCompressor());
      wet = track(ctx.createGain());
      dry = track(ctx.createGain());
      analyser = track(ctx.createAnalyser());
      master = track(ctx.createGain());
    } catch (e) { cleanup(); return null; }

    var nodes = [input, eq, comp, wet, dry, analyser, master];
    for (var i = 0; i < nodes.length; i++) if (!nodeOk(nodes[i])) { cleanup(); return null; }
    if (!paramOk(input.gain) || !paramOk(master.gain) || !paramOk(wet.gain) || !paramOk(dry.gain) ||
        !paramOk(eq.frequency) || !paramOk(eq.gain) || !paramOk(eq.Q) ||
        !paramOk(comp.threshold) || !paramOk(comp.ratio) || !paramOk(comp.attack) ||
        !paramOk(comp.release) || !paramOk(comp.knee)) { cleanup(); return null; }

    var now = ctx.currentTime;
    try {
      eq.type = cfg.eq.type;
      analyser.fftSize = cfg.analyser.fftSize;
      analyser.smoothingTimeConstant = cfg.analyser.smoothingTimeConstant;
      // Initial values are scheduled, never assigned to .value directly.
      input.gain.setValueAtTime(dbToLinear(cfg.inputGainDb), now);
      eq.frequency.setValueAtTime(cfg.eq.frequencyHz, now);
      eq.gain.setValueAtTime(cfg.eq.gainDb, now);
      eq.Q.setValueAtTime(cfg.eq.q, now);
      comp.threshold.setValueAtTime(cfg.compressor.thresholdDb, now);
      comp.ratio.setValueAtTime(cfg.compressor.ratio, now);
      comp.attack.setValueAtTime(cfg.compressor.attackSec, now);
      comp.release.setValueAtTime(cfg.compressor.releaseSec, now);
      comp.knee.setValueAtTime(cfg.compressor.kneeDb, now);
      wet.gain.setValueAtTime(cfg.bypassed ? 0 : 1, now);
      dry.gain.setValueAtTime(cfg.bypassed ? 1 : 0, now);
      master.gain.setValueAtTime(dbToLinear(cfg.masterGainDb), now);

      // Wet insert path, in declared order, then the dry bypass tap.
      input.connect(eq);
      eq.connect(comp);
      comp.connect(wet);
      wet.connect(analyser);
      input.connect(dry);
      dry.connect(analyser);
      analyser.connect(master);
    } catch (e) { cleanup(); return null; }

    var disposed = false;
    var connectedSource = null;
    var connectedDestination = null;
    var state = {
      inputGainDb: cfg.inputGainDb,
      masterGainDb: cfg.masterGainDb,
      bypassed: cfg.bypassed,
      eq: { type: cfg.eq.type, frequencyHz: cfg.eq.frequencyHz, gainDb: cfg.eq.gainDb, q: cfg.eq.q },
      compressor: {
        thresholdDb: cfg.compressor.thresholdDb, ratio: cfg.compressor.ratio,
        attackSec: cfg.compressor.attackSec, releaseSec: cfg.compressor.releaseSec,
        kneeDb: cfg.compressor.kneeDb
      },
      analyser: { fftSize: cfg.analyser.fftSize, smoothingTimeConstant: cfg.analyser.smoothingTimeConstant }
    };

    function smooth(param, value, tau) {
      param.setTargetAtTime(value, ctx.currentTime, tau || PARAM_TAU_SEC);
    }

    var chain = {
      // Exposed for metering/wiring inspection. Callers must not rewire
      // these nodes; dispose() disconnects every one of them regardless.
      nodes: Object.freeze({
        input: input, eq: eq, compressor: comp, wetGain: wet,
        dryGain: dry, analyser: analyser, master: master
      }),

      connectSource: function (source) {
        if (disposed || connectedSource !== null || !nodeOk(source)) return false;
        try { source.connect(input); } catch (e) { return false; }
        connectedSource = source;
        return true;
      },

      connectDestination: function (destination) {
        if (disposed || connectedDestination !== null) return false;
        var dest = destination === undefined ? ctx.destination : destination;
        if (dest === null || typeof dest !== "object") return false;
        try { master.connect(dest); } catch (e) { return false; }
        connectedDestination = dest;
        return true;
      },

      // Click-free bypass: crossfade wet/dry, never an instant switch.
      setBypass: function (bypassed) {
        if (disposed || typeof bypassed !== "boolean") return false;
        if (bypassed === state.bypassed) return true; // no redundant ramp
        try {
          smooth(wet.gain, bypassed ? 0 : 1, BYPASS_TAU_SEC);
          smooth(dry.gain, bypassed ? 1 : 0, BYPASS_TAU_SEC);
        } catch (e) { return false; }
        state.bypassed = bypassed;
        return true;
      },

      setInputGainDb: function (db) {
        if (disposed || !inRange(db, RANGES.inputGainDb)) return false;
        try { smooth(input.gain, dbToLinear(db)); } catch (e) { return false; }
        state.inputGainDb = db;
        return true;
      },

      setMasterGainDb: function (db) {
        if (disposed || !inRange(db, RANGES.masterGainDb)) return false;
        try { smooth(master.gain, dbToLinear(db)); } catch (e) { return false; }
        state.masterGainDb = db;
        return true;
      },

      // Partial EQ update, validated atomically: a hostile field rejects
      // the whole update and schedules nothing.
      setEq: function (patch) {
        if (disposed || !isObj(patch) || !keysOk(patch, ["type", "frequencyHz", "gainDb", "q"])) return false;
        var next = { type: state.eq.type, frequencyHz: state.eq.frequencyHz, gainDb: state.eq.gainDb, q: state.eq.q };
        if (patch.type !== undefined) { if (EQ_TYPES.indexOf(patch.type) === -1) return false; next.type = patch.type; }
        if (patch.frequencyHz !== undefined) { if (!inRange(patch.frequencyHz, RANGES.eqFrequencyHz)) return false; next.frequencyHz = patch.frequencyHz; }
        if (patch.gainDb !== undefined) { if (!inRange(patch.gainDb, RANGES.eqGainDb)) return false; next.gainDb = patch.gainDb; }
        if (patch.q !== undefined) { if (!inRange(patch.q, RANGES.eqQ)) return false; next.q = patch.q; }
        if (isNum(ctx.sampleRate) && ctx.sampleRate > 0 && next.frequencyHz >= ctx.sampleRate / 2) return false;
        try {
          if (next.type !== state.eq.type) eq.type = next.type;
          if (patch.frequencyHz !== undefined) smooth(eq.frequency, next.frequencyHz);
          if (patch.gainDb !== undefined) smooth(eq.gain, next.gainDb);
          if (patch.q !== undefined) smooth(eq.Q, next.q);
        } catch (e) { return false; }
        state.eq = next;
        return true;
      },

      setCompressor: function (patch) {
        if (disposed || !isObj(patch) ||
            !keysOk(patch, ["thresholdDb", "ratio", "attackSec", "releaseSec", "kneeDb"])) return false;
        var next = {
          thresholdDb: state.compressor.thresholdDb, ratio: state.compressor.ratio,
          attackSec: state.compressor.attackSec, releaseSec: state.compressor.releaseSec,
          kneeDb: state.compressor.kneeDb
        };
        if (patch.thresholdDb !== undefined) { if (!inRange(patch.thresholdDb, RANGES.compThresholdDb)) return false; next.thresholdDb = patch.thresholdDb; }
        if (patch.ratio !== undefined) { if (!inRange(patch.ratio, RANGES.compRatio)) return false; next.ratio = patch.ratio; }
        if (patch.attackSec !== undefined) { if (!inRange(patch.attackSec, RANGES.compAttackSec)) return false; next.attackSec = patch.attackSec; }
        if (patch.releaseSec !== undefined) { if (!inRange(patch.releaseSec, RANGES.compReleaseSec)) return false; next.releaseSec = patch.releaseSec; }
        if (patch.kneeDb !== undefined) { if (!inRange(patch.kneeDb, RANGES.compKneeDb)) return false; next.kneeDb = patch.kneeDb; }
        try {
          if (patch.thresholdDb !== undefined) smooth(comp.threshold, next.thresholdDb);
          if (patch.ratio !== undefined) smooth(comp.ratio, next.ratio);
          if (patch.attackSec !== undefined) smooth(comp.attack, next.attackSec);
          if (patch.releaseSec !== undefined) smooth(comp.release, next.releaseSec);
          if (patch.kneeDb !== undefined) smooth(comp.knee, next.kneeDb);
        } catch (e) { return false; }
        state.compressor = next;
        return true;
      },

      latency: function () { return estimateLatency(ctx); },

      state: function () {
        return {
          inputGainDb: state.inputGainDb,
          masterGainDb: state.masterGainDb,
          bypassed: state.bypassed,
          eq: { type: state.eq.type, frequencyHz: state.eq.frequencyHz, gainDb: state.eq.gainDb, q: state.eq.q },
          compressor: {
            thresholdDb: state.compressor.thresholdDb, ratio: state.compressor.ratio,
            attackSec: state.compressor.attackSec, releaseSec: state.compressor.releaseSec,
            kneeDb: state.compressor.kneeDb
          },
          analyser: { fftSize: state.analyser.fftSize, smoothingTimeConstant: state.analyser.smoothingTimeConstant },
          disposed: disposed,
          sourceConnected: connectedSource !== null,
          destinationConnected: connectedDestination !== null
        };
      },

      describe: function () {
        return {
          graphOrder: GRAPH_ORDER.slice(),
          bypassPath: BYPASS_PATH.slice(),
          previewOnly: LIMITS.previewOnly,
          renderTruth: LIMITS.renderTruth,
          sampleIdenticalToRender: LIMITS.sampleIdenticalToRender,
          spectralRealtime: LIMITS.spectralRealtime,
          repairRealtime: LIMITS.repairRealtime,
          truePeakRealtime: LIMITS.truePeakRealtime,
          latency: estimateLatency(ctx),
          state: chain.state()
        };
      },

      // Disconnect source tap and every created node exactly once.
      // Idempotent: a second call disconnects nothing and returns false.
      // One node's disconnect throwing must not leak the rest.
      dispose: function () {
        if (disposed) return false;
        disposed = true;
        if (connectedSource !== null) safeDisconnect(connectedSource, input);
        connectedSource = null;
        connectedDestination = null;
        for (var j = nodes.length - 1; j >= 0; j--) safeDisconnect(nodes[j]);
        return true;
      }
    };
    return chain;
  }

  var api = {
    createInsertChain: createInsertChain,
    estimateLatency: estimateLatency,
    dbToLinear: dbToLinear,
    PARAM_TAU_SEC: PARAM_TAU_SEC,
    BYPASS_TAU_SEC: BYPASS_TAU_SEC,
    EQ_TYPES: Object.freeze(EQ_TYPES.slice()),
    RANGES: RANGES,
    DEFAULTS: DEFAULTS,
    LIMITS: LIMITS,
    GRAPH_ORDER: GRAPH_ORDER,
    BYPASS_PATH: BYPASS_PATH
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWRealtime = api;
})(typeof self !== "undefined" ? self : this);
