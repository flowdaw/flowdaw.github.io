/* FlowDAW project save/load + export mixdown core (Track D).
 *
 * Pure math/data module: no DOM, no I/O, no globals mutated except the
 * single FlowDAWProject export below. Loadable as a classic browser script,
 * via CommonJS require, or as an ES-module default import (no package.json
 * in this repo, so .js must stay dual-loadable).
 *
 * Schema v2, compatible with the bridge/session facts:
 *   version === 2 exactly; tempo in [20, 300], bool/string/NaN rejected;
 *   track allowlist name/gain[0,8]/pan[-1,1]/mute/solo/type/volume[0,1]/
 *   clips/plugins/enabled, strict types, unknown or missing key rejected;
 *   sampleRate in {44100, 48000, 96000, 192000} (session SR set);
 *   denylist defence-in-depth on the canonical text (eval( is a hit,
 *   "evaluation" passes), applied after decoding so unicode escapes in
 *   the source text cannot smuggle a denied token past it.
 * Every field is required and there are no defaults, so
 * deserialize(serialize(p)) deep-equals p exactly and serialize is
 * idempotent with canonical key order (plugin params sorted by key).
 * -0 is rejected in project numbers: JSON would silently rewrite it to 0.
 *
 * Mixdown: stereo Float32Array pair. Mono sources use constant-power pan
 * (angle=(pan+1)*pi/4, L=cos, R=sin, so L^2+R^2=1). Stereo sources use a
 * balance law (centre = unity both sides; pan>0 attenuates L by 1-pan,
 * pan<0 attenuates R by 1+pan). Effective gain = gain * volume. Mute wins
 * over solo; if any track is soloed, only soloed tracks sound; disabled
 * tracks never sound. Output length is the longest input, muted or not,
 * so export duration does not change when a track is muted. The sum is
 * raw (may exceed +/-1); clamping happens once, in the WAV encoder.
 *
 * WAV: 16-bit PCM RIFF, TPDF dither once, last, with the same seeded LCG
 * family and default seed (12345) as the existing web encoder, so exports
 * are byte-for-byte deterministic for a given seed. Latency: 0 samples
 * (no filtering anywhere in this module). Offline/export path only;
 * nothing here is real-time safe or meant for an audio thread.
 */
"use strict";

var PROJECT_VERSION = 2;
var ALLOWED_SR = [44100, 48000, 96000, 192000];
var TRACK_TYPES = ["audio", "instrument", "midi", "bus"];
var DENY_SUBSTRINGS = ["__import__", "eval(", "exec(", "compile(", "os.system",
  "subprocess", "__class__", "__dict__", "globals(", "locals(",
  "open(", "input(", "import os", "import sys"];
var LIMITS = {
  textChars: 16 * 1024 * 1024, jsonDepth: 64, nameChars: 256,
  tracks: 128, clipsPerTrack: 512, pluginsPerTrack: 64,
  notesPerList: 65536, paramsPerPlugin: 128, paramKeyChars: 64,
  patternSteps: 1024, positionBeats: 1e6, frames: 100000000, wavChannels: 8
};

function fail(code, detail) {
  throw new Error("FLOWDAW_PROJECT:" + code + (detail ? ":" + detail : ""));
}
function isPlainObject(x) {
  if (x === null || typeof x !== "object" || Array.isArray(x)) return false;
  var proto = Object.getPrototypeOf(x);
  return proto === Object.prototype || proto === null;
}
/* Exact allowlist: plain object, no symbol/accessor keys, no unknown, none missing. */
function checkKeys(obj, allowed, what) {
  if (!isPlainObject(obj)) fail("NOT_PLAIN_OBJECT", what);
  if (Object.getOwnPropertySymbols(obj).length) fail("SYMBOL_KEY", what);
  var names = Object.getOwnPropertyNames(obj);
  for (var i = 0; i < names.length; i++) {
    var d = Object.getOwnPropertyDescriptor(obj, names[i]);
    if (!d || !("value" in d)) fail("ACCESSOR_PROPERTY", what + "." + names[i]);
    if (!d.enumerable) fail("NON_ENUMERABLE", what + "." + names[i]);
    if (allowed.indexOf(names[i]) === -1) fail("UNKNOWN_FIELD", what + "." + names[i]);
  }
  for (var j = 0; j < allowed.length; j++)
    if (!Object.prototype.hasOwnProperty.call(obj, allowed[j]))
      fail("MISSING_FIELD", what + "." + allowed[j]);
}
function checkArray(x, what, maxLen, code) {
  if (!Array.isArray(x)) fail(code || "NOT_ARRAY", what);
  if (x.length > maxLen) fail("TOO_MANY", what + " length " + x.length);
  if (Object.getOwnPropertySymbols(x).length) fail("SYMBOL_KEY", what);
  if (Object.keys(x).length !== x.length) fail((code ? code + "_" : "") + "ARRAY_EXTRA_OR_SPARSE", what);
  for (var i = 0; i < x.length; i++) {
    var d = Object.getOwnPropertyDescriptor(x, i);
    if (!d || !("value" in d)) fail("ACCESSOR_PROPERTY", what + "[" + i + "]");
  }
  return x;
}
function num(x, lo, hi, code, what, loExclusive) {
  if (typeof x !== "number" || !Number.isFinite(x) || Object.is(x, -0) ||
      (loExclusive ? x <= lo : x < lo) || x > hi)
    fail(code, what + "=" + String(x));
  return x;
}
function integer(x, lo, hi, code, what) {
  if (typeof x !== "number" || !Number.isInteger(x) || Object.is(x, -0) || x < lo || x > hi)
    fail(code, what + "=" + String(x));
  return x;
}
function bool(x, code, what) {
  if (typeof x !== "boolean") fail(code, what + "=" + String(x));
  return x;
}
function str(x, maxLen, code, what) {
  if (typeof x !== "string" || x.length > maxLen) fail(code, what);
  for (var i = 0; i < x.length; i++) {           // reject lone surrogates:
    var c = x.charCodeAt(i);                     // they corrupt in UTF-8 files
    if (c >= 0xd800 && c <= 0xdbff) {
      var n = i + 1 < x.length ? x.charCodeAt(i + 1) : 0;
      if (!(n >= 0xdc00 && n <= 0xdfff)) fail(code, what + " lone surrogate");
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) fail(code, what + " lone surrogate");
  }
  return x;
}

function validateNote(n, what) {
  checkKeys(n, ["pitch", "start", "duration", "velocity"], what);
  return {
    pitch: integer(n.pitch, 0, 127, "PITCH", what + ".pitch"),
    start: num(n.start, 0, LIMITS.positionBeats, "NOTE_START", what + ".start"),
    duration: num(n.duration, 0, LIMITS.positionBeats, "NOTE_DURATION", what + ".duration", true),
    velocity: num(n.velocity, 0, 1, "VELOCITY", what + ".velocity", true)
  };
}
function validateNotes(xs, what) {
  checkArray(xs, what, LIMITS.notesPerList, "NOTES");
  return xs.map(function (n, i) { return validateNote(n, what + "[" + i + "]"); });
}
function validateClip(c, what) {
  checkKeys(c, ["name", "start", "duration", "notes"], what);
  return {
    name: str(c.name, LIMITS.nameChars, "NAME", what + ".name"),
    start: num(c.start, 0, LIMITS.positionBeats, "CLIP_START", what + ".start"),
    duration: num(c.duration, 0, LIMITS.positionBeats, "CLIP_DURATION", what + ".duration", true),
    notes: validateNotes(c.notes, what + ".notes")
  };
}
function validatePlugin(p, what) {
  checkKeys(p, ["name", "enabled", "params"], what);
  if (!isPlainObject(p.params)) fail("PARAMS_NOT_OBJECT", what + ".params");
  if (Object.getOwnPropertySymbols(p.params).length) fail("SYMBOL_KEY", what + ".params");
  var keys = Object.getOwnPropertyNames(p.params);
  if (keys.length > LIMITS.paramsPerPlugin) fail("TOO_MANY", what + ".params");
  var params = {};
  keys.sort().forEach(function (k) {
    var d = Object.getOwnPropertyDescriptor(p.params, k);
    if (!d || !("value" in d) || !d.enumerable) fail("ACCESSOR_PROPERTY", what + ".params." + k);
    str(k, LIMITS.paramKeyChars, "PARAM_KEY", what + ".params key");
    if (k.length === 0) fail("PARAM_KEY", what + ".params empty key");
    Object.defineProperty(params, k, { value:
      num(p.params[k], -Infinity, Infinity, "PARAM", what + ".params." + k),
      enumerable: true, writable: true, configurable: true });
  });
  return {
    name: str(p.name, LIMITS.nameChars, "NAME", what + ".name"),
    enabled: bool(p.enabled, "ENABLED", what + ".enabled"),
    params: params
  };
}
function validateTrack(t, what) {
  checkKeys(t, ["name", "gain", "pan", "mute", "solo", "type", "volume",
                "clips", "plugins", "enabled"], what);
  if (TRACK_TYPES.indexOf(t.type) === -1) fail("TYPE", what + ".type=" + String(t.type));
  checkArray(t.clips, what + ".clips", LIMITS.clipsPerTrack, "CLIPS");
  checkArray(t.plugins, what + ".plugins", LIMITS.pluginsPerTrack, "PLUGINS");
  return {
    name: str(t.name, LIMITS.nameChars, "NAME", what + ".name"),
    gain: num(t.gain, 0, 8, "GAIN", what + ".gain"),
    pan: num(t.pan, -1, 1, "PAN", what + ".pan"),
    mute: bool(t.mute, "MUTE", what + ".mute"),
    solo: bool(t.solo, "SOLO", what + ".solo"),
    type: t.type,
    volume: num(t.volume, 0, 1, "VOLUME", what + ".volume"),
    clips: t.clips.map(function (c, i) { return validateClip(c, what + ".clips[" + i + "]"); }),
    plugins: t.plugins.map(function (p, i) { return validatePlugin(p, what + ".plugins[" + i + "]"); }),
    enabled: bool(t.enabled, "ENABLED", what + ".enabled")
  };
}
function validatePattern(pat) {
  checkKeys(pat, ["name", "lengthSteps", "steps", "notes"], "pattern");
  var lengthSteps = integer(pat.lengthSteps, 1, LIMITS.patternSteps,
                            "LENGTH_STEPS", "pattern.lengthSteps");
  checkArray(pat.steps, "pattern.steps", LIMITS.patternSteps, "STEPS");
  if (pat.steps.length !== lengthSteps)
    fail("STEPS_LENGTH", "pattern.steps " + pat.steps.length + " != " + lengthSteps);
  var steps = pat.steps.map(function (s, i) {
    if (s !== 0 && s !== 1) fail("STEPS_VALUE", "pattern.steps[" + i + "]=" + String(s));
    return s === 0 ? 0 : 1;   /* normalize -0 from JSON text */
  });
  return {
    name: str(pat.name, LIMITS.nameChars, "NAME", "pattern.name"),
    lengthSteps: lengthSteps,
    steps: steps,
    notes: validateNotes(pat.notes, "pattern.notes")
  };
}

/* Returns a normalized deep copy in canonical key order; input unmutated. */
function validateProject(p) {
  checkKeys(p, ["version", "name", "tempo", "sampleRate", "tracks", "pattern"], "project");
  if (p.version !== PROJECT_VERSION) fail("VERSION", "version=" + String(p.version));
  checkArray(p.tracks, "tracks", LIMITS.tracks, "TRACKS");
  var out = {
    version: PROJECT_VERSION,
    name: str(p.name, LIMITS.nameChars, "NAME", "project.name"),
    tempo: num(p.tempo, 20, 300, "TEMPO", "tempo"),
    sampleRate: ALLOWED_SR.indexOf(p.sampleRate) === -1
      ? fail("SAMPLE_RATE", "sampleRate=" + String(p.sampleRate)) : p.sampleRate,
    tracks: p.tracks.map(function (t, i) { return validateTrack(t, "tracks[" + i + "]"); }),
    pattern: validatePattern(p.pattern)
  };
  var canonical = JSON.stringify(out);
  for (var i = 0; i < DENY_SUBSTRINGS.length; i++)
    if (canonical.indexOf(DENY_SUBSTRINGS[i]) !== -1)
      fail("DENYLIST_HIT", DENY_SUBSTRINGS[i]);
  return out;
}
function serializeProject(p) {
  return JSON.stringify(validateProject(p), null, 2) + "\n";
}

/* Strict JSON parser: duplicate keys, trailing data, NaN/Infinity tokens,
 * bad escapes/numbers and excess depth are rejected, never repaired.
 * Objects are built null-prototype so "__proto__" is an ordinary key that
 * the allowlist then rejects; nothing can pollute Object.prototype. */
function parseJsonStrict(text) {
  var i = 0, n = text.length;
  function ws() {
    while (i < n && (text[i] === " " || text[i] === "\t" ||
                     text[i] === "\n" || text[i] === "\r")) i++;
  }
  function value(depth) {
    if (depth > LIMITS.jsonDepth) fail("JSON_DEPTH", "depth>" + LIMITS.jsonDepth);
    ws();
    if (i >= n) fail("JSON_PARSE", "unexpected end");
    var c = text[i];
    if (c === "{") return object(depth);
    if (c === "[") return array(depth);
    if (c === '"') return string();
    if (c === "t") return literal("true", true);
    if (c === "f") return literal("false", false);
    if (c === "n") return literal("null", null);
    return number();
  }
  function literal(word, val) {
    if (text.slice(i, i + word.length) !== word) fail("JSON_PARSE", "at " + i);
    i += word.length;
    return val;
  }
  function object(depth) {
    var obj = Object.create(null), seen = Object.create(null);
    i++; ws();
    if (text[i] === "}") { i++; return obj; }
    for (;;) {
      ws();
      if (text[i] !== '"') fail("JSON_PARSE", "object key at " + i);
      var k = string();
      if (seen[k]) fail("JSON_DUPLICATE_KEY", k);
      seen[k] = true;
      ws();
      if (text[i] !== ":") fail("JSON_PARSE", "expected : at " + i);
      i++;
      obj[k] = value(depth + 1);
      ws();
      if (text[i] === ",") { i++; continue; }
      if (text[i] === "}") { i++; return obj; }
      fail("JSON_PARSE", "expected , or } at " + i);
    }
  }
  function array(depth) {
    var arr = [];
    i++; ws();
    if (text[i] === "]") { i++; return arr; }
    for (;;) {
      arr.push(value(depth + 1));
      ws();
      if (text[i] === ",") { i++; continue; }
      if (text[i] === "]") { i++; return arr; }
      fail("JSON_PARSE", "expected , or ] at " + i);
    }
  }
  function string() {
    var out = "";
    i++;
    while (i < n) {
      var c = text[i++];
      if (c === '"') return out;
      if (c === "\\") {
        var e = text[i++];
        if (e === '"' || e === "\\" || e === "/") out += e;
        else if (e === "b") out += "\b";
        else if (e === "f") out += "\f";
        else if (e === "n") out += "\n";
        else if (e === "r") out += "\r";
        else if (e === "t") out += "\t";
        else if (e === "u") {
          var hex = text.slice(i, i + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("JSON_PARSE", "bad \\u escape at " + i);
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
        } else fail("JSON_PARSE", "bad escape at " + (i - 1));
      } else if (c.charCodeAt(0) < 0x20) fail("JSON_PARSE", "control char in string");
      else out += c;
    }
    fail("JSON_PARSE", "unterminated string");
  }
  function number() {
    var m = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(text.slice(i));
    if (!m) fail("JSON_PARSE", "bad value at " + i);
    i += m[0].length;
    var v = Number(m[0]);
    if (!Number.isFinite(v)) fail("JSON_NUMBER", m[0]);
    return v;
  }
  var v = value(0);
  ws();
  if (i !== n) fail("JSON_TRAILING", "at " + i);
  return v;
}
function deserializeProject(text) {
  if (typeof text !== "string") fail("NOT_STRING", "project text");
  if (text.length > LIMITS.textChars) fail("SIZE_LIMIT", text.length + " chars");
  var obj = parseJsonStrict(text);
  if (!isPlainObject(obj)) fail("NOT_OBJECT", "project root");
  return validateProject(obj);
}

/* ---------- mixdown ---------- */
function panGains(pan) {
  num(pan, -1, 1, "PAN", "pan");
  var angle = (pan + 1) * Math.PI / 4;
  return [Math.cos(angle), Math.sin(angle)];
}
function isSampleArray(x) {
  return Array.isArray(x) ||
    (ArrayBuffer.isView(x) && !(x instanceof DataView) &&
     typeof x.BYTES_PER_ELEMENT === "number" && typeof x[0] !== "bigint");
}
function checkSamples(ch, what) {
  if (!isSampleArray(ch)) fail("CHANNEL_TYPE", what);
  if (ch.length > LIMITS.frames) fail("TOO_MANY", what + " frames " + ch.length);
  if (Array.isArray(ch) && Object.keys(ch).length !== ch.length)
    fail((code ? code + "_" : "") + "ARRAY_EXTRA_OR_SPARSE", what);
  for (var i = 0; i < ch.length; i++)
    if (typeof ch[i] !== "number" || !Number.isFinite(ch[i]))
      fail("SAMPLE_NON_FINITE", what + "[" + i + "]=" + String(ch[i]));
  return ch;
}
function checkChannels(channels, what, maxCh) {
  if (!Array.isArray(channels) || channels.length < 1 || channels.length > maxCh)
    fail("CHANNEL_COUNT", what + " channels=" +
         (Array.isArray(channels) ? channels.length : typeof channels));
  if (Object.keys(channels).length !== channels.length)
    fail("ARRAY_EXTRA_OR_SPARSE", what + ".channels");
  for (var k = 0; k < channels.length; k++) {
    var d = Object.getOwnPropertyDescriptor(channels, k);
    if (!d || !("value" in d)) fail("ACCESSOR_PROPERTY", what + ".channels[" + k + "]");
  }
  var len = null;
  channels.forEach(function (ch, c) {
    checkSamples(ch, what + ".channels[" + c + "]");
    if (len === null) len = ch.length;
    else if (ch.length !== len) fail("CHANNEL_LENGTH", what);
  });
  return len;
}

function mixdown(entries) {
  if (!Array.isArray(entries)) fail("ENTRIES_NOT_ARRAY", typeof entries);
  if (entries.length > LIMITS.tracks) fail("TOO_MANY", "entries " + entries.length);
  if (Object.keys(entries).length !== entries.length)
    fail("ARRAY_EXTRA_OR_SPARSE", "entries");
  for (var k = 0; k < entries.length; k++) {
    var d = Object.getOwnPropertyDescriptor(entries, k);
    if (!d || !("value" in d)) fail("ACCESSOR_PROPERTY", "entries[" + k + "]");
  }
  var frames = 0, anySolo = false, prepared = entries.map(function (e, idx) {
    var what = "entries[" + idx + "]";
    checkKeys(e, ["gain", "pan", "volume", "mute", "solo", "enabled", "channels"], what);
    var len = checkChannels(e.channels, what, 2);
    if (len > frames) frames = len;
    if (e.solo === true) anySolo = true;
    return {
      gain: num(e.gain, 0, 8, "GAIN", what + ".gain"),
      pan: num(e.pan, -1, 1, "PAN", what + ".pan"),
      volume: num(e.volume, 0, 1, "VOLUME", what + ".volume"),
      mute: bool(e.mute, "MUTE", what + ".mute"),
      solo: bool(e.solo, "SOLO", what + ".solo"),
      enabled: bool(e.enabled, "ENABLED", what + ".enabled"),
      channels: e.channels, len: len
    };
  });
  var accL = new Float64Array(frames), accR = new Float64Array(frames);
  prepared.forEach(function (e) {
    if (!e.enabled || e.mute || (anySolo && !e.solo)) return;
    var g = e.gain * e.volume, gl, gr;
    if (e.channels.length === 1) {
      var pg = panGains(e.pan); gl = g * pg[0]; gr = g * pg[1];
      var src = e.channels[0];
      for (var i = 0; i < e.len; i++) { accL[i] += src[i] * gl; accR[i] += src[i] * gr; }
    } else {
      gl = g * (e.pan > 0 ? 1 - e.pan : 1);
      gr = g * (e.pan < 0 ? 1 + e.pan : 1);
      var sl = e.channels[0], sr = e.channels[1];
      for (var j = 0; j < e.len; j++) { accL[j] += sl[j] * gl; accR[j] += sr[j] * gr; }
    }
  });
  var outL = new Float32Array(frames), outR = new Float32Array(frames);
  for (var i = 0; i < frames; i++) {
    if (!Number.isFinite(accL[i]) || !Number.isFinite(accR[i]))
      fail("SAMPLE_OVERFLOW", "frame " + i);
    outL[i] = accL[i]; outR[i] = accR[i];
    if (!Number.isFinite(outL[i]) || !Number.isFinite(outR[i]))
      fail("SAMPLE_OVERFLOW", "frame " + i + " exceeds Float32");
  }
  return [outL, outR];
}

/* audioByTrack[i]: null (silence), a mono sample array, or [L] / [L, R]. */
function mixdownProject(project, audioByTrack) {
  var p = validateProject(project);
  if (!Array.isArray(audioByTrack) || audioByTrack.length !== p.tracks.length)
    fail("AUDIO_TRACK_COUNT", "audio for " + p.tracks.length + " tracks");
  var entries = p.tracks.map(function (t, i) {
    var d = Object.getOwnPropertyDescriptor(audioByTrack, i);
    if (!d || !("value" in d)) fail("ACCESSOR_PROPERTY", "audioByTrack[" + i + "]");
    var a = audioByTrack[i], channels;
    if (a === null) channels = [[]];
    else if (ArrayBuffer.isView(a)) channels = [a];
    else if (Array.isArray(a) && a.every(function (x) { return typeof x === "number"; }))
      channels = [a];
    else channels = a;
    return { gain: t.gain, pan: t.pan, volume: t.volume, mute: t.mute,
             solo: t.solo, enabled: t.enabled, channels: channels };
  });
  return mixdown(entries);
}

/* ---------- WAV 16-bit TPDF export ---------- */
function makeRng(seed) {
  var s = BigInt(seed);
  return function () {
    s = (s * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n);
    return Number((s >> 11n) & ((1n << 53n) - 1n)) / 9007199254740992 - 0.5;
  };
}
function encodeWav16(channels, sampleRate, options) {
  var opts = options === undefined ? {} : options;
  if (!isPlainObject(opts)) fail("NOT_PLAIN_OBJECT", "options");
  Object.getOwnPropertyNames(opts).forEach(function (k) {
    if (k !== "seed" && k !== "dither") fail("UNKNOWN_FIELD", "options." + k);
    var d = Object.getOwnPropertyDescriptor(opts, k);
    if (!d || !("value" in d)) fail("ACCESSOR_PROPERTY", "options." + k);
  });
  var seed = opts.seed === undefined ? 12345
    : integer(opts.seed, 0, Number.MAX_SAFE_INTEGER, "SEED", "options.seed");
  var dither = opts.dither === undefined ? true
    : bool(opts.dither, "DITHER", "options.dither");
  integer(sampleRate, 8000, 192000, "SAMPLE_RATE", "sampleRate");
  var frames = checkChannels(channels, "wav", LIMITS.wavChannels);
  var nCh = channels.length, dataBytes = frames * nCh * 2;
  if (44 + dataBytes > 0xffffffff) fail("SIZE_LIMIT", "wav bytes");
  var buf = new ArrayBuffer(44 + dataBytes), v = new DataView(buf);
  var wstr = function (o, s) {
    for (var i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  wstr(0, "RIFF"); v.setUint32(4, 36 + dataBytes, true);
  wstr(8, "WAVE"); wstr(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, nCh, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * nCh * 2, true);
  v.setUint16(32, nCh * 2, true); v.setUint16(34, 16, true);
  wstr(36, "data"); v.setUint32(40, dataBytes, true);
  var rng = makeRng(seed), o = 44;
  for (var i = 0; i < frames; i++) for (var c = 0; c < nCh; c++) {
    var x = Math.max(-1, Math.min(1, channels[c][i]));
    if (dither) x += (rng() + rng()) / 32768;   /* TPDF, once, last */
    v.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(x * 32767))), true);
    o += 2;
  }
  return new Uint8Array(buf);
}
function exportMixdownWav(project, audioByTrack, options) {
  var p = validateProject(project);
  return encodeWav16(mixdownProject(p, audioByTrack), p.sampleRate, options);
}

var FlowDAWProject = {
  PROJECT_VERSION: PROJECT_VERSION, ALLOWED_SR: ALLOWED_SR.slice(),
  TRACK_TYPES: TRACK_TYPES.slice(), LIMITS: Object.assign({}, LIMITS),
  validateProject: validateProject, serializeProject: serializeProject,
  deserializeProject: deserializeProject, panGains: panGains,
  mixdown: mixdown, mixdownProject: mixdownProject,
  encodeWav16: encodeWav16, exportMixdownWav: exportMixdownWav
};
if (typeof module !== "undefined" && module.exports) module.exports = FlowDAWProject;
if (typeof globalThis !== "undefined") globalThis.FlowDAWProject = FlowDAWProject;
