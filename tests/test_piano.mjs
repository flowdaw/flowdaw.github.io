// Oracle tests for flowdaw-piano.js — pure piano-roll logic core, no DOM.
// Run: node tests/test_piano.mjs   (exit 1 on any failure)
import { readFileSync } from "node:fs";
import pkg from "../flowdaw-piano.js";

const { PianoRoll, midiFreq, freqToMidi, noteName, velocityGain, velocityToMidi,
        midiToVelocity, snapPitchToScale, SCALES, MIN_LENGTH_BEATS } = pkg;

let failures = 0, total = 0;
const check = (name, ok, detail = "") => {
  total++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " (" + detail + ")" : ""));
  if (!ok) failures++;
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, eps = 1e-12) => Math.abs(a - b) <= eps;

// --- source hygiene: separation + no DOM dependency ---
{
  const src = readFileSync(new URL("../flowdaw-piano.js", import.meta.url), "utf8");
  const banned = "qle" + "ebo";
  check("separation: zero banned refs", !src.toLowerCase().includes(banned));
  check("no DOM dependency", !/\bdocument\b|\bwindow\b|addEventListener|querySelector/.test(src));
  check("no randomness / wall clock (determinism)", !/Math\.random|Date\.now|new Date/.test(src));
}

// --- MIDI frequency: exact 440*2^((n-69)/12) ---
check("freq A4 (69) === 440 exactly", midiFreq(69) === 440);
check("freq A5 (81) === 880 exactly", midiFreq(81) === 880);
check("freq A3 (57) === 220 exactly", midiFreq(57) === 220);
check("freq A0 (21) === 27.5 exactly", midiFreq(21) === 27.5);
check("freq C4 (60) formula", midiFreq(60) === 440 * Math.pow(2, (60 - 69) / 12), String(midiFreq(60)));
check("freq octave doubling all pitches", (() => {
  for (let n = 0; n <= 115; n++) if (!near(midiFreq(n + 12), 2 * midiFreq(n), 1e-9)) return false;
  return true;
})());
check("freq fractional pitch (bend) formula", midiFreq(69.5) === 440 * Math.pow(2, 0.5 / 12));
check("freq hostile -> null", midiFreq(NaN) === null && midiFreq(Infinity) === null &&
      midiFreq("69") === null && midiFreq(null) === null && midiFreq(true) === null);
check("freqToMidi inverse", near(freqToMidi(440), 69) && near(freqToMidi(midiFreq(60)), 60, 1e-9));
check("freqToMidi hostile -> null", freqToMidi(0) === null && freqToMidi(-10) === null && freqToMidi(NaN) === null);

// --- note names ---
check("noteName C4/A4/C#4", noteName(60) === "C4" && noteName(69) === "A4" && noteName(61) === "C#4");
check("noteName extremes", noteName(0) === "C-1" && noteName(127) === "G9");
check("noteName hostile -> null", noteName(NaN) === null && noteName(128) === null && noteName(-1) === null);

// --- velocity scaling ---
check("velocityGain 127 -> 1, 0 -> 0", velocityGain(127) === 1 && velocityGain(0) === 0);
check("velocityGain linear default", velocityGain(64) === 64 / 127);
check("velocityGain square curve", velocityGain(64, "square") === (64 / 127) ** 2);
check("velocityGain sqrt curve", velocityGain(64, "sqrt") === Math.sqrt(64 / 127));
check("velocityGain exponent number", velocityGain(64, 3) === (64 / 127) ** 3);
check("velocityGain monotonic + bounded", (() => {
  let prev = -1;
  for (let v = 0; v <= 127; v++) { const g = velocityGain(v, "square"); if (g < prev || g < 0 || g > 1) return false; prev = g; }
  return true;
})());
check("velocityGain hostile -> 0 / clamped", velocityGain(NaN) === 0 && velocityGain("x") === 0 &&
      velocityGain(9999) === 1 && velocityGain(-5) === 0 && velocityGain(64, "bogus") === 64 / 127);
check("velocity <-> midi round-trip", midiToVelocity(1) === 127 && midiToVelocity(0) === 1 &&
      velocityToMidi(127) === 1 && near(velocityToMidi(midiToVelocity(0.5)), 64 / 127));

// --- add / get / list / delete ---
{
  const r = new PianoRoll();
  const a = r.add({ pitch: 64, startBeats: 1, lengthBeats: 0.5, velocity: 90 });
  const b = r.add({ pitch: 60, startBeats: 0, lengthBeats: 1 }); // velocity default
  check("add returns note with deterministic id", a.id === "n1" && b.id === "n2", a.id + "," + b.id);
  check("velocity default 100", b.velocity === 100);
  check("list sorted by start then pitch", eq(r.list().map(n => n.id), ["n2", "n1"]));
  check("count/duration", r.count === 2 && r.durationBeats() === 1.5);
  const copy = r.get("n1"); copy.pitch = 1; copy.startBeats = 99;
  check("get returns isolated copy", r.get("n1").pitch === 64 && r.get("n1").startBeats === 1);
  const listed = r.list(); listed[0].pitch = 1;
  check("list returns isolated copies", r.get("n2").pitch === 60);
  check("get unknown/hostile id -> null", r.get("nope") === null && r.get(null) === null && r.get(42) === null);
  check("delete existing then missing", r.delete("n1") === true && r.delete("n1") === false && r.count === 1);
  r.clear();
  check("clear empties, ids keep counting (no reuse)", r.count === 0 &&
        r.add({ pitch: 60, startBeats: 0, lengthBeats: 1 }).id === "n3");
}

// --- hostile sanitisation on add ---
{
  const r = new PianoRoll();
  for (const bad of [null, undefined, 42, "x", [], {},
                     { pitch: NaN, startBeats: 0, lengthBeats: 1 },
                     { pitch: 60, startBeats: Infinity, lengthBeats: 1 },
                     { pitch: 60, startBeats: 0, lengthBeats: NaN },
                     { pitch: "60", startBeats: 0, lengthBeats: 1 },
                     { pitch: true, startBeats: 0, lengthBeats: 1 },
                     { pitch: 60, startBeats: 0 }])
    if (r.add(bad) !== null) { check("hostile add rejected: " + JSON.stringify(bad), false); }
  check("hostile adds all rejected, roll empty", r.count === 0);
  const clamped = r.add({ pitch: 999, startBeats: -3, lengthBeats: 0, velocity: 9999, extra: "drop" });
  check("clamp pitch/start/length/velocity", clamped.pitch === 127 && clamped.startBeats === 0 &&
        clamped.lengthBeats === MIN_LENGTH_BEATS && clamped.velocity === 127, JSON.stringify(clamped));
  check("extra fields dropped", !("extra" in clamped) && eq(Object.keys(clamped).sort(),
        ["id", "lengthBeats", "pitch", "startBeats", "velocity"]));
  const rounded = r.add({ pitch: 60.6, startBeats: 4, lengthBeats: 1, velocity: 64.6 });
  check("pitch/velocity rounded to int", rounded.pitch === 61 && rounded.velocity === 65);
  check("velocity 0 -> 1 (MIDI note-on)", r.add({ pitch: 62, startBeats: 8, lengthBeats: 1, velocity: 0 }).velocity === 1);
  const evil = {}; Object.defineProperty(evil, "pitch", { get() { throw new Error("boom"); } });
  evil.startBeats = 0; evil.lengthBeats = 1;
  check("throwing getter does not throw", r.add(evil) === null);
  const proto = JSON.parse('{"pitch":60,"startBeats":16,"lengthBeats":1,"__proto__":{"polluted":1}}');
  r.add(proto);
  check("no prototype pollution", ({}).polluted === undefined);
}

// --- overlap handling (same pitch, half-open intervals) ---
{
  const r = new PianoRoll(); // default truncate
  r.add({ pitch: 60, startBeats: 0, lengthBeats: 4 });
  r.add({ pitch: 60, startBeats: 2, lengthBeats: 2 });
  check("overlap truncate: earlier note shortened", eq(r.list().map(n => [n.startBeats, n.lengthBeats]), [[0, 2], [2, 2]]));
  const r2 = new PianoRoll();
  r2.add({ pitch: 60, startBeats: 2, lengthBeats: 4 });
  r2.add({ pitch: 60, startBeats: 0, lengthBeats: 4 });
  check("overlap truncate: later note head-trimmed", eq(r2.list().map(n => [n.startBeats, n.lengthBeats]), [[0, 4], [4, 2]]));
  const r3 = new PianoRoll();
  r3.add({ pitch: 60, startBeats: 1, lengthBeats: 1 });
  r3.add({ pitch: 60, startBeats: 0, lengthBeats: 4 });
  check("overlap truncate: fully covered note removed", r3.count === 1 && r3.list()[0].lengthBeats === 4);
  const r4 = new PianoRoll();
  r4.add({ pitch: 60, startBeats: 0, lengthBeats: 4 });
  r4.add({ pitch: 64, startBeats: 1, lengthBeats: 4 }); // chord: different pitch
  r4.add({ pitch: 60, startBeats: 4, lengthBeats: 1 }); // adjacent half-open: no overlap
  check("different pitch + adjacent notes untouched", r4.count === 3 &&
        r4.list().find(n => n.pitch === 64).lengthBeats === 4);
  const rep = new PianoRoll({ overlapPolicy: "replace" });
  rep.add({ pitch: 60, startBeats: 0, lengthBeats: 4 });
  rep.add({ pitch: 60, startBeats: 2, lengthBeats: 1 });
  check("overlap replace: overlapped note removed whole", rep.count === 1 && rep.list()[0].startBeats === 2);
  const allow = new PianoRoll({ overlapPolicy: "allow" });
  allow.add({ pitch: 60, startBeats: 0, lengthBeats: 4 });
  allow.add({ pitch: 60, startBeats: 2, lengthBeats: 4 });
  check("overlap allow: both kept", allow.count === 2);
  const rej = new PianoRoll({ overlapPolicy: "reject" });
  rej.add({ pitch: 60, startBeats: 0, lengthBeats: 4 });
  check("overlap reject: add null, unchanged", rej.add({ pitch: 60, startBeats: 2, lengthBeats: 1 }) === null && rej.count === 1);
  check("overlap reject: adjacent allowed", rej.add({ pitch: 60, startBeats: 4, lengthBeats: 1 }) !== null);
  check("invalid policy falls back to truncate", new PianoRoll({ overlapPolicy: "bogus" }).overlapPolicy === "truncate");
}

// --- move / resize / setVelocity ---
{
  const r = new PianoRoll();
  const a = r.add({ pitch: 60, startBeats: 1, lengthBeats: 1, velocity: 80 });
  check("move delta", r.move(a.id, { dBeats: 0.5, dPitch: 2 }).startBeats === 1.5 && r.get(a.id).pitch === 62);
  check("move absolute", r.move(a.id, { startBeats: 4, pitch: 65 }).startBeats === 4 && r.get(a.id).pitch === 65);
  check("move clamps start>=0 pitch<=127", r.move(a.id, { startBeats: -10, pitch: 500 }).startBeats === 0 && r.get(a.id).pitch === 127);
  check("move metamorphic +d then -d restores", (() => {
    r.move(a.id, { startBeats: 2, pitch: 60 });
    r.move(a.id, { dBeats: 1.25, dPitch: 5 }); r.move(a.id, { dBeats: -1.25, dPitch: -5 });
    const n = r.get(a.id); return n.startBeats === 2 && n.pitch === 60;
  })());
  check("move hostile/unknown -> null unchanged", r.move("nope", { dBeats: 1 }) === null &&
        r.move(a.id, { dBeats: NaN }) === null && r.move(a.id, null) === null && r.get(a.id).startBeats === 2);
  check("resize length", r.resize(a.id, 2.5).lengthBeats === 2.5);
  check("resize by endBeats", r.resize(a.id, { endBeats: 3 }).lengthBeats === 1);
  check("resize clamps to min length", r.resize(a.id, 0).lengthBeats === MIN_LENGTH_BEATS &&
        r.resize(a.id, -5).lengthBeats === MIN_LENGTH_BEATS);
  check("resize hostile -> null", r.resize(a.id, NaN) === null && r.resize("nope", 1) === null);
  check("setVelocity clamps/rounds", r.setVelocity(a.id, 200).velocity === 127 &&
        r.setVelocity(a.id, 33.4).velocity === 33 && r.setVelocity(a.id, NaN) === null);
  // move into same-pitch overlap truncates the other note
  const r2 = new PianoRoll();
  r2.add({ pitch: 60, startBeats: 0, lengthBeats: 4 });
  const m = r2.add({ pitch: 62, startBeats: 8, lengthBeats: 2 });
  r2.move(m.id, { startBeats: 2, pitch: 60 });
  check("move into overlap truncates other", eq(r2.list().map(n => [n.startBeats, n.lengthBeats]), [[0, 2], [2, 2]]));
  const r3 = new PianoRoll();
  const x = r3.add({ pitch: 60, startBeats: 0, lengthBeats: 1 });
  r3.add({ pitch: 60, startBeats: 2, lengthBeats: 2 });
  r3.resize(x.id, 3);
  check("resize into overlap truncates other head", eq(r3.list().map(n => [n.startBeats, n.lengthBeats]), [[0, 3], [3, 1]]));
}

// --- quantize ---
{
  const r = new PianoRoll();
  r.add({ pitch: 60, startBeats: 0.13, lengthBeats: 0.9 });
  r.add({ pitch: 64, startBeats: 1.12, lengthBeats: 0.9 });
  check("quantize starts to 16th grid", r.quantize(0.25) === true &&
        eq(r.list().map(n => n.startBeats), [0.25, 1]));
  check("quantize idempotent (metamorphic)", r.quantize(0.25) === true &&
        eq(r.list().map(n => n.startBeats), [0.25, 1]));
  check("quantize leaves length by default", r.list()[0].lengthBeats === 0.9);
  r.quantize(0.25, { quantizeLength: true });
  check("quantize length optional, min one grid", eq(r.list().map(n => n.lengthBeats), [1, 1]));
  const s = new PianoRoll();
  s.add({ pitch: 60, startBeats: 0.1, lengthBeats: 1 });
  s.quantize(0.25, { strength: 0.5 });
  check("quantize strength 0.5 moves halfway", near(s.list()[0].startBeats, 0.05));
  const before = s.serialize();
  check("quantize hostile grid -> false unchanged",
        s.quantize(0) === false && s.quantize(-1) === false && s.quantize(NaN) === false &&
        s.quantize("x") === false && s.serialize() === before);
  const dup = new PianoRoll();
  dup.add({ pitch: 60, startBeats: 0.01, lengthBeats: 1 });
  dup.add({ pitch: 60, startBeats: 0.02, lengthBeats: 1 });
  dup.quantize(1);
  check("quantize collision resolved, no same-pitch overlap remains", dup.count === 1);
}

// --- transpose + scale snap ---
{
  const r = new PianoRoll();
  r.add({ pitch: 60, startBeats: 0, lengthBeats: 1 });
  r.add({ pitch: 64, startBeats: 1, lengthBeats: 1 });
  check("transpose +12", r.transpose(12) === 2 && eq(r.list().map(n => n.pitch), [72, 76]));
  check("transpose metamorphic -12 restores", r.transpose(-12) === 2 && eq(r.list().map(n => n.pitch), [60, 64]));
  check("transpose clamps at 127, no wrap", r.transpose(1000) === 2 && eq(r.list().map(n => n.pitch), [127, 127]));
  check("transpose hostile -> 0 unchanged", r.transpose(NaN) === 0 && r.transpose("x") === 0);
  const sel = new PianoRoll();
  const a = sel.add({ pitch: 60, startBeats: 0, lengthBeats: 1 });
  sel.add({ pitch: 60, startBeats: 2, lengthBeats: 1 });
  check("transpose selected ids only", sel.transpose(2, { ids: [a.id, "bogus"] }) === 1 &&
        eq(sel.list().map(n => n.pitch), [62, 60]));

  check("scale snap C major: D#->D (tie low), F#->F (tie low)",
        snapPitchToScale(63, 0, "major") === 62 && snapPitchToScale(66, 0, "major") === 65);
  check("scale snap in-scale unchanged", snapPitchToScale(64, 0, "major") === 64);
  // D major pitch classes {2,4,6,7,9,11,1}: F(65) is equidistant from
  // E(64) and F#(66), so the tie-low rule gives 64, not 66.
  check("scale snap D major: F->E (tie low)", snapPitchToScale(65, 2, "major") === 64);
  check("scale snap non-tie: C pentatonic F->E, A#->A",
        snapPitchToScale(65, 0, "majorPentatonic") === 64 &&
        snapPitchToScale(70, 0, "majorPentatonic") === 69);
  check("scale snap root by name", snapPitchToScale(65, "D", "major") === 64 &&
        snapPitchToScale(63, "C", "major") === 62);
  check("scale snap A natural minor: C#->C/D tie low", snapPitchToScale(61, 9, "minor") === 60);
  check("scale snap pentatonic + chromatic", snapPitchToScale(61, 0, "majorPentatonic") === 60 &&
        snapPitchToScale(61, 0, "chromatic") === 61);
  check("scale snap hostile -> null", snapPitchToScale(NaN, 0, "major") === null &&
        snapPitchToScale(60, 0, "bogus") === null && snapPitchToScale(60, "x", "major") === null);
  check("SCALES table sane", SCALES.major.length === 7 && SCALES.minorPentatonic.length === 5);
  const sr = new PianoRoll({ scale: { root: 0, mode: "major" } });
  check("add snaps to roll scale", sr.add({ pitch: 63, startBeats: 0, lengthBeats: 1 }).pitch === 62);
  check("per-add scale override off", sr.add({ pitch: 63, startBeats: 2, lengthBeats: 1 }, { scale: null }).pitch === 63);
  sr.setScale(null);
  check("setScale(null) disables", sr.add({ pitch: 66, startBeats: 4, lengthBeats: 1 }).pitch === 66);
  check("setScale hostile ignored", sr.setScale({ root: "x", mode: "bogus" }) === false && sr.scale === null);
  const tr = new PianoRoll();
  tr.add({ pitch: 60, startBeats: 0, lengthBeats: 1 });
  tr.transpose(3, { scale: { root: 0, mode: "major" } });
  check("transpose with scale snap", tr.list()[0].pitch === 62);
}

// --- queries ---
{
  const r = new PianoRoll();
  r.add({ pitch: 60, startBeats: 0, lengthBeats: 2 });
  r.add({ pitch: 64, startBeats: 1, lengthBeats: 2 });
  r.add({ pitch: 67, startBeats: 4, lengthBeats: 1 });
  check("notesAt half-open", eq(r.notesAt(1).map(n => n.pitch), [60, 64]) &&
        eq(r.notesAt(2).map(n => n.pitch), [64]) && r.notesAt(3).length === 0);
  check("notesInRange overlap", eq(r.notesInRange(1.5, 4).map(n => n.pitch), [60, 64]) &&
        eq(r.notesInRange(4, 5).map(n => n.pitch), [67]));
  check("queries hostile -> []", eq(r.notesAt(NaN), []) && eq(r.notesInRange(NaN, 1), []));
}

// --- serialization round-trip + determinism ---
{
  const build = () => {
    const r = new PianoRoll({ scale: { root: 2, mode: "dorian" } });
    r.add({ pitch: 62, startBeats: 0.1, lengthBeats: 0.3333333333333333, velocity: 77 });
    r.add({ pitch: 69, startBeats: 1, lengthBeats: 2, velocity: 127 });
    r.delete(r.add({ pitch: 50, startBeats: 8, lengthBeats: 1 }).id);
    return r;
  };
  const a = build(), b = build();
  check("determinism: same ops -> identical serialization", a.serialize() === b.serialize());
  const restored = PianoRoll.deserialize(a.serialize());
  check("round-trip serialize identical", restored.serialize() === a.serialize());
  check("round-trip notes exact (floats preserved)", eq(restored.list(), a.list()));
  check("round-trip scale + nextId preserved", eq(restored.scale, { root: 2, mode: "dorian" }) &&
        restored.add({ pitch: 60, startBeats: 16, lengthBeats: 1 }).id === "n4");
  check("toJSON/fromJSON aliases", PianoRoll.fromJSON(JSON.stringify(a.toJSON())).serialize() === a.serialize());
  check("deserialize bare note array", PianoRoll.deserialize([{ pitch: 60, startBeats: 0, lengthBeats: 1 }]).count === 1);
  check("deserialize hostile -> empty roll, never throws",
        PianoRoll.deserialize("not json{").count === 0 && PianoRoll.deserialize(null).count === 0 &&
        PianoRoll.deserialize(42).count === 0 && PianoRoll.deserialize({ notes: "x" }).count === 0 &&
        PianoRoll.deserialize("x".repeat(20_000_000)).count === 0);
  const mixed = PianoRoll.deserialize({ version: 1, nextId: "bogus", notes: [
    { id: "n5", pitch: 60, startBeats: 0, lengthBeats: 1, velocity: 90 },
    { id: "n5", pitch: 64, startBeats: 1, lengthBeats: 1, velocity: 90 }, // duplicate id
    { pitch: NaN, startBeats: 0, lengthBeats: 1 },                        // dropped
    { pitch: 999, startBeats: -1, lengthBeats: 1, velocity: 9999 },       // clamped
    "garbage", null,
    JSON.parse('{"pitch":67,"startBeats":2,"lengthBeats":1,"__proto__":{"polluted":1}}'),
  ]});
  check("deserialize mixed: invalid dropped, clamped kept", mixed.count === 4, String(mixed.count));
  check("deserialize duplicate ids made unique", new Set(mixed.list().map(n => n.id)).size === 4);
  check("deserialize no prototype pollution", ({}).polluted === undefined);
  check("deserialize nextId ahead of all ids", (() => {
    const ids = new Set(mixed.list().map(n => n.id));
    return !ids.has(mixed.add({ pitch: 70, startBeats: 9, lengthBeats: 1 }).id);
  })());
  const overlapData = PianoRoll.deserialize({ notes: [
    { pitch: 60, startBeats: 0, lengthBeats: 4 }, { pitch: 60, startBeats: 2, lengthBeats: 4 }] });
  check("deserialize enforces overlap policy", eq(overlapData.list().map(n => [n.startBeats, n.lengthBeats]), [[0, 2], [2, 4]]));
}

// --- seeded fuzz: invariants hold under random editor operations ---
{
  let s = 123456789;
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x80000000;
  const r = new PianoRoll();
  for (let i = 0; i < 600; i++) {
    const op = Math.floor(rnd() * 6);
    const notes = r.list();
    const pick = notes.length ? notes[Math.floor(rnd() * notes.length)].id : "n1";
    if (op === 0) r.add({ pitch: 55 + Math.floor(rnd() * 20), startBeats: rnd() * 16,
                          lengthBeats: 0.05 + rnd() * 2, velocity: 1 + Math.floor(rnd() * 127) });
    else if (op === 1) r.move(pick, { dBeats: rnd() * 2 - 1, dPitch: Math.floor(rnd() * 5) - 2 });
    else if (op === 2) r.resize(pick, 0.05 + rnd() * 3);
    else if (op === 3) r.delete(pick);
    else if (op === 4) r.quantize([0.25, 0.5, 1][Math.floor(rnd() * 3)]);
    else r.transpose(Math.floor(rnd() * 5) - 2);
  }
  const notes = r.list();
  check("fuzz: all notes canonical", notes.every(n =>
    Number.isInteger(n.pitch) && n.pitch >= 0 && n.pitch <= 127 &&
    n.startBeats >= 0 && Number.isFinite(n.startBeats) &&
    n.lengthBeats >= MIN_LENGTH_BEATS && Number.isFinite(n.lengthBeats) &&
    Number.isInteger(n.velocity) && n.velocity >= 1 && n.velocity <= 127),
    notes.length + " notes survive");
  check("fuzz: no same-pitch overlap (truncate invariant)", (() => {
    for (let i = 0; i < notes.length; i++)
      for (let j = i + 1; j < notes.length; j++)
        if (notes[i].pitch === notes[j].pitch &&
            notes[i].startBeats < notes[j].startBeats + notes[j].lengthBeats &&
            notes[j].startBeats < notes[i].startBeats + notes[i].lengthBeats) return false;
    return true;
  })());
  check("fuzz: ids unique", new Set(notes.map(n => n.id)).size === notes.length);
  check("fuzz: serialize round-trip identical",
        PianoRoll.deserialize(r.serialize()).serialize() === r.serialize());
}

// --- browser-global loading (no module system, no DOM) ---
{
  const { default: vm } = await import("node:vm");
  const src = readFileSync(new URL("../flowdaw-piano.js", import.meta.url), "utf8");
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  check("loads as browser global FlowDAWPiano", typeof sandbox.FlowDAWPiano?.PianoRoll === "function" &&
        sandbox.FlowDAWPiano.midiFreq(69) === 440);
}

console.log(`\n${total - failures}/${total} PASS`);
process.exit(failures ? 1 : 0);
