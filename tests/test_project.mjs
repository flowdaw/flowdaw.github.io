// Oracle tests for flowdaw-project.js (Track D: project save/load + export).
// Run: node tests/test_project.mjs   (exit 1 on any failure)
// Written before the implementation; expected values below are derived from
// the bridge schema v2 facts (tempo 20-300, track allowlist/ranges) and from
// first-principles WAV/TPDF/pan math, not from the module under test.
import assert from "node:assert/strict";
import P from "../flowdaw-project.js";

let failures = 0, total = 0;
const check = (name, fn) => {
  total++;
  try { fn(); console.log("PASS " + name); }
  catch (e) { failures++; console.log("FAIL " + name + " :: " + (e && e.message)); }
};
const throwsCode = (fn, code) => assert.throws(fn, e => String(e && e.message).includes(code), "expected " + code);

function fixture() {
  return {
    version: 2, name: "evaluation demo", tempo: 128.5, sampleRate: 48000,
    tracks: [
      { name: "Kick", gain: 1.5, pan: -0.25, mute: false, solo: false, type: "audio",
        volume: 0.8, enabled: true,
        clips: [{ name: "intro", start: 0, duration: 4,
                  notes: [{ pitch: 36, start: 0, duration: 0.25, velocity: 1 },
                          { pitch: 36, start: 1, duration: 0.25, velocity: 0.5 }] }],
        plugins: [{ name: "comp", enabled: true, params: { ratio: 4, thr_db: -12 } }] },
      { name: "Lead", gain: 0, pan: 1, mute: true, solo: true, type: "instrument",
        volume: 1, enabled: false, clips: [], plugins: [] },
    ],
    pattern: { name: "verse", lengthSteps: 4, steps: [1, 0, 1, 0],
               notes: [{ pitch: 60, start: 0, duration: 0.5, velocity: 0.75 }] },
  };
}
const clone = o => JSON.parse(JSON.stringify(o));

// ---------- presence ----------
check("exports present", () => {
  for (const k of ["validateProject", "serializeProject", "deserializeProject",
                   "mixdown", "mixdownProject", "encodeWav16", "exportMixdownWav", "panGains"])
    assert.equal(typeof P[k], "function", k);
  assert.equal(P.PROJECT_VERSION, 2);
});

// ---------- round-trip exactness ----------
check("serialize->deserialize deep-exact (tracks/clips/notes/pattern)", () => {
  const p = fixture();
  assert.deepEqual(P.deserializeProject(P.serializeProject(p)), p);
});
check("serialize idempotent string", () => {
  const s1 = P.serializeProject(fixture());
  assert.equal(P.serializeProject(P.deserializeProject(s1)), s1);
});
check("canonical key order: shuffled input, same string", () => {
  const p = fixture();
  const shuffled = { pattern: p.pattern, tracks: p.tracks, sampleRate: 48000,
                     tempo: 128.5, name: p.name, version: 2 };
  shuffled.tracks = p.tracks.map(t => Object.fromEntries(Object.entries(t).reverse()));
  shuffled.tracks[0].plugins[0].params = { thr_db: -12, ratio: 4 }; // params sorted
  assert.equal(P.serializeProject(shuffled), P.serializeProject(p));
});
check("serialize does not mutate input; deserialize result unaliased", () => {
  const p = fixture(), before = clone(p);
  const s = P.serializeProject(p);
  assert.deepEqual(p, before);
  const a = P.deserializeProject(s); a.tracks[0].gain = 7; a.pattern.steps[0] = 0;
  assert.deepEqual(P.deserializeProject(s), fixture());
});
check("boundary values accepted (tempo 20/300, gain 0/8, pan -1/1, vol 0/1, pitch 0/127)", () => {
  for (const tempo of [20, 300]) { const p = fixture(); p.tempo = tempo; P.validateProject(p); }
  const p = fixture();
  p.tracks[0].gain = 8; p.tracks[0].pan = -1; p.tracks[0].volume = 0;
  p.tracks[0].clips[0].notes[0].pitch = 0; p.tracks[0].clips[0].notes[1].pitch = 127;
  assert.deepEqual(P.deserializeProject(P.serializeProject(p)), p);
});
check("benign 'evaluation' name passes denylist", () => {
  assert.equal(P.deserializeProject(P.serializeProject(fixture())).name, "evaluation demo");
});

// ---------- hostile / strict validation ----------
const hostile = [
  ["version 1", p => p.version = 1, "VERSION"],
  ["version 3", p => p.version = 3, "VERSION"],
  ["version '2'", p => p.version = "2", "VERSION"],
  ["version true", p => p.version = true, "VERSION"],
  ["tempo 19.999", p => p.tempo = 19.999, "TEMPO"],
  ["tempo 300.001", p => p.tempo = 300.001, "TEMPO"],
  ["tempo true (bool rejected)", p => p.tempo = true, "TEMPO"],
  ["tempo '120'", p => p.tempo = "120", "TEMPO"],
  ["tempo NaN", p => p.tempo = NaN, "TEMPO"],
  ["tempo Infinity", p => p.tempo = Infinity, "TEMPO"],
  ["tempo -0-ish missing", p => delete p.tempo, "MISSING"],
  ["unknown top key", p => p.evil = 1, "UNKNOWN"],
  ["unknown track key", p => p.tracks[0].evil = 1, "UNKNOWN"],
  ["unknown clip key", p => p.tracks[0].clips[0].evil = 1, "UNKNOWN"],
  ["unknown note key", p => p.tracks[0].clips[0].notes[0].evil = 1, "UNKNOWN"],
  ["unknown plugin key", p => p.tracks[0].plugins[0].evil = 1, "UNKNOWN"],
  ["unknown pattern key", p => p.pattern.evil = 1, "UNKNOWN"],
  ["missing track key", p => delete p.tracks[0].pan, "MISSING"],
  ["gain 8.001", p => p.tracks[0].gain = 8.001, "GAIN"],
  ["gain true", p => p.tracks[0].gain = true, "GAIN"],
  ["gain -0 (non-canonical)", p => p.tracks[0].gain = -0, "GAIN"],
  ["pan 1.01", p => p.tracks[0].pan = 1.01, "PAN"],
  ["pan false", p => p.tracks[0].pan = false, "PAN"],
  ["volume -0.1", p => p.tracks[0].volume = -0.1, "VOLUME"],
  ["volume 1.1", p => p.tracks[0].volume = 1.1, "VOLUME"],
  ["mute 'false'", p => p.tracks[0].mute = "false", "MUTE"],
  ["solo 1", p => p.tracks[0].solo = 1, "SOLO"],
  ["enabled 0", p => p.tracks[0].enabled = 0, "ENABLED"],
  ["type unknown", p => p.tracks[0].type = "video", "TYPE"],
  ["name too long", p => p.tracks[0].name = "x".repeat(257), "NAME"],
  ["name non-string", p => p.name = 42, "NAME"],
  ["sampleRate 22050", p => p.sampleRate = 22050, "SAMPLE_RATE"],
  ["sampleRate true", p => p.sampleRate = true, "SAMPLE_RATE"],
  ["tracks not array", p => p.tracks = {}, "TRACKS"],
  ["clips not array", p => p.tracks[0].clips = {}, "CLIPS"],
  ["plugins not array", p => p.tracks[0].plugins = "comp", "PLUGINS"],
  ["clip start -1", p => p.tracks[0].clips[0].start = -1, "CLIP_START"],
  ["clip duration 0", p => p.tracks[0].clips[0].duration = 0, "CLIP_DURATION"],
  ["note pitch 128", p => p.tracks[0].clips[0].notes[0].pitch = 128, "PITCH"],
  ["note pitch 60.5", p => p.tracks[0].clips[0].notes[0].pitch = 60.5, "PITCH"],
  ["note pitch true", p => p.tracks[0].clips[0].notes[0].pitch = true, "PITCH"],
  ["note velocity 0", p => p.tracks[0].clips[0].notes[0].velocity = 0, "VELOCITY"],
  ["note velocity 1.5", p => p.tracks[0].clips[0].notes[0].velocity = 1.5, "VELOCITY"],
  ["plugin param NaN", p => p.tracks[0].plugins[0].params.ratio = NaN, "PARAM"],
  ["plugin param string", p => p.tracks[0].plugins[0].params.ratio = "4", "PARAM"],
  ["pattern steps length mismatch", p => p.pattern.steps = [1, 0], "STEPS"],
  ["pattern step 2", p => p.pattern.steps = [1, 0, 2, 0], "STEPS"],
  ["pattern step true", p => p.pattern.steps = [1, 0, true, 0], "STEPS"],
  ["pattern lengthSteps 0", p => { p.pattern.lengthSteps = 0; p.pattern.steps = []; }, "LENGTH_STEPS"],
  ["denylist eval( in name", p => p.name = "eval(x)", "DENYLIST"],
  ["denylist open( in track name", p => p.tracks[0].name = "open(ing", "DENYLIST"],
];
for (const [name, mutate, code] of hostile)
  check("reject " + name, () => { const p = fixture(); mutate(p); throwsCode(() => P.serializeProject(p), code); });

check("reject cycle / getter / class instance / sparse / extra array prop", () => {
  const cyc = fixture(); cyc.pattern.self = cyc;
  throwsCode(() => P.validateProject(cyc), "UNKNOWN");
  const g = fixture();
  Object.defineProperty(g, "tempo", { enumerable: true, get: () => 120 });
  throwsCode(() => P.validateProject(g), "ACCESSOR");
  class Foo {} const inst = Object.assign(new Foo(), fixture());
  throwsCode(() => P.validateProject(inst), "PLAIN");
  const sparse = fixture(); sparse.pattern.steps = [1, , 1, 0];
  throwsCode(() => P.validateProject(sparse), "STEPS");
  const extra = fixture(); extra.tracks.extra = 1;
  throwsCode(() => P.validateProject(extra), "ARRAY");
  const sym = fixture(); sym[Symbol("s")] = 1;
  throwsCode(() => P.validateProject(sym), "SYMBOL");
});

check("deserialize hostile text", () => {
  const good = P.serializeProject(fixture());
  throwsCode(() => P.deserializeProject(good + " garbage"), "JSON");
  throwsCode(() => P.deserializeProject('{"version":2,"version":2}'), "DUPLICATE");
  throwsCode(() => P.deserializeProject(good.replace("128.5", "NaN")), "JSON");
  throwsCode(() => P.deserializeProject(good.replace("128.5", "Infinity")), "JSON");
  throwsCode(() => P.deserializeProject("[1,2]"), "OBJECT");
  throwsCode(() => P.deserializeProject("null"), "OBJECT");
  throwsCode(() => P.deserializeProject(42), "STRING");
  throwsCode(() => P.deserializeProject('{"version":2,"__proto__":{"x":1}}'), "UNKNOWN");
  // unicode-escaped denylist token must be caught after decoding
  throwsCode(() => P.deserializeProject(good.replace("evaluation demo", "eval\\u0028x)")), "DENYLIST");
  assert.equal({}.x, undefined, "no prototype pollution");
  throwsCode(() => P.deserializeProject("[".repeat(200) + "]".repeat(200)), "DEPTH");
  throwsCode(() => P.deserializeProject("x".repeat(17 * 1024 * 1024)), "SIZE");
});

// ---------- pan law ----------
check("panGains constant-power known values", () => {
  assert.deepEqual(P.panGains(-1), [1, 0]);
  const [l, r] = P.panGains(0);
  assert.ok(Math.abs(l - Math.SQRT1_2) < 1e-15 && Math.abs(r - Math.SQRT1_2) < 1e-15);
  const [l2, r2] = P.panGains(1);
  assert.ok(Math.abs(l2) < 1e-15 && r2 === 1);
  for (const pan of [-0.7, -0.25, 0.3, 0.9]) {
    const [a, b] = P.panGains(pan);
    assert.ok(Math.abs(a * a + b * b - 1) < 1e-12, "constant power at " + pan);
  }
  throwsCode(() => P.panGains(true), "PAN");
  throwsCode(() => P.panGains(2), "PAN");
});

// ---------- mixdown ----------
const entry = (over = {}) => ({ gain: 1, pan: 0, volume: 1, mute: false, solo: false,
                                 enabled: true, channels: [[1, 0.5, -0.5]], ...over });
check("mixdown mono center: gain*volume*SQRT1_2 both sides", () => {
  const [L, R] = P.mixdown([entry({ gain: 2, volume: 0.5 })]);
  for (let i = 0; i < 3; i++) {
    const x = [1, 0.5, -0.5][i] * Math.SQRT1_2;
    assert.ok(Math.abs(L[i] - x) < 1e-7 && Math.abs(R[i] - x) < 1e-7);
  }
});
check("mixdown pan extremes exact", () => {
  const [L, R] = P.mixdown([entry({ pan: -1 })]);
  assert.deepEqual([...L], [1, 0.5, -0.5]); assert.deepEqual([...R], [0, 0, 0]);
  const [L2, R2] = P.mixdown([entry({ pan: 1 })]);
  assert.ok([...L2].every(v => Math.abs(v) < 1e-15)); assert.deepEqual([...R2], [1, 0.5, -0.5]);
});
check("mixdown mute/solo/enabled matrix (mute wins over solo)", () => {
  const loud = entry({ channels: [[1]] });
  assert.deepEqual([...P.mixdown([entry({ mute: true, channels: [[1]] })])[0]], [0]);
  assert.deepEqual([...P.mixdown([entry({ enabled: false, channels: [[1]] })])[0]], [0]);
  // solo present: non-solo silenced, solo audible
  const [L] = P.mixdown([entry({ channels: [[1]] }), entry({ solo: true, channels: [[0.25]] })]);
  assert.ok(Math.abs(L[0] - 0.25 * Math.SQRT1_2) < 1e-7);
  // solo+mute: silent even though it is the only solo
  assert.deepEqual([...P.mixdown([loud, entry({ solo: true, mute: true, channels: [[1]] })])[0]], [0]);
});
check("mixdown superposition + gain linearity (metamorphic)", () => {
  const a = entry({ pan: -0.4, channels: [[0.3, -0.2]] });
  const b = entry({ pan: 0.6, gain: 0.5, channels: [[0.1, 0.9]] });
  const both = P.mixdown([a, b]), sa = P.mixdown([a]), sb = P.mixdown([b]);
  const dbl = P.mixdown([{ ...a, gain: a.gain * 2 }]);
  for (let c = 0; c < 2; c++) for (let i = 0; i < 2; i++) {
    assert.ok(Math.abs(both[c][i] - (sa[c][i] + sb[c][i])) < 1e-7);
    assert.ok(Math.abs(dbl[c][i] - 2 * sa[c][i]) < 1e-7);
  }
});
check("mixdown stereo balance law + length = max (muted still sets length)", () => {
  const [L, R] = P.mixdown([entry({ pan: 0.5, channels: [[1, 1], [1, 1]] }),
                            entry({ mute: true, channels: [[9, 9, 9, 9]] })]);
  assert.equal(L.length, 4);
  assert.deepEqual([...L], [0.5, 0.5, 0, 0]);   // L *= 1-pan
  assert.deepEqual([...R], [1, 1, 0, 0]);
  const [L2, R2] = P.mixdown([entry({ pan: -0.5, channels: [[1], [1]] })]);
  assert.deepEqual([...L2], [1]); assert.deepEqual([...R2], [0.5]);
});
check("mixdown empty/silence, no input mutation, typed arrays", () => {
  const [L, R] = P.mixdown([]);
  assert.equal(L.length, 0); assert.equal(R.length, 0);
  const src = new Float32Array([0.25, -0.25]);
  const [l2] = P.mixdown([entry({ pan: -1, channels: [src] })]);
  assert.deepEqual([...src], [0.25, -0.25]); assert.deepEqual([...l2], [0.25, -0.25]);
});
check("mixdown hostile rejected", () => {
  throwsCode(() => P.mixdown([entry({ gain: true })]), "GAIN");
  throwsCode(() => P.mixdown([entry({ channels: [[NaN]] })]), "SAMPLE");
  throwsCode(() => P.mixdown([entry({ channels: [[Infinity]] })]), "SAMPLE");
  throwsCode(() => P.mixdown([entry({ channels: [[true]] })]), "SAMPLE");
  throwsCode(() => P.mixdown([entry({ channels: [[1], [1, 2]] })]), "CHANNEL");
  throwsCode(() => P.mixdown([entry({ channels: [[1], [1], [1]] })]), "CHANNEL");
  throwsCode(() => P.mixdown([entry({ evil: 1 })]), "UNKNOWN");
  throwsCode(() => P.mixdown("nope"), "ENTRIES");
});
check("mixdownProject uses project track settings, null audio = silence", () => {
  const p = fixture(); p.tracks[1].solo = false; // else its solo silences track0
  // track0 gain1.5 vol0.8 pan-0.25; track1 muted+disabled
  const [L, R] = P.mixdownProject(p, [[1], [1]]);
  const [gl, gr] = P.panGains(-0.25);
  assert.ok(Math.abs(L[0] - 1.5 * 0.8 * gl) < 1e-7);
  assert.ok(Math.abs(R[0] - 1.5 * 0.8 * gr) < 1e-7);
  assert.deepEqual([...P.mixdownProject(p, [null, null])[0]], []);
  throwsCode(() => P.mixdownProject(p, [[1]]), "AUDIO");
});

// ---------- WAV export ----------
function parseWav(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const str = (o, n) => String.fromCharCode(...bytes.slice(o, o + n));
  const pcm = [];
  for (let o = 44; o + 1 < bytes.length; o += 2) pcm.push(v.getInt16(o, true));
  return { riff: str(0, 4), riffSize: v.getUint32(4, true), wave: str(8, 4),
           fmt: str(12, 4), fmtSize: v.getUint32(16, true), format: v.getUint16(20, true),
           channels: v.getUint16(22, true), sampleRate: v.getUint32(24, true),
           byteRate: v.getUint32(28, true), blockAlign: v.getUint16(32, true),
           bits: v.getUint16(34, true), dataTag: str(36, 4),
           dataSize: v.getUint32(40, true), pcm };
}
check("WAV header exact (stereo 48k)", () => {
  const w = parseWav(P.encodeWav16([[0, 0], [0, 0]], 48000, { dither: false }));
  assert.deepEqual([w.riff, w.wave, w.fmt, w.dataTag], ["RIFF", "WAVE", "fmt ", "data"]);
  assert.deepEqual([w.fmtSize, w.format, w.channels, w.sampleRate, w.byteRate,
                    w.blockAlign, w.bits, w.dataSize, w.riffSize],
                   [16, 1, 2, 48000, 48000 * 4, 4, 16, 8, 36 + 8]);
});
check("WAV PCM known values, interleave, clamp (dither off)", () => {
  // 0->0, 1->32767, -1->-32767, 0.5->round(16383.5)=16384, 2 clamps to 32767
  const w = parseWav(P.encodeWav16([[0, 1, -1, 0.5, 2, -2], [0.5, 0, 0, 0, 0, 0]],
                                    44100, { dither: false }));
  assert.deepEqual(w.pcm, [0, 16384, 32767, 0, -32767, 0, 16384, 0, 32767, 0, -32767, 0]);
});
check("WAV mono + empty frames", () => {
  const w = parseWav(P.encodeWav16([[0.5]], 48000, { dither: false }));
  assert.deepEqual([w.channels, w.byteRate, w.blockAlign, w.pcm], [1, 96000, 2, [16384]]);
  assert.equal(P.encodeWav16([[], []], 48000).length, 44);
});
check("WAV TPDF deterministic, seed-sensitive, bounded on silence", () => {
  const sil = [new Float32Array(20000), new Float32Array(20000)];
  const a = P.encodeWav16(sil, 48000);                       // default seed
  const b = P.encodeWav16(sil, 48000, { seed: 12345 });
  const c = P.encodeWav16(sil, 48000, { seed: 999 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  const { pcm } = parseWav(a);
  assert.ok(pcm.every(v => v >= -1 && v <= 1), "TPDF on silence within 1 LSB");
  const nz = pcm.filter(v => v !== 0).length / pcm.length;
  const mean = pcm.reduce((s, v) => s + v, 0) / pcm.length;
  // TPDF (sum of two U(-.5,.5) LSB): P(|d|>0.5)=0.25 -> ~25% nonzero, mean ~0
  assert.ok(nz > 0.20 && nz < 0.30, "nonzero fraction " + nz);
  assert.ok(Math.abs(mean) < 0.02, "mean " + mean);
});
check("WAV dither decorrelates quantization: low signal not stuck at 0", () => {
  const low = [new Float32Array(20000).fill(0.2 / 32767)];
  const { pcm } = parseWav(P.encodeWav16(low, 48000));
  const mean = pcm.reduce((s, v) => s + v, 0) / pcm.length;
  assert.ok(Math.abs(mean - 0.2) < 0.05, "mean LSB " + mean);
  assert.deepEqual(parseWav(P.encodeWav16(low, 48000, { dither: false })).pcm.slice(0, 4), [0, 0, 0, 0]);
});
check("WAV hostile rejected", () => {
  throwsCode(() => P.encodeWav16([], 48000), "CHANNEL");
  throwsCode(() => P.encodeWav16([[0], [0, 0]], 48000), "CHANNEL");
  throwsCode(() => P.encodeWav16([[NaN]], 48000), "SAMPLE");
  throwsCode(() => P.encodeWav16([[true]], 48000), "SAMPLE");
  throwsCode(() => P.encodeWav16([[0]], 48000.5), "SAMPLE_RATE");
  throwsCode(() => P.encodeWav16([[0]], true), "SAMPLE_RATE");
  throwsCode(() => P.encodeWav16([[0]], 48000, { seed: -1 }), "SEED");
  throwsCode(() => P.encodeWav16([[0]], 48000, { seed: 1.5 }), "SEED");
  throwsCode(() => P.encodeWav16([[0]], 48000, { evil: 1 }), "UNKNOWN");
});
check("exportMixdownWav end-to-end deterministic + header sr from project", () => {
  const p = fixture(); p.tracks[1].solo = false;
  const audio = [[0.5, -0.5], [1, 1]]; // track1 muted/disabled, track0 audible
  const a = P.exportMixdownWav(p, audio), b = P.exportMixdownWav(p, audio);
  assert.deepEqual(a, b);
  const w = parseWav(a);
  assert.equal(w.sampleRate, 48000); assert.equal(w.channels, 2); assert.equal(w.pcm.length, 4);
  assert.ok(w.pcm.some(v => Math.abs(v) > 1000), "export is not silent");
  // undithered values match mixdown math within 1 LSB
  const [L, R] = P.mixdownProject(p, audio);
  const w2 = parseWav(P.exportMixdownWav(p, audio, { dither: false }));
  assert.ok(Math.abs(w2.pcm[0] - Math.round(Math.max(-1, Math.min(1, L[0])) * 32767)) <= 1);
  assert.ok(Math.abs(w2.pcm[1] - Math.round(Math.max(-1, Math.min(1, R[0])) * 32767)) <= 1);
});

check("adversarial: __proto__ param key round-trips, no pollution", () => {
  const p = fixture();
  p.tracks[0].plugins[0].params = JSON.parse('{"__proto__": 3, "ratio": 4}');
  const back = P.deserializeProject(P.serializeProject(p));
  assert.equal(back.tracks[0].plugins[0].params["__proto__"], 3);
  assert.equal({}.polluted, undefined);
  assert.deepEqual(back, p);
});
check("adversarial: -0 step in JSON text normalized to 0", () => {
  const text = P.serializeProject(fixture()).replace('"steps": [\n      1,', '"steps": [\n      -0,');
  assert.ok(text.includes("-0"));
  assert.ok(Object.is(P.deserializeProject(text).pattern.steps[0], 0));
});
check("adversarial: getter channel / Float32 overflow rejected", () => {
  const chans = [[1]]; let hits = 0;
  Object.defineProperty(chans, "0", { enumerable: true, get: () => { hits++; return [1]; } });
  throwsCode(() => P.mixdown([entry({ channels: chans })]), "ACCESSOR");
  assert.equal(hits, 0);
  throwsCode(() => P.mixdown([entry({ channels: [[1e39]] })]), "OVERFLOW");
  throwsCode(() => P.mixdown([entry({ gain: 8, channels: [[1e308]] })]), "OVERFLOW");
});

console.log(failures ? `TOTAL FAILs=${failures}/${total}` : `TOTAL FAILs=0/${total}`);
process.exit(failures ? 1 : 0);
