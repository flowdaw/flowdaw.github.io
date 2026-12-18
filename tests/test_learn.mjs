import assert from "node:assert";
import { createRequire } from "node:module";
const L = createRequire(import.meta.url)("../flowdaw-learn.js");
let n = 0, fails = 0;
const ok = (c, m) => { if (c) { n++; console.log("PASS", m); } else { fails++; console.log("FAIL", m); } };
const noThrow = (fn, m) => { let r, threw = false; try { r = fn(); } catch (e) { threw = true; } ok(!threw, m); return r; };
const sine = (len = 8192, amp = 0.5, f = 440) =>
  Float64Array.from({ length: len }, (_, i) => amp * Math.sin(2 * Math.PI * f * i / 48000));
const prof = { bandDb: [-30, -25, -20, -15, -18, -22, -28, -35], crestDb: 12,
  correlation: 0.5, vocalRatioDb: -5, rmsDb: -14 };
const finiteProfile = p => p && p.bandDb.length === 8 && p.bandDb.every(Number.isFinite) &&
  [p.crestDb, p.vocalRatioDb, p.rmsDb].every(Number.isFinite);

// --- normal path (presence/efficacy) ---
const p = L.profile([sine(), sine()], 48000);
ok(finiteProfile(p) && p.correlation > 0.99 && p.bandCenters.length === 8, "profile stereo finite, corr~1");
ok(L.profile([new Float64Array(4096)], 48000) === null, "silence profile null (fail-closed)");
ok(L.profile([sine(511)], 48000) === null, "511 samples null");
const blend = L.blendProfiles([{ profile: p, weight: 3 }, { profile: prof, weight: 1 }]);
ok(blend && Math.abs(blend.bandDb[0] - (0.75 * p.bandDb[0] + 0.25 * prof.bandDb[0])) < 1e-12,
   "blend weighted mean exact");
ok(L.blendProfiles([]) === null && L.blendProfiles(Array(4).fill({ profile: prof, weight: 1 })) === null,
   "blend 0/4 refs rejected");
const chain = L.buildChain(prof, blend, { amount: 1 });
ok(chain && chain.eqBands.length === 8 && chain.eqBands.every(b => Math.abs(b.gainDb) <= 6) &&
   Number.isFinite(chain.targetLufs), "buildChain bounded gains, finite target");
ok(L.buildChain(prof, blend, { amount: 0 }).eqBands.every(b => b.gainDb === 0), "amount 0 EQ flat");
const eqOut = L.applyEq([sine(4800, 0.2, 1000)], 48000, [{ freq: 1000, q: 1, gainDb: 6 }]);
ok(eqOut[0].every(Number.isFinite), "applyEq finite");
ok(L.applyEq([new Float64Array(1024)], 48000, [{ freq: 1000, q: 1, gainDb: 6 }])[0].every(v => v === 0),
   "applyEq silence exact zero");
ok(L.applyEq([], 48000, []).length === 0, "applyEq empty channels []");

// --- profile hostile ---
let r = noThrow(() => L.profile("1".repeat(8192), 48000), "string channels no throw");
ok(r === null, "string channels null");
r = noThrow(() => L.profile(["1".repeat(8192)], 48000), "digit-string channel no throw");
ok(r === null, "digit-string channel rejected (no coercion)");
r = noThrow(() => L.profile([{ length: 8192, 0: 0.5 }], 48000), "array-like channel no throw");
ok(r === null, "array-like channel rejected");
r = noThrow(() => L.profile([new DataView(new ArrayBuffer(65536))], 48000), "DataView channel no throw");
ok(r === null, "DataView channel rejected");
r = noThrow(() => L.profile([new BigInt64Array(8192).fill(1n)], 48000), "BigInt view channel no throw");
ok(r === null, "BigInt view channel rejected");
for (const [name, el] of [["Symbol", Symbol("s")], ["BigInt", 1n], ["string", "0.5"], ["bool", true], ["null", null]]) {
  const a = Array(8192).fill(0.5); a[10] = el;
  r = noThrow(() => L.profile([a], 48000), `${name} element no throw`);
  ok(r === null || finiteProfile(r), `${name} element not coerced (finite or null)`);
  if (name === "string" || name === "bool") { const z = Array(8192).fill(0.5); z[10] = 0;
    const pz = L.profile([z], 48000);
    ok(r && pz && r.rmsDb === pz.rmsDb, `${name} element treated exactly as 0`); }
}
// string elements must become 0, not 0.5: all-string channel is silence -> null
r = noThrow(() => L.profile([Array(8192).fill("0.5")], 48000), "all-string elements no throw");
ok(r === null, "all-string elements -> silence null (no coercion)");
r = noThrow(() => L.profile([Array(8192).fill(true)], 48000), "all-bool elements no throw");
ok(r === null, "all-bool elements -> silence null (no coercion)");
{ const rv = Proxy.revocable([sine()], {}); rv.revoke();
  r = noThrow(() => L.profile(rv.proxy, 48000), "revoked channels proxy no throw");
  ok(r === null, "revoked channels null"); }
{ const rv = Proxy.revocable(sine(), {}); rv.revoke();
  r = noThrow(() => L.profile([rv.proxy], 48000), "revoked channel proxy no throw");
  ok(r === null, "revoked channel null"); }
{ const a = Array(8192).fill(0.5); Object.defineProperty(a, "5", { get() { throw new Error("x"); } });
  r = noThrow(() => L.profile([a], 48000), "throwing element getter no throw");
  ok(r === null, "throwing element getter null"); }
{ const a = [sine()]; Object.defineProperty(a, "0", { get() { throw new Error("x"); } });
  r = noThrow(() => L.profile(a, 48000), "throwing channel getter no throw");
  ok(r === null, "throwing channel getter null"); }
r = noThrow(() => L.profile(Array.from({ length: 64 }, () => sine(1000)), 48000), "64 channels no throw");
ok(r === null, "channel count over cap null");
r = noThrow(() => L.profile([sine(8192), sine(600)], 48000), "mismatched lengths no throw");
ok(r === null, "mismatched channel lengths null (was NaN bandDb)");
r = noThrow(() => L.profile([Float64Array.from({ length: 8192 }, () => 1e308)], 48000), "extreme finite no throw");
ok(finiteProfile(r), "extreme finite clamped, profile finite");
r = noThrow(() => L.profile([sine()], Symbol("sr")), "symbol sampleRate no throw");
ok(finiteProfile(r) && r.sampleRate === 48000, "symbol sampleRate defaults");
{ let reads = 0; const arr = [sine(1000)];
  const gp = new Proxy(arr, { get(t, k) { if (k === "length") { reads++; return reads; } return t[k]; } });
  r = noThrow(() => L.profile(gp, 48000), "growing-length channels proxy terminates");
  ok(r === null || finiteProfile(r), "growing-length proxy bounded result"); }

// --- blendProfiles hostile ---
r = noThrow(() => L.blendProfiles([{ profile: prof, weight: "2" }]), "string weight no throw");
ok(r === null, "string weight null");
r = noThrow(() => L.blendProfiles([{ profile: prof, weight: Symbol("w") }]), "symbol weight no throw");
ok(r === null, "symbol weight null");
r = noThrow(() => L.blendProfiles([{ profile: prof, weight: 1e308 }, { profile: prof, weight: 1e308 }]),
            "huge weights no throw");
ok(r && r.bandDb.every(Number.isFinite) && Math.abs(r.bandDb[0] - prof.bandDb[0]) < 1e-9 &&
   Number.isFinite(r.crestDb), "huge weights finite exact mean (was NaN)");
r = noThrow(() => L.blendProfiles([{ profile: prof, weight: 5e-324 }, { profile: prof, weight: 5e-324 }]),
            "tiny weights no throw");
ok(r && Math.abs(r.bandDb[0] - prof.bandDb[0]) < 1e-9, "tiny weights exact mean (no underflow)");
for (const [name, band] of [["NaN", [NaN, ...Array(7).fill(-10)]],
    ["string", Array(8).fill("-10")], ["Symbol", [Symbol("s"), ...Array(7).fill(-10)]],
    ["extreme", Array(8).fill(1e308)], ["short", [-10]], ["sparse", (() => { const a = Array(8); a[0] = -10; return a; })()]]) {
  r = noThrow(() => L.blendProfiles([{ profile: { ...prof, bandDb: band }, weight: 1 }]), `blend ${name} bandDb no throw`);
  ok(r === null, `blend ${name} bandDb null`);
}
r = noThrow(() => L.blendProfiles([{ profile: prof, get weight() { throw new Error("x"); } }]),
            "throwing weight getter no throw");
ok(r === null, "throwing weight getter null");
{ let i = 0; const ref = { profile: prof, get weight() { return i++ === 0 ? 1 : 1e308; } };
  r = L.blendProfiles([ref]);
  ok(r && Math.abs(r.bandDb[0] - prof.bandDb[0]) < 1e-9, "weight captured exactly once"); }
{ let i = 0; const pp = { ...prof, get bandDb() { return i++ === 0 ? prof.bandDb : Array(8).fill(1e308); } };
  r = noThrow(() => L.blendProfiles([{ profile: pp, weight: 1 }]), "changing bandDb getter no throw");
  ok(r && Math.abs(r.bandDb[0] - prof.bandDb[0]) < 1e-9, "bandDb captured exactly once"); }
{ const rv = Proxy.revocable([{ profile: prof, weight: 1 }], {}); rv.revoke();
  r = noThrow(() => L.blendProfiles(rv.proxy), "revoked refs no throw");
  ok(r === null, "revoked refs null"); }
r = noThrow(() => L.blendProfiles([{ profile: { ...prof, crestDb: 1e308, correlation: "x" }, weight: 1 }]),
            "hostile blend scalars no throw");
ok(r && (r.crestDb === null || (Number.isFinite(r.crestDb) && r.crestDb <= 200)) &&
   (r.correlation === null || Number.isFinite(r.correlation)), "hostile blend scalars null/finite, never Inf/NaN");
r = noThrow(() => L.blendProfiles([{ profile: Object.create(prof), weight: 1 }]), "inherited profile no throw");
ok(r === null, "inherited (prototype) profile fields rejected");

// --- buildChain hostile ---
for (const [name, src] of [["short bandDb", { ...prof, bandDb: [-10] }],
    ["string band", { ...prof, bandDb: Array(8).fill("-10") }],
    ["Symbol band", { ...prof, bandDb: [Symbol("s"), ...Array(7).fill(-10)] }],
    ["extreme band", { ...prof, bandDb: Array(8).fill(-1e308) }]]) {
  r = noThrow(() => L.buildChain(src, prof, {}), `chain ${name} no throw`);
  ok(r === null, `chain ${name} null (was NaN/coerced gains)`);
}
r = noThrow(() => L.buildChain(prof, prof, { get amount() { throw new Error("x"); } }),
            "throwing opts getter no throw");
ok(r && r.amount === 1 && r.eqBands.every(b => Number.isFinite(b.gainDb)), "throwing opts -> defaults");
{ let i = 0; r = L.buildChain(prof, { ...prof, bandDb: Array(8).fill(-4) },
    { get amount() { return i++ === 0 ? 1 : 0; } });
  ok(r.amount === 1 && r.eqBands[0].gainDb !== 0, "amount captured exactly once"); }
r = noThrow(() => L.buildChain({ ...prof, correlation: Symbol("c"), vocalRatioDb: 1e308, crestDb: NaN },
                               { ...prof, correlation: "x" }, {}), "hostile chain scalars no throw");
ok(r && r.width.targetCorrelation === null && r.meters.correlation === null &&
   (r.meters.vocalRatioDb === null || Number.isFinite(r.meters.vocalRatioDb)) &&
   (r.meters.crestDb === null || Number.isFinite(r.meters.crestDb)) &&
   Number.isFinite(r.dynamics.thresholdDb) && Number.isFinite(r.dynamics.ratio),
   "hostile chain scalars sanitized null/finite");
r = noThrow(() => L.buildChain({ ...prof, crestDb: -1e308 }, { ...prof, crestDb: 1e308 }, { amount: 0 }),
            "extreme crest amount0 no throw");
ok(r && Number.isFinite(r.dynamics.thresholdDb) && Number.isFinite(r.dynamics.ratio),
   "extreme crest finite dynamics (was Inf*0 NaN)");
{ const rv = Proxy.revocable(prof, {}); rv.revoke();
  r = noThrow(() => L.buildChain(rv.proxy, prof, {}), "revoked source no throw");
  ok(r === null, "revoked source null"); }
r = noThrow(() => L.buildChain(prof, prof, "x"), "string opts no throw");
ok(r && Number.isFinite(r.targetLufs), "string opts defaults");

// --- applyEq hostile ---
const bands = [{ freq: 1000, q: 1, gainDb: 6 }];
r = noThrow(() => L.applyEq("abc", 48000, bands), "string channels eq no throw");
ok(Array.isArray(r) && r.length === 0, "string channels eq fail closed []");
r = noThrow(() => L.applyEq(["1".repeat(100)], 48000, bands), "string channel eq no throw");
ok(Array.isArray(r) && r.length === 0, "string channel eq fail closed []");
r = noThrow(() => L.applyEq([[Symbol("s"), 0.5]], 48000, bands), "symbol element eq no throw");
ok(Array.isArray(r) && r.every(c => c.every(Number.isFinite)), "symbol element eq finite or []");
r = noThrow(() => L.applyEq([new BigInt64Array([1n, 2n])], 48000, bands), "BigInt view eq no throw");
ok(Array.isArray(r) && r.length === 0, "BigInt view eq fail closed []");
r = noThrow(() => L.applyEq([new DataView(new ArrayBuffer(16))], 48000, bands), "DataView eq no throw");
ok(Array.isArray(r) && r.length === 0, "DataView eq fail closed []");
r = noThrow(() => L.applyEq([sine(100)], 48000, { length: 1, 0: bands[0] }), "array-like bands no throw");
ok(Array.isArray(r) && r.length === 0, "array-like bands fail closed []");
r = noThrow(() => L.applyEq([sine(100)], 48000, "x"), "string bands no throw");
ok(Array.isArray(r) && r.length === 0, "string bands fail closed []");
r = noThrow(() => L.applyEq([sine(100)], 48000, Array(10000).fill(bands[0])), "10000 bands no throw");
ok(Array.isArray(r) && r.length === 0, "band count over cap fail closed []");
r = noThrow(() => L.applyEq([sine(100)], 48000, [{ get gainDb() { throw new Error("x"); } }]),
            "throwing band getter no throw");
ok(Array.isArray(r) && r.length === 0, "throwing band getter fail closed []");
{ let i = 0; const b = { freq: 1000, q: 1, get gainDb() { i++; return i === 1 ? 6 : 18; } };
  r = L.applyEq([sine(4800, 0.2, 1000)], 48000, [b]);
  const once = L.applyEq([sine(4800, 0.2, 1000)], 48000, [{ freq: 1000, q: 1, gainDb: 6 }]);
  ok(i === 1 && r[0].every((v, j) => v === once[0][j]), "gainDb captured exactly once"); }
r = noThrow(() => L.applyEq([sine(100)], 48000, [{ freq: 1e308, q: 1e308, gainDb: 1e308 }]),
            "extreme band params no throw");
ok(r[0].every(Number.isFinite), "extreme band params finite");
{ const rv = Proxy.revocable([sine(100)], {}); rv.revoke();
  r = noThrow(() => L.applyEq(rv.proxy, 48000, bands), "revoked channels eq no throw");
  ok(Array.isArray(r) && r.length === 0, "revoked channels eq fail closed []"); }
r = noThrow(() => L.applyEq(null, 48000, bands), "null channels eq no throw");
ok(Array.isArray(r) && r.length === 0, "null channels eq []");
r = noThrow(() => L.applyEq(Array.from({ length: 64 }, () => sine(100)), 48000, bands),
            "64 channels eq no throw");
ok(Array.isArray(r) && r.length === 0, "eq channel count over cap []");

{ const gp = new Proxy([{ freq: 1000, q: 1, gainDb: 6 }],
    { get(t, k) { return k === "length" ? -1 : t[k]; } });
  r = noThrow(() => L.applyEq([sine(100)], 48000, gp), "negative-length bands proxy no throw");
  ok(Array.isArray(r) && r.length === 0, "negative-length bands fail closed []"); }

// --- api surface ---
ok(typeof L.VERSION === "string" && L.MAX_CHANNELS >= 2 && L.MAX_SAMPLES >= 48000, "VERSION/caps exported");
ok(Object.isFrozen(L) && Object.isFrozen(L.BAND_CENTERS), "api + BAND_CENTERS frozen (no leak)");
console.log(`TOTAL ${n} PASS FAILs=${fails}`);
assert.strictEqual(fails, 0, `${fails} failures`);
