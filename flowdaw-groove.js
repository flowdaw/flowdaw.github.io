/*
 * FlowDAW groove/humanize pipeline — pure, deterministic, no DOM/audio.
 * Browser-global port of the standalone groove-offset + groove-velocity
 * + humanize-seed composition (golden vectors pinned in
 * tests/test_groove_wiring.mjs against that module's outputs).
 *
 * Fixed order, stated: 1. groove-offset timing (nearest step of the
 * ORIGINAL beat), 2. groove-velocity scale (nearest step of the
 * ORIGINAL beat, never the grooved beat), 3. humanize-seed jitter by
 * event index, last. Each stage optional; absent = neutral provenance
 * (grooveOffset 0, velocityScale 1, jitter 0). Groove+velocity must
 * share stepBeats AND cycle length — mismatch REJECTED, never
 * resampled. IDENTITY: no stages / amount 0 / seed 0 = exact
 * pass-through. HARD bounds fail-closed ({ok:false,error}), nothing
 * clamped/coerced/sorted: any stage overflow rejects the WHOLE batch;
 * distinct beats stay strictly ordered, equal-beat chords may spread.
 * Provenance fields are measured stage outputs. Latency: none
 * (control-rate scheduling, not the audio render path).
 *
 * applyToSchedule(events,{bpm,grooveAmount,humanizeAmount,seed})
 * adapts FlowDAWSequencer.schedule() events ({lane,step,time sec,
 * velocity 0..1}) using the 16-step PRESET below. Beats are shifted
 * by one full preset cycle (+4 beats) inside the pipeline so an
 * early first hit (negative jitter at beat 0) is not rejected; the
 * shift is a whole cycle, so step selection is unchanged, and the
 * returned time may be slightly negative (caller adds its start
 * buffer / loop wrap). Silent velocity<=0 events pass through
 * untouched; humanize index = position in the full event list.
 * Velocity 0..1 quantizes to MIDI round(v*127), minimum 1 for v>0
 * (quantization only; stage overflow still rejects, never clamps).
 * Humanize amounts: maxTimingBeats=0.03*humanizeAmount,
 * maxVelocityDelta=round(8*humanizeAmount); seed 0 = off.
 */
(function (global) {
  "use strict";
  var MAX_EVENTS = 8192, MAX_BEAT = 1e6, MAX_INDEX = 1e6;
  var MAX_SEED = 4294967295, MAX_TIMING_BEATS = 0.1, MAX_VELOCITY_DELTA = 32;
  var MAX_STEPS = 64, MAX_OFFSET_FRACTION = 0.45;
  var MIN_STEP_BEATS = 0.01, MAX_STEP_BEATS = 4;
  var MIN_SCALE = 0.05, MAX_SCALE = 2;
  var PRESET = Object.freeze({
    stepBeats: 0.25,
    offsets: Object.freeze([0, 0.018, 0.006, 0.024, 0, 0.018, 0.006, 0.024,
      0, 0.018, 0.006, 0.024, -0.006, 0.018, 0.006, 0.03]),
    scales: Object.freeze([1.06, 0.82, 0.94, 0.78, 1.04, 0.82, 0.94, 0.78,
      1.06, 0.82, 0.94, 0.78, 1.02, 0.85, 0.94, 0.72]),
  });
  function fin(x) { return typeof x === "number" && Number.isFinite(x); }
  function nz(x) { return x === 0 ? 0 : x; }
  function r9(x) { return nz(Math.round(x * 1e9) / 1e9); }
  function bad(error) { return { ok: false, error: error }; }
  function checkKeys(obj, keys, what) {
    for (var k in obj) if (Object.prototype.hasOwnProperty.call(obj, k)
      && keys.indexOf(k) < 0) return "unknown " + what + ": " + k;
    return null;
  }
  function hash32(seed, index, channel) {
    var h = (seed ^ Math.imul(index + 1, 0x9E3779B1)
      ^ Math.imul(channel + 1, 0x85EBCA6B)) >>> 0;
    h ^= h >>> 16; h = Math.imul(h, 0x7FEB352D);
    h ^= h >>> 15; h = Math.imul(h, 0x846CA68B);
    h ^= h >>> 16; return h >>> 0;
  }
  function createGrooveTemplate(opts) {
    if (!opts || typeof opts !== "object" || Array.isArray(opts))
      return bad("opts must be object");
    var ke = checkKeys(opts, ["stepBeats", "offsets", "amount"], "option");
    if (ke) return bad(ke);
    var stepBeats = opts.stepBeats, offsets = opts.offsets;
    var amount = opts.amount === undefined ? 1 : opts.amount;
    if (!fin(stepBeats) || stepBeats < MIN_STEP_BEATS || stepBeats > MAX_STEP_BEATS)
      return bad("stepBeats out of range");
    if (!Array.isArray(offsets) || offsets.length < 1 || offsets.length > MAX_STEPS)
      return bad("offsets must be array 1.." + MAX_STEPS);
    var maxOff = MAX_OFFSET_FRACTION * stepBeats;
    for (var i = 0; i < offsets.length; i++) {
      if (!fin(offsets[i])) return bad("offset[" + i + "] must be finite number");
      if (Math.abs(offsets[i]) > maxOff)
        return bad("offset[" + i + "] exceeds " + MAX_OFFSET_FRACTION + "*stepBeats");
    }
    if (!fin(amount) || amount < 0 || amount > 1) return bad("amount must be 0..1");
    var offs = Object.freeze(offsets.map(nz)), len = offs.length;
    function eff(k) { return r9(offs[k % len] * amount); }
    var template = Object.freeze({
      stepBeats: stepBeats, offsets: offs, amount: amount, length: len,
      applyToBeat: function (beat) {
        if (!fin(beat) || beat < 0 || beat > MAX_BEAT) return bad("beat out of range");
        var step = Math.round(beat / stepBeats); // ties round up (beat>=0)
        var out = r9(beat + eff(step));
        if (!fin(out) || out < 0 || out > MAX_BEAT)
          return bad("grooved beat out of range");
        return { ok: true, beat: out, step: step, offset: eff(step) };
      },
      serialize: function () {
        return { stepBeats: stepBeats, offsets: offs.slice(), amount: amount };
      },
    });
    return { ok: true, template: template };
  }
  function createVelocityTemplate(opts) {
    if (!opts || typeof opts !== "object" || Array.isArray(opts))
      return bad("opts must be object");
    var ke = checkKeys(opts, ["stepBeats", "scales", "amount"], "option");
    if (ke) return bad(ke);
    var stepBeats = opts.stepBeats, scales = opts.scales;
    var amount = opts.amount === undefined ? 1 : opts.amount;
    if (!fin(stepBeats) || stepBeats < MIN_STEP_BEATS || stepBeats > MAX_STEP_BEATS)
      return bad("stepBeats out of range");
    if (!Array.isArray(scales) || scales.length < 1 || scales.length > MAX_STEPS)
      return bad("scales must be array 1.." + MAX_STEPS);
    for (var i = 0; i < scales.length; i++) {
      if (!fin(scales[i])) return bad("scale[" + i + "] must be finite number");
      if (scales[i] < MIN_SCALE || scales[i] > MAX_SCALE)
        return bad("scale[" + i + "] out of range " + MIN_SCALE + ".." + MAX_SCALE);
    }
    if (!fin(amount) || amount < 0 || amount > 1) return bad("amount must be 0..1");
    var sc = Object.freeze(scales.map(nz)), len = sc.length;
    function eff(k) { return r9(1 + (sc[k % len] - 1) * amount); }
    var template = Object.freeze({
      stepBeats: stepBeats, scales: sc, amount: amount, length: len,
      applyAtBeat: function (beat, velocity) {
        if (!fin(beat) || beat < 0 || beat > MAX_BEAT) return bad("beat out of range");
        if (!Number.isInteger(velocity) || velocity < 1 || velocity > 127)
          return bad("velocity must be integer 1..127");
        var step = Math.round(beat / stepBeats);
        var scale = eff(step), out = Math.round(velocity * scale);
        if (out < 1 || out > 127)
          return bad("scaled velocity " + out + " out of range (never clamped)");
        return { ok: true, beat: beat, velocity: out, step: step, scale: scale };
      },
      serialize: function () {
        return { stepBeats: stepBeats, scales: sc.slice(), amount: amount };
      },
    });
    return { ok: true, template: template };
  }
  function createHumanizer(opts) {
    if (!opts || typeof opts !== "object" || Array.isArray(opts))
      return bad("opts must be object");
    var ke = checkKeys(opts, ["seed", "maxTimingBeats", "maxVelocityDelta"], "option");
    if (ke) return bad(ke);
    var seed = opts.seed;
    var maxTimingBeats = opts.maxTimingBeats === undefined ? 0 : opts.maxTimingBeats;
    var maxVelocityDelta = opts.maxVelocityDelta === undefined ? 0 : opts.maxVelocityDelta;
    if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED)
      return bad("seed must be integer 0.." + MAX_SEED);
    if (!fin(maxTimingBeats) || maxTimingBeats < 0 || maxTimingBeats > MAX_TIMING_BEATS)
      return bad("maxTimingBeats must be 0.." + MAX_TIMING_BEATS);
    if (!Number.isInteger(maxVelocityDelta) || maxVelocityDelta < 0
      || maxVelocityDelta > MAX_VELOCITY_DELTA)
      return bad("maxVelocityDelta must be integer 0.." + MAX_VELOCITY_DELTA);
    var identity = seed === 0 || (maxTimingBeats === 0 && maxVelocityDelta === 0);
    var humanizer = Object.freeze({
      seed: seed, maxTimingBeats: nz(maxTimingBeats),
      maxVelocityDelta: maxVelocityDelta,
      isIdentity: function () { return identity; },
      jitterAt: function (index) {
        if (!Number.isInteger(index) || index < 0 || index > MAX_INDEX)
          return bad("index must be integer 0.." + MAX_INDEX);
        if (seed === 0)
          return { ok: true, index: index, timingOffset: 0, velocityDelta: 0 };
        var ut = hash32(seed, index, 0) / 4294967296;
        var uv = hash32(seed, index, 1) / 4294967296;
        return { ok: true, index: index,
          timingOffset: r9((2 * ut - 1) * maxTimingBeats),
          velocityDelta: nz(Math.round((2 * uv - 1) * maxVelocityDelta)) };
      },
      applyToEvent: function (event, index) {
        if (!event || typeof event !== "object" || Array.isArray(event))
          return bad("event must be object");
        var eke = checkKeys(event, ["beat", "velocity"], "event key");
        if (eke) return bad(eke);
        var beat = event.beat, velocity = event.velocity;
        if (!fin(beat) || beat < 0 || beat > MAX_BEAT) return bad("beat out of range");
        if (!Number.isInteger(velocity) || velocity < 1 || velocity > 127)
          return bad("velocity must be integer 1..127");
        var j = humanizer.jitterAt(index);
        if (!j.ok) return j;
        var outBeat = r9(beat + j.timingOffset);
        if (outBeat < 0 || outBeat > MAX_BEAT)
          return bad("humanized beat out of range (never clamped)");
        var outVel = velocity + j.velocityDelta;
        if (outVel < 1 || outVel > 127)
          return bad("humanized velocity " + outVel + " out of range (never clamped)");
        return { ok: true, beat: outBeat, velocity: outVel, index: index,
          timingOffset: j.timingOffset, velocityDelta: j.velocityDelta };
      },
      serialize: function () {
        return { seed: seed, maxTimingBeats: nz(maxTimingBeats),
          maxVelocityDelta: maxVelocityDelta };
      },
    });
    return { ok: true, humanizer: humanizer };
  }
  function createGrooveHumanize(opts) {
    if (!opts || typeof opts !== "object" || Array.isArray(opts))
      return bad("opts must be object");
    var ke = checkKeys(opts, ["groove", "velocity", "humanize"], "option");
    if (ke) return bad(ke);
    var groove = null, velocity = null, humanize = null, r;
    if (opts.groove !== undefined) {
      r = createGrooveTemplate(opts.groove);
      if (!r.ok) return bad("groove: " + r.error);
      groove = r.template;
    }
    if (opts.velocity !== undefined) {
      r = createVelocityTemplate(opts.velocity);
      if (!r.ok) return bad("velocity: " + r.error);
      velocity = r.template;
    }
    if (opts.humanize !== undefined) {
      r = createHumanizer(opts.humanize);
      if (!r.ok) return bad("humanize: " + r.error);
      humanize = r.humanizer;
    }
    if (groove && velocity && (groove.stepBeats !== velocity.stepBeats
      || groove.length !== velocity.length))
      return bad("groove/velocity grid mismatch: stepBeats and cycle "
        + "length must match (never resampled)");
    var grooveId = !groove || groove.amount === 0
      || groove.offsets.every(function (o) { return o === 0; });
    var velocityId = !velocity || velocity.amount === 0
      || velocity.scales.every(function (s) { return s === 1; });
    var humanizeId = !humanize || humanize.isIdentity();
    var identity = grooveId && velocityId && humanizeId;
    var pipeline = Object.freeze({
      hasGroove: !!groove, hasVelocity: !!velocity, hasHumanize: !!humanize,
      isIdentity: function () { return identity; },
      applyToEvent: function (event, index) {
        if (!event || typeof event !== "object" || Array.isArray(event))
          return bad("event must be object");
        var eke = checkKeys(event, ["beat", "velocity"], "event key");
        if (eke) return bad(eke);
        if (!Number.isInteger(index) || index < 0 || index > MAX_INDEX)
          return bad("index must be integer 0.." + MAX_INDEX);
        var beat = event.beat, vel = event.velocity;
        if (!fin(beat) || beat < 0 || beat > MAX_BEAT) return bad("beat out of range");
        if (!Number.isInteger(vel) || vel < 1 || vel > 127)
          return bad("velocity must be integer 1..127");
        var outBeat = beat, grooveOffset = 0;
        if (groove) {
          var gr = groove.applyToBeat(beat);
          if (!gr.ok) return bad("groove: " + gr.error);
          outBeat = gr.beat; grooveOffset = gr.offset;
        }
        var outVel = vel, velocityScale = 1;
        if (velocity) {
          var vr = velocity.applyAtBeat(beat, vel); // ORIGINAL beat step
          if (!vr.ok) return bad("velocity: " + vr.error);
          outVel = vr.velocity; velocityScale = vr.scale;
        }
        var timingJitter = 0, velocityDelta = 0;
        if (humanize) {
          var hr = humanize.applyToEvent({ beat: outBeat, velocity: outVel }, index);
          if (!hr.ok) return bad("humanize: " + hr.error);
          outBeat = hr.beat; outVel = hr.velocity;
          timingJitter = hr.timingOffset; velocityDelta = hr.velocityDelta;
        }
        return { ok: true, beat: outBeat, velocity: outVel, index: index,
          grooveOffset: grooveOffset, velocityScale: velocityScale,
          timingJitter: timingJitter, velocityDelta: velocityDelta };
      },
      applyToEvents: function (events, startIndex) {
        if (startIndex === undefined) startIndex = 0;
        if (!Array.isArray(events) || events.length > MAX_EVENTS)
          return bad("events must be array <= " + MAX_EVENTS);
        if (!Number.isInteger(startIndex) || startIndex < 0 || startIndex > MAX_INDEX)
          return bad("startIndex must be integer 0.." + MAX_INDEX);
        if (events.length > 0 && startIndex + events.length - 1 > MAX_INDEX)
          return bad("startIndex + events exceeds MAX_INDEX");
        var out = new Array(events.length);
        for (var i = 0; i < events.length; i++) {
          var e = events[i];
          if (!e || typeof e !== "object" || Array.isArray(e))
            return bad("event[" + i + "] must be object");
          if (i > 0 && fin(e.beat) && fin(events[i - 1].beat)
            && e.beat < events[i - 1].beat)
            return bad("events must be non-decreasing (never sorted)");
          var r = pipeline.applyToEvent(e, startIndex + i);
          if (!r.ok) return bad("event[" + i + "]: " + r.error);
          if (i > 0 && e.beat > events[i - 1].beat && !(r.beat > out[i - 1].beat))
            return bad("monotonicity guard: event[" + i
              + "] would invert or collapse onto previous");
          out[i] = Object.freeze({ beat: r.beat, velocity: r.velocity,
            index: r.index, grooveOffset: r.grooveOffset,
            velocityScale: r.velocityScale, timingJitter: r.timingJitter,
            velocityDelta: r.velocityDelta });
        }
        return { ok: true, events: Object.freeze(out) };
      },
      serialize: function () {
        var s = {};
        if (groove) s.groove = groove.serialize();
        if (velocity) s.velocity = velocity.serialize();
        if (humanize) s.humanize = humanize.serialize();
        return s;
      },
    });
    return { ok: true, pipeline: pipeline };
  }
  var CYCLE_BEATS = PRESET.offsets.length * PRESET.stepBeats; // 4
  function applyToSchedule(events, opts) {
    if (!Array.isArray(events) || events.length > MAX_EVENTS)
      return bad("events must be array <= " + MAX_EVENTS);
    if (!opts || typeof opts !== "object" || Array.isArray(opts))
      return bad("opts must be object");
    var ke = checkKeys(opts, ["bpm", "grooveAmount", "humanizeAmount", "seed"], "option");
    if (ke) return bad(ke);
    var bpm = opts.bpm, grooveAmount = opts.grooveAmount;
    var humanizeAmount = opts.humanizeAmount, seed = opts.seed;
    if (!fin(bpm) || bpm < 20 || bpm > 300) return bad("bpm must be 20..300");
    if (!fin(grooveAmount) || grooveAmount < 0 || grooveAmount > 1)
      return bad("grooveAmount must be 0..1 (never clamped)");
    if (!fin(humanizeAmount) || humanizeAmount < 0 || humanizeAmount > 1)
      return bad("humanizeAmount must be 0..1 (never clamped)");
    if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED)
      return bad("seed must be integer 0.." + MAX_SEED);
    for (var i = 0; i < events.length; i++) {
      var e = events[i];
      if (!e || typeof e !== "object" || Array.isArray(e))
        return bad("event[" + i + "] must be object");
      if (!fin(e.time) || e.time < 0) return bad("event[" + i + "].time must be >= 0");
      if (!fin(e.velocity) || e.velocity < 0 || e.velocity > 1)
        return bad("event[" + i + "].velocity must be 0..1");
      if (i > 0 && e.time < events[i - 1].time)
        return bad("events must be non-decreasing (never sorted)");
    }
    var spb = 60 / bpm;
    var identity = grooveAmount === 0 && (seed === 0 || humanizeAmount === 0);
    if (identity) {
      return { ok: true, identity: true, maxAbsOffsetMs: 0,
        events: events.map(function (e) {
          return Object.assign({}, e, { grooveOffset: 0, velocityScale: 1,
            timingJitter: 0, velocityDelta: 0 });
        }) };
    }
    var popts = {};
    if (grooveAmount > 0) {
      popts.groove = { stepBeats: PRESET.stepBeats,
        offsets: PRESET.offsets.slice(), amount: grooveAmount };
      popts.velocity = { stepBeats: PRESET.stepBeats,
        scales: PRESET.scales.slice(), amount: grooveAmount };
    }
    if (seed > 0 && humanizeAmount > 0) {
      popts.humanize = { seed: seed, maxTimingBeats: 0.03 * humanizeAmount,
        maxVelocityDelta: Math.round(8 * humanizeAmount) };
    }
    var cr = createGrooveHumanize(popts);
    if (!cr.ok) return cr;
    var out = new Array(events.length), maxAbs = 0;
    var prevInBeat = null, prevOutBeat = null;
    for (var j = 0; j < events.length; j++) {
      var ev = events[j], inBeat = ev.time / spb;
      if (ev.velocity <= 0) { // silent: untouched, still order-guarded
        out[j] = Object.assign({}, ev, { grooveOffset: 0, velocityScale: 1,
          timingJitter: 0, velocityDelta: 0 });
        if (prevInBeat !== null && inBeat > prevInBeat && !(inBeat > prevOutBeat))
          return bad("monotonicity guard: event[" + j + "] would invert");
        prevInBeat = inBeat; prevOutBeat = inBeat;
        continue;
      }
      var midi = Math.max(1, Math.round(ev.velocity * 127));
      var r = cr.pipeline.applyToEvent(
        { beat: inBeat + CYCLE_BEATS, velocity: midi }, j);
      if (!r.ok) return bad("event[" + j + "] (" + (ev.lane || "?")
        + " step " + (ev.step === undefined ? "?" : ev.step) + "): " + r.error);
      var outBeat = r.beat - CYCLE_BEATS;
      if (prevInBeat !== null && inBeat > prevInBeat && !(outBeat > prevOutBeat))
        return bad("monotonicity guard: event[" + j
          + "] would invert or collapse onto previous");
      prevInBeat = inBeat; prevOutBeat = outBeat;
      var offMs = Math.abs(r.grooveOffset + r.timingJitter) * spb * 1000;
      if (offMs > maxAbs) maxAbs = offMs;
      out[j] = Object.assign({}, ev, { time: outBeat * spb,
        velocity: r.velocity / 127, grooveOffset: r.grooveOffset,
        velocityScale: r.velocityScale, timingJitter: r.timingJitter,
        velocityDelta: r.velocityDelta });
    }
    return { ok: true, identity: false, maxAbsOffsetMs: maxAbs, events: out };
  }
  var api = {
    PRESET: PRESET, MAX_EVENTS: MAX_EVENTS,
    createGrooveTemplate: createGrooveTemplate,
    createVelocityTemplate: createVelocityTemplate,
    createHumanizer: createHumanizer,
    createGrooveHumanize: createGrooveHumanize,
    applyToSchedule: applyToSchedule,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.FlowDAWGroove = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
