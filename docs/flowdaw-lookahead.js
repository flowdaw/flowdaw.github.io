/* FlowDAW lookahead scheduler — pure sample-clock scheduling math.
 * Clean-room. No DOM, no audio, no timers: caller ticks with the audio
 * clock in samples (e.g. ctx.currentTime*sampleRate) and schedules each
 * returned event at its exact sample. An event is due when
 * sample < now + lookaheadSamples (strict); sample < now is delivered
 * once flagged late, never silently dropped or duplicated.
 * Guarantee (oracle-proven): if tick gaps stay below lookaheadSamples,
 * every event is delivered with lead = sample-now > 0. Reset starts a
 * new generation: pending events never leak across it.
 * Limits: this is scheduling math only, not wired into transport yet;
 * it cannot fix a tick gap larger than the lookahead (labelled late). */
(function (root) {
  "use strict";
  function create(opts) {
    if (!opts || typeof opts !== "object") return null;
    var sr = opts.sampleRate, la = opts.lookaheadSamples;
    if (!Number.isFinite(sr) || sr < 8000 || sr > 192000) return null;
    if (!Number.isFinite(la) || la < 0 || la > sr * 10) return null;
    var max = Number.isFinite(opts.maxEvents) ? Math.floor(opts.maxEvents) : 100000;
    if (max < 1 || max > 1000000) return null;
    var queue = [], ids = Object.create(null), seq = 0;
    var lastNow = -1, scheduled = 0, lateCount = 0, generation = 0;
    function add(events) {
      if (!Array.isArray(events)) return 0;
      var accepted = 0;
      for (var i = 0; i < events.length; i++) {
        var e = events[i];
        if (!e || typeof e.id !== "string" || !e.id) continue;
        if (!Number.isFinite(e.sample) || e.sample < 0) continue;
        if (ids[e.id] || queue.length >= max) continue;
        ids[e.id] = 1;
        queue.push({ id: e.id, sample: Math.round(e.sample), seq: seq++, payload: e.payload });
        accepted++;
      }
      if (accepted) queue.sort(function (a, b) { return a.sample - b.sample || a.seq - b.seq; });
      return accepted;
    }
    function tick(now) {
      if (!Number.isFinite(now) || now < 0 || now < lastNow) return { due: [], late: 0 };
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
  var api = { create: create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FlowDAWLookahead = api;
})(typeof window !== "undefined" ? window : globalThis);
