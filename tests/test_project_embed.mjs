// Oracle tests for clip-audio embedding in flowdaw-project.js.
// Chunked v2 embed emission + legacy v1 load; chunk-specific oracle is
// tests/test_project_chunked.mjs.
// Run: node tests/test_project_embed.mjs   (exit 1 on any failure)
// Written before the implementation. Expected behaviour derived from the
// task contract: Float32-exact base64 embed, sr/channels/frames/checksum,
// fail-closed caps, legacy no-audio projects load flagged absent, corrupt /
// truncated / checksum-mismatch / hostile-count embeds rejected whole.
import assert from "node:assert/strict";
import P from "../flowdaw-project.js";

let failures = 0, total = 0;
const check = (name, fn) => {
  total++;
  try { fn(); console.log("PASS " + name); }
  catch (e) { failures++; console.log("FAIL " + name + " :: " + (e && e.message)); }
};
const throwsCode = (fn, code) =>
  assert.throws(fn, e => String(e && e.message).includes(code), "expected " + code);

function fixture() {
  return {
    version: 2, name: "embed demo", tempo: 120, sampleRate: 48000,
    tracks: [
      { name: "A", gain: 1, pan: 0, mute: false, solo: false, type: "audio",
        volume: 1, enabled: true,
        clips: [{ name: "c0", start: 0, duration: 4, notes: [] },
                { name: "c1", start: 4, duration: 4, notes: [] }],
        plugins: [] },
      { name: "B", gain: 1, pan: 0, mute: false, solo: false, type: "audio",
        volume: 1, enabled: true, clips: [], plugins: [] },
    ],
    pattern: { name: "p", lengthSteps: 4, steps: [1, 0, 0, 0], notes: [] },
  };
}
// Deterministic pseudo-random finite samples in (-1, 1), incl. edge values.
function samples(n, seed) {
  const out = new Float32Array(n);
  let s = seed >>> 0;
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] = (s / 4294967296) * 2 - 1;
  }
  return out;
}
const bits = a => new Uint32Array(a.buffer, a.byteOffset, a.length);
function assertExact(actual, expected, what) {
  assert.ok(actual instanceof Float32Array, what + " is Float32Array");
  assert.equal(actual.length, expected.length, what + " length");
  let maxDiff = 0;
  for (let i = 0; i < expected.length; i++) {
    maxDiff = Math.max(maxDiff, Math.abs(actual[i] - expected[i]));
    assert.equal(bits(actual)[i], bits(expected)[i], what + " bit-exact at " + i);
  }
  assert.equal(maxDiff, 0, what + " max diff 0");
  return maxDiff;
}

// ---------- presence / declared caps ----------
check("embed API + declared caps present", () => {
  for (const k of ["encodeClipAudio", "decodeClipAudio",
                   "serializeProjectWithAudio", "deserializeProjectWithAudio"])
    assert.equal(typeof P[k], "function", k);
  assert.equal(P.EMBED.encoding, "f32le-base64-chunked");
  assert.equal(P.EMBED.legacyEncoding, "f32le-base64");
  assert.equal(P.EMBED.chunkSamples, 262144);
  assert.equal(P.EMBED.maxTotalSamples, 67108864);
  assert.equal(P.EMBED.legacyMaxTotalSamples, 8388608);
  assert.equal(P.EMBED.maxChannels, 8);
  assert.ok(P.EMBED.maxTextChars >= 4 * Math.ceil(4 * P.EMBED.maxTotalSamples / 3),
            "text cap can hold a max-size embed");
});

// ---------- encode/decode exactness ----------
check("encode->decode stereo exact (max diff 0, bit-exact)", () => {
  const L = samples(4800, 11), R = samples(4800, 22);
  const emb = P.encodeClipAudio([L, R], 48000);
  assert.deepEqual(Object.keys(emb),
    ["encoding", "version", "sampleRate", "channels", "frames",
     "chunkSamples", "checksum", "memoryWarning", "chunks"]);
  assert.equal(emb.encoding, "f32le-base64-chunked");
  assert.equal(emb.version, 2);
  assert.equal(emb.sampleRate, 48000);
  assert.equal(emb.channels, 2);
  assert.equal(emb.frames, 4800);
  assert.match(emb.checksum, /^fnv1a32:[0-9a-f]{8}$/);
  assert.equal(emb.chunks.length, 1);
  assert.equal(emb.chunks[0].data.length, 4 * Math.ceil(4 * 9600 / 3));
  const dec = P.decodeClipAudio(emb);
  assert.equal(dec.sampleRate, 48000);
  assert.equal(dec.frames, 4800);
  assert.equal(dec.channelData.length, 2);
  assertExact(dec.channelData[0], L, "L");
  assertExact(dec.channelData[1], R, "R");
});
check("edge values exact: -0, subnormal, max float, >1, tiny frames 1..3", () => {
  const edge = new Float32Array([-0, 0, 1.401298464324817e-45, -1.401298464324817e-45,
    3.4028234663852886e38, -3.4028234663852886e38, 1, -1, 123.5, 1e-30]);
  const dec = P.decodeClipAudio(P.encodeClipAudio([edge], 44100));
  assertExact(dec.channelData[0], edge, "edge");
  assert.ok(Object.is(dec.channelData[0][0], -0), "-0 sign preserved");
  for (const n of [1, 2, 3, 4, 5]) {           // every base64 padding residue
    const a = samples(n, 7);
    assertExact(P.decodeClipAudio(P.encodeClipAudio([a], 48000)).channelData[0], a, "n=" + n);
  }
});
check("encode does not mutate input; decode result unaliased", () => {
  const L = samples(64, 3), before = Float32Array.from(L);
  const emb = P.encodeClipAudio([L], 48000);
  assertExact(L, before, "input unmutated");
  const a = P.decodeClipAudio(emb); a.channelData[0][0] = 99;
  assertExact(P.decodeClipAudio(emb).channelData[0], before, "second decode fresh");
});
check("subarray view encodes its window, not the whole buffer", () => {
  const big = samples(100, 5), view = big.subarray(10, 25);
  assertExact(P.decodeClipAudio(P.encodeClipAudio([view], 48000)).channelData[0],
              Float32Array.from(view), "view");
});

// ---------- project round-trip ----------
check("serializeProjectWithAudio -> deserializeProjectWithAudio exact + metadata", () => {
  const p = fixture();
  const L = samples(9600, 31), R = samples(9600, 47);
  const text = P.serializeProjectWithAudio(p,
    [[{ sampleRate: 44100, channels: [L, R] }, null], []]);
  const obj = JSON.parse(text);
  assert.equal(obj.version, 2);
  assert.equal(obj.tracks[0].clips[0].audio.sampleRate, 44100); // clip sr may differ from project sr
  assert.equal(obj.tracks[0].clips[1].audio, undefined);
  const back = P.deserializeProjectWithAudio(text);
  assert.equal(back.sourceVersion, 2);
  assert.equal(back.audioPresent, true);
  assert.equal(back.project.name, "embed demo");
  assert.equal(back.clips.length, 2);
  assert.deepEqual(back.audioAbsent, [{ trackIndex: 0, clipIndex: 1 }]);
  const c0 = back.clips[0];
  assert.deepEqual([c0.trackIndex, c0.clipIndex, c0.audioPresent, c0.sampleRate, c0.frames],
                   [0, 0, true, 44100, 9600]);
  assertExact(c0.channelData[0], L, "clip L");
  assertExact(c0.channelData[1], R, "clip R");
  const c1 = back.clips[1];
  assert.deepEqual([c1.audioPresent, c1.sampleRate, c1.frames, c1.channelData],
                   [false, null, 0, null]);
  // Embedded project also round-trips through the plain v2 API unchanged.
  assert.deepEqual(P.deserializeProject(text), obj);
  assert.equal(P.serializeProject(obj), text);
});
check("large-ish round-trip exact (1M samples mono) + size arithmetic", () => {
  const p = fixture(); p.tracks[0].clips = [p.tracks[0].clips[0]];
  const a = samples(1000000, 99);
  const t0 = Date.now();
  const text = P.serializeProjectWithAudio(p, [[{ sampleRate: 48000, channels: [a] }], []]);
  const back = P.deserializeProjectWithAudio(text);
  const ms = Date.now() - t0;
  assertExact(back.clips[0].channelData[0], a, "1M");
  const chunks = JSON.parse(text).tracks[0].clips[0].audio.chunks;
  const b64 = chunks.reduce((n, c) => n + c.data.length, 0);
  // per-chunk 4/3 inflation over raw bytes (3 full chunks + remainder)
  const want = chunks.reduce((n, c) => n + 4 * Math.ceil(4 * c.samples / 3), 0);
  assert.equal(b64, want);
  assert.deepEqual(chunks.map(c => c.samples), [262144, 262144, 262144, 213568]);
  console.log("  info 1M-sample text=" + text.length + " chars b64=" + b64 + " roundtripMs=" + ms);
});

// ---------- legacy compatibility ----------
check("legacy v2 no-audio project loads, audio absent flagged", () => {
  const text = P.serializeProject(fixture());
  const back = P.deserializeProjectWithAudio(text);
  assert.equal(back.sourceVersion, 2);
  assert.equal(back.audioPresent, false);
  assert.equal(back.audioAbsent.length, 2);
  assert.ok(back.clips.every(c => !c.audioPresent && c.channelData === null));
  assert.deepEqual(back.project, fixture());
});
check("literal v1 project loads via WithAudio only, upgraded + flagged", () => {
  const v1 = fixture(); v1.version = 1;
  const back = P.deserializeProjectWithAudio(JSON.stringify(v1));
  assert.equal(back.sourceVersion, 1);
  assert.equal(back.project.version, 2);
  assert.equal(back.audioPresent, false);
  assert.equal(back.audioAbsent.length, 2);
  // Existing strict API unchanged: v1 still rejected there.
  throwsCode(() => P.deserializeProject(JSON.stringify(v1)), "VERSION");
  const v3 = fixture(); v3.version = 3;
  throwsCode(() => P.deserializeProjectWithAudio(JSON.stringify(v3)), "VERSION");
  const v1evil = fixture(); v1evil.version = 1; v1evil.evil = 1;
  throwsCode(() => P.deserializeProjectWithAudio(JSON.stringify(v1evil)), "UNKNOWN");
});

// ---------- corruption: rejected whole, never partial ----------
function embeddedText() {
  const p = fixture();
  return P.serializeProjectWithAudio(p,
    [[{ sampleRate: 48000, channels: [samples(100, 13), samples(100, 17)] }, null], []]);
}
const mutateEmbed = (text, fn) => {
  const o = JSON.parse(text); fn(o.tracks[0].clips[0].audio, o); return JSON.stringify(o);
};
check("corrupt base64 char / checksum / metadata rejected", () => {
  const text = embeddedText();
  throwsCode(() => P.deserializeProjectWithAudio(mutateEmbed(text, a => {
    a.chunks[0].data = (a.chunks[0].data[0] === "A" ? "B" : "A") +
      a.chunks[0].data.slice(1); })), "CHECKSUM");
  throwsCode(() => P.deserializeProjectWithAudio(mutateEmbed(text, a => {
    a.checksum = "fnv1a32:00000000"; })), "CHECKSUM");
  throwsCode(() => P.deserializeProjectWithAudio(mutateEmbed(text, a => {
    a.sampleRate = 44100; })), "CHECKSUM");           // checksum binds metadata
  throwsCode(() => P.deserializeProjectWithAudio(mutateEmbed(text, a => {
    a.chunks[0].data = "!" + a.chunks[0].data.slice(1); })), "BASE64");
  throwsCode(() => P.deserializeProjectWithAudio(mutateEmbed(text, a => {
    a.encoding = "f32be-base64"; })), "ENCODING");
  throwsCode(() => P.deserializeProjectWithAudio(mutateEmbed(text, a => {
    a.evil = 1; })), "UNKNOWN");
  throwsCode(() => P.deserializeProjectWithAudio(mutateEmbed(text, a => {
    delete a.checksum; })), "MISSING");
});
check("truncated / extended data and truncated JSON rejected", () => {
  const text = embeddedText();
  throwsCode(() => P.deserializeProjectWithAudio(mutateEmbed(text, a => {
    a.chunks[0].data = a.chunks[0].data.slice(0, -4); })), "EMBED");
  throwsCode(() => P.deserializeProjectWithAudio(mutateEmbed(text, a => {
    a.chunks[0].data = a.chunks[0].data + "AAAA"; })), "EMBED");
  throwsCode(() => P.deserializeProjectWithAudio(mutateEmbed(text, a => {
    a.chunks[0].data = a.chunks[0].data.slice(0, 10); })), "EMBED");
  throwsCode(() => P.deserializeProjectWithAudio(text.slice(0, text.length - 50)), "JSON");
  // non-canonical pad bits: 1 frame mono = 4 bytes -> b64 "AAAAAA==";
  // the char before "==" carries only 2 payload bits, its low 4 must be 0
  const one = P.encodeClipAudio([new Float32Array([0])], 48000);
  assert.equal(one.chunks[0].data, "AAAAAA==");
  const bad = JSON.parse(JSON.stringify(one));
  bad.chunks[0].data = one.chunks[0].data.slice(0, 5) + "B==";
  throwsCode(() => P.decodeClipAudio(bad), "BASE64");
});
check("hostile counts rejected before allocation", () => {
  const text = embeddedText();
  for (const [name, fn, code] of [
    ["frames huge", a => a.frames = 1e12, "EMBED"],
    ["frames cap+1", a => a.frames = P.EMBED.maxTotalSamples + 1, "EMBED"],
    ["frames 0", a => a.frames = 0, "EMBED"],
    ["frames -1", a => a.frames = -1, "EMBED"],
    ["frames 1.5", a => a.frames = 1.5, "EMBED"],
    ["frames '100'", a => a.frames = "100", "EMBED"],
    ["channels 0", a => a.channels = 0, "EMBED"],
    ["channels 9", a => a.channels = 9, "EMBED"],
    ["channels true", a => a.channels = true, "EMBED"],
    ["sampleRate 100", a => a.sampleRate = 100, "EMBED"],
    ["sampleRate 48000.5", a => a.sampleRate = 48000.5, "EMBED"],
    ["chunk data not string", a => a.chunks[0].data = 42, "EMBED"],
    ["chunks not array", a => a.chunks = "x", "EMBED"],
    ["checksum format", a => a.checksum = "deadbeef", "CHECKSUM"],
  ]) throwsCode(() => P.deserializeProjectWithAudio(mutateEmbed(text, fn)), code);
});
check("crafted NaN/Inf payload with valid checksum rejected", () => {
  // Build payload by hand: encode 0, then flip bytes to NaN and fix checksum
  // using the module's own encoder on a finite neighbour is impossible, so
  // recompute FNV-1a32 here independently (spec: header + raw bytes).
  // legacy v1 embed built by hand (chunked-v2 NaN case is in
  // test_project_chunked.mjs)
  const bytes = Buffer.alloc(8);
  bytes.writeUInt32LE(0x7fc00000, 0);                       // NaN
  let h = 2166136261 >>> 0;
  const header = "f32le-base64|48000|1|2|";
  for (const b of Buffer.concat([Buffer.from(header, "ascii"), bytes])) {
    h ^= b; h = Math.imul(h, 16777619) >>> 0;
  }
  const evil = { encoding: "f32le-base64", sampleRate: 48000, channels: 1,
                 frames: 2, data: bytes.toString("base64"),
                 checksum: "fnv1a32:" + h.toString(16).padStart(8, "0") };
  throwsCode(() => P.decodeClipAudio(evil), "NON_FINITE");
});

// ---------- encode-side hostile / caps ----------
check("encode hostile rejected", () => {
  throwsCode(() => P.encodeClipAudio([], 48000), "EMBED");
  throwsCode(() => P.encodeClipAudio([new Float32Array(0)], 48000), "EMBED");
  throwsCode(() => P.encodeClipAudio([new Float32Array([NaN])], 48000), "NON_FINITE");
  throwsCode(() => P.encodeClipAudio([new Float32Array([Infinity])], 48000), "NON_FINITE");
  throwsCode(() => P.encodeClipAudio([[0.5]], 48000), "EMBED");       // plain array: not exact-typed
  throwsCode(() => P.encodeClipAudio([new Float64Array([0.5])], 48000), "EMBED");
  throwsCode(() => P.encodeClipAudio(
    [new Float32Array(4), new Float32Array(5)], 48000), "EMBED");    // ragged
  throwsCode(() => P.encodeClipAudio(
    Array.from({ length: 9 }, () => new Float32Array(1)), 48000), "EMBED");
  throwsCode(() => P.encodeClipAudio([new Float32Array(1)], 100), "EMBED");
  throwsCode(() => P.encodeClipAudio([new Float32Array(1)], "48000"), "EMBED");
});
check("total-samples cap fail-closed (lowered cap + hard cap arithmetic)", () => {
  const p = fixture();
  const a = [{ sampleRate: 48000, channels: [samples(600, 1)] },
             { sampleRate: 48000, channels: [samples(600, 2)] }];
  // 1200 total > lowered cap 1000, even though each clip alone fits
  throwsCode(() => P.serializeProjectWithAudio(p, [a, []], { maxTotalSamples: 1000 }),
             "EMBED_SIZE");
  const ok = P.serializeProjectWithAudio(p, [a, []], { maxTotalSamples: 1200 });
  throwsCode(() => P.deserializeProjectWithAudio(ok, { maxTotalSamples: 1199 }),
             "EMBED_SIZE");
  assert.equal(P.deserializeProjectWithAudio(ok, { maxTotalSamples: 1200 }).clips.length, 2);
  // cap may only be lowered, never raised past the hard cap
  throwsCode(() => P.serializeProjectWithAudio(p, [a, []],
    { maxTotalSamples: P.EMBED.maxTotalSamples + 1 }), "EMBED_SIZE");
  throwsCode(() => P.serializeProjectWithAudio(p, [a, []], { evil: 1 }), "UNKNOWN");
  // hard cap on encode: declared via two channels just over half each is
  // exercised through metadata rejection above; encode side uses lengths:
  throwsCode(() => P.encodeClipAudio(
    [new Float32Array(P.EMBED.maxTotalSamples + 1)], 48000), "EMBED_SIZE");
});
check("serializeWithAudio shape mismatch rejected, input unmutated", () => {
  const p = fixture(), before = JSON.stringify(p);
  const one = { sampleRate: 48000, channels: [samples(10, 1)] };
  throwsCode(() => P.serializeProjectWithAudio(p, [[one, null]]), "EMBED");       // track count
  throwsCode(() => P.serializeProjectWithAudio(p, [[one], []]), "EMBED");         // clip count
  throwsCode(() => P.serializeProjectWithAudio(p, [[{ sampleRate: 48000 }, null], []]), "MISSING");
  throwsCode(() => P.serializeProjectWithAudio(p,
    [[{ sampleRate: 48000, channels: [samples(10, 1)], evil: 1 }, null], []]), "UNKNOWN");
  const withAudio = JSON.parse(embeddedText());
  throwsCode(() => P.serializeProjectWithAudio(withAudio, [[null, null], []]), "EMBED");
  P.serializeProjectWithAudio(p, [[one, null], []]);
  assert.equal(JSON.stringify(p), before, "project input unmutated");
});
check("metamorphic: checksum changes when any sample changes; deterministic", () => {
  const a = samples(256, 8), b = Float32Array.from(a); b[255] += 1e-7;
  const e1 = P.encodeClipAudio([a], 48000), e2 = P.encodeClipAudio([a], 48000);
  assert.deepEqual(e1, e2);
  assert.notEqual(P.encodeClipAudio([b], 48000).checksum, e1.checksum);
  assert.notEqual(P.encodeClipAudio([a], 44100).checksum, e1.checksum);
});

console.log(failures ? `TOTAL FAILs=${failures}/${total}` : `TOTAL FAILs=0/${total}`);
process.exit(failures ? 1 : 0);
