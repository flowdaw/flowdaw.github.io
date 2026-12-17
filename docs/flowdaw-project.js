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
 * Clip audio embed (v2, backward compatible): a clip may carry an optional
 * `audio` object {encoding:"f32le-base64", sampleRate, channels, frames,
 * checksum:"fnv1a32:<8 hex>", data:<base64>} holding the clip's samples
 * planar (channel-major) as little-endian Float32, bit-exact (incl. -0 and
 * subnormals; NaN/Infinity samples rejected). Legacy projects without clip
 * audio load unchanged and are flagged audio-absent by
 * deserializeProjectWithAudio, which also accepts literal version-1
 * projects (same fields, no audio) and upgrades them to v2; the strict
 * deserializeProject still rejects version 1. Hard cap: 8,388,608 embedded
 * samples total per project (32 MiB raw, ~44.7M base64 chars, 4/3
 * inflation), fail-closed before allocation; callers may only lower it.
 * Checksum is FNV-1a-32 over the ASCII header
 * "f32le-base64|<sr>|<channels>|<frames>|" plus the raw bytes, so metadata
 * tampering is caught too; it is an integrity check, not cryptographic.
 * Corrupt/truncated/non-canonical/hostile-count embeds reject the whole
 * project, never a partial load. See FLOWDAW-PROJECT-EMBED.md.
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
/* Embedded clip audio hard caps. maxTotalSamples counts every channel of
 * every clip: 8,388,608 samples = 32 MiB raw Float32, 44,739,244 base64
 * chars worst case, ~87 s stereo / ~175 s mono at 48 kHz. maxTextChars
 * bounds deserializeProjectWithAudio input; the strict deserializeProject
 * keeps its smaller 16 Mi-char cap, so large embeds load via WithAudio. */
var EMBED = {
  encoding: "f32le-base64", maxTotalSamples: 8388608,
  maxTextChars: 56 * 1024 * 1024, maxChannels: 8,
  minSampleRate: 8000, maxSampleRate: 192000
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
/* Like checkKeys, but `optional` keys may be absent (never unknown). */
function checkKeysOptional(obj, required, optional, what) {
  if (!isPlainObject(obj)) fail("NOT_PLAIN_OBJECT", what);
  if (Object.getOwnPropertySymbols(obj).length) fail("SYMBOL_KEY", what);
  var names = Object.getOwnPropertyNames(obj);
  for (var i = 0; i < names.length; i++) {
    var d = Object.getOwnPropertyDescriptor(obj, names[i]);
    if (!d || !("value" in d)) fail("ACCESSOR_PROPERTY", what + "." + names[i]);
    if (!d.enumerable) fail("NON_ENUMERABLE", what + "." + names[i]);
    if (required.indexOf(names[i]) === -1 && optional.indexOf(names[i]) === -1)
      fail("UNKNOWN_FIELD", what + "." + names[i]);
  }
  for (var j = 0; j < required.length; j++)
    if (!Object.prototype.hasOwnProperty.call(obj, required[j]))
      fail("MISSING_FIELD", what + "." + required[j]);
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

/* ---------- embedded clip audio (f32le-base64) ---------- */
var B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
var B64_VALUE = new Int16Array(128).fill(-1);
for (var b64i = 0; b64i < 64; b64i++) B64_VALUE[B64_ALPHABET.charCodeAt(b64i)] = b64i;

function embedChecksum(sampleRate, channels, frames, bytes) {
  var header = EMBED.encoding + "|" + sampleRate + "|" + channels + "|" + frames + "|";
  var h = 2166136261 >>> 0, i;
  for (i = 0; i < header.length; i++) {
    h ^= header.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0;
  }
  for (i = 0; i < bytes.length; i++) {
    h ^= bytes[i]; h = Math.imul(h, 16777619) >>> 0;
  }
  return "fnv1a32:" + ("0000000" + h.toString(16)).slice(-8);
}
function bytesToBase64(bytes) {
  var out = "", i;
  for (i = 0; i + 2 < bytes.length; i += 3) {
    var n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64_ALPHABET[(n >> 18) & 63] + B64_ALPHABET[(n >> 12) & 63] +
           B64_ALPHABET[(n >> 6) & 63] + B64_ALPHABET[n & 63];
  }
  var rem = bytes.length - i;
  if (rem === 1) {
    var a = bytes[i];
    out += B64_ALPHABET[a >> 2] + B64_ALPHABET[(a & 3) << 4] + "==";
  } else if (rem === 2) {
    var b = (bytes[i] << 8) | bytes[i + 1];
    out += B64_ALPHABET[b >> 10] + B64_ALPHABET[(b >> 4) & 63] +
           B64_ALPHABET[(b & 15) << 2] + "=";
  }
  return out;
}
/* Strict canonical base64 for exactly byteLen bytes: exact length, exact
 * padding, alphabet only, zero pad bits. Anything else is corruption. */
function base64ToBytesStrict(data, byteLen, what) {
  var expected = 4 * Math.ceil(byteLen / 3);
  if (typeof data !== "string") fail("EMBED_DATA", what + ".data not a string");
  if (data.length !== expected)
    fail("EMBED_DATA_LENGTH", what + ".data length " + data.length + " != " + expected);
  var pad = byteLen % 3 === 0 ? 0 : (byteLen % 3 === 1 ? 2 : 1);
  for (var p = 0; p < pad; p++)
    if (data[data.length - 1 - p] !== "=") fail("EMBED_BASE64", what + ".data padding");
  var bytes = new Uint8Array(byteLen), o = 0;
  for (var i = 0; i < data.length; i += 4) {
    var v = [0, 0, 0, 0];
    for (var k = 0; k < 4; k++) {
      var idx = i + k;
      if (idx >= data.length - pad) { v[k] = 0; continue; }
      var code = data.charCodeAt(idx);
      var val = code < 128 ? B64_VALUE[code] : -1;
      if (val < 0) fail("EMBED_BASE64", what + ".data char at " + idx);
      v[k] = val;
    }
    if (i + 4 === data.length && pad === 2 && (v[1] & 15) !== 0)
      fail("EMBED_BASE64", what + ".data non-canonical pad bits");
    if (i + 4 === data.length && pad === 1 && (v[2] & 3) !== 0)
      fail("EMBED_BASE64", what + ".data non-canonical pad bits");
    var n = (v[0] << 18) | (v[1] << 12) | (v[2] << 6) | v[3];
    if (o < byteLen) bytes[o++] = (n >> 16) & 255;
    if (o < byteLen) bytes[o++] = (n >> 8) & 255;
    if (o < byteLen) bytes[o++] = n & 255;
  }
  return bytes;
}
/* Metadata + counts only; hostile counts rejected before any allocation. */
function checkEmbedMeta(e, what) {
  checkKeys(e, ["encoding", "sampleRate", "channels", "frames", "checksum", "data"], what);
  if (e.encoding !== EMBED.encoding)
    fail("EMBED_ENCODING", what + ".encoding=" + String(e.encoding));
  var sampleRate = integer(e.sampleRate, EMBED.minSampleRate, EMBED.maxSampleRate,
                           "EMBED_SAMPLE_RATE", what + ".sampleRate");
  var channels = integer(e.channels, 1, EMBED.maxChannels,
                         "EMBED_CHANNELS", what + ".channels");
  var frames = integer(e.frames, 1, EMBED.maxTotalSamples,
                       "EMBED_FRAMES", what + ".frames");
  if (frames > Math.floor(EMBED.maxTotalSamples / channels))
    fail("EMBED_SIZE_LIMIT", what + " samples " + frames + "x" + channels +
         " > " + EMBED.maxTotalSamples);
  if (typeof e.checksum !== "string" || !/^fnv1a32:[0-9a-f]{8}$/.test(e.checksum))
    fail("EMBED_CHECKSUM", what + ".checksum format");
  return { sampleRate: sampleRate, channels: channels, frames: frames };
}
/* Full validation: meta, running total cap (state, checked pre-decode),
 * strict base64, checksum, finite samples. Returns normalized embed plus
 * decoded channelData when wantDecode. Throws whole; never partial. */
function validateEmbed(e, what, state, wantDecode) {
  var meta = checkEmbedMeta(e, what);
  var total = meta.frames * meta.channels;
  if (state) {
    if (state.totalSamples + total > state.maxTotalSamples)
      fail("EMBED_SIZE_LIMIT", what + " project total samples > " + state.maxTotalSamples);
    state.totalSamples += total;
  }
  var bytes = base64ToBytesStrict(e.data, total * 4, what);
  var sum = embedChecksum(meta.sampleRate, meta.channels, meta.frames, bytes);
  if (sum !== e.checksum)
    fail("EMBED_CHECKSUM", what + ".checksum mismatch " + e.checksum + " != " + sum);
  var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  var channelData = wantDecode ? [] : null;
  for (var c = 0; c < meta.channels; c++) {
    var ch = wantDecode ? new Float32Array(meta.frames) : null;
    for (var i = 0; i < meta.frames; i++) {
      var x = view.getFloat32((c * meta.frames + i) * 4, true);
      if (!Number.isFinite(x))
        fail("SAMPLE_NON_FINITE", what + " channel " + c + " frame " + i);
      if (ch) ch[i] = x;
    }
    if (channelData) channelData.push(ch);
  }
  return {
    embed: { encoding: EMBED.encoding, sampleRate: meta.sampleRate,
             channels: meta.channels, frames: meta.frames,
             checksum: e.checksum, data: e.data },
    sampleRate: meta.sampleRate, frames: meta.frames, channelData: channelData
  };
}
/* Encode-side input shape: Float32Array channels only (exactness is then
 * w.r.t. the caller's samples; Float64/plain arrays would silently round). */
function checkEncodeInput(channels, sampleRate, what) {
  integer(sampleRate, EMBED.minSampleRate, EMBED.maxSampleRate,
          "EMBED_SAMPLE_RATE", what + ".sampleRate");
  if (!Array.isArray(channels) || channels.length < 1 ||
      channels.length > EMBED.maxChannels)
    fail("EMBED_CHANNELS", what + ".channels count " +
         (Array.isArray(channels) ? channels.length : typeof channels));
  if (Object.keys(channels).length !== channels.length)
    fail("EMBED_CHANNELS", what + ".channels sparse/extra");
  var frames = null;
  for (var c = 0; c < channels.length; c++) {
    var d = Object.getOwnPropertyDescriptor(channels, c);
    if (!d || !("value" in d)) fail("ACCESSOR_PROPERTY", what + ".channels[" + c + "]");
    if (!(channels[c] instanceof Float32Array))
      fail("EMBED_CHANNEL_TYPE", what + ".channels[" + c + "] not Float32Array");
    if (frames === null) frames = channels[c].length;
    else if (channels[c].length !== frames)
      fail("EMBED_CHANNEL_LENGTH", what + ".channels ragged");
  }
  if (frames < 1) fail("EMBED_FRAMES", what + " frames 0 (use null for absent audio)");
  if (frames > Math.floor(EMBED.maxTotalSamples / channels.length))
    fail("EMBED_SIZE_LIMIT", what + " samples > " + EMBED.maxTotalSamples);
  return { frames: frames, channels: channels.length };
}
function encodeClipAudio(channels, sampleRate) {
  var meta = checkEncodeInput(channels, sampleRate, "clipAudio");
  var total = meta.frames * meta.channels;
  var bytes = new Uint8Array(total * 4);
  var view = new DataView(bytes.buffer);
  for (var c = 0; c < meta.channels; c++)
    for (var i = 0; i < meta.frames; i++) {
      var x = channels[c][i];
      if (!Number.isFinite(x))
        fail("SAMPLE_NON_FINITE", "clipAudio channel " + c + " frame " + i);
      view.setFloat32((c * meta.frames + i) * 4, x, true);   /* little-endian, host-independent */
    }
  return { encoding: EMBED.encoding, sampleRate: sampleRate,
           channels: meta.channels, frames: meta.frames,
           checksum: embedChecksum(sampleRate, meta.channels, meta.frames, bytes),
           data: bytesToBase64(bytes) };
}
function decodeClipAudio(embed) {
  var r = validateEmbed(embed, "clipAudio", null, true);
  return { sampleRate: r.sampleRate, frames: r.frames, channelData: r.channelData };
}
function parseEmbedOptions(options) {
  var opts = options === undefined ? {} : options;
  if (!isPlainObject(opts)) fail("NOT_PLAIN_OBJECT", "options");
  Object.getOwnPropertyNames(opts).forEach(function (k) {
    if (k !== "maxTotalSamples") fail("UNKNOWN_FIELD", "options." + k);
    var d = Object.getOwnPropertyDescriptor(opts, k);
    if (!d || !("value" in d)) fail("ACCESSOR_PROPERTY", "options." + k);
  });
  if (Object.getOwnPropertySymbols(opts).length) fail("SYMBOL_KEY", "options");
  var max = opts.maxTotalSamples === undefined ? EMBED.maxTotalSamples
    : integer(opts.maxTotalSamples, 1, EMBED.maxTotalSamples,
              "EMBED_SIZE_LIMIT", "options.maxTotalSamples (may only lower the hard cap)");
  return { maxTotalSamples: max };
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
function validateClip(c, what, embedState) {
  checkKeysOptional(c, ["name", "start", "duration", "notes"], ["audio"], what);
  var out = {
    name: str(c.name, LIMITS.nameChars, "NAME", what + ".name"),
    start: num(c.start, 0, LIMITS.positionBeats, "CLIP_START", what + ".start"),
    duration: num(c.duration, 0, LIMITS.positionBeats, "CLIP_DURATION", what + ".duration", true),
    notes: validateNotes(c.notes, what + ".notes")
  };
  if (Object.prototype.hasOwnProperty.call(c, "audio"))
    out.audio = validateEmbed(c.audio, what + ".audio", embedState, false).embed;
  return out;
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
function validateTrack(t, what, embedState) {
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
    clips: t.clips.map(function (c, i) {
      return validateClip(c, what + ".clips[" + i + "]", embedState); }),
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

/* Returns a normalized deep copy in canonical key order; input unmutated.
 * maxTotalSamples may only lower the embed hard cap (internal callers). */
function validateProjectInternal(p, maxTotalSamples) {
  checkKeys(p, ["version", "name", "tempo", "sampleRate", "tracks", "pattern"], "project");
  if (p.version !== PROJECT_VERSION) fail("VERSION", "version=" + String(p.version));
  checkArray(p.tracks, "tracks", LIMITS.tracks, "TRACKS");
  var embedState = { totalSamples: 0,
                     maxTotalSamples: Math.min(maxTotalSamples, EMBED.maxTotalSamples) };
  var out = {
    version: PROJECT_VERSION,
    name: str(p.name, LIMITS.nameChars, "NAME", "project.name"),
    tempo: num(p.tempo, 20, 300, "TEMPO", "tempo"),
    sampleRate: ALLOWED_SR.indexOf(p.sampleRate) === -1
      ? fail("SAMPLE_RATE", "sampleRate=" + String(p.sampleRate)) : p.sampleRate,
    tracks: p.tracks.map(function (t, i) {
      return validateTrack(t, "tracks[" + i + "]", embedState); }),
    pattern: validatePattern(p.pattern)
  };
  /* Denylist over canonical text with embed data blanked: data is opaque
   * base64 audio, never executed, and coincidental substrings (the token
   * "subprocess" is pure letters) must not false-positive on samples;
   * blanking also avoids copying up to ~44.7M chars just to scan them.
   * All other fields scanned as before. */
  var scrubbed = {
    version: out.version, name: out.name, tempo: out.tempo,
    sampleRate: out.sampleRate, pattern: out.pattern,
    tracks: out.tracks.map(function (t) {
      var tc = Object.assign({}, t);
      tc.clips = t.clips.map(function (c) {
        if (!c.audio) return c;
        var cc = Object.assign({}, c);
        cc.audio = Object.assign({}, c.audio, { data: "" });
        return cc;
      });
      return tc;
    })
  };
  var canonical = JSON.stringify(scrubbed);
  for (var i = 0; i < DENY_SUBSTRINGS.length; i++)
    if (canonical.indexOf(DENY_SUBSTRINGS[i]) !== -1)
      fail("DENYLIST_HIT", DENY_SUBSTRINGS[i]);
  return out;
}
function validateProject(p) {
  return validateProjectInternal(p, EMBED.maxTotalSamples);
}
function serializeProject(p) {
  return JSON.stringify(validateProject(p), null, 2) + "\n";
}

/* clipAudio mirrors the project shape exactly:
 *   clipAudio[trackIndex][clipIndex] =
 *     null                                        (audio absent)
 *     | { sampleRate: <int 8000..192000>,
 *         channels: [Float32Array, ...] }         (1..8, equal length >= 1)
 * The project input must not already carry clip.audio. Total embedded
 * samples are summed and capped before anything is encoded; the emitted
 * text is re-validated whole, so what serializes also deserializes.
 * options: { maxTotalSamples } may only lower the hard cap (e.g. to fit
 * browser localStorage). Input project and samples are unmutated. */
function serializeProjectWithAudio(project, clipAudio, options) {
  var opts = parseEmbedOptions(options);
  var base = validateProjectInternal(project, opts.maxTotalSamples);
  base.tracks.forEach(function (t, ti) {
    t.clips.forEach(function (c, ci) {
      if (c.audio) fail("EMBED_ALREADY_PRESENT",
                        "tracks[" + ti + "].clips[" + ci + "].audio");
    });
  });
  if (!Array.isArray(clipAudio) || clipAudio.length !== base.tracks.length)
    fail("EMBED_TRACK_COUNT", "clipAudio for " + base.tracks.length + " tracks");
  if (Object.keys(clipAudio).length !== clipAudio.length)
    fail("EMBED_TRACK_COUNT", "clipAudio sparse/extra");
  var totalSamples = 0;
  var plan = base.tracks.map(function (t, ti) {
    var d = Object.getOwnPropertyDescriptor(clipAudio, ti);
    if (!d || !("value" in d)) fail("ACCESSOR_PROPERTY", "clipAudio[" + ti + "]");
    var perClip = clipAudio[ti];
    if (!Array.isArray(perClip) || perClip.length !== t.clips.length)
      fail("EMBED_CLIP_COUNT", "clipAudio[" + ti + "] for " + t.clips.length + " clips");
    if (Object.keys(perClip).length !== perClip.length)
      fail("EMBED_CLIP_COUNT", "clipAudio[" + ti + "] sparse/extra");
    return t.clips.map(function (c, ci) {
      var what = "clipAudio[" + ti + "][" + ci + "]";
      var dd = Object.getOwnPropertyDescriptor(perClip, ci);
      if (!dd || !("value" in dd)) fail("ACCESSOR_PROPERTY", what);
      var entry = perClip[ci];
      if (entry === null) return null;
      checkKeys(entry, ["sampleRate", "channels"], what);
      var meta = checkEncodeInput(entry.channels, entry.sampleRate, what);
      totalSamples += meta.frames * meta.channels;
      if (totalSamples > opts.maxTotalSamples)
        fail("EMBED_SIZE_LIMIT", "project total samples > " + opts.maxTotalSamples);
      return entry;
    });
  });
  var embedded = {
    version: base.version, name: base.name, tempo: base.tempo,
    sampleRate: base.sampleRate, pattern: base.pattern,
    tracks: base.tracks.map(function (t, ti) {
      var tc = Object.assign({}, t);
      tc.clips = t.clips.map(function (c, ci) {
        var entry = plan[ti][ci];
        if (!entry) return c;
        var cc = Object.assign({}, c);
        cc.audio = encodeClipAudio(entry.channels, entry.sampleRate);
        return cc;
      });
      return tc;
    })
  };
  var text = JSON.stringify(validateProjectInternal(embedded, opts.maxTotalSamples),
                            null, 2) + "\n";
  if (text.length > EMBED.maxTextChars)
    fail("SIZE_LIMIT", text.length + " chars > " + EMBED.maxTextChars);
  return text;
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

/* Load a project and decode every embedded clip, or reject the whole file
 * (corrupt/truncated/checksum/hostile-count: nothing partial is returned).
 * Accepts v2 with or without clip audio, plus literal v1 (same fields, no
 * audio; upgraded to v2 in the result). Returns:
 *   { project,            // validated v2 project, embeds retained
 *     sourceVersion,      // 1 | 2 as found in the file
 *     audioPresent,       // true iff at least one clip carries audio
 *     clips: [{ trackIndex, clipIndex, audioPresent,
 *               sampleRate, frames, channelData }],  // channelData null if absent
 *     audioAbsent: [{ trackIndex, clipIndex }] }
 * options: { maxTotalSamples } may only lower the hard cap. */
function deserializeProjectWithAudio(text, options) {
  var opts = parseEmbedOptions(options);
  if (typeof text !== "string") fail("NOT_STRING", "project text");
  if (text.length > EMBED.maxTextChars) fail("SIZE_LIMIT", text.length + " chars");
  var obj = parseJsonStrict(text);
  if (!isPlainObject(obj)) fail("NOT_OBJECT", "project root");
  var sourceVersion = obj.version;
  if (sourceVersion === 1) {
    var upgraded = {};
    Object.getOwnPropertyNames(obj).forEach(function (k) { upgraded[k] = obj[k]; });
    upgraded.version = PROJECT_VERSION;
    obj = upgraded;
  }
  var project = validateProjectInternal(obj, opts.maxTotalSamples);
  var clips = [], audioAbsent = [], audioPresent = false;
  project.tracks.forEach(function (t, ti) {
    t.clips.forEach(function (c, ci) {
      if (c.audio && sourceVersion === 1)
        fail("EMBED_VERSION", "tracks[" + ti + "].clips[" + ci + "].audio in v1 project");
      if (c.audio) {
        var dec = decodeClipAudio(c.audio);
        audioPresent = true;
        clips.push({ trackIndex: ti, clipIndex: ci, audioPresent: true,
                     sampleRate: dec.sampleRate, frames: dec.frames,
                     channelData: dec.channelData });
      } else {
        clips.push({ trackIndex: ti, clipIndex: ci, audioPresent: false,
                     sampleRate: null, frames: 0, channelData: null });
        audioAbsent.push({ trackIndex: ti, clipIndex: ci });
      }
    });
  });
  return { project: project, sourceVersion: sourceVersion,
           audioPresent: audioPresent, clips: clips, audioAbsent: audioAbsent };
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
  EMBED: Object.assign({}, EMBED),
  validateProject: validateProject, serializeProject: serializeProject,
  deserializeProject: deserializeProject, panGains: panGains,
  encodeClipAudio: encodeClipAudio, decodeClipAudio: decodeClipAudio,
  serializeProjectWithAudio: serializeProjectWithAudio,
  deserializeProjectWithAudio: deserializeProjectWithAudio,
  mixdown: mixdown, mixdownProject: mixdownProject,
  encodeWav16: encodeWav16, exportMixdownWav: exportMixdownWav
};
if (typeof module !== "undefined" && module.exports) module.exports = FlowDAWProject;
if (typeof globalThis !== "undefined") globalThis.FlowDAWProject = FlowDAWProject;
