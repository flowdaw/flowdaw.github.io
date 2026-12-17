// FlowDAW mixer core — standalone, browser + Node, zero DOM dependency.
// Pure DSP: channels (exact dB fader law, constant-power pan, mute /
// solo-in-place, pre/post sends), send buses with returns, float master
// summing with configurable headroom and honest clip counting, real
// peak/RMS meter ballistics. Latency: 0 samples. Deterministic: no
// Date/random; identical inputs produce bit-identical outputs.
//
// Real-time contract: process() allocates nothing — master and bus buffers
// are preallocated in prepare()/addBus() and reused; loops are bounded by
// the frame count; no I/O, locks, or logging on the audio path. Fader, pan,
// send and master gains are one-pole smoothed per sample (tau = 5 ms) so
// parameter steps do not zipper; snap() jumps straight to target (tests,
// preset load). Subnormals (|x| < 1e-30) flush to 0.
//
// Signal order per channel: input -> [pre-fader send tap] -> fader gain ->
// pan gains -> [post-fader send tap] -> master sum. Mute/solo gate applies
// to the dry path AND both send taps (a gated channel never leaks into a
// send bus). Bus returns sum into the master before the master fader.
// The master is a float bus: over-0 dBFS sums are preserved and counted
// (clipCount), never silently clipped or limited.
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWMixer = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var VERSION = "1.0.0";
  var LATENCY_SAMPLES = 0;
  var DB_MIN = -60;          // fader bottom (gain 0.001; mute is silence)
  var DB_MAX = 12;           // fader top
  var FLOOR_DB = -60;        // meter display floor
  var MAX_CHANNELS = 128;
  var MAX_BUSES = 32;
  var MAX_SENDS_PER_CHANNEL = 16;
  var MAX_SAMPLE = 4;        // input safety ceiling (+12.04 dBFS)
  var SMOOTH_TAU_SEC = 0.005;

  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  function finiteOr(x, fallback) {
    return (typeof x === "number" && Number.isFinite(x)) ? x : fallback;
  }
  // dB sanitisation: NaN -> fallback; +/-Inf and out-of-range clamp.
  function sanitizeDb(db, fallback) {
    if (typeof db !== "number" || Number.isNaN(db)) return fallback;
    return clamp(db, DB_MIN, DB_MAX);
  }
  function sanitizePan(pan, fallback) {
    if (typeof pan !== "number" || Number.isNaN(pan)) return fallback;
    return clamp(pan, -1, 1);
  }
  function sanitizeSampleRate(sr) {
    if (typeof sr !== "number" || !Number.isFinite(sr)) return 48000;
    return clamp(Math.round(sr), 8000, 192000);
  }
  // Audio sample sanitisation: non-finite -> silence (never a blast),
  // magnitude clamped to the safety ceiling, subnormals flushed.
  function sanitizeSample(x) {
    if (!Number.isFinite(x)) return 0;
    if (x > MAX_SAMPLE) return MAX_SAMPLE;
    if (x < -MAX_SAMPLE) return -MAX_SAMPLE;
    if (x < 1e-30 && x > -1e-30) return 0;
    return x;
  }

  // Exact fader law: gain = 10^(dB/20), dB clamped to [DB_MIN, DB_MAX].
  function dbToGain(db) {
    return Math.pow(10, sanitizeDb(db, 0) / 20);
  }
  // Exact inverse for gain > 0; gain <= 0 or NaN -> -Infinity (honest).
  function gainToDb(gain) {
    if (!(gain > 0)) return -Infinity;
    return 20 * Math.log10(gain);
  }
  // Constant-power pan: angle = (pan+1)*pi/4, L = cos, R = sin,
  // so L^2 + R^2 = 1 at every position; center is -3.01 dB per side.
  function panLaw(pan) {
    var angle = (sanitizePan(pan, 0) + 1) * Math.PI / 4;
    return { l: Math.cos(angle), r: Math.sin(angle) };
  }
  function smoothAlpha(sampleRate) {
    return 1 - Math.exp(-1 / (SMOOTH_TAU_SEC * sampleRate));
  }

  // ---- Meter: instant-attack peak with exponential release, one-pole
  // mean-square RMS, peak-hold with hold time then release-rate decay.
  function Meter(opts) {
    opts = opts || {};
    this.sampleRate = sanitizeSampleRate(opts.sampleRate);
    var releaseDbPerSec = clamp(finiteOr(opts.releaseDbPerSec, 20), 0.1, 200);
    var rmsTauMs = clamp(finiteOr(opts.rmsTauMs, 300), 1, 10000);
    var holdMs = clamp(finiteOr(opts.holdMs, 1000), 0, 60000);
    this._decay = Math.pow(10, -releaseDbPerSec / (20 * this.sampleRate));
    this._rmsAlpha = 1 - Math.exp(-1 / ((rmsTauMs / 1000) * this.sampleRate));
    this._holdSamples = Math.round((holdMs / 1000) * this.sampleRate);
    this.reset();
  }
  Meter.prototype.reset = function () {
    this._peak = 0; this._meanSquare = 0; this._hold = 0; this._holdLeft = 0;
  };
  Meter.prototype.pushSample = function (l, r) {
    l = sanitizeSample(l); r = sanitizeSample(r);
    var a = Math.abs(l);
    var b = Math.abs(r);
    var inst = a > b ? a : b;
    var decayed = this._peak * this._decay;
    this._peak = inst > decayed ? inst : decayed;
    if (inst >= this._hold) { this._hold = inst; this._holdLeft = this._holdSamples; }
    else if (this._holdLeft > 0) { this._holdLeft--; }
    else { this._hold *= this._decay; }
    var ms = (l * l + r * r) / 2; // l/r sanitised above: always finite
    this._meanSquare += this._rmsAlpha * (ms - this._meanSquare);
    if (this._meanSquare < 1e-30) this._meanSquare = 0;
  };
  Meter.prototype.peak = function () { return this._peak; };
  Meter.prototype.peakHold = function () { return this._hold; };
  Meter.prototype.rms = function () { return Math.sqrt(this._meanSquare); };
  Meter.prototype.peakDb = function () { return Math.max(FLOOR_DB, gainToDb(this._peak)); };
  Meter.prototype.rmsDb = function () { return Math.max(FLOOR_DB, gainToDb(this.rms())); };

  // ---- Channel ----
  function Channel(id, opts) {
    opts = opts || {};
    this.id = id;
    this.sampleRate = sanitizeSampleRate(opts.sampleRate);
    this.faderDb = sanitizeDb(opts.faderDb, 0);
    this.pan = sanitizePan(opts.pan, 0);
    this.mute = !!opts.mute;
    this.solo = !!opts.solo;
    this.sends = []; // {busId, levelDb, preFader, enabled, _gain, _target}
    this.meter = new Meter({ sampleRate: this.sampleRate });
    this._alpha = smoothAlpha(this.sampleRate);
    this._gainTarget = dbToGain(this.faderDb);
    var p = panLaw(this.pan);
    this._panLTarget = p.l; this._panRTarget = p.r;
    this.snap(); // start exactly at target: no ramp on creation
  }
  // NaN sets are rejected (previous value kept); Inf/out-of-range clamp.
  Channel.prototype.setFaderDb = function (db) {
    if (typeof db !== "number" || Number.isNaN(db)) return false;
    this.faderDb = clamp(db, DB_MIN, DB_MAX);
    this._gainTarget = dbToGain(this.faderDb);
    return true;
  };
  Channel.prototype.setPan = function (pan) {
    if (typeof pan !== "number" || Number.isNaN(pan)) return false;
    this.pan = clamp(pan, -1, 1);
    var p = panLaw(this.pan);
    this._panLTarget = p.l; this._panRTarget = p.r;
    return true;
  };
  Channel.prototype.setMute = function (on) { this.mute = !!on; };
  Channel.prototype.setSolo = function (on) { this.solo = !!on; };
  Channel.prototype.isAudible = function (anySolo) {
    return !this.mute && (!anySolo || this.solo);
  };
  Channel.prototype.setSend = function (busId, opts) {
    opts = opts || {};
    for (var i = 0; i < this.sends.length; i++) {
      if (this.sends[i].busId === busId) {
        var s = this.sends[i];
        s.levelDb = sanitizeDb(opts.levelDb, s.levelDb);
        s.preFader = !!opts.preFader;
        s.enabled = opts.enabled !== false;
        s._target = dbToGain(s.levelDb);
        return s;
      }
    }
    if (this.sends.length >= MAX_SENDS_PER_CHANNEL) return null;
    var send = {
      busId: busId,
      levelDb: sanitizeDb(opts.levelDb, 0),
      preFader: !!opts.preFader,
      enabled: opts.enabled !== false,
      _gain: 0, _target: 0,
    };
    send._target = dbToGain(send.levelDb);
    send._gain = send._target;
    this.sends.push(send);
    return send;
  };
  Channel.prototype.removeSend = function (busId) {
    for (var i = 0; i < this.sends.length; i++) {
      if (this.sends[i].busId === busId) { this.sends.splice(i, 1); return true; }
    }
    return false;
  };
  Channel.prototype.snap = function () {
    this._gain = this._gainTarget;
    this._panL = this._panLTarget;
    this._panR = this._panRTarget;
    for (var i = 0; i < this.sends.length; i++) this.sends[i]._gain = this.sends[i]._target;
  };
  // Accumulate (+=) this channel into master L/R and send bus buffers.
  // inL/inR may be null (silence; meter/smoothing still advance).
  // buses: Map or plain object busId -> {L, R}; unknown bus sends skipped.
  // Zero allocation; bounded by frames.
  Channel.prototype.processBlock = function (inL, inR, inOff, outL, outR, buses, frames, gateOpen) {
    var alpha = this._alpha;
    var gate = gateOpen ? 1 : 0;
    var sends = this.sends;
    for (var n = 0; n < frames; n++) {
      this._gain += alpha * (this._gainTarget - this._gain);
      this._panL += alpha * (this._panLTarget - this._panL);
      this._panR += alpha * (this._panRTarget - this._panR);
      var l = inL ? sanitizeSample(inL[inOff + n]) : 0;
      var r = inR ? sanitizeSample(inR[inOff + n]) : 0;
      var dryL = l * this._gain * this._panL * gate;
      var dryR = r * this._gain * this._panR * gate;
      outL[n] += dryL;
      outR[n] += dryR;
      for (var s = 0; s < sends.length; s++) {
        var send = sends[s];
        send._gain += alpha * (send._target - send._gain);
        if (!send.enabled || !buses) continue;
        var bus = buses instanceof Map ? buses.get(send.busId) : buses[send.busId];
        if (!bus) continue;
        if (send.preFader) {
          bus.L[n] += l * gate * send._gain;
          bus.R[n] += r * gate * send._gain;
        } else {
          bus.L[n] += dryL * send._gain;
          bus.R[n] += dryR * send._gain;
        }
      }
      this.meter.pushSample(dryL, dryR);
    }
  };

  // ---- Mixer ----
  function Mixer(opts) {
    opts = opts || {};
    this.sampleRate = sanitizeSampleRate(opts.sampleRate);
    this.channels = [];
    this._channelById = new Map();
    this._buses = new Map(); // id -> {id, L, R, returnDb, _gain, _target}
    this._busList = [];      // same buses, array form for allocation-free iteration
    this._resolved = new Array(MAX_CHANNELS); // preallocated input resolution
    this.masterDb = sanitizeDb(opts.masterDb, 0);
    this.headroomDb = (typeof opts.headroomDb === "number" && !Number.isNaN(opts.headroomDb))
      ? clamp(opts.headroomDb, 0, 24) : 0;
    this.masterMeter = new Meter({ sampleRate: this.sampleRate });
    this._alpha = smoothAlpha(this.sampleRate);
    this._clipCount = 0;
    this._maxBlock = 4096;
    this._masterL = new Float32Array(this._maxBlock);
    this._masterR = new Float32Array(this._maxBlock);
    if (opts.maxBlock !== undefined) this.prepare(opts.maxBlock);
    this.snapMaster();
  }
  Mixer.prototype.prepare = function (maxBlock) {
    var n = Math.floor(finiteOr(maxBlock, 4096));
    n = clamp(n, 16, 65536);
    this._maxBlock = n;
    this._masterL = new Float32Array(n);
    this._masterR = new Float32Array(n);
    for (var i = 0; i < this._busList.length; i++) {
      this._busList[i].L = new Float32Array(n);
      this._busList[i].R = new Float32Array(n);
    }
    return n;
  };
  Mixer.prototype.addChannel = function (id, opts) {
    if (typeof id !== "string" || id.length === 0) return null;
    if (this._channelById.has(id)) return null;
    if (this.channels.length >= MAX_CHANNELS) return null;
    opts = opts || {};
    var ch = new Channel(id, {
      sampleRate: this.sampleRate,
      faderDb: opts.faderDb, pan: opts.pan, mute: opts.mute, solo: opts.solo,
    });
    this.channels.push(ch);
    this._channelById.set(id, ch);
    return ch;
  };
  Mixer.prototype.getChannel = function (id) {
    return this._channelById.get(id) || null;
  };
  Mixer.prototype.removeChannel = function (id) {
    var ch = this._channelById.get(id);
    if (!ch) return false;
    this._channelById.delete(id);
    this.channels.splice(this.channels.indexOf(ch), 1);
    return true;
  };
  Mixer.prototype.addBus = function (id, opts) {
    if (typeof id !== "string" || id.length === 0) return null;
    if (this._buses.has(id) || this._buses.size >= MAX_BUSES) return null;
    opts = opts || {};
    var bus = {
      id: id,
      L: new Float32Array(this._maxBlock),
      R: new Float32Array(this._maxBlock),
      returnDb: sanitizeDb(opts.returnDb, 0),
      _gain: 0, _target: 0,
    };
    bus._target = dbToGain(bus.returnDb);
    bus._gain = bus._target;
    this._buses.set(id, bus);
    this._busList.push(bus);
    return bus;
  };
  Mixer.prototype.getBus = function (id) { return this._buses.get(id) || null; };
  Mixer.prototype.setBusReturnDb = function (id, db) {
    var bus = this._buses.get(id);
    if (!bus || typeof db !== "number" || Number.isNaN(db)) return false;
    bus.returnDb = clamp(db, DB_MIN, DB_MAX);
    bus._target = dbToGain(bus.returnDb);
    return true;
  };
  Mixer.prototype.setSend = function (channelId, busId, opts) {
    var ch = this._channelById.get(channelId);
    if (!ch || !this._buses.has(busId)) return false;
    return ch.setSend(busId, opts) !== null;
  };
  Mixer.prototype.anySolo = function () {
    for (var i = 0; i < this.channels.length; i++) if (this.channels[i].solo) return true;
    return false;
  };
  Mixer.prototype.setMasterDb = function (db) {
    if (typeof db !== "number" || Number.isNaN(db)) return false;
    this.masterDb = clamp(db, DB_MIN, DB_MAX);
    return true;
  };
  Mixer.prototype.setHeadroomDb = function (db) {
    if (typeof db !== "number" || Number.isNaN(db)) return false;
    this.headroomDb = clamp(db, 0, 24);
    return true;
  };
  Mixer.prototype._masterTarget = function () {
    return Math.pow(10, (this.masterDb - this.headroomDb) / 20);
  };
  Mixer.prototype.snapMaster = function () { this._masterGain = this._masterTarget(); };
  Mixer.prototype.clipCount = function () { return this._clipCount; };
  Mixer.prototype.resetClip = function () { this._clipCount = 0; };

  // inputs: Map channelId -> {L, R}, array aligned with this.channels,
  // or null (all silence). Missing channel input = silence.
  // Writes frames samples into outL/outR (overwrites). Returns frames
  // actually processed (clamped to buffers/inputs); 0 on hostile args.
  // Seek without copies: processAt reads inputs starting at
  // inputOffset (clamped >= 0, NaN -> 0) instead of forcing callers to
  // slice-copy whole channels to the seek point. Bit-identical to
  // process() on sliced inputs; inputs never mutated.
  Mixer.prototype.processAt = function (inputs, outL, outR, frames, inputOffset) {
    var off = Math.floor(finiteOr(inputOffset, 0));
    if (!(off > 0)) off = 0;
    return this._process(inputs, outL, outR, frames, off);
  };
  Mixer.prototype.process = function (inputs, outL, outR, frames) {
    return this._process(inputs, outL, outR, frames, 0);
  };
  Mixer.prototype._process = function (inputs, outL, outR, frames, inputOffset) {
    if (!outL || !outR || typeof outL.length !== "number" || typeof outR.length !== "number") return 0;
    var total = Math.floor(finiteOr(frames, 0));
    if (total <= 0) return 0;
    total = Math.min(total, outL.length, outR.length);

    // Resolve channel inputs once per call into the preallocated array.
    var resolved = this._resolved;
    for (var i = 0; i < this.channels.length; i++) {
      var inp = null;
      if (inputs instanceof Map) inp = inputs.get(this.channels[i].id) || null;
      else if (Array.isArray(inputs)) inp = inputs[i] || null;
      if (inp && inp.L && inp.R) {
        total = Math.min(total, inp.L.length - inputOffset, inp.R.length - inputOffset);
        resolved[i] = inp;
      } else {
        resolved[i] = null;
      }
    }
    if (total <= 0) return 0;

    var solo = this.anySolo();
    var alpha = this._alpha;
    var offset = 0;
    while (offset < total) {
      var block = Math.min(this._maxBlock, total - offset);
      this._masterL.fill(0, 0, block);
      this._masterR.fill(0, 0, block);
      for (var b = 0; b < this._busList.length; b++) {
        this._busList[b].L.fill(0, 0, block);
        this._busList[b].R.fill(0, 0, block);
      }
      for (var c = 0; c < this.channels.length; c++) {
        var ch = this.channels[c];
        var inp2 = resolved[c];
        ch.processBlock(inp2 ? inp2.L : null, inp2 ? inp2.R : null, inputOffset + offset,
          this._masterL, this._masterR, this._buses, block, ch.isAudible(solo));
      }
      // Bus returns into master sum (before master fader).
      for (var b2 = 0; b2 < this._busList.length; b2++) {
        var bus = this._busList[b2];
        for (var n = 0; n < block; n++) {
          bus._gain += alpha * (bus._target - bus._gain);
          this._masterL[n] += bus.L[n] * bus._gain;
          this._masterR[n] += bus.R[n] * bus._gain;
        }
      }
      // Master fader + headroom, clip counting, metering.
      var target = this._masterTarget();
      for (var m = 0; m < block; m++) {
        this._masterGain += alpha * (target - this._masterGain);
        var l = this._masterL[m] * this._masterGain;
        var r = this._masterR[m] * this._masterGain;
        if (!Number.isFinite(l)) l = 0;
        if (!Number.isFinite(r)) r = 0;
        if (l < 1e-30 && l > -1e-30) l = 0;
        if (r < 1e-30 && r > -1e-30) r = 0;
        if (l > 1 || l < -1 || r > 1 || r < -1) this._clipCount++;
        outL[offset + m] = l;
        outR[offset + m] = r;
        this.masterMeter.pushSample(l, r);
      }
      offset += block;
    }
    return total;
  };

  // Scrub/seek coalescer: a seek storm (range-input drag) applies at
  // most once per animation frame, latest position wins. Pure logic,
  // frame source injected (requestAnimationFrame in page, fake in tests).
  function createSeekCoalescer(apply, requestFrame) {
    var pending = null, queued = false;
    function frame() {
      queued = false;
      if (pending === null) return;
      var p = pending; pending = null; apply(p);
    }
    return {
      seek: function (pos) {
        pending = pos;
        if (!queued) { queued = true; requestFrame(frame); }
      },
      flush: function () { frame(); },
      cancel: function () { pending = null; },
      pending: function () { return pending; }
    };
  }

  return {
    VERSION: VERSION,
    createSeekCoalescer: createSeekCoalescer,
    LATENCY_SAMPLES: LATENCY_SAMPLES,
    DB_MIN: DB_MIN, DB_MAX: DB_MAX, FLOOR_DB: FLOOR_DB,
    MAX_CHANNELS: MAX_CHANNELS, MAX_BUSES: MAX_BUSES,
    MAX_SENDS_PER_CHANNEL: MAX_SENDS_PER_CHANNEL,
    MAX_SAMPLE: MAX_SAMPLE,
    clamp: clamp, finiteOr: finiteOr,
    dbToGain: dbToGain, gainToDb: gainToDb, panLaw: panLaw,
    sanitizeSample: sanitizeSample,
    Meter: Meter, Channel: Channel, Mixer: Mixer,
  };
});
