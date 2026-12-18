// Oracle: FlowDAW grab EQ presence/efficacy/leak/hostile + differential.
import { createRequire } from "module";
import { existsSync } from "fs";
const require = createRequire(import.meta.url);
const G = require("../flowdaw-grab-eq.js");
let pass = 0, fail = 0;
const ok = (n, c) => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + n); };
const noThrow = (f) => { try { return { v: f() }; } catch (e) { return { err: e }; } };
const sr = 48000;

// --- presence / efficacy ---
ok("VERSION + caps exported", typeof G.VERSION === "string" && G.MAX_BANDS === 24 &&
  G.MAX_SAMPLES === 33554432 && G.MAX_SPECTRUM === 262144 && G.MAX_CHANNELS === 64);
const solo = G.createEq({ sampleRate: sr }); solo.addBand({ freq: 1000, gainDb: 6, q: 1 });
ok("response +6dB at fc", Math.abs(solo.responseDb(1000) - 6) < 0.05);
const sine = new Float64Array(sr);
for (let i = 0; i < sr; i++) sine[i] = 0.1 * Math.sin(2 * Math.PI * 1000 * i / sr);
const out = solo.process(sine); let pk = 0;
for (let i = sr / 2; i < sr; i++) pk = Math.max(pk, Math.abs(out[i]));
ok("process sine +6dB peak ~0.1995", Math.abs(pk - 0.1995) < 0.01);
const spec = []; for (let i = 0; i < 200; i++) { const f = 20 * Math.pow(1000, i / 199);
  spec.push({ freq: f, magDb: -20 + 9 * Math.exp(-Math.pow(Math.log2(f / 1000), 2) / 0.02) }); }
const eq = G.createEq({ sampleRate: sr }); const band = eq.grab(spec, 1050);
ok("grab peak -> cut near 1k", !!band && Math.abs(Math.log2(band.freq / 1000)) < 0.1 && band.gainDb < -3 && band.gainDb >= -12);
ok("axis round-trip", Math.abs(G.xToFreq(G.freqToX(1000)) - 1000) < 1e-6);

// --- leak ---
ok("api + SNAP_NAMES frozen", Object.isFrozen(G) && Object.isFrozen(G.SNAP_NAMES));
{ const r = noThrow(() => { G.SNAP_NAMES.push("E"); }); const e = G.createEq({});
  ok("SNAP_NAMES mutation cannot add snapshot", e.storeSnapshot("E") === false && G.SNAP_NAMES.length === 4); }
{ const e = G.createEq({}); const b = e.addBand({ freq: 100, gainDb: 1, q: 1 });
  b.freq = 99999; b.gainDb = 999;
  ok("addBand returns copy (no live leak)", e.listBands()[0].freq === 100 && e.listBands()[0].gainDb === 1); }
{ const e = G.createEq({}); const b = e.addBand({ freq: 100, gainDb: 1, q: 1 });
  const s = e.setBand(b.id, { gainDb: 2 }); s.gainDb = 999;
  ok("setBand returns copy", e.listBands()[0].gainDb === 2); }
{ const e = G.createEq({}); const b = e.grab(spec, 1050); b.gainDb = 999;
  ok("grab returns copy", e.listBands()[0].gainDb !== 999); }
{ const e = G.createEq({}); e.addBand({ freq: 500, gainDb: 3, q: 1 }); e.storeSnapshot("A");
  e.setBand(e.listBands()[0].id, { gainDb: -9 }); e.recallSnapshot("A");
  ok("snapshot deep-copy isolated", e.listBands()[0].gainDb === 3); }

// --- hostile: opts / sampleRate ---
ok("opts throwing getter -> default sr", noThrow(() => G.createEq({ get sampleRate() { throw 1; } }).sampleRate).v === 48000);
{ const r = Proxy.revocable({}, {}); r.revoke();
  ok("opts revoked proxy -> default", noThrow(() => G.createEq(r.proxy).sampleRate).v === 48000); }
ok("opts inherited sr ignored", G.createEq(Object.create({ sampleRate: 12345 })).sampleRate === 48000);
ok("huge sr clamped finite response", (() => { const e = G.createEq({ sampleRate: 1e308 });
  e.addBand({ freq: 1000, gainDb: 6, q: 1 }); return e.sampleRate <= 192000 && Number.isFinite(e.responseDb(1000)); })());
ok("tiny sr clamped", G.createEq({ sampleRate: 1e-300 }).sampleRate >= 8000);
ok("string sr not coerced", G.createEq({ sampleRate: "44100" }).sampleRate === 48000);

// --- hostile: band / patch / ids ---
ok("band throwing getter -> null no throw", noThrow(() => G.createEq({}).addBand({ get freq() { throw 1; }, gainDb: 1, q: 1 })).v === null);
{ const r = Proxy.revocable({ freq: 1000, gainDb: 1, q: 1 }, {}); r.revoke();
  ok("band revoked proxy -> null", noThrow(() => G.createEq({}).addBand(r.proxy)).v === null); }
ok("band inherited fields ignored", G.createEq({}).addBand(Object.create({ freq: 1000, gainDb: 6, q: 1 })) === null);
ok("band string fields not coerced", G.createEq({}).addBand({ freq: "1000", gainDb: "6", q: "1" }) === null);
{ const e = G.createEq({}); e.addBand({ id: 5, freq: 100, gainDb: 1, q: 1 });
  const b2 = e.addBand({ id: 5, freq: 200, gainDb: 2, q: 1 });
  const ids = e.listBands().map(b => b.id);
  ok("duplicate id reassigned unique", new Set(ids).size === 2 && b2.id !== 5); }
{ const e = G.createEq({}); const a = e.addBand({ id: "x", freq: 100, gainDb: 1, q: 1 });
  const b = e.addBand({ id: {}, freq: 100, gainDb: 1, q: 1 });
  const c = e.addBand({ id: 1e308, freq: 100, gainDb: 1, q: 1 });
  ok("hostile ids replaced with safe ints", [a, b, c].every(x => Number.isSafeInteger(x.id) && x.id > 0) &&
    new Set([a.id, b.id, c.id]).size === 3); }
{ const e = G.createEq({}); const b = e.addBand({ freq: 100, gainDb: 1, q: 1 });
  ok("patch throwing getter -> null, state kept",
    noThrow(() => e.setBand(b.id, { get freq() { throw 1; } })).v === null && e.listBands()[0].freq === 100); }
{ const e = G.createEq({}); const b = e.addBand({ freq: 100, gainDb: 1, q: 1 });
  const r = Proxy.revocable({}, {}); r.revoke();
  ok("patch revoked -> null", noThrow(() => e.setBand(b.id, r.proxy)).v === null); }
{ const e = G.createEq({}); const b = e.addBand({ freq: 100, gainDb: 1, q: 1 });
  e.setBand(b.id, Object.create({ gainDb: 9 }));
  ok("patch inherited ignored", e.listBands()[0].gainDb === 1); }

// --- hostile: spectrum / grab ---
ok("spectrum point getter -> null", noThrow(() => G.createEq({}).grab(
  [{ freq: 100, magDb: 0 }, { get freq() { throw 1; }, magDb: 0 }, { freq: 400, magDb: 0 }], 100)).v === null);
{ const r = Proxy.revocable({ freq: 200, magDb: 9 }, {}); r.revoke();
  ok("spectrum revoked point -> null", noThrow(() => G.createEq({}).grab(
    [{ freq: 100, magDb: 0 }, r.proxy, { freq: 400, magDb: 0 }], 200)).v === null); }
{ let reads = 0; const base = [{ freq: 100, magDb: -20 }, { freq: 200, magDb: -10 }, { freq: 400, magDb: -20 }];
  const p = new Proxy(base, { get(o, k) { if (k === "length") reads++; return o[k]; } });
  const b = G.createEq({}).grab(p, 200);
  ok("spectrum length captured once", !!b && reads === 1); }
ok("spectrum over cap -> null", G.createEq({}).grab(new Array(262145), 1000) === null);
ok("spectrum string/array-like -> null", G.createEq({}).grab("abc", 100) === null &&
  G.createEq({}).grab({ length: 3 }, 100) === null);
ok("grab huge click -> null", G.createEq({}).grab(spec, 1e308) === null);

// --- hostile: process / applyBands ---
ok("process string -> null", G.createEq({}).process("abc") === null);
ok("process array-like -> null", G.createEq({}).process({ length: 3, 0: 0.1, 1: 0.2, 2: 0.3 }) === null);
ok("process DataView -> null", G.createEq({}).process(new DataView(new ArrayBuffer(16))) === null);
ok("process BigInt view -> null", G.createEq({}).process(new BigInt64Array([1n, 2n])) === null);
ok("process non-number elems -> 0 no coercion",
  JSON.stringify([...G.createEq({}).process(["0.5", null, true, Symbol("s"), 1n, 0.25])]) === "[0,0,0,0,0,0.25]");
{ const a = [0.1, 0.2]; Object.defineProperty(a, "1", { get() { throw 1; } });
  ok("process throwing elem getter -> null", noThrow(() => G.createEq({}).process(a)).v === null); }
ok("process over cap -> null", G.createEq({}).process(new Array(33554433)) === null);
ok("process hostile finite (neighbour)", solo.process([NaN, Infinity, 0.5, -1e308]).every(Number.isFinite));
ok("applyBands string channel -> null", G.applyBands(["abc"], sr, []) === null);
ok("applyBands non-array channels -> null", G.applyBands({ length: 1, 0: [0.1] }, sr, []) === null);
ok("applyBands over channel cap -> null", G.applyBands(new Array(65).fill([0.1]), sr, []) === null);
ok("applyBands hostile band getter -> null", noThrow(() =>
  G.applyBands([[0.1]], sr, [{ get freq() { throw 1; }, gainDb: 1, q: 1 }])).v === null);
ok("applyBands empty -> []", Array.isArray(G.applyBands([], sr, [])) && G.applyBands([], sr, []).length === 0);

// --- hostile: deserialize ---
{ const e = G.createEq({}); e.addBand({ freq: 500, gainDb: 3, q: 1 });
  const before = e.serialize();
  const r = e.deserialize({ version: 1, bands: [{ freq: 100, gainDb: 1, q: 1 }], get snapshots() { throw 1; } });
  ok("deserialize throwing snapshots -> false, state unchanged", r === false && e.serialize() === before); }
{ const e = G.createEq({});
  e.deserialize(JSON.stringify({ version: 1, bands: [{ id: 1, freq: 100, gainDb: 1, q: 1 }, { id: 1, freq: 200, gainDb: 2, q: 1 }], snapshots: {} }));
  const nb = e.addBand({ freq: 300, gainDb: 1, q: 1 }); const ids = e.listBands().map(b => b.id);
  ok("deserialize dup ids + nextId no collision", new Set(ids).size === 3 && Number.isSafeInteger(nb.id)); }
{ const e = G.createEq({}); e.addBand({ freq: 500, gainDb: 3, q: 1 }); const before = e.serialize();
  const r = e.deserialize({ version: 1, bands: [], snapshots: { A: [{ freq: NaN, gainDb: 1, q: 1 }] } });
  ok("deserialize invalid snapshot entry -> false unchanged", r === false && e.serialize() === before); }
ok("deserialize huge bands -> false", G.createEq({}).deserialize(
  { version: 1, bands: new Array(100000).fill({ freq: 100, gainDb: 1, q: 1 }) }) === false);
ok("deserialize inherited version ignored", G.createEq({}).deserialize(
  Object.create({ version: 1, bands: [] })) === false);
{ const e = G.createEq({}); e.addBand({ freq: 500, gainDb: 3, q: 1 }); e.storeSnapshot("B");
  const e2 = G.createEq({}); ok("serialize round-trip + snapshot",
    e2.deserialize(e.serialize()) && e2.hasSnapshot("B") && e2.listBands().length === 1); }
{ const e = G.createEq({}); e.addBand({ id: 2147483647, freq: 100, gainDb: 1, q: 1 });
  const b = e.addBand({ freq: 200, gainDb: 1, q: 1 });
  ok("max id wraps to fresh unique (no hang)", b.id !== 2147483647 && Number.isSafeInteger(b.id)); }
ok("axis huge fMax bounded finite", Number.isFinite(G.xToFreq(0.5, 20, 1e308)) && G.xToFreq(0.5, 20, 1e308) < 1e7);

// --- verifier minors (2026-12-18 amend) ---
{ const e = G.createEq({}); e.addBand({ freq: 500, gainDb: 3, q: 1 }); const before = e.serialize();
  const r = e.deserialize({ version: 1, bands: [{ id: 100, freq: 100, gainDb: 1, q: 1 }],
    snapshots: { A: [{ freq: NaN, gainDb: 1, q: 1 }] } });
  const nb = e.addBand({ freq: 300, gainDb: 1, q: 1 });
  ok("failed deserialize atomic incl nextId (next id 2 not 101)",
    r === false && nb.id === 2 && e.listBands().length === 2); }
{ const e = G.createEq({}); e.addBand({ freq: 500, gainDb: 3, q: 1 }); const before = e.serialize();
  ok("deserialize snapshots array -> false unchanged",
    e.deserialize({ version: 1, bands: [], snapshots: [] }) === false && e.serialize() === before); }
ok("deserialize snapshots non-plain (Date) -> false",
  G.createEq({}).deserialize({ version: 1, bands: [], snapshots: new Date(0) }) === false);
ok("deserialize snapshots null-proto plain -> true",
  G.createEq({}).deserialize({ version: 1, bands: [], snapshots: Object.create(null) }) === true);
ok("process empty BigInt views -> null",
  G.createEq({}).process(new BigInt64Array(0)) === null &&
  G.createEq({}).process(new BigUint64Array(0)) === null);
ok("applyBands empty BigInt channel -> null",
  G.applyBands([new BigInt64Array(0)], sr, []) === null &&
  G.applyBands([new BigUint64Array(0)], sr, []) === null);
ok("xToFreq degenerate axis bounded by 1e7 hi-clamp",
  G.xToFreq(1, 1e6, 1e6) === 1e7 && G.xToFreq(1, 1e6, 20000) === 1e7 &&
  G.xToFreq(0, 1e6, 1e6) === 1e6 && G.xToFreq(0.5, 1e6, 1e6) >= 1e6 &&
  G.xToFreq(0.5, 1e6, 1e6) <= 1e7);

// --- differential vs pre-fix backup (normal path bit-identical) ---
const backup = "../../../goals/flowdaw-isolated-project-windows-proof/hidden_files/backups/grab-eq-hostile-20261218/flowdaw-grab-eq.js.orig";
let diffCases = 0, diffs = 0;
if (existsSync(new URL(backup, import.meta.url))) {
  const O = require(backup);
  let seed = 123456789; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const eqArr = (a, b) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  for (let t = 0; t < 300; t++) {
    const rate = [22050, 44100, 48000, 96000][t % 4];
    const a = G.createEq({ sampleRate: rate }), b = O.createEq({ sampleRate: rate });
    const nb = 1 + Math.floor(rnd() * 5); let same = true;
    for (let i = 0; i < nb; i++) {
      const bandIn = { freq: 30 + rnd() * 15000, gainDb: rnd() * 36 - 18, q: 0.3 + rnd() * 8, enabled: rnd() > 0.2 };
      const ra = a.addBand({ ...bandIn }), rb = b.addBand({ ...bandIn });
      if (JSON.stringify(ra) !== JSON.stringify(rb)) same = false;
    }
    const inp = Float64Array.from({ length: 512 }, () => rnd() * 2 - 1);
    if (!eqArr([...a.process(inp)], [...b.process(inp)])) same = false;
    if (!Object.is(a.responseDb(100 + rnd() * 10000), b.responseDb(100))) { /* freq differs; redo below */ }
    const f = 50 + rnd() * 12000;
    if (!Object.is(a.responseDb(f), b.responseDb(f))) same = false;
    a.storeSnapshot("A"); b.storeSnapshot("A");
    if (a.serialize() !== b.serialize()) same = false;
    const sp = Array.from({ length: 64 }, (_, i) => ({ freq: 20 * Math.pow(1000, i / 63), magDb: -20 + rnd() * 12 }));
    const ga = a.grab(sp.map(p => ({ ...p })), 1000), gb = b.grab(sp.map(p => ({ ...p })), 1000);
    if (JSON.stringify(ga) !== JSON.stringify(gb)) same = false;
    const chans = [Float64Array.from(inp), Float64Array.from(inp)];
    const pa = G.applyBands(chans, rate, a.listBands()), pb = O.applyBands(chans, rate, b.listBands());
    if (!eqArr([...pa[0]], [...pb[0]]) || !eqArr([...pa[1]], [...pb[1]])) same = false;
    const e2a = G.createEq({ sampleRate: rate }), e2b = O.createEq({ sampleRate: rate });
    if (e2a.deserialize(a.serialize()) !== e2b.deserialize(b.serialize())) same = false;
    if (e2a.serialize() !== e2b.serialize()) same = false;
    if (!Object.is(G.xToFreq(rnd()), O.xToFreq(0.5)) && false) same = false;
    const x = rnd(); if (!Object.is(G.xToFreq(x), O.xToFreq(x))) same = false;
    const fr = 20 + rnd() * 19980; if (!Object.is(G.freqToX(fr), O.freqToX(fr))) same = false;
    diffCases++; if (!same) diffs++;
  }
}
ok(`differential ${diffCases} seeded normal cases 0 diffs`, diffCases === 300 && diffs === 0);
console.log(`TOTAL pass=${pass} fail=${fail} diffCases=${diffCases} diffs=${diffs}`);
process.exit(fail ? 1 : 0);
