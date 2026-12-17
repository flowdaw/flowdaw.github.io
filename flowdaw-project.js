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
 * Clip audio embed (chunked v2, backward compatible): a clip may carry an
 * optional `audio` object {encoding:"f32le-base64-chunked", version:2,
 * sampleRate, channels, frames, chunkSamples:262144,
 * checksum:"fnv1a32:<8 hex>", memoryWarning:<exact size warning>,
 * chunks:[{index, samples, checksum, data:<base64>}, ...]} holding the
 * clip's samples planar (channel-major) as little-endian Float32,
 * bit-exact (incl. -0 and subnormals; NaN/Infinity samples rejected),
 * split into 262,144-sample chunks of the planar stream (chunks may span
 * channel boundaries). Legacy v1 embeds {encoding:"f32le-base64", ...,
 * data:<one base64 string>} still load (capped at the legacy 8,388,608
 * samples a v1 writer could emit); new encodes always write chunked v2.
 * Legacy projects without clip audio load unchanged and are flagged
 * audio-absent by deserializeProjectWithAudio, which also accepts literal
 * version-1 projects (same fields, no audio) and upgrades them to v2; the
 * strict deserializeProject still rejects version 1. Hard cap: 67,108,864
 * embedded samples total per project (256 MiB raw, ~357.9M base64 chars,
 * 4/3 inflation; 699.05 s stereo / 1398.1 s mono at 48 kHz), fail-closed
 * before allocation; callers may only lower it. Checksums are FNV-1a-32:
 * per chunk over "f32le-base64-chunked|2|chunk|<index>|<samples>|" plus
 * the chunk bytes, and total over
 * "f32le-base64-chunked|2|<sr>|<channels>|<frames>|262144|" plus all raw
 * bytes, so metadata/chunk-order tampering is caught too; integrity
 * check, not cryptographic. Corruption in any chunk (or truncated/
 * non-canonical/hostile-count embeds) rejects the whole project, never a
 * partial load. Streaming generators (encodeClipAudioChunks /
 * decodeClipAudioChunks) and async variants yielding to the event loop
 * between chunks keep large saves/loads from freezing the UI; serialize
 * still returns one JSON string. See FLOWDAW-PROJECT-EMBED.md.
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
 * every clip: 67,108,864 samples = 256 MiB raw Float32, 357,913,824
 * base64 chars worst case (256 chunks), 699.05 s stereo / 1398.1 s mono
 * at 48 kHz. Legacy v1 embeds keep their writer's 8,388,608 cap.
 * maxTextChars bounds deserializeProjectWithAudio input (worst-case embed
 * plus JSON overhead); the strict deserializeProject keeps its smaller
 * 16 Mi-char cap, so large embeds load via WithAudio. */
var EMBED = {
  encoding: "f32le-base64-chunked", legacyEncoding: "f32le-base64",
  version: 2, chunkSamples: 262144,
  maxTotalSamples: 67108864, legacyMaxTotalSamples: 8388608,
  maxTextChars: 384 * 1024 * 1024, maxChannels: 8,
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

/* ---------- embedded clip audio (chunked v2, legacy v1) ---------- */
var B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
var B64_VALUE = new Int16Array(128).fill(-1);
for (var b64i = 0; b64i < 64; b64i++) B64_VALUE[B64_ALPHABET.charCodeAt(b64i)] = b64i;

var HOST_LE = new Uint8Array(new Uint16Array([0x0102]).buffer)[0] === 0x02;

function fnvStart(header) {
  var h = 2166136261 >>> 0;
  for (var i = 0; i < header.length; i++) {
    h ^= header.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}
function fnvFormat(h) {
  return "fnv1a32:" + ("0000000" + (h >>> 0).toString(16)).slice(-8);
}
/* Legacy v1 total checksum: header binds sr/channels/frames to the bytes. */
function embedChecksum(sampleRate, channels, frames, bytes) {
  var h = fnvStart(EMBED.legacyEncoding + "|" + sampleRate + "|" +
                   channels + "|" + frames + "|");
  for (var i = 0; i < bytes.length; i++) {
    h ^= bytes[i]; h = Math.imul(h, 16777619) >>> 0;
  }
  return fnvFormat(h);
}
function chunkedTotalHeader(sampleRate, channels, frames) {
  return EMBED.encoding + "|" + EMBED.version + "|" + sampleRate + "|" +
         channels + "|" + frames + "|" + EMBED.chunkSamples + "|";
}
function chunkedChunkHeader(index, samples) {
  return EMBED.encoding + "|" + EMBED.version + "|chunk|" + index + "|" +
         samples + "|";
}
/* Explicit, deterministic memory warning stored in every v2 embed and
 * recomputed exactly on load (tampering rejects). Sizes are exact. */
function memoryWarningFor(totalSamples, chunkCount, b64Chars) {
  return "embedded audio memory warning: " + totalSamples + " samples, " +
    (totalSamples * 4) + " raw bytes, " + b64Chars + " base64 chars in " +
    chunkCount + " chunk(s); JSON text, base64 and decoded Float32Arrays " +
    "coexist in memory and may exceed browser memory or localStorage " +
    "quota; prefer file download and lower maxTotalSamples for " +
    "constrained storage";
}
function b64CharsFor(byteLen) { return 4 * Math.ceil(byteLen / 3); }
function bytesToBase64(bytes) {
  var parts = [], i;
  for (i = 0; i + 2 < bytes.length; i += 3) {
    var n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    parts.push(B64_ALPHABET[(n >> 18) & 63] + B64_ALPHABET[(n >> 12) & 63] +
               B64_ALPHABET[(n >> 6) & 63] + B64_ALPHABET[n & 63]);
  }
  var rem = bytes.length - i;
  if (rem === 1) {
    var a = bytes[i];
    parts.push(B64_ALPHABET[a >> 2] + B64_ALPHABET[(a & 3) << 4] + "==");
  } else if (rem === 2) {
    var b = (bytes[i] << 8) | bytes[i + 1];
    parts.push(B64_ALPHABET[b >> 10] + B64_ALPHABET[(b >> 4) & 63] +
               B64_ALPHABET[(b & 15) << 2] + "=");
  }
  return parts.join("");
}
/* Strict canonical base64 for exactly byteLen bytes: exact length, exact
 * padding, alphabet only, zero pad bits. Anything else is corruption. */
function base64ToBytesStrict(data, byteLen, what) {
  var expected = b64CharsFor(byteLen);
  if (typeof data !== "string") fail("EMBED_DATA", what + ".data not a string");
  if (data.length !== expected)
    fail("EMBED_DATA_LENGTH", what + ".data length " + data.length + " != " + expected);
  var pad = byteLen % 3 === 0 ? 0 : (byteLen % 3 === 1 ? 2 : 1);
  for (var p = 0; p < pad; p++)
    if (data[data.length - 1 - p] !== "=") fail("EMBED_BASE64", what + ".data padding");
  var limit = data.length - pad;
  function valAt(idx) {
    if (idx >= limit) return 0;
    var code = data.charCodeAt(idx);
    var val = code < 128 ? B64_VALUE[code] : -1;
    if (val < 0) fail("EMBED_BASE64", what + ".data char at " + idx);
    return val;
  }
  var bytes = new Uint8Array(byteLen), o = 0;
  for (var i = 0; i < data.length; i += 4) {
    var v0 = valAt(i), v1 = valAt(i + 1), v2 = valAt(i + 2), v3 = valAt(i + 3);
    if (i + 4 === data.length && pad === 2 && (v1 & 15) !== 0)
      fail("EMBED_BASE64", what + ".data non-canonical pad bits");
    if (i + 4 === data.length && pad === 1 && (v2 & 3) !== 0)
      fail("EMBED_BASE64", what + ".data non-canonical pad bits");
    var n = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (o < byteLen) bytes[o++] = (n >> 16) & 255;
    if (o < byteLen) bytes[o++] = (n >> 8) & 255;
    if (o < byteLen) bytes[o++] = n & 255;
  }
  return bytes;
}
function checkChecksumFormat(x, what) {
  if (typeof x !== "string" || !/^fnv1a32:[0-9a-f]{8}$/.test(x))
    fail("EMBED_CHECKSUM", what + ".checksum format");
}
function checkDataShape(data, byteLen, what) {
  if (typeof data !== "string") fail("EMBED_DATA", what + ".data not a string");
  if (data.length !== b64CharsFor(byteLen))
    fail("EMBED_DATA_LENGTH", what + ".data length " + data.length +
         " != " + b64CharsFor(byteLen));
}
/* Metadata + structure + counts only; hostile counts rejected before any
 * allocation or payload decode. Dispatches legacy v1 vs chunked v2 on the
 * encoding string. Returns meta incl. exact memoryWarning. */
function checkEmbedMeta(e, what) {
  if (!isPlainObject(e)) checkKeys(e, ["encoding"], what);   // throws NOT_PLAIN_OBJECT
  if (!Object.prototype.hasOwnProperty.call(e, "encoding"))
    fail("MISSING_FIELD", what + ".encoding");
  var kind;
  if (e.encoding === EMBED.legacyEncoding) kind = 1;
  else if (e.encoding === EMBED.encoding) kind = 2;
  else fail("EMBED_ENCODING", what + ".encoding=" + String(e.encoding));
  if (kind === 1) {
    checkKeys(e, ["encoding", "sampleRate", "channels", "frames",
                  "checksum", "data"], what);
  } else {
    checkKeys(e, ["encoding", "version", "sampleRate", "channels", "frames",
                  "chunkSamples", "checksum", "memoryWarning", "chunks"], what);
    if (e.version !== EMBED.version)
      fail("EMBED_VERSION", what + ".version=" + String(e.version));
    if (e.chunkSamples !== EMBED.chunkSamples)
      fail("EMBED_CHUNK_SAMPLES", what + ".chunkSamples=" + String(e.chunkSamples));
  }
  var sampleRate = integer(e.sampleRate, EMBED.minSampleRate, EMBED.maxSampleRate,
                           "EMBED_SAMPLE_RATE", what + ".sampleRate");
  var channels = integer(e.channels, 1, EMBED.maxChannels,
                         "EMBED_CHANNELS", what + ".channels");
  var frames = integer(e.frames, 1, EMBED.maxTotalSamples,
                       "EMBED_FRAMES", what + ".frames");
  var total = frames * channels;
  var cap = kind === 1 ? EMBED.legacyMaxTotalSamples : EMBED.maxTotalSamples;
  if (total > cap)
    fail("EMBED_SIZE_LIMIT", what + " samples " + frames + "x" + channels +
         " > " + cap + (kind === 1 ? " (legacy v1 embed cap)" : ""));
  checkChecksumFormat(e.checksum, what);
  var chunkCount, b64Chars;
  if (kind === 1) {
    chunkCount = 1;
    b64Chars = b64CharsFor(total * 4);
    checkDataShape(e.data, total * 4, what);
  } else {
    chunkCount = Math.ceil(total / EMBED.chunkSamples);
    if (Array.isArray(e.chunks) &&
        e.chunks.length > Math.ceil(EMBED.maxTotalSamples / EMBED.chunkSamples))
      fail("EMBED_CHUNK_COUNT", what + ".chunks length " + e.chunks.length +
           " > " + Math.ceil(EMBED.maxTotalSamples / EMBED.chunkSamples));
    checkArray(e.chunks, what + ".chunks",
               Math.ceil(EMBED.maxTotalSamples / EMBED.chunkSamples),
               "EMBED_CHUNKS");
    if (e.chunks.length !== chunkCount)
      fail("EMBED_CHUNK_COUNT", what + ".chunks length " + e.chunks.length +
           " != " + chunkCount);
    b64Chars = 0;
    for (var i = 0; i < chunkCount; i++) {
      var cwhat = what + ".chunks[" + i + "]";
      var chunk = e.chunks[i];
      checkKeys(chunk, ["index", "samples", "checksum", "data"], cwhat);
      var want = Math.min(EMBED.chunkSamples, total - i * EMBED.chunkSamples);
      if (chunk.index !== i)
        fail("EMBED_CHUNK_INDEX", cwhat + ".index=" + String(chunk.index));
      if (chunk.samples !== want)
        fail("EMBED_CHUNK_SAMPLES", cwhat + ".samples=" + String(chunk.samples) +
             " != " + want);
      checkChecksumFormat(chunk.checksum, cwhat);
      checkDataShape(chunk.data, want * 4, cwhat);
      b64Chars += chunk.data.length;
    }
  }
  var warning = memoryWarningFor(total, chunkCount, b64Chars);
  if (kind === 2 && e.memoryWarning !== warning)
    fail("EMBED_MEMORY_WARNING", what + ".memoryWarning mismatch");
  return { kind: kind, sampleRate: sampleRate, channels: channels,
           frames: frames, total: total, chunkCount: chunkCount,
           b64Chars: b64Chars, memoryWarning: warning };
}
function normalizedEmbed(e, meta) {
  if (meta.kind === 1)
    return { encoding: EMBED.legacyEncoding, sampleRate: meta.sampleRate,
             channels: meta.channels, frames: meta.frames,
             checksum: e.checksum, data: e.data };
  return { encoding: EMBED.encoding, version: EMBED.version,
           sampleRate: meta.sampleRate, channels: meta.channels,
           frames: meta.frames, chunkSamples: EMBED.chunkSamples,
           checksum: e.checksum, memoryWarning: e.memoryWarning,
           chunks: e.chunks.map(function (c) {
             return { index: c.index, samples: c.samples,
                      checksum: c.checksum, data: c.data };
           }) };
}
/* Decoded chunk bytes -> Float32 segment, finite-checked. On a little-
 * endian host the segment views the bytes directly (bit-exact incl. -0
 * and subnormals); big-endian hosts go through DataView. */
function segmentFromBytes(bytes, samples, what) {
  var values, i, x;
  if (HOST_LE) {
    values = new Float32Array(bytes.buffer, bytes.byteOffset, samples);
    for (i = 0; i < samples; i++)
      if (!Number.isFinite(values[i]))
        fail("SAMPLE_NON_FINITE", what + " sample " + i);
    return values;
  }
  values = new Float32Array(samples);
  var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (i = 0; i < samples; i++) {
    x = view.getFloat32(i * 4, true);
    if (!Number.isFinite(x)) fail("SAMPLE_NON_FINITE", what + " sample " + i);
    values[i] = x;
  }
  return values;
}
/* Write a planar-stream segment into per-channel arrays at stream
 * position pos (segments may span channel boundaries). */
function writeSegment(channelData, frames, pos, values) {
  var done = 0;
  while (done < values.length) {
    var c = Math.floor(pos / frames), i = pos - c * frames;
    var take = Math.min(frames - i, values.length - done);
    channelData[c].set(values.subarray(done, done + take), i);
    done += take; pos += take;
  }
}
/* Full payload verification + optional decode. Per-chunk checksum is
 * verified before that chunk's samples are used; the total checksum is
 * verified last. Any failure throws whole; nothing partial is returned. */
function decodeEmbed(e, what, meta, wantDecode) {
  var channelData = null, c;
  if (wantDecode) {
    channelData = [];
    for (c = 0; c < meta.channels; c++) channelData.push(new Float32Array(meta.frames));
  }
  if (meta.kind === 1) {
    var bytes = base64ToBytesStrict(e.data, meta.total * 4, what);
    var sum = embedChecksum(meta.sampleRate, meta.channels, meta.frames, bytes);
    if (sum !== e.checksum)
      fail("EMBED_CHECKSUM", what + ".checksum mismatch " + e.checksum + " != " + sum);
    var seg = segmentFromBytes(bytes, meta.total, what);
    if (channelData) writeSegment(channelData, meta.frames, 0, seg);
    return channelData;
  }
  var hTotal = fnvStart(chunkedTotalHeader(meta.sampleRate, meta.channels,
                                           meta.frames));
  for (var i = 0; i < meta.chunkCount; i++) {
    var chunk = e.chunks[i];
    var cwhat = what + ".chunks[" + i + "]";
    var cbytes = base64ToBytesStrict(chunk.data, chunk.samples * 4, cwhat);
    var hChunk = fnvStart(chunkedChunkHeader(i, chunk.samples));
    for (var j = 0; j < cbytes.length; j++) {
      hChunk ^= cbytes[j]; hChunk = Math.imul(hChunk, 16777619) >>> 0;
      hTotal ^= cbytes[j]; hTotal = Math.imul(hTotal, 16777619) >>> 0;
    }
    if (fnvFormat(hChunk) !== chunk.checksum)
      fail("EMBED_CHECKSUM", cwhat + ".checksum mismatch " + chunk.checksum +
           " != " + fnvFormat(hChunk));
    var values = segmentFromBytes(cbytes, chunk.samples, cwhat);
    if (channelData)
      writeSegment(channelData, meta.frames, i * EMBED.chunkSamples, values);
  }
  if (fnvFormat(hTotal) !== e.checksum)
    fail("EMBED_CHECKSUM", what + ".checksum mismatch " + e.checksum +
         " != " + fnvFormat(hTotal));
  return channelData;
}
/* mode "full": meta + payload verification (+ decode when wantDecode).
 * mode "meta": meta/structure/caps only; the caller must still run
 * decodeEmbed (or the chunked decode) before trusting samples, which
 * the WithAudio loaders do clip by clip so work can yield between
 * chunks instead of decoding twice. */
function validateEmbed(e, what, state, wantDecode, mode) {
  var meta = checkEmbedMeta(e, what);
  if (state) {
    if (state.totalSamples + meta.total > state.maxTotalSamples)
      fail("EMBED_SIZE_LIMIT", what + " project total samples > " + state.maxTotalSamples);
    state.totalSamples += meta.total;
  }
  var channelData = mode === "meta" ? null
    : decodeEmbed(e, what, meta, wantDecode);
  return { embed: normalizedEmbed(e, meta), meta: meta,
           sampleRate: meta.sampleRate, frames: meta.frames,
           channelData: channelData };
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
/* Raw little-endian bytes for stream samples [start, start+samples) of
 * the planar channel-major stream; finite-checked per sample. */
function chunkBytes(channels, frames, start, samples) {
  var bytes = new Uint8Array(samples * 4);
  var view = HOST_LE ? null : new DataView(bytes.buffer);
  var pos = start, done = 0;
  while (done < samples) {
    var c = Math.floor(pos / frames), i = pos - c * frames;
    var take = Math.min(frames - i, samples - done);
    var ch = channels[c];
    for (var k = 0; k < take; k++)
      if (!Number.isFinite(ch[i + k]))
        fail("SAMPLE_NON_FINITE", "clipAudio channel " + c + " frame " + (i + k));
    if (HOST_LE) {
      bytes.set(new Uint8Array(ch.buffer, ch.byteOffset + i * 4, take * 4),
                done * 4);
    } else {
      for (var m = 0; m < take; m++)
        view.setFloat32((done + m) * 4, ch[i + m], true);
    }
    done += take; pos += take;
  }
  return bytes;
}
/* Streaming encode: lazily yields one chunk object
 * {index, samples, checksum, data} at a time (input is read per chunk,
 * validation runs on first next()). The generator's return value is
 * {checksum, totalSamples, chunkCount} with the total checksum. */
function* encodeClipAudioChunks(channels, sampleRate) {
  var meta = checkEncodeInput(channels, sampleRate, "clipAudio");
  var total = meta.frames * meta.channels;
  var chunkCount = Math.ceil(total / EMBED.chunkSamples);
  var hTotal = fnvStart(chunkedTotalHeader(sampleRate, meta.channels,
                                           meta.frames));
  for (var i = 0; i < chunkCount; i++) {
    var samples = Math.min(EMBED.chunkSamples, total - i * EMBED.chunkSamples);
    var bytes = chunkBytes(channels, meta.frames, i * EMBED.chunkSamples,
                           samples);
    var hChunk = fnvStart(chunkedChunkHeader(i, samples));
    for (var j = 0; j < bytes.length; j++) {
      hChunk ^= bytes[j]; hChunk = Math.imul(hChunk, 16777619) >>> 0;
      hTotal ^= bytes[j]; hTotal = Math.imul(hTotal, 16777619) >>> 0;
    }
    yield { index: i, samples: samples, checksum: fnvFormat(hChunk),
            data: bytesToBase64(bytes) };
  }
  return { checksum: fnvFormat(hTotal), totalSamples: total,
           chunkCount: chunkCount };
}
function buildEmbed(sampleRate, channels, frames, chunks, totalChecksum) {
  var total = frames * channels;
  var b64Chars = 0;
  chunks.forEach(function (c) { b64Chars += c.data.length; });
  return { encoding: EMBED.encoding, version: EMBED.version,
           sampleRate: sampleRate, channels: channels, frames: frames,
           chunkSamples: EMBED.chunkSamples, checksum: totalChecksum,
           memoryWarning: memoryWarningFor(total, chunks.length, b64Chars),
           chunks: chunks };
}
function encodeClipAudio(channels, sampleRate) {
  var meta = checkEncodeInput(channels, sampleRate, "clipAudio");
  var gen = encodeClipAudioChunks(channels, sampleRate);
  var chunks = [], step;
  while (!(step = gen.next()).done) chunks.push(step.value);
  return buildEmbed(sampleRate, meta.channels, meta.frames, chunks,
                    step.value.checksum);
}
function decodeClipAudio(embed) {
  var meta = checkEmbedMeta(embed, "clipAudio");
  var channelData = decodeEmbed(embed, "clipAudio", meta, true);
  return { sampleRate: meta.sampleRate, frames: meta.frames,
           channelData: channelData, embedVersion: meta.kind,
           memoryWarning: meta.memoryWarning };
}
/* Streaming decode: yields {index, samples, values} planar-stream
 * segments, each chunk's checksum + finiteness verified before it is
 * yielded; the total checksum is verified when the generator is
 * exhausted (a mismatch throws instead of returning). Legacy v1 embeds
 * yield one segment. Return value: {checksum, totalSamples, chunkCount}. */
function* decodeClipAudioChunks(embed) {
  var meta = checkEmbedMeta(embed, "clipAudio");
  if (meta.kind === 1) {
    var bytes = base64ToBytesStrict(embed.data, meta.total * 4, "clipAudio");
    var sum = embedChecksum(meta.sampleRate, meta.channels, meta.frames, bytes);
    if (sum !== embed.checksum)
      fail("EMBED_CHECKSUM", "clipAudio.checksum mismatch " + embed.checksum +
           " != " + sum);
    yield { index: 0, samples: meta.total,
            values: segmentFromBytes(bytes, meta.total, "clipAudio") };
    return { checksum: embed.checksum, totalSamples: meta.total, chunkCount: 1 };
  }
  var hTotal = fnvStart(chunkedTotalHeader(meta.sampleRate, meta.channels,
                                           meta.frames));
  for (var i = 0; i < meta.chunkCount; i++) {
    var chunk = embed.chunks[i];
    var cwhat = "clipAudio.chunks[" + i + "]";
    var cbytes = base64ToBytesStrict(chunk.data, chunk.samples * 4, cwhat);
    var hChunk = fnvStart(chunkedChunkHeader(i, chunk.samples));
    for (var j = 0; j < cbytes.length; j++) {
      hChunk ^= cbytes[j]; hChunk = Math.imul(hChunk, 16777619) >>> 0;
      hTotal ^= cbytes[j]; hTotal = Math.imul(hTotal, 16777619) >>> 0;
    }
    if (fnvFormat(hChunk) !== chunk.checksum)
      fail("EMBED_CHECKSUM", cwhat + ".checksum mismatch " + chunk.checksum +
           " != " + fnvFormat(hChunk));
    yield { index: i, samples: chunk.samples,
            values: segmentFromBytes(cbytes, chunk.samples, cwhat) };
  }
  if (fnvFormat(hTotal) !== embed.checksum)
    fail("EMBED_CHECKSUM", "clipAudio.checksum mismatch " + embed.checksum +
         " != " + fnvFormat(hTotal));
  return { checksum: embed.checksum, totalSamples: meta.total,
           chunkCount: meta.chunkCount };
}
function parseEmbedOptions(options, allowProgress) {
  var opts = options === undefined ? {} : options;
  if (!isPlainObject(opts)) fail("NOT_PLAIN_OBJECT", "options");
  Object.getOwnPropertyNames(opts).forEach(function (k) {
    if (k !== "maxTotalSamples" && !(allowProgress && k === "onProgress"))
      fail("UNKNOWN_FIELD", "options." + k);
    var d = Object.getOwnPropertyDescriptor(opts, k);
    if (!d || !("value" in d)) fail("ACCESSOR_PROPERTY", "options." + k);
  });
  if (Object.getOwnPropertySymbols(opts).length) fail("SYMBOL_KEY", "options");
  var max = opts.maxTotalSamples === undefined ? EMBED.maxTotalSamples
    : integer(opts.maxTotalSamples, 1, EMBED.maxTotalSamples,
              "EMBED_SIZE_LIMIT", "options.maxTotalSamples (may only lower the hard cap)");
  var onProgress = null;
  if (opts.onProgress !== undefined) {
    if (typeof opts.onProgress !== "function")
      fail("OPTIONS_PROGRESS", "options.onProgress not a function");
    onProgress = opts.onProgress;
  }
  return { maxTotalSamples: max, onProgress: onProgress };
}
/* Macrotask yield between chunks so a browser UI stays responsive;
 * falls back to a microtask where setTimeout is unavailable. */
function yieldEventLoop() {
  return new Promise(function (resolve) {
    if (typeof setTimeout === "function") setTimeout(resolve, 0);
    else resolve();
  });
}
function reportProgress(onProgress, event) {
  if (onProgress) onProgress(event);   // callback errors propagate
}
/* Async chunked encode: same embed object as encodeClipAudio, but
 * yields to the event loop between chunks. options: {onProgress}
 * receiving {phase:"encode", chunkIndex, chunkCount, samplesDone,
 * totalSamples} after each chunk. */
async function encodeClipAudioChunked(channels, sampleRate, options) {
  var opts = parseEmbedOptions(options, true);
  var meta = checkEncodeInput(channels, sampleRate, "clipAudio");
  var total = meta.frames * meta.channels;
  var chunkCount = Math.ceil(total / EMBED.chunkSamples);
  var gen = encodeClipAudioChunks(channels, sampleRate);
  var chunks = [], step, done = 0;
  while (!(step = gen.next()).done) {
    chunks.push(step.value);
    done += step.value.samples;
    reportProgress(opts.onProgress,
      { phase: "encode", chunkIndex: step.value.index,
        chunkCount: chunkCount, samplesDone: done, totalSamples: total });
    if (chunks.length < chunkCount) await yieldEventLoop();
  }
  return buildEmbed(sampleRate, meta.channels, meta.frames, chunks,
                    step.value.checksum);
}
/* Async chunked decode: same result as decodeClipAudio, yielding
 * between chunks; rejects whole on any corruption (partial channel
 * data is never returned). Legacy v1 decodes as one segment. */
async function decodeClipAudioChunked(embed, options) {
  var opts = parseEmbedOptions(options, true);
  var meta = checkEmbedMeta(embed, "clipAudio");
  var channelData = [];
  for (var c = 0; c < meta.channels; c++)
    channelData.push(new Float32Array(meta.frames));
  var gen = decodeClipAudioChunks(embed);
  var step, done = 0, seen = 0;
  while (!(step = gen.next()).done) {
    writeSegment(channelData, meta.frames,
                 step.value.index * EMBED.chunkSamples, step.value.values);
    done += step.value.samples; seen++;
    reportProgress(opts.onProgress,
      { phase: "decode", chunkIndex: step.value.index,
        chunkCount: meta.chunkCount, samplesDone: done,
        totalSamples: meta.total });
    if (seen < meta.chunkCount) await yieldEventLoop();
  }
  return { sampleRate: meta.sampleRate, frames: meta.frames,
           channelData: channelData, embedVersion: meta.kind,
           memoryWarning: meta.memoryWarning };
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
function validateClip(c, what, embedState, embedMode) {
  checkKeysOptional(c, ["name", "start", "duration", "notes"], ["audio"], what);
  var out = {
    name: str(c.name, LIMITS.nameChars, "NAME", what + ".name"),
    start: num(c.start, 0, LIMITS.positionBeats, "CLIP_START", what + ".start"),
    duration: num(c.duration, 0, LIMITS.positionBeats, "CLIP_DURATION", what + ".duration", true),
    notes: validateNotes(c.notes, what + ".notes")
  };
  if (Object.prototype.hasOwnProperty.call(c, "audio"))
    out.audio = validateEmbed(c.audio, what + ".audio", embedState, false,
                              embedMode).embed;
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
function validateTrack(t, what, embedState, embedMode) {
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
      return validateClip(c, what + ".clips[" + i + "]", embedState,
                          embedMode); }),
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
 * maxTotalSamples may only lower the embed hard cap (internal callers).
 * embedMode "meta" checks embed structure/caps without decoding payloads;
 * only the WithAudio loaders use it, and they decode-verify every clip
 * before returning, so rejection behaviour is unchanged. */
function validateProjectInternal(p, maxTotalSamples, embedMode) {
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
      return validateTrack(t, "tracks[" + i + "]", embedState, embedMode); }),
    pattern: validatePattern(p.pattern)
  };
  /* Denylist over canonical text with embed data blanked: data is opaque
   * base64 audio, never executed, and coincidental substrings (the token
   * "subprocess" is pure letters) must not false-positive on samples;
   * blanking also avoids copying up to ~357.9M chars just to scan them.
   * All other fields scanned as before. */
  var scrubbed = {
    version: out.version, name: out.name, tempo: out.tempo,
    sampleRate: out.sampleRate, pattern: out.pattern,
    tracks: out.tracks.map(function (t) {
      var tc = Object.assign({}, t);
      tc.clips = t.clips.map(function (c) {
        if (!c.audio) return c;
        var cc = Object.assign({}, c);
        cc.audio = c.audio.chunks
          ? Object.assign({}, c.audio, { chunks: c.audio.chunks.map(
              function (ch) { return Object.assign({}, ch, { data: "" }); }) })
          : Object.assign({}, c.audio, { data: "" });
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
function planClipAudio(base, clipAudio, opts) {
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
  return base.tracks.map(function (t, ti) {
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
}
function assembleEmbedded(base, embeds) {
  return {
    version: base.version, name: base.name, tempo: base.tempo,
    sampleRate: base.sampleRate, pattern: base.pattern,
    tracks: base.tracks.map(function (t, ti) {
      var tc = Object.assign({}, t);
      tc.clips = t.clips.map(function (c, ci) {
        if (!embeds[ti][ci]) return c;
        var cc = Object.assign({}, c);
        cc.audio = embeds[ti][ci];
        return cc;
      });
      return tc;
    })
  };
}
function embeddedText(embedded, opts, embedMode) {
  var text = JSON.stringify(
    validateProjectInternal(embedded, opts.maxTotalSamples, embedMode),
    null, 2) + "\n";
  if (text.length > EMBED.maxTextChars)
    fail("SIZE_LIMIT", text.length + " chars > " + EMBED.maxTextChars);
  return text;
}
function serializeProjectWithAudio(project, clipAudio, options) {
  var opts = parseEmbedOptions(options);
  var base = validateProjectInternal(project, opts.maxTotalSamples);
  var plan = planClipAudio(base, clipAudio, opts);
  var embeds = plan.map(function (perClip) {
    return perClip.map(function (entry) {
      return entry ? encodeClipAudio(entry.channels, entry.sampleRate) : null;
    });
  });
  return embeddedText(assembleEmbedded(base, embeds), opts, "full");
}
/* Async chunked serialize: encodes each clip chunk by chunk yielding to
 * the event loop, then re-verifies every chunk by streaming decode
 * (discarding segments) before assembling, so what serializes also
 * deserializes without one long blocking validation pass. Still returns
 * one JSON string; JSON.stringify itself is a single native operation.
 * options: { maxTotalSamples, onProgress } with progress events
 * {phase:"encode"|"verify", trackIndex, clipIndex, chunkIndex,
 *  chunkCount, samplesDone, totalSamples} (per clip). */
async function serializeProjectWithAudioChunked(project, clipAudio, options) {
  var opts = parseEmbedOptions(options, true);
  var base = validateProjectInternal(project, opts.maxTotalSamples);
  var plan = planClipAudio(base, clipAudio, opts);
  var embeds = [];
  for (var ti = 0; ti < plan.length; ti++) {
    var perClip = [];
    for (var ci = 0; ci < plan[ti].length; ci++) {
      var entry = plan[ti][ci];
      if (!entry) { perClip.push(null); continue; }
      var embed = await encodeClipAudioChunked(entry.channels,
        entry.sampleRate, { onProgress: function (e) {
          reportProgress(opts.onProgress, Object.assign({}, e,
            { trackIndex: ti, clipIndex: ci }));
        } });
      var gen = decodeClipAudioChunks(embed);
      var step, done = 0;
      while (!(step = gen.next()).done) {
        done += step.value.samples;
        reportProgress(opts.onProgress,
          { phase: "verify", trackIndex: ti, clipIndex: ci,
            chunkIndex: step.value.index, chunkCount: embed.chunks.length,
            samplesDone: done,
            totalSamples: embed.frames * embed.channels });
        if (step.value.index + 1 < embed.chunks.length)
          await yieldEventLoop();
      }
      perClip.push(embed);
    }
    embeds.push(perClip);
  }
  return embeddedText(assembleEmbedded(base, embeds), opts, "meta");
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
    /* Segment scan: plain runs (e.g. 1.4M-char base64 chunks) are sliced
     * whole instead of concatenated per char; escapes/control chars keep
     * the exact strict semantics. */
    var out = "";
    i++;
    var segStart = i;
    for (;;) {
      var q = text.indexOf('"', i), b = text.indexOf("\\", i);
      var next = q === -1 ? b : (b === -1 ? q : Math.min(q, b));
      if (next === -1) fail("JSON_PARSE", "unterminated string");
      var seg = text.slice(segStart, next);
      if (/[\u0000-\u001f]/.test(seg))
        fail("JSON_PARSE", "control char in string");
      out += seg;
      if (text[next] === '"') { i = next + 1; return out; }
      var e = text[next + 1];
      i = next + 2;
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
      } else fail("JSON_PARSE", "bad escape at " + (next + 1));
      segStart = i;
    }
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
 * (corrupt chunk/truncated/checksum/hostile-count: nothing partial is
 * returned). Accepts project v2 with chunked-v2 or legacy-v1 clip audio
 * or none, plus literal project v1 (same fields, no audio; upgraded to
 * v2 in the result). Returns:
 *   { project,            // validated v2 project, embeds retained
 *     sourceVersion,      // 1 | 2 as found in the file
 *     audioPresent,       // true iff at least one clip carries audio
 *     clips: [{ trackIndex, clipIndex, audioPresent, embedVersion,
 *               memoryWarning, sampleRate, frames, channelData }],
 *               // embedVersion 1|2, nulls/0 when audio absent
 *     audioAbsent: [{ trackIndex, clipIndex }] }
 * options: { maxTotalSamples } may only lower the hard cap. Embed
 * structure/caps are validated before any payload decode; each clip is
 * then decode-verified whole before the result is returned. */
function parseProjectWithAudio(text, opts) {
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
  var project = validateProjectInternal(obj, opts.maxTotalSamples, "meta");
  if (sourceVersion === 1)
    project.tracks.forEach(function (t, ti) {
      t.clips.forEach(function (c, ci) {
        if (c.audio) fail("EMBED_VERSION",
          "tracks[" + ti + "].clips[" + ci + "].audio in v1 project");
      });
    });
  return { project: project, sourceVersion: sourceVersion };
}
function clipEntry(ti, ci, dec) {
  if (!dec)
    return { trackIndex: ti, clipIndex: ci, audioPresent: false,
             embedVersion: null, memoryWarning: null,
             sampleRate: null, frames: 0, channelData: null };
  return { trackIndex: ti, clipIndex: ci, audioPresent: true,
           embedVersion: dec.embedVersion,
           memoryWarning: dec.memoryWarning,
           sampleRate: dec.sampleRate, frames: dec.frames,
           channelData: dec.channelData };
}
function deserializeProjectWithAudio(text, options) {
  var opts = parseEmbedOptions(options);
  var parsed = parseProjectWithAudio(text, opts);
  var project = parsed.project;
  var clips = [], audioAbsent = [], audioPresent = false;
  project.tracks.forEach(function (t, ti) {
    t.clips.forEach(function (c, ci) {
      if (c.audio) {
        var what = "tracks[" + ti + "].clips[" + ci + "].audio";
        var meta = checkEmbedMeta(c.audio, what);
        var channelData = decodeEmbed(c.audio, what, meta, true);
        audioPresent = true;
        clips.push(clipEntry(ti, ci,
          { sampleRate: meta.sampleRate, frames: meta.frames,
            channelData: channelData, embedVersion: meta.kind,
            memoryWarning: meta.memoryWarning }));
      } else {
        clips.push(clipEntry(ti, ci, null));
        audioAbsent.push({ trackIndex: ti, clipIndex: ci });
      }
    });
  });
  return { project: project, sourceVersion: parsed.sourceVersion,
           audioPresent: audioPresent, clips: clips, audioAbsent: audioAbsent };
}
/* Async chunked load: same result/rejection as
 * deserializeProjectWithAudio, but each clip decodes chunk by chunk
 * yielding to the event loop. JSON parsing itself is one strict pass
 * (segment-scanned strings). options: { maxTotalSamples, onProgress }
 * with progress events {phase:"decode", trackIndex, clipIndex,
 * chunkIndex, chunkCount, samplesDone, totalSamples} (per clip). */
async function deserializeProjectWithAudioChunked(text, options) {
  var opts = parseEmbedOptions(options, true);
  var parsed = parseProjectWithAudio(text, opts);
  var project = parsed.project;
  var clips = [], audioAbsent = [], audioPresent = false;
  for (var ti = 0; ti < project.tracks.length; ti++) {
    var t = project.tracks[ti];
    for (var ci = 0; ci < t.clips.length; ci++) {
      var c = t.clips[ci];
      if (c.audio) {
        var dec = await decodeClipAudioChunked(c.audio,
          { onProgress: function (e) {
              reportProgress(opts.onProgress, Object.assign({}, e,
                { trackIndex: ti, clipIndex: ci }));
            } });
        audioPresent = true;
        clips.push(clipEntry(ti, ci, dec));
      } else {
        clips.push(clipEntry(ti, ci, null));
        audioAbsent.push({ trackIndex: ti, clipIndex: ci });
      }
    }
  }
  return { project: project, sourceVersion: parsed.sourceVersion,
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
  encodeClipAudioChunks: encodeClipAudioChunks,
  decodeClipAudioChunks: decodeClipAudioChunks,
  encodeClipAudioChunked: encodeClipAudioChunked,
  decodeClipAudioChunked: decodeClipAudioChunked,
  serializeProjectWithAudio: serializeProjectWithAudio,
  deserializeProjectWithAudio: deserializeProjectWithAudio,
  serializeProjectWithAudioChunked: serializeProjectWithAudioChunked,
  deserializeProjectWithAudioChunked: deserializeProjectWithAudioChunked,
  mixdown: mixdown, mixdownProject: mixdownProject,
  encodeWav16: encodeWav16, exportMixdownWav: exportMixdownWav
};
if (typeof module !== "undefined" && module.exports) module.exports = FlowDAWProject;
if (typeof globalThis !== "undefined") globalThis.FlowDAWProject = FlowDAWProject;
