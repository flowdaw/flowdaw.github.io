/*
 * FlowDAW piano-roll logic core — pure data/logic, no DOM, no audio.
 *
 * Note model (canonical, the only shape ever stored or returned):
 *   { id: "n<k>", pitch: int 0..127, startBeats: finite >= 0,
 *     lengthBeats: finite >= MIN_LENGTH_BEATS, velocity: int 1..127 }
 * Intervals are half-open [startBeats, startBeats + lengthBeats), so a note
 * ending at beat 2 and another starting at beat 2 do not overlap.
 *
 * Overlap policy applies to SAME-pitch overlaps only (chords are polyphony):
 *   "truncate" (default) — the incoming/moved/resized note wins; overlapped
 *     same-pitch notes are shortened, head-trimmed, or removed if fully
 *     covered or if the remainder would be shorter than MIN_LENGTH_BEATS.
 *   "replace" — overlapped same-pitch notes are removed whole.
 *   "allow"   — overlaps kept (e.g. layered takes).
 *   "reject"  — the operation fails (null) and the roll is unchanged.
 *
 * Hostile-input contract: mutating methods never throw on bad data. Invalid
 * pitch/start/length (non-number, NaN, +/-Infinity, throwing getter) rejects
 * the note/operation; finite out-of-range values are clamped; pitch and
 * velocity are rounded to integers; an invalid velocity falls back to 100;
 * unknown fields are dropped (only known fields are ever copied, so
 * "__proto__" payloads cannot pollute anything). deserialize() never throws:
 * unparseable/oversized input yields an empty roll, invalid notes are
 * dropped, duplicate/missing ids are reassigned deterministically.
 *
 * Determinism: ids are a per-roll counter (never reused, even after delete
 * or clear), list()/serialize() use a canonical sort (start, pitch, id),
 * and no randomness or wall clock is used. Same operations => identical
 * serialization; deserialize(serialize(r)).serialize() === r.serialize().
 *
 * Scale snap is optional (off by default): a roll scale {root, mode} snaps
 * added/moved pitches; per-call {scale} overrides it, {scale: null} disables
 * it for that call. Snapping picks the nearest in-scale pitch, ties go to
 * the LOWER pitch. root is a pitch class 0..11 or a name like "C"/"F#"/"Db".
 *
 * Complexity: add/move/resize/delete are O(n) (overlap scan), list/quantize/
 * transpose are O(n log n). This is editor logic, not audio-thread code.
 *
 * Loading: browser <script> exposes globalThis.FlowDAWPiano; Node/CommonJS
 * gets module.exports. No DOM is touched either way.
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module !== null && module.exports) {
    module.exports = api;
  } else {
    root.FlowDAWPiano = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var MIN_LENGTH_BEATS = 1 / 64;
  var MAX_BEATS = 1e6;          // cap for startBeats and lengthBeats
  var MAX_NOTES = 100000;       // deserialize cap
  var MAX_SERIALIZED_CHARS = 10000000;
  var DEFAULT_VELOCITY = 100;
  var POLICIES = ["truncate", "replace", "allow", "reject"];

  // Pitch-class sets relative to the root.
  var SCALES = Object.freeze({
    chromatic:       Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    major:           Object.freeze([0, 2, 4, 5, 7, 9, 11]),
    minor:           Object.freeze([0, 2, 3, 5, 7, 8, 10]), // natural minor
    harmonicMinor:   Object.freeze([0, 2, 3, 5, 7, 8, 11]),
    melodicMinor:    Object.freeze([0, 2, 3, 5, 7, 9, 11]),
    dorian:          Object.freeze([0, 2, 3, 5, 7, 9, 10]),
    phrygian:        Object.freeze([0, 1, 3, 5, 7, 8, 10]),
    lydian:          Object.freeze([0, 2, 4, 6, 7, 9, 11]),
    mixolydian:      Object.freeze([0, 2, 4, 5, 7, 9, 10]),
    locrian:         Object.freeze([0, 1, 3, 5, 6, 8, 10]),
    majorPentatonic: Object.freeze([0, 2, 4, 7, 9]),
    minorPentatonic: Object.freeze([0, 3, 5, 7, 10]),
    blues:           Object.freeze([0, 3, 5, 6, 7, 10]),
  });

  var NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

  function isFiniteNumber(x) { return typeof x === "number" && Number.isFinite(x); }
  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }

  // Exact equal-temperament frequency. Fractional pitch (bend) is allowed.
  function midiFreq(pitch) {
    if (!isFiniteNumber(pitch)) return null;
    return 440 * Math.pow(2, (pitch - 69) / 12);
  }
  function freqToMidi(freq) {
    if (!isFiniteNumber(freq) || freq <= 0) return null;
    return 69 + 12 * Math.log2(freq / 440);
  }
  function noteName(pitch) {
    if (!isFiniteNumber(pitch)) return null;
    var p = Math.round(pitch);
    if (p < 0 || p > 127) return null;
    return NOTE_NAMES[p % 12] + (Math.floor(p / 12) - 1);
  }

  // Velocity (MIDI 0..127) -> amplitude gain 0..1.
  // curve: "linear" (default) | "square" | "sqrt" | exponent number.
  // Unknown curve falls back to linear; hostile velocity gives 0.
  function velocityGain(velocity, curve) {
    if (!isFiniteNumber(velocity)) return 0;
    var v = clamp(velocity, 0, 127) / 127;
    if (v === 0) return 0;
    if (curve === "square") return v * v;
    if (curve === "sqrt") return Math.sqrt(v);
    if (isFiniteNumber(curve)) return Math.pow(v, clamp(curve, 0, 8));
    return v;
  }
  // MIDI velocity 1..127 -> unit 0..1, and back (unit 0 -> velocity 1,
  // because MIDI velocity 0 means note-off).
  function velocityToUnit(velocity) {
    if (!isFiniteNumber(velocity)) return 0;
    return clamp(velocity, 0, 127) / 127;
  }
  function unitToVelocity(unit) {
    if (!isFiniteNumber(unit)) return DEFAULT_VELOCITY;
    return clamp(Math.round(clamp(unit, 0, 1) * 127), 1, 127);
  }

  function parseRoot(root) {
    if (isFiniteNumber(root)) return ((Math.round(root) % 12) + 12) % 12;
    if (typeof root === "string") {
      var m = /^([A-Ga-g])(#|b)?$/.exec(root.trim());
      if (!m) return null;
      var base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1].toUpperCase()];
      if (m[2] === "#") base += 1;
      if (m[2] === "b") base -= 1;
      return ((base % 12) + 12) % 12;
    }
    return null;
  }

  // Returns a canonical {root, mode} or null for anything invalid / null.
  function sanitizeScale(scale) {
    try {
      if (!scale || typeof scale !== "object") return null;
      var root = parseRoot(scale.root);
      var mode = scale.mode;
      if (root === null || typeof mode !== "string" ||
          !Object.prototype.hasOwnProperty.call(SCALES, mode)) return null;
      return { root: root, mode: mode };
    } catch (e) { return null; }
  }

  // Nearest in-scale pitch; ties go lower. Hostile input -> null.
  function snapPitchToScale(pitch, root, mode) {
    if (!isFiniteNumber(pitch)) return null;
    var scale = sanitizeScale({ root: root, mode: mode });
    if (!scale) return null;
    var p = clamp(Math.round(pitch), 0, 127);
    var set = SCALES[scale.mode];
    for (var d = 0; d <= 12; d++) {
      var lo = p - d, hi = p + d;
      if (lo >= 0 && set.indexOf(((lo - scale.root) % 12 + 12) % 12) !== -1) return lo;
      if (d > 0 && hi <= 127 && set.indexOf(((hi - scale.root) % 12 + 12) % 12) !== -1) return hi;
    }
    return p; // unreachable: every scale has >= 5 pitch classes
  }

  // Canonical note fields (without id) or null if pitch/start/length invalid.
  function sanitizeNoteFields(input, scale) {
    try {
      if (!input || typeof input !== "object" || Array.isArray(input)) return null;
      var pitch = input.pitch, start = input.startBeats, length = input.lengthBeats;
      var velocity = input.velocity;
      if (!isFiniteNumber(pitch) || !isFiniteNumber(start) || !isFiniteNumber(length)) return null;
      var p = clamp(Math.round(pitch), 0, 127);
      if (scale) p = snapPitchToScale(p, scale.root, scale.mode);
      return {
        pitch: p,
        startBeats: clamp(start, 0, MAX_BEATS),
        lengthBeats: clamp(length, MIN_LENGTH_BEATS, MAX_BEATS),
        velocity: isFiniteNumber(velocity)
          ? clamp(Math.round(velocity), 1, 127) : DEFAULT_VELOCITY,
      };
    } catch (e) { return null; }
  }

  function idNumber(id) {
    var m = /^n(\d+)$/.exec(id);
    return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
  }
  function compareNotes(a, b) {
    if (a.startBeats !== b.startBeats) return a.startBeats - b.startBeats;
    if (a.pitch !== b.pitch) return a.pitch - b.pitch;
    var d = idNumber(a.id) - idNumber(b.id);
    return d !== 0 ? d : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  }
  function copyNote(n) {
    return { id: n.id, pitch: n.pitch, startBeats: n.startBeats,
             lengthBeats: n.lengthBeats, velocity: n.velocity };
  }
  function overlaps(aStart, aLen, bStart, bLen) {
    return aStart < bStart + bLen && bStart < aStart + aLen;
  }

  function PianoRoll(options) {
    var opts = (options && typeof options === "object") ? options : {};
    this.overlapPolicy = POLICIES.indexOf(opts.overlapPolicy) !== -1
      ? opts.overlapPolicy : "truncate";
    this.scale = sanitizeScale(opts.scale);
    this._notes = new Map();
    this._nextId = 1;
  }

  Object.defineProperty(PianoRoll.prototype, "count", {
    get: function () { return this._notes.size; },
  });

  // Resolve same-pitch overlaps of `note` (already in the map, or about to
  // be) against every other note. Returns false only for "reject" conflicts;
  // in that case nothing has been mutated.
  PianoRoll.prototype._resolveOverlaps = function (note) {
    if (this.overlapPolicy === "allow") return true;
    var end = note.startBeats + note.lengthBeats;
    var conflicting = [];
    this._notes.forEach(function (other) {
      if (other.id !== note.id && other.pitch === note.pitch &&
          overlaps(note.startBeats, note.lengthBeats, other.startBeats, other.lengthBeats)) {
        conflicting.push(other);
      }
    });
    if (conflicting.length === 0) return true;
    if (this.overlapPolicy === "reject") return false;
    for (var i = 0; i < conflicting.length; i++) {
      var other = conflicting[i];
      if (this.overlapPolicy === "replace") { this._notes.delete(other.id); continue; }
      // truncate
      if (other.startBeats < note.startBeats) {
        var newLen = note.startBeats - other.startBeats;
        if (newLen < MIN_LENGTH_BEATS) this._notes.delete(other.id);
        else other.lengthBeats = newLen;
      } else if (other.startBeats + other.lengthBeats > end) {
        var rest = other.startBeats + other.lengthBeats - end;
        if (rest < MIN_LENGTH_BEATS) this._notes.delete(other.id);
        else { other.startBeats = end; other.lengthBeats = rest; }
      } else {
        this._notes.delete(other.id);
      }
    }
    return true;
  };

  // Effective scale for a call: explicit {scale} (incl. null) wins.
  PianoRoll.prototype._callScale = function (options) {
    if (options && typeof options === "object" &&
        Object.prototype.hasOwnProperty.call(options, "scale")) {
      return sanitizeScale(options.scale);
    }
    return this.scale;
  };

  PianoRoll.prototype.setScale = function (scale) {
    if (scale === null || scale === undefined) { this.scale = null; return true; }
    var s = sanitizeScale(scale);
    if (!s) return false;
    this.scale = s;
    return true;
  };

  // Add a note. Returns a copy of the stored note, or null if the input is
  // invalid or the "reject" policy refuses an overlap. Failed adds do not
  // consume an id. Any id in the input is ignored.
  PianoRoll.prototype.add = function (input, options) {
    var fields = sanitizeNoteFields(input, this._callScale(options));
    if (!fields) return null;
    var note = { id: "n" + this._nextId, pitch: fields.pitch,
                 startBeats: fields.startBeats, lengthBeats: fields.lengthBeats,
                 velocity: fields.velocity };
    if (!this._resolveOverlaps(note)) return null;
    this._notes.set(note.id, note);
    this._nextId += 1;
    return copyNote(note);
  };

  PianoRoll.prototype.get = function (id) {
    if (typeof id !== "string") return null;
    var n = this._notes.get(id);
    return n ? copyNote(n) : null;
  };

  PianoRoll.prototype.list = function () {
    return Array.from(this._notes.values()).sort(compareNotes).map(copyNote);
  };

  PianoRoll.prototype.delete = function (id) {
    return typeof id === "string" && this._notes.delete(id);
  };

  PianoRoll.prototype.clear = function () { this._notes.clear(); };

  PianoRoll.prototype.durationBeats = function () {
    var end = 0;
    this._notes.forEach(function (n) { end = Math.max(end, n.startBeats + n.lengthBeats); });
    return end;
  };

  // move(id, {startBeats, pitch}) absolute and/or {dBeats, dPitch} delta
  // (absolute applied first). Returns the updated copy, or null if the id is
  // unknown, any supplied field is hostile, or "reject" refuses the overlap
  // (roll unchanged in all failure cases).
  PianoRoll.prototype.move = function (id, change, options) {
    var note = typeof id === "string" ? this._notes.get(id) : undefined;
    if (!note || !change || typeof change !== "object") return null;
    try {
      var fields = ["startBeats", "pitch", "dBeats", "dPitch"];
      for (var i = 0; i < fields.length; i++) {
        var v = change[fields[i]];
        if (v !== undefined && !isFiniteNumber(v)) return null;
      }
      var start = change.startBeats !== undefined ? change.startBeats : note.startBeats;
      var pitch = change.pitch !== undefined ? change.pitch : note.pitch;
      if (change.dBeats !== undefined) start += change.dBeats;
      if (change.dPitch !== undefined) pitch += change.dPitch;
      var candidate = { id: note.id, pitch: clamp(Math.round(pitch), 0, 127),
                        startBeats: clamp(start, 0, MAX_BEATS),
                        lengthBeats: note.lengthBeats, velocity: note.velocity };
      var scale = this._callScale(options);
      if (scale) candidate.pitch = snapPitchToScale(candidate.pitch, scale.root, scale.mode);
      if (!this._resolveOverlaps(candidate)) return null;
      this._notes.set(note.id, candidate);
      return copyNote(candidate);
    } catch (e) { return null; }
  };

  // resize(id, lengthBeats) or resize(id, {lengthBeats}) or {endBeats}.
  // Length clamps to [MIN_LENGTH_BEATS, MAX_BEATS]. Null on hostile/unknown
  // input or a "reject" overlap (roll unchanged).
  PianoRoll.prototype.resize = function (id, change) {
    var note = typeof id === "string" ? this._notes.get(id) : undefined;
    if (!note) return null;
    var length;
    try {
      if (isFiniteNumber(change)) length = change;
      else if (change && typeof change === "object" && isFiniteNumber(change.lengthBeats)) {
        length = change.lengthBeats;
      } else if (change && typeof change === "object" && isFiniteNumber(change.endBeats)) {
        length = change.endBeats - note.startBeats;
      } else return null;
    } catch (e) { return null; }
    var candidate = copyNote(note);
    candidate.lengthBeats = clamp(length, MIN_LENGTH_BEATS, MAX_BEATS);
    if (!this._resolveOverlaps(candidate)) return null;
    this._notes.set(note.id, candidate);
    return copyNote(candidate);
  };

  PianoRoll.prototype.setVelocity = function (id, velocity) {
    var note = typeof id === "string" ? this._notes.get(id) : undefined;
    if (!note || !isFiniteNumber(velocity)) return null;
    note.velocity = clamp(Math.round(velocity), 1, 127);
    return copyNote(note);
  };

  // Rebuild the roll from transformed notes in canonical order, applying the
  // overlap policy as each note is re-inserted (later notes win under
  // "truncate"/"replace"; under "reject" a colliding note is dropped).
  PianoRoll.prototype._rebuild = function (notes) {
    var sorted = notes.slice().sort(compareNotes);
    this._notes = new Map();
    for (var i = 0; i < sorted.length; i++) {
      if (this._resolveOverlaps(sorted[i])) this._notes.set(sorted[i].id, sorted[i]);
    }
  };

  // Quantize startBeats to a grid (in beats, e.g. 0.25 = 16ths in 4/4).
  // options: {strength: 0..1 (default 1), quantizeLength: bool}.
  // Ties round up (Math.round). Idempotent at strength 1.
  // Returns false (unchanged) for a hostile grid.
  PianoRoll.prototype.quantize = function (gridBeats, options) {
    if (!isFiniteNumber(gridBeats) || gridBeats <= 0 || gridBeats > MAX_BEATS) return false;
    var opts = (options && typeof options === "object") ? options : {};
    var strength = isFiniteNumber(opts.strength) ? clamp(opts.strength, 0, 1) : 1;
    var quantizeLength = opts.quantizeLength === true;
    var notes = this.list().map(function (n) {
      var targetStart = Math.round(n.startBeats / gridBeats) * gridBeats;
      n.startBeats = clamp(n.startBeats + (targetStart - n.startBeats) * strength, 0, MAX_BEATS);
      if (quantizeLength) {
        var targetLen = Math.max(gridBeats, Math.round(n.lengthBeats / gridBeats) * gridBeats);
        n.lengthBeats = clamp(n.lengthBeats + (targetLen - n.lengthBeats) * strength,
                              MIN_LENGTH_BEATS, MAX_BEATS);
      }
      return n;
    });
    this._rebuild(notes);
    return true;
  };

  // Transpose by semitones (rounded, pitch clamped to 0..127, never wraps).
  // options: {ids: [..] to transpose only those (unknown ids ignored),
  //           scale: snap after transposing}.
  // Returns how many notes were transposed; 0 for hostile input (unchanged).
  // A note later merged away by the overlap policy still counts.
  PianoRoll.prototype.transpose = function (semitones, options) {
    if (!isFiniteNumber(semitones)) return 0;
    var opts = (options && typeof options === "object") ? options : {};
    var only = null;
    if (opts.ids !== undefined) {
      if (!Array.isArray(opts.ids)) return 0;
      only = new Set(opts.ids.filter(function (x) { return typeof x === "string"; }));
    }
    var scale = this._callScale(opts);
    var semis = Math.round(semitones);
    var count = 0;
    var notes = this.list().map(function (n) {
      if (!only || only.has(n.id)) {
        count += 1;
        n.pitch = clamp(n.pitch + semis, 0, 127);
        if (scale) n.pitch = snapPitchToScale(n.pitch, scale.root, scale.mode);
      }
      return n;
    });
    this._rebuild(notes);
    return count;
  };

  PianoRoll.prototype.notesAt = function (beat) {
    if (!isFiniteNumber(beat)) return [];
    return this.list().filter(function (n) {
      return beat >= n.startBeats && beat < n.startBeats + n.lengthBeats;
    });
  };

  // Notes overlapping [fromBeats, toBeats).
  PianoRoll.prototype.notesInRange = function (fromBeats, toBeats) {
    if (!isFiniteNumber(fromBeats) || !isFiniteNumber(toBeats) || toBeats <= fromBeats) return [];
    return this.list().filter(function (n) {
      return overlaps(fromBeats, toBeats - fromBeats, n.startBeats, n.lengthBeats);
    });
  };

  PianoRoll.prototype.toJSON = function () {
    return {
      version: 1,
      overlapPolicy: this.overlapPolicy,
      scale: this.scale ? { root: this.scale.root, mode: this.scale.mode } : null,
      nextId: this._nextId,
      notes: this.list(),
    };
  };

  PianoRoll.prototype.serialize = function () {
    return JSON.stringify(this.toJSON());
  };

  // Accepts a serialize() string, a toJSON() object, or a bare note array.
  // Never throws; see the hostile-input contract at the top of this file.
  PianoRoll.deserialize = function (data) {
    var parsed = data;
    if (typeof data === "string") {
      if (data.length > MAX_SERIALIZED_CHARS) return new PianoRoll();
      try { parsed = JSON.parse(data); } catch (e) { return new PianoRoll(); }
    }
    var roll = new PianoRoll();
    try {
      var rawNotes;
      if (Array.isArray(parsed)) {
        rawNotes = parsed;
      } else if (parsed && typeof parsed === "object") {
        if (POLICIES.indexOf(parsed.overlapPolicy) !== -1) roll.overlapPolicy = parsed.overlapPolicy;
        roll.scale = sanitizeScale(parsed.scale);
        rawNotes = Array.isArray(parsed.notes) ? parsed.notes : [];
      } else {
        return roll;
      }
      // First pass: sanitize fields, keep valid unique ids, find the id floor.
      var seen = new Set(), pending = [], maxSuffix = 0;
      var capped = rawNotes.slice(0, MAX_NOTES);
      for (var i = 0; i < capped.length; i++) {
        var fields = sanitizeNoteFields(capped[i], null);
        if (!fields) continue;
        var rawId;
        try { rawId = capped[i].id; } catch (e) { rawId = undefined; }
        var keepId = (typeof rawId === "string" && /^n\d+$/.test(rawId) && !seen.has(rawId))
          ? rawId : null;
        if (keepId) { seen.add(keepId); maxSuffix = Math.max(maxSuffix, idNumber(keepId)); }
        pending.push({ id: keepId, pitch: fields.pitch, startBeats: fields.startBeats,
                       lengthBeats: fields.lengthBeats, velocity: fields.velocity });
      }
      var declaredNext = (!Array.isArray(parsed) && parsed && isFiniteNumber(parsed.nextId))
        ? Math.floor(parsed.nextId) : 1;
      var next = Math.max(1, declaredNext, maxSuffix + 1);
      for (var j = 0; j < pending.length; j++) {
        if (!pending[j].id) { pending[j].id = "n" + next; next += 1; }
      }
      roll._nextId = next;
      // Insert in file order so the overlap policy resolves exactly as it
      // did when the notes were originally added.
      for (var k = 0; k < pending.length; k++) {
        if (roll._resolveOverlaps(pending[k])) roll._notes.set(pending[k].id, pending[k]);
      }
      return roll;
    } catch (e) {
      return new PianoRoll();
    }
  };
  PianoRoll.fromJSON = PianoRoll.deserialize;

  return {
    PianoRoll: PianoRoll,
    midiFreq: midiFreq,
    freqToMidi: freqToMidi,
    noteName: noteName,
    velocityGain: velocityGain,
    velocityToUnit: velocityToUnit,
    unitToVelocity: unitToVelocity,
    velocityToMidi: velocityToUnit,   // alias: MIDI velocity -> unit 0..1
    midiToVelocity: unitToVelocity,   // alias: unit 0..1 -> MIDI velocity
    snapPitchToScale: snapPitchToScale,
    sanitizeScale: sanitizeScale,
    SCALES: SCALES,
    MIN_LENGTH_BEATS: MIN_LENGTH_BEATS,
    MAX_BEATS: MAX_BEATS,
    MAX_NOTES: MAX_NOTES,
    DEFAULT_VELOCITY: DEFAULT_VELOCITY,
  };
});
