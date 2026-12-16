/*
 * FlowDAW step sequencer / drum pattern core.
 *
 * Pure, inspectable control-rate logic: no DOM, no audio rendering, no
 * timers, no unseeded randomness. A UI or audio scheduler consumes
 * schedule() events and owns playback; this module owns pattern state,
 * timing math, Euclidean generation and seeded randomisation only.
 * Latency: none (not in the audio path). schedule() allocates one event
 * object per active step per loop; call it at control rate, not per sample.
 * All loops are bounded by pattern length (16/32), lane count (4) and the
 * clamped loop count (<= 64).
 *
 * Timing contract (16th-note steps, 4 steps per beat):
 *   stepDurationSeconds(bpm)        = 60 / (bpm * 4), bpm clamped [20, 300],
 *                                     non-finite/non-number bpm -> 120.
 *   stepTimeSeconds(step, bpm, swing)
 *                                   = step * stepDur
 *                                     + (step odd ? swing * stepDur / 3 : 0)
 *   swing in [0, 1]: 0 = straight, 1 = full triplet (odd 16th lands on the
 *   triplet grid, 4/3 steps into its pair). Even steps never move and a
 *   swung odd step always stays before the next even step.
 *
 * Euclidean contract: euclidean(pulses, steps, rotation) uses the Bresenham
 * form  on(i) <=> ((i * pulses) mod steps) < pulses  (pulse on step 0 when
 * pulses > 0), then rotates right by `rotation`. Pulse count is exact and
 * inter-pulse gaps differ by at most 1 (maximally even).
 *
 * Random contract: mulberry32 PRNG seeded by `seed` (non-finite -> 1).
 * Draw order is lane-major (kick, snare, hat, clap), step ascending:
 * one draw decides on/off against density; an on-step then draws velocity
 * = 0.55 + 0.45 * draw and accent = draw < 0.15. Same seed + density +
 * length always reproduces the identical pattern.
 *
 * Sanitisation contract: fromJSON()/sanitizePattern() never throw and
 * always return a valid pattern (length 16 or 32, boolean on/accent,
 * velocity finite in [0, 1]). `on`/`accent` accept only true or 1;
 * invalid velocity becomes the default 0.8, finite velocity is clamped.
 * Direct method calls with a bad lane/index/length throw instead, so UI
 * programming errors surface rather than silently doing nothing.
 */
(function (global) {
  "use strict";

  var LANES = Object.freeze(["kick", "snare", "hat", "clap"]);
  var LENGTHS = Object.freeze([16, 32]);
  var DEFAULT_VELOCITY = 0.8;
  var ACCENT_BOOST = 1.25;
  var DEFAULT_BPM = 120, MIN_BPM = 20, MAX_BPM = 300;
  var STEPS_PER_BEAT = 4;
  var MAX_LOOPS = 64;
  var MAX_EUCLIDEAN_STEPS = 256;
  var DEFAULT_DENSITY = Object.freeze({ kick: 0.3, snare: 0.2, hat: 0.5, clap: 0.15 });

  function isFiniteNumber(v) { return typeof v === "number" && Number.isFinite(v); }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function sanitizeVelocity(v) {
    return isFiniteNumber(v) ? clamp(v, 0, 1) : DEFAULT_VELOCITY;
  }
  function sanitizeFlag(v) { return v === true || v === 1; }
  function sanitizeBpm(bpm) {
    return isFiniteNumber(bpm) ? clamp(bpm, MIN_BPM, MAX_BPM) : DEFAULT_BPM;
  }
  function sanitizeSwing(swing) {
    return isFiniteNumber(swing) ? clamp(swing, 0, 1) : 0;
  }
  function sanitizeLength(v) { return v === 32 ? 32 : 16; }

  function emptyStep() { return { on: false, velocity: DEFAULT_VELOCITY, accent: false }; }

  function sanitizeStep(raw) {
    try {
      if (!raw || typeof raw !== "object") return emptyStep();
      return {
        on: sanitizeFlag(raw.on),
        velocity: sanitizeVelocity(raw.velocity),
        accent: sanitizeFlag(raw.accent),
      };
    } catch (e) {
      return emptyStep(); // hostile getter etc.
    }
  }

  // Plain-data valid pattern from anything. Bounded: reads at most
  // `length` entries per known lane; unknown lanes are dropped.
  function sanitizePattern(input) {
    var length = 16, rawLanes = null;
    try {
      if (input && typeof input === "object") {
        length = sanitizeLength(input.length);
        rawLanes = input.lanes;
      }
    } catch (e) { length = 16; rawLanes = null; }
    var lanes = {};
    for (var li = 0; li < LANES.length; li++) {
      var lane = LANES[li], raw = null;
      try {
        if (rawLanes && typeof rawLanes === "object") raw = rawLanes[lane];
      } catch (e) { raw = null; }
      var steps = new Array(length);
      for (var i = 0; i < length; i++) {
        var rawStep;
        try { rawStep = Array.isArray(raw) ? raw[i] : undefined; }
        catch (e) { rawStep = undefined; }
        steps[i] = sanitizeStep(rawStep);
      }
      lanes[lane] = steps;
    }
    return { length: length, lanes: lanes };
  }

  function effectiveVelocity(step) {
    var s = sanitizeStep(step);
    if (!s.on) return 0;
    return clamp(s.velocity * (s.accent ? ACCENT_BOOST : 1), 0, 1);
  }

  function stepDurationSeconds(bpm) {
    return 60 / (sanitizeBpm(bpm) * STEPS_PER_BEAT);
  }

  function stepTimeSeconds(step, bpm, swing) {
    var idx = isFiniteNumber(step) ? clamp(Math.floor(step), 0, 10000000) : 0;
    var dur = stepDurationSeconds(bpm);
    var delay = idx % 2 === 1 ? (sanitizeSwing(swing) * dur) / 3 : 0;
    return idx * dur + delay;
  }

  function patternDurationSeconds(length, bpm) {
    return sanitizeLength(length) * stepDurationSeconds(bpm);
  }

  function euclidean(pulses, steps, rotation) {
    var n = isFiniteNumber(steps) && Math.floor(steps) >= 1
      ? Math.min(Math.floor(steps), MAX_EUCLIDEAN_STEPS) : 16;
    var p = isFiniteNumber(pulses) ? clamp(Math.floor(pulses), 0, n) : 0;
    var rot = isFiniteNumber(rotation) ? Math.floor(rotation) : 0;
    rot = ((rot % n) + n) % n;
    var out = new Array(n);
    for (var i = 0; i < n; i++) {
      var src = (((i - rot) % n) + n) % n; // rotate right by rot
      out[i] = (src * p) % n < p;
    }
    return out;
  }

  // mulberry32: 32-bit seeded PRNG, returns doubles in [0, 1).
  function makeRng(seed) {
    var state = (isFiniteNumber(seed) ? Math.floor(seed) : 1) >>> 0;
    return function () {
      state = (state + 0x6d2b79f5) >>> 0;
      var t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function resolveDensity(density, lane) {
    try {
      if (isFiniteNumber(density)) return clamp(density, 0, 1);
      if (density && typeof density === "object" && isFiniteNumber(density[lane])) {
        return clamp(density[lane], 0, 1);
      }
    } catch (e) { /* fall through to default */ }
    return DEFAULT_DENSITY[lane];
  }

  function DrumPattern(init) {
    var clean = sanitizePattern(init);
    this._length = clean.length;
    this._lanes = clean.lanes;
  }

  Object.defineProperty(DrumPattern.prototype, "length", {
    get: function () { return this._length; },
  });

  DrumPattern.prototype._checkLane = function (lane) {
    if (LANES.indexOf(lane) === -1) throw new RangeError("unknown drum lane: " + String(lane));
  };
  DrumPattern.prototype._checkIndex = function (index) {
    if (!Number.isInteger(index) || index < 0 || index >= this._length) {
      throw new RangeError("step index out of range: " + String(index));
    }
  };

  DrumPattern.prototype.getStep = function (lane, index) {
    this._checkLane(lane); this._checkIndex(index);
    var s = this._lanes[lane][index];
    return { on: s.on, velocity: s.velocity, accent: s.accent };
  };

  DrumPattern.prototype.steps = function (lane) {
    this._checkLane(lane);
    return this._lanes[lane].map(function (s) {
      return { on: s.on, velocity: s.velocity, accent: s.accent };
    });
  };

  DrumPattern.prototype.toggle = function (lane, index) {
    this._checkLane(lane); this._checkIndex(index);
    var s = this._lanes[lane][index];
    s.on = !s.on;
    return s.on;
  };

  // Partial update: only keys present in `patch` change.
  DrumPattern.prototype.setStep = function (lane, index, patch) {
    this._checkLane(lane); this._checkIndex(index);
    var s = this._lanes[lane][index];
    if (patch && typeof patch === "object") {
      if ("on" in patch) s.on = sanitizeFlag(patch.on);
      if ("velocity" in patch) s.velocity = sanitizeVelocity(patch.velocity);
      if ("accent" in patch) s.accent = sanitizeFlag(patch.accent);
    }
    return this.getStep(lane, index);
  };

  DrumPattern.prototype.setVelocity = function (lane, index, velocity) {
    return this.setStep(lane, index, { velocity: velocity });
  };
  DrumPattern.prototype.setAccent = function (lane, index, accent) {
    return this.setStep(lane, index, { accent: accent });
  };

  // 16 -> 32 pads with empty steps; 32 -> 16 truncates the second bar.
  DrumPattern.prototype.setLength = function (length) {
    if (length !== 16 && length !== 32) {
      throw new RangeError("pattern length must be 16 or 32: " + String(length));
    }
    if (length === this._length) return this._length;
    for (var li = 0; li < LANES.length; li++) {
      var steps = this._lanes[LANES[li]];
      if (length > steps.length) {
        while (steps.length < length) steps.push(emptyStep());
      } else {
        steps.length = length;
      }
    }
    this._length = length;
    return this._length;
  };

  DrumPattern.prototype.clone = function () { return new DrumPattern(this.toJSON()); };

  DrumPattern.prototype.copyLane = function (from, to) {
    this._checkLane(from); this._checkLane(to);
    this._lanes[to] = this.steps(from);
  };

  DrumPattern.prototype.copyFirstHalfToSecond = function () {
    if (this._length !== 32) throw new RangeError("copyFirstHalfToSecond needs length 32");
    for (var li = 0; li < LANES.length; li++) {
      var steps = this._lanes[LANES[li]];
      for (var i = 0; i < 16; i++) {
        var s = steps[i];
        steps[i + 16] = { on: s.on, velocity: s.velocity, accent: s.accent };
      }
    }
  };

  DrumPattern.prototype.clear = function (lane) {
    if (lane === undefined) {
      for (var li = 0; li < LANES.length; li++) this.clear(LANES[li]);
      return;
    }
    this._checkLane(lane);
    this._lanes[lane] = Array.from({ length: this._length }, emptyStep);
  };

  DrumPattern.prototype.applyEuclidean = function (lane, pulses, options) {
    this._checkLane(lane);
    var opts = options && typeof options === "object" ? options : {};
    var velocity = "velocity" in opts ? sanitizeVelocity(opts.velocity) : DEFAULT_VELOCITY;
    var accent = sanitizeFlag(opts.accent);
    var pat = euclidean(pulses, this._length, opts.rotation);
    this._lanes[lane] = pat.map(function (on) {
      return { on: on, velocity: velocity, accent: on && accent };
    });
  };

  DrumPattern.prototype.randomize = function (options) {
    var opts = options && typeof options === "object" ? options : {};
    var rng = makeRng(opts.seed);
    for (var li = 0; li < LANES.length; li++) {
      var lane = LANES[li];
      var density = resolveDensity(opts.density, lane);
      var steps = this._lanes[lane];
      for (var i = 0; i < this._length; i++) {
        if (rng() < density) {
          steps[i] = { on: true, velocity: 0.55 + 0.45 * rng(), accent: rng() < 0.15 };
        } else {
          steps[i] = emptyStep();
        }
      }
    }
    return this;
  };

  DrumPattern.prototype.toJSON = function () {
    var lanes = {};
    for (var li = 0; li < LANES.length; li++) lanes[LANES[li]] = this.steps(LANES[li]);
    return { length: this._length, lanes: lanes };
  };

  DrumPattern.fromJSON = function (data) { return new DrumPattern(data); };

  // Events for active steps, sorted by time then lane order.
  // options: { bpm, swing, startTime >= 0, loops clamped [1, 64] }.
  function schedule(pattern, options) {
    var clean;
    try {
      clean = pattern instanceof DrumPattern ? pattern.toJSON() : sanitizePattern(pattern);
    } catch (e) { clean = sanitizePattern(null); }
    var opts = options && typeof options === "object" ? options : {};
    var bpm, swing, startTime, loops;
    try {
      bpm = sanitizeBpm(opts.bpm);
      swing = sanitizeSwing(opts.swing);
      startTime = isFiniteNumber(opts.startTime) ? Math.max(0, opts.startTime) : 0;
      loops = isFiniteNumber(opts.loops) ? clamp(Math.floor(opts.loops), 1, MAX_LOOPS) : 1;
    } catch (e) { bpm = DEFAULT_BPM; swing = 0; startTime = 0; loops = 1; }
    var barDur = patternDurationSeconds(clean.length, bpm);
    var events = [];
    for (var loop = 0; loop < loops; loop++) {
      for (var step = 0; step < clean.length; step++) {
        for (var li = 0; li < LANES.length; li++) {
          var s = clean.lanes[LANES[li]][step];
          if (!s.on) continue;
          events.push({
            lane: LANES[li],
            step: step,
            loop: loop,
            time: startTime + loop * barDur + stepTimeSeconds(step, bpm, swing),
            velocity: effectiveVelocity(s),
            accent: s.accent,
          });
        }
      }
    }
    var laneRank = { kick: 0, snare: 1, hat: 2, clap: 3 };
    events.sort(function (a, b) {
      return a.time - b.time || laneRank[a.lane] - laneRank[b.lane] || a.loop - b.loop;
    });
    return events;
  }

  var api = {
    LANES: LANES,
    LENGTHS: LENGTHS,
    DEFAULT_VELOCITY: DEFAULT_VELOCITY,
    ACCENT_BOOST: ACCENT_BOOST,
    DrumPattern: DrumPattern,
    sanitizePattern: sanitizePattern,
    effectiveVelocity: effectiveVelocity,
    stepDurationSeconds: stepDurationSeconds,
    stepTimeSeconds: stepTimeSeconds,
    patternDurationSeconds: patternDurationSeconds,
    euclidean: euclidean,
    makeRng: makeRng,
    schedule: schedule,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.FlowDAWSequencer = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
