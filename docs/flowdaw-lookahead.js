/* FlowDAW lookahead scheduler — pure sample-clock scheduling math.
 * Clean-room. No DOM, no audio, no timers: caller ticks with the audio
 * clock in samples (e.g. ctx.currentTime*sampleRate) and schedules each
 * returned event at its exact sample. An event is due when
 * sample < now + lookaheadSamples (strict); sample < now is delivered
 * once flagged late, never silently dropped or duplicated.
 * Guarantee (oracle-proven): if tick gaps stay below lookaheadSamples,
 * every event is delivered with lead = sample-now > 0. Reset starts a
 * new generation: pending events never leak across it.
 * Hostile contract (fail-closed, never throws): opts fields and each
 * event's id/sample/payload are captured exactly once inside try/catch;
 * throwing getters / revoked proxies skip that event (or null the
 * create) with neighbours unaffected and no id reserved. sampleRate,
 * lookaheadSamples and maxEvents must be integers (no string/BigInt/
 * Symbol coercion, no fractions); maxEvents defaults to 100000 only
 * when undefined. Batches over MAX_BATCH are rejected unscanned and
 * the array length is captured once, so work per add is bounded.
 * Event sample must be finite, 0..MAX_SAMPLE (MAX_SAFE_INTEGER, so
 * ordering/lead stay exact and finite); fractional samples round to
 * the nearest sample. Ids are strings of 1..MAX_ID_LENGTH chars
 * ("__proto__"/"constructor" are ordinary ids, null-proto map).
 * Tick now may be fractional (audio clock) but must be finite,
 * 0..MAX_SAMPLE and non-decreasing, else a no-op. Ids become reusable
 * after delivery and after reset. Payload is stored by reference
 * (caller mutations are visible at delivery). Reset clears pending
 * and the clock, increments generation, and keeps cumulative
 * scheduled/late stats.
 * Limits: this is scheduling math only, not wired into transport yet;
 * it cannot fix a tick gap larger than the lookahead (labelled late). */
(function (root) {
  "use strict";
  var VERSION = "1.1.0";
  var MAX_BATCH = 1000000, MAX_ID_LENGTH = 256;
  var MAX_SAMPLE = Number.MAX_SAFE_INTEGER;
  function create(opts) {
    var sr, la, maxRaw;
    try {
      if (!opts || typeof opts !== "object" || Array.isArray(opts)) return null;
      sr = opts.sampleRate; la = opts.lookaheadSamples; maxRaw = opts.maxEvents;
    } catch (e) { return null; }
    if (!Number.isInteger(sr) || sr < 8000 || sr > 192000) return null;
    if (!Number.isInteger(la) || la < 0 || la > sr * 10) return null;
    var max = maxRaw === undefined ? 100000 : maxRaw;
    if (!Number.isInteger(max) || max < 1 || max > 1000000) return null;
    var queue = [], ids = Object.create(null), seq = 0;
    var lastNow = -1, scheduled = 0, lateCount = 0, generation = 0;
    function add(events) {
      var len;
      try {
        if (!Array.isArray(events)) return 0;
        len = events.length;
      } catch (e) { return 0; }
      if (!Number.isInteger(len) || len < 0 || len > MAX_BATCH) return 0;
      var accepted = 0;
      for (var i = 0; i < len; i++) {
        var id, sample, payload;
        try {
          var e = events[i];
          if (!e || typeof e !== "object" || Array.isArray(e)) continue;
          id = e.id; sample = e.sample; payload = e.payload;
        } catch (err) { continue; }
        if (typeof id !== "string" || !id || id.length > MAX_ID_LENGTH) continue;
        if (!Number.isFinite(sample) || sample < 0 || sample > MAX_SAMPLE) continue;
        var rounded = Math.round(sample);
        if (rounded > MAX_SAMPLE) continue;
        if (ids[id] || queue.length >= max) continue;
        ids[id] = 1;
        queue.push({ id: id, sample: rounded, seq: seq++, payload: payload });
        accepted++;
      }
      if (accepted) queue.sort(function (a, b) { return a.sample - b.sample || a.seq - b.seq; });
      return accepted;
    }
    function tick(now) {
      if (!Number.isFinite(now) || now < 0 || now > MAX_SAMPLE || now < lastNow) return { due: [], late: 0 };
      lastNow = now;
      var horizon = now + la, due = [], late = 0, keep = [];
      for (var i = 0; i < queue.length; i++) {
        var e = queue[i];
        if (e.sample < horizon) {
          var isLate = e.sample < now;
          if (isLate) late++;
          due.push({ id: e.id, sample: e.sample, late: isLate, leadSamples: e.sample - now, payload: e.payload });
          delete ids[e.id];
        } else keep.push(e);
      }
      queue = keep; scheduled += due.length; lateCount += late;
      return { due: due, late: late };
    }
    return {
      add: add, tick: tick,
      pending: function () { return queue.length; },
      nextSample: function () { return queue.length ? queue[0].sample : null; },
      reset: function () { queue = []; ids = Object.create(null); lastNow = -1; generation++; },
      stats: function () {
        return { scheduled: scheduled, late: lateCount, pending: queue.length,
          generation: generation, sampleRate: sr, lookaheadSamples: la };
      }
    };
  }
  var api = { create: create, VERSION: VERSION, MAX_BATCH: MAX_BATCH,
    MAX_ID_LENGTH: MAX_ID_LENGTH, MAX_SAMPLE: MAX_SAMPLE };
  Object.freeze(api);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWLookahead = api;
})(typeof window !== "undefined" ? window : globalThis);
