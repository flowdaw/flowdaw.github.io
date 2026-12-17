// Oracle tests for chunked v2 clip-audio embed (flowdaw-project.js).
// Run: node tests/test_project_chunked.mjs   (exit 1 on any failure)
// Contract: chunked v2 embed (262144 samples/chunk, per-chunk + total
// checksum, explicit memoryWarning field), hard cap 67108864 total samples
// (all channels; = 699.05 s stereo / 1398.1 s mono at 48 kHz), legacy v1
// single-string embeds still load, any chunk corruption rejects whole,
// streaming generators + async chunked encode/decode yielding to the
// event loop, serialize still JSON. Bit-exact > old 8388608 cap.
import assert from "node:assert/strict";
import P from "../flowdaw-project.js";

let failures = 0, total = 0;
const check = (name, fn) => {
  total++;
  try { fn(); console.log("PASS " + name); }
  catch (e) { failures++; console.log("FAIL " + name + " :: " + (e && e.message)); }
};
const acheck = async (name, fn) => {
  total++;
  try { await fn(); console.log("PASS " + name); }
  catch (e) { failures++; console.log("FAIL " + name + " :: " + (e && e.message)); }
};
const throwsCode = (fn, code) =>
  assert.throws(fn, e => String(e && e.message).includes(code), "expected " + code);
const rejectsCode = async (fn, code) =>
  assert.rejects(fn, e => String(e && e.message).includes(code), "expected " + code);

function fixture() {
  return {
    version: 2, name: "chunked demo", tempo: 120, sampleRate: 48000,
    tracks: [{ name: "A", gain: 1, pan: 0, mute: false, solo: false,
      type: "audio", volume: 1, enabled: true,
      clips: [{ name: "c0", start: 0, duration: 4, notes: [] }], plugins: [] }],
    pattern: { name: "p", lengthSteps: 4, steps: [1, 0, 0, 0], notes: [] },
  };
}
function samples(n, seed) {
  const out = new Float32Array(n);
  let s = seed >>> 0;
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] = (s / 4294967296) * 2 - 1;
  }
  return out;
}
// Fast bit-exact compare (no per-sample assert): returns mismatch count.
function mismatches(actual, expected) {
  assert.ok(actual instanceof Float32Array, "Float32Array");
  assert.equal(actual.length, expected.length, "length");
  const a = new Uint32Array(actual.buffer, actual.byteOffset, actual.length);
  const b = new Uint32Array(expected.buffer, expected.byteOffset, expected.length);
  let bad = 0, first = -1;
  for (let i = 0; i < a.length; i++)
    if (a[i] !== b[i]) { bad++; if (first < 0) first = i; }
  if (bad) assert.fail(`bit mismatches=${bad} first at ${first}`);
  return bad;
}
const fnv = (header, bytes) => {
  let h = 2166136261 >>> 0;
  for (const b of Buffer.concat([Buffer.from(header, "ascii"), bytes])) {
    h ^= b; h = Math.imul(h, 16777619) >>> 0;
  }
  return "fnv1a32:" + h.toString(16).padStart(8, "0");
};
// Independent legacy v1 embed builder (spec: planar f32le, header checksum).
function legacyV1(channels, sampleRate) {
  const frames = channels[0].length, bytes = Buffer.alloc(frames * channels.length * 4);
  channels.forEach((ch, c) => ch.forEach((x, i) =>
    bytes.writeFloatLE(x, (c * frames + i) * 4)));
  return { encoding: "f32le-base64", sampleRate, channels: channels.length,
    frames, checksum: fnv(`f32le-base64|${sampleRate}|${channels.length}|${frames}|`, bytes),
    data: bytes.toString("base64") };
}

// ---------- presence / caps / shape ----------
check("chunked v2 API + caps declared", () => {
  for (const k of ["encodeClipAudioChunks", "decodeClipAudioChunks",
                   "encodeClipAudioChunked", "decodeClipAudioChunked",
                   "serializeProjectWithAudioChunked",
                   "deserializeProjectWithAudioChunked"])
    assert.equal(typeof P[k], "function", k);
  assert.equal(P.EMBED.encoding, "f32le-base64-chunked");
  assert.equal(P.EMBED.legacyEncoding, "f32le-base64");
  assert.equal(P.EMBED.version, 2);
  assert.equal(P.EMBED.chunkSamples, 262144);
  assert.equal(P.EMBED.maxTotalSamples, 67108864);
  assert.equal(P.EMBED.legacyMaxTotalSamples, 8388608);
  const worstB64 = 256 * 4 * Math.ceil(262144 * 4 / 3);
  assert.ok(P.EMBED.maxTextChars > worstB64, "text cap holds max embed + JSON");
});
check("small embed is chunked v2 with memoryWarning field", () => {
  const a = samples(1000, 5);
  const emb = P.encodeClipAudio([a], 48000);
  assert.deepEqual(Object.keys(emb), ["encoding", "version", "sampleRate",
    "channels", "frames", "chunkSamples", "checksum", "memoryWarning", "chunks"]);
  assert.equal(emb.version, 2);
  assert.equal(emb.chunkSamples, 262144);
  assert.match(emb.checksum, /^fnv1a32:[0-9a-f]{8}$/);
  assert.equal(typeof emb.memoryWarning, "string");
  assert.ok(emb.memoryWarning.includes("1000"), "warning names sample count");
  assert.ok(/memory/i.test(emb.memoryWarning), "warning mentions memory");
  assert.equal(emb.chunks.length, 1);
  assert.deepEqual(Object.keys(emb.chunks[0]), ["index", "samples", "checksum", "data"]);
  assert.deepEqual([emb.chunks[0].index, emb.chunks[0].samples], [0, 1000]);
  assert.equal(emb.chunks[0].data.length, 4 * Math.ceil(4000 / 3));
  const dec = P.decodeClipAudio(emb);
  assert.equal(dec.embedVersion, 2);
  assert.equal(dec.memoryWarning, emb.memoryWarning);
  mismatches(dec.channelData[0], a);
  // deterministic warning: same meta -> same field, tamper rejects
  assert.equal(P.encodeClipAudio([a], 48000).memoryWarning, emb.memoryWarning);
  throwsCode(() => P.decodeClipAudio({ ...emb, memoryWarning: "fine" }), "EMBED");
  throwsCode(() => P.decodeClipAudio({ ...emb, version: 3 }), "EMBED");
  throwsCode(() => P.decodeClipAudio({ ...emb, chunkSamples: 1024 }), "EMBED");
});
check("chunk boundaries: exact multiple + remainder + channel-spanning", () => {
  const mono = samples(262144 * 2 + 3, 9);           // 3 chunks, last 3 samples
  const emb = P.encodeClipAudio([mono], 48000);
  assert.deepEqual(emb.chunks.map(c => c.samples), [262144, 262144, 3]);
  assert.deepEqual(emb.chunks.map(c => c.index), [0, 1, 2]);
  mismatches(P.decodeClipAudio(emb).channelData[0], mono);
  const L = samples(200000, 3), R = samples(200000, 4); // boundary inside chunk 0/1
  const dec = P.decodeClipAudio(P.encodeClipAudio([L, R], 44100));
  mismatches(dec.channelData[0], L); mismatches(dec.channelData[1], R);
});

// ---------- legacy v1 load ----------
check("legacy v1 embed decodes bit-exact (clip + project)", () => {
  const L = samples(5000, 21), R = samples(5000, 22);
  L[0] = -0; L[1] = 1.401298464324817e-45;
  const v1 = legacyV1([L, R], 44100);
  const dec = P.decodeClipAudio(v1);
  assert.equal(dec.embedVersion, 1);
  mismatches(dec.channelData[0], L); mismatches(dec.channelData[1], R);
  const p = fixture(); p.tracks[0].clips[0].audio = v1;
  const back = P.deserializeProjectWithAudio(JSON.stringify(p));
  assert.equal(back.clips[0].embedVersion, 1);
  mismatches(back.clips[0].channelData[0], L);
  mismatches(back.clips[0].channelData[1], R);
  // v1 format itself stays capped at the legacy cap (writer could not exceed it)
  throwsCode(() => P.decodeClipAudio({ ...v1, channels: 1, frames: 8388609 }),
             "EMBED_SIZE");
  // corrupt v1 still rejected
  throwsCode(() => P.decodeClipAudio({ ...v1, checksum: "fnv1a32:00000000" }), "CHECKSUM");
});

// ---------- chunk corruption rejects whole ----------
check("corruption in any chunk / total / structure rejects", () => {
  const a = samples(600000, 13);                     // 3 chunks
  const emb = P.encodeClipAudio([a], 48000);
  const clone = () => JSON.parse(JSON.stringify(emb));
  const flip = s => (s[0] === "A" ? "B" : "A") + s.slice(1);
  for (const ci of [0, 1, 2]) {
    const e = clone(); e.chunks[ci].data = flip(e.chunks[ci].data);
    throwsCode(() => P.decodeClipAudio(e), "CHECKSUM");
  }
  let e = clone(); e.chunks[1].checksum = "fnv1a32:00000000";
  throwsCode(() => P.decodeClipAudio(e), "CHECKSUM");
  e = clone(); e.checksum = "fnv1a32:00000000";
  throwsCode(() => P.decodeClipAudio(e), "CHECKSUM");
  e = clone(); [e.chunks[0], e.chunks[1]] = [e.chunks[1], e.chunks[0]];  // swap
  throwsCode(() => P.decodeClipAudio(e), "EMBED");
  e = clone(); e.chunks[1].index = 7;
  throwsCode(() => P.decodeClipAudio(e), "EMBED");
  e = clone(); e.chunks[2].samples -= 1;
  throwsCode(() => P.decodeClipAudio(e), "EMBED");
  e = clone(); e.chunks.pop();
  throwsCode(() => P.decodeClipAudio(e), "EMBED");
  e = clone(); e.chunks.push({ ...e.chunks[2], index: 3 });
  throwsCode(() => P.decodeClipAudio(e), "EMBED");
  e = clone(); e.chunks[0].data = e.chunks[0].data.slice(0, -4);
  throwsCode(() => P.decodeClipAudio(e), "EMBED");
  e = clone(); e.chunks[0].data = "!" + e.chunks[0].data.slice(1);
  throwsCode(() => P.decodeClipAudio(e), "BASE64");
  e = clone(); e.chunks[0].evil = 1;
  throwsCode(() => P.decodeClipAudio(e), "UNKNOWN");
  e = clone(); e.sampleRate = 44100;                 // total checksum binds meta
  throwsCode(() => P.decodeClipAudio(e), "CHECKSUM");
  e = clone(); delete e.encoding;
  throwsCode(() => P.decodeClipAudio(e), "MISSING");
  e = clone(); delete e.memoryWarning;
  throwsCode(() => P.decodeClipAudio(e), "MISSING");
  e = clone(); e.chunks = Array.from({ length: 257 }, () => e.chunks[0]);
  throwsCode(() => P.decodeClipAudio(e), "EMBED");   // hostile chunk count
  // whole-project rejection, never partial
  const p = fixture(); const bad = clone(); bad.chunks[2].data = flip(bad.chunks[2].data);
  p.tracks[0].clips[0].audio = bad;
  throwsCode(() => P.deserializeProjectWithAudio(JSON.stringify(p)), "CHECKSUM");
  throwsCode(() => P.validateProject(p), "CHECKSUM");
});
check("crafted NaN in later chunk with fixed checksums rejected", () => {
  const emb = P.encodeClipAudio([samples(300000, 17)], 48000);   // 2 chunks
  const e = JSON.parse(JSON.stringify(emb));
  const chunkBytes = e.chunks.map(c => Buffer.from(c.data, "base64"));
  chunkBytes[1].writeUInt32LE(0x7fc00000, 0);                     // NaN, chunk 1
  e.chunks[1].data = chunkBytes[1].toString("base64");
  e.chunks[1].checksum = fnv(
    `f32le-base64-chunked|2|chunk|1|${e.chunks[1].samples}|`, chunkBytes[1]);
  e.checksum = fnv(`f32le-base64-chunked|2|48000|1|300000|262144|`,
                   Buffer.concat(chunkBytes));
  throwsCode(() => P.decodeClipAudio(e), "NON_FINITE");
  const bad = samples(300000, 17); bad[299999] = Infinity;
  throwsCode(() => P.encodeClipAudio([bad], 48000), "NON_FINITE");
});

// ---------- caps ----------
check("cap reject: hostile metadata, lowered cap, raising cap", () => {
  const emb = P.encodeClipAudio([samples(10, 1)], 48000);
  // stereo frames just over half the total cap: rejected before decode/alloc
  throwsCode(() => P.decodeClipAudio(
    { ...emb, channels: 2, frames: 33554433 }), "EMBED_SIZE");
  throwsCode(() => P.decodeClipAudio({ ...emb, frames: 67108865 }), "EMBED");
  throwsCode(() => P.decodeClipAudio({ ...emb, frames: 1e12 }), "EMBED");
  const p = fixture();
  const entry = [{ sampleRate: 48000, channels: [samples(600, 2)] }];
  throwsCode(() => P.serializeProjectWithAudio(p, [entry], { maxTotalSamples: 599 }),
             "EMBED_SIZE");
  const ok = P.serializeProjectWithAudio(p, [entry], { maxTotalSamples: 600 });
  throwsCode(() => P.deserializeProjectWithAudio(ok, { maxTotalSamples: 599 }),
             "EMBED_SIZE");
  throwsCode(() => P.serializeProjectWithAudio(p, [entry],
    { maxTotalSamples: 67108865 }), "EMBED_SIZE");
});

// ---------- streaming generators ----------
check("encode generator is lazy per chunk; decode generator streams segments", () => {
  const a = samples(600000, 31);
  const gen = P.encodeClipAudioChunks([a], 48000);
  const first = gen.next();
  assert.equal(first.done, false);
  assert.deepEqual([first.value.index, first.value.samples], [0, 262144]);
  a[500000] = 0.25;                                  // mutate chunk-1 region
  const rest = [];
  let step;
  while (!(step = gen.next()).done) rest.push(step.value);
  assert.equal(rest.length, 2);
  assert.match(step.value.checksum, /^fnv1a32:[0-9a-f]{8}$/);   // generator return
  const emb = { ...P.encodeClipAudio([samples(600000, 31)], 48000),
                chunks: [first.value, ...rest], checksum: step.value.checksum };
  // mutation after first yield is reflected -> chunks were not pre-encoded
  assert.equal(P.decodeClipAudio(emb).channelData[0][500000],
               new Float32Array([0.25])[0]);
  // decode generator: segments in planar order, total verified at exhaustion
  const clean = P.encodeClipAudio([samples(600000, 31)], 48000);
  const segs = [...P.decodeClipAudioChunks(clean)];
  assert.deepEqual(segs.map(s => s.samples), [262144, 262144, 75712]);
  const joined = new Float32Array(600000);
  segs.forEach(s => joined.set(s.values, s.index * 262144));
  mismatches(joined, samples(600000, 31));
  const bad = JSON.parse(JSON.stringify(clean));
  bad.chunks[2].data = (bad.chunks[2].data[0] === "A" ? "B" : "A") +
                       bad.chunks[2].data.slice(1);
  throwsCode(() => [...P.decodeClipAudioChunks(bad)], "CHECKSUM");
});
check("metamorphic: change in chunk 2 moves only chunk 2 + total checksum", () => {
  const a = samples(700000, 41), b = Float32Array.from(a); b[699999] += 1e-6;
  const e1 = P.encodeClipAudio([a], 48000), e2 = P.encodeClipAudio([b], 48000);
  assert.equal(e1.chunks[0].checksum, e2.chunks[0].checksum);
  assert.equal(e1.chunks[1].checksum, e2.chunks[1].checksum);
  assert.notEqual(e1.chunks[2].checksum, e2.chunks[2].checksum);
  assert.notEqual(e1.checksum, e2.checksum);
  assert.deepEqual(P.encodeClipAudio([a], 48000), e1);          // deterministic
});

// ---------- async yielding ----------
await acheck("async encode/decode yield to event loop + progress", async () => {
  const a = samples(2000000, 51);                    // 8 chunks
  let macrotaskRan = false;
  setTimeout(() => { macrotaskRan = true; }, 0);
  const prog = [];
  const emb = await P.encodeClipAudioChunked([a], 48000,
    { onProgress: e => prog.push(e) });
  assert.ok(macrotaskRan, "setTimeout(0) fired during async encode (no freeze)");
  assert.equal(prog.length, emb.chunks.length);
  assert.ok(prog.every((e, i) => e.phase === "encode" && e.chunkIndex === i &&
            e.chunkCount === emb.chunks.length));
  assert.equal(prog.at(-1).samplesDone, 2000000);
  assert.equal(prog.at(-1).totalSamples, 2000000);
  macrotaskRan = false;
  setTimeout(() => { macrotaskRan = true; }, 0);
  const dprog = [];
  const dec = await P.decodeClipAudioChunked(emb, { onProgress: e => dprog.push(e) });
  assert.ok(macrotaskRan, "setTimeout(0) fired during async decode");
  assert.equal(dprog.length, emb.chunks.length);
  mismatches(dec.channelData[0], a);
  await rejectsCode(() => P.encodeClipAudioChunked([a], 48000, { evil: 1 }), "UNKNOWN");
  await rejectsCode(() => P.decodeClipAudioChunked(
    { ...emb, checksum: "fnv1a32:00000000" }), "CHECKSUM");
});

// ---------- > old cap, real samples, JSON round-trip ----------
await acheck("9M samples stereo (>old cap) async JSON round-trip bit-exact", async () => {
  const frames = 4500000;                            // 9,000,000 total samples
  const L = samples(frames, 61), R = samples(frames, 62);
  L[0] = -0; R[frames - 1] = 1.401298464324817e-45;
  const t0 = Date.now();
  const prog = [];
  const text = await P.serializeProjectWithAudioChunked(fixture(),
    [[{ sampleRate: 48000, channels: [L, R] }]],
    { onProgress: e => prog.push(e) });
  assert.equal(typeof text, "string");
  assert.ok(text.startsWith("{"), "serialize still JSON text");
  assert.ok(text.includes('"encoding": "f32le-base64-chunked"'));
  assert.ok(text.includes('"memoryWarning"'));
  assert.ok(text.length > 4 * Math.ceil(4 * 8388608 / 3),
            "text larger than any old-cap embed could be");
  const chunkCount = Math.ceil(9000000 / 262144);    // 35
  assert.equal(chunkCount, 35);
  assert.ok(prog.some(e => e.phase === "encode" && e.chunkCount === 35));
  assert.ok(prog.some(e => e.phase === "verify"), "serialize re-verifies chunks");
  const back = await P.deserializeProjectWithAudioChunked(text);
  const ms = Date.now() - t0;
  assert.equal(back.audioPresent, true);
  assert.equal(back.clips[0].embedVersion, 2);
  assert.equal(back.clips[0].frames, frames);
  assert.ok(back.clips[0].memoryWarning.includes("9000000"));
  assert.equal(back.project.tracks[0].clips[0].audio.chunks.length, 35);
  assert.equal(back.project.tracks[0].clips[0].audio.chunks.at(-1).samples, 87104);
  mismatches(back.clips[0].channelData[0], L);
  mismatches(back.clips[0].channelData[1], R);
  console.log(`  info 9M-sample text=${text.length} chars roundtripMs=${ms}`);
  // lowered cap still enforced on the async path
  await rejectsCode(() => P.deserializeProjectWithAudioChunked(text,
    { maxTotalSamples: 8388608 }), "EMBED_SIZE");
});
await acheck("async project paths: legacy/no-audio + corrupt chunk reject", async () => {
  const back = await P.deserializeProjectWithAudioChunked(
    P.serializeProject(fixture()));
  assert.equal(back.audioPresent, false);
  assert.equal(back.clips[0].embedVersion, null);
  const p = fixture();
  p.tracks[0].clips[0].audio = legacyV1([samples(100, 71)], 48000);
  const backV1 = await P.deserializeProjectWithAudioChunked(JSON.stringify(p));
  assert.equal(backV1.clips[0].embedVersion, 1);
  mismatches(backV1.clips[0].channelData[0], samples(100, 71));
  const emb = P.encodeClipAudio([samples(300000, 73)], 48000);
  emb.chunks[1].data = (emb.chunks[1].data[0] === "A" ? "B" : "A") +
                       emb.chunks[1].data.slice(1);
  const p2 = fixture(); p2.tracks[0].clips[0].audio = emb;
  await rejectsCode(() => P.deserializeProjectWithAudioChunked(
    JSON.stringify(p2)), "CHECKSUM");
});

console.log(failures ? `TOTAL FAILs=${failures}/${total}` : `TOTAL FAILs=0/${total}`);
process.exit(failures ? 1 : 0);
