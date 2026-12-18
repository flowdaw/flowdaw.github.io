import assert from "node:assert";
import { createRequire } from "node:module";
const D = createRequire(import.meta.url)("../flowdaw-density.js");
let n = 0; const ok = (c, m) => { assert(c, m); n++; console.log("PASS", m); };
const noThrow = (fn, m) => { let r, threw = false; try { r = fn(); } catch (e) { threw = true; } ok(!threw, m); return r; };
const sine = (len = 4800, amp = 0.5) => Float64Array.from({ length: len }, (_, i) => amp * Math.sin(2 * Math.PI * 440 * i / 48000));
const finiteBounded = r => r.channels.every(c => c.every(v => Number.isFinite(v) && Math.abs(v) <= 1));

// --- normal path (presence/efficacy) ---
const x = sine();
const dry = D.process([x], 48000, { amount: 0, voicing: "console" });
ok(dry.channels[0].every((v, i) => v === x[i]), "amount 0 exact dry");
const sil = D.process([new Float64Array(100)], 48000, { amount: 70 });
ok(sil.channels[0].every(v => v === 0), "silence exact zero");
for (const v of ["console", "tube", "tape"]) {
  const r = D.process([sine()], 48000, { amount: 70, voicing: v });
  ok(r.applied && finiteBounded(r) && Number.isFinite(r.stats.rmsGainDb) && r.stats.peakOut <= 0.5 + 1e-12,
     `${v} applied, finite, peak bounded (rmsGainDb=${r.stats.rmsGainDb.toFixed(3)})`);
}
ok(D.process([sine()], 48000, { amount: 90 }).stats.rmsGainDb >
   D.process([sine()], 48000, { amount: 20 }).stats.rmsGainDb, "amount monotonic RMS gain");

// --- hostile-input hardening (2026-12-18) ---
let r = noThrow(() => D.process("abc", 48000, {}), "string channels no throw");
ok(r && r.applied === false && Array.isArray(r.channels) && r.channels.length === 0, "string channels fail closed empty");
r = noThrow(() => D.process(42, 48000, {}), "number channels no throw");
ok(r.applied === false && r.channels.length === 0, "number channels fail closed");
r = noThrow(() => D.process(null, 48000, null), "null channels/opts no throw");
ok(r.applied === false, "null fail closed");
for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty", "bogus"]) {
  r = D.process([sine()], 48000, { amount: 70, voicing: name });
  ok(r.applied === false && finiteBounded(r) && Number.isFinite(r.stats.rmsGainDb),
     `voicing ${name} fail closed, no inherited curve, finite stats`);
  ok(r.channels[0].every((v, i) => v === x[i]), `voicing ${name} returns exact dry`);
}
r = noThrow(() => D.process([[Symbol("s"), 1n, 0.5, "0.9", null, true, NaN, Infinity]], 48000, { amount: 70 }),
            "symbol/bigint/coercive elements no throw");
ok(r && finiteBounded(r), "hostile elements finite bounded output");
r = D.process([sine()], 48000, { amount: 0 });
ok(r.channels[0][10] === x[10], "dry path unchanged after hostile");
r = noThrow(() => D.process([{ length: 3, 0: 0.1, 1: 0.2, 2: 0.3 }], 48000, { amount: 70 }), "array-like channel no throw");
ok(r.applied === false && r.channels.length === 0, "array-like channel rejected");
r = noThrow(() => D.process([new DataView(new ArrayBuffer(16))], 48000, { amount: 70 }), "DataView channel no throw");
ok(r.applied === false, "DataView channel rejected");
r = noThrow(() => D.process(["abc"], 48000, { amount: 70 }), "string channel no throw");
ok(r.applied === false, "string channel rejected");
r = noThrow(() => D.process([sine()], 48000, { get amount() { throw new Error("x"); } }), "throwing amount getter no throw");
ok(r && r.applied === true && finiteBounded(r), "throwing opts fall back to defaults");
r = noThrow(() => D.process([sine()], 48000, { get voicing() { throw new Error("x"); } }), "throwing voicing getter no throw");
ok(r.applied === true && r.stats.voicing === "console", "throwing voicing defaults console");
let reads = 0;
const changing = { get amount() { return reads++ === 0 ? 70 : 0; }, voicing: "console" };
r = D.process([sine()], 48000, changing);
ok(r.stats.amount === 70 && r.applied === true, "amount captured exactly once");
r = noThrow(() => D.process([sine()], Symbol("sr"), { amount: 70 }), "symbol sampleRate no throw");
ok(r.applied === true && finiteBounded(r), "symbol sampleRate defaults");
r = noThrow(() => D.process([sine()], 48000, { amount: Symbol("a"), voicing: 42 }), "symbol amount / numeric voicing no throw");
ok(r.applied === true && r.stats.amount === 50 && r.stats.voicing === "console", "hostile opts default");
// growing-length proxy channel list must terminate bounded
let glen = 1;
const growing = new Proxy([sine(10)], { get(t, p) { if (p === "length") return glen++; return t[p]; } });
r = noThrow(() => D.process(growing, 48000, { amount: 70 }), "growing-length proxy channels terminates");
ok(r.applied === false || finiteBounded(r), "growing proxy bounded result");
// throwing element getter in plain array channel fails closed, no throw
const evil = [0.1, 0.2]; Object.defineProperty(evil, "1", { get() { throw new Error("x"); } });
r = noThrow(() => D.process([evil], 48000, { amount: 70 }), "throwing element getter no throw");
ok(r.applied === false && r.channels.length === 0, "throwing element getter fail closed");
// channel-count cap
r = D.process(Array.from({ length: 64 }, () => sine(10)), 48000, { amount: 70 });
ok(r.applied === false && r.channels.length === 0, "channel count over cap fail closed");
ok(typeof D.VERSION === "string" && D.MAX_CHANNELS >= 2 && D.MAX_SAMPLES >= 48000, "VERSION/caps exported");
ok(Object.isFrozen(D.VOICINGS) && Object.isFrozen(D), "api + VOICINGS frozen (no leak)");
// revoked proxies (verifier blocker 2026-12-18)
for (const wrap of [[sine(10)], {}, () => {}]) {
  const rv = Proxy.revocable(wrap, {}); rv.revoke();
  r = noThrow(() => D.process(rv.proxy, 48000, { amount: 70 }), "revoked proxy channels no throw");
  ok(r.applied === false && r.channels.length === 0, "revoked proxy channels fail closed");
}
const rvCh = Proxy.revocable(sine(10), {}); rvCh.revoke();
r = noThrow(() => D.process([rvCh.proxy], 48000, { amount: 70 }), "revoked proxy channel no throw");
ok(r.applied === false && r.channels.length === 0, "revoked proxy channel fail closed");
console.log(`TOTAL ${n} PASS FAILs=0`);
