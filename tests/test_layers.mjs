// FlowDAW layers oracle: tonal/transient/noise separation (HPSS family).
// Presence/efficacy/leak + hostile-input hardening. No other-project refs.
import { createRequire } from "module";
const L = createRequire(import.meta.url)("../flowdaw-layers.js");
let pass = 0, fail = 0;
const ok = (name, fn) => { try { const c = typeof fn === "function" ? fn() : fn;
  if (c) { pass++; console.log("PASS", name); } else { fail++; console.log("FAIL", name); } }
  catch (e) { fail++; console.log("FAIL", name, "THREW", e && e.message); } };
const SR = 48000;
const tone = (n = 16384, a = 0.5, f = 440) =>
  Float64Array.from({ length: n }, (_, i) => a * Math.sin(2 * Math.PI * f * i / SR));
const SMALL = { frame: 256, hop: 128 };
const eqArr = (a, b) => !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);
const eqRes = (a, b) => !!a && !!b && eqArr(a.tonal, b.tonal) &&
  eqArr(a.transient, b.transient) && eqArr(a.noise, b.noise);
const finiteRes = r => !!r && [r.tonal, r.transient, r.noise].every(a => a.every(Number.isFinite)) &&
  [r.stats.maskSumErr, r.stats.energyFrac.tonal, r.stats.energyFrac.transient,
   r.stats.energyFrac.noise].every(Number.isFinite);

// presence / exported contract
ok("api present + frozen + VERSION/caps exported", () =>
  typeof L.separate === "function" && Object.isFrozen(L) && L.VERSION === "1.1.0" &&
  L.MAX_SAMPLES === 33554432 && L.MAX_MEDIAN === 65 &&
  L.MAX_CELLS === 33554432 && L.MAX_WORK === 1073741824);

// efficacy: sustained tone -> tonal dominant; clicks -> transient beats tonal
ok("tone -> tonal dominant", () => { const r = L.separate(tone(48000), {});
  console.log(" tone frac", JSON.stringify(r.stats.energyFrac));
  return r.stats.energyFrac.tonal > 0.5 && finiteRes(r); });
ok("clicks -> transient dominant over tonal", () => {
  const x = new Float64Array(48000);
  for (let c = 0; c < 10; c++) { const st = 2000 + c * 4000;
    for (let i = 0; i < 40; i++) x[st + i] += (1 - i / 40) * (i % 2 ? -0.8 : 0.8); }
  const r = L.separate(x, {}); console.log(" click frac", JSON.stringify(r.stats.energyFrac));
  return r.stats.energyFrac.transient > r.stats.energyFrac.tonal &&
    r.stats.energyFrac.transient > 0.35; });
// reconstruction: layers sum to input in interior, masks partition unity
ok("layers sum reconstructs input + mask partition unity", () => {
  let seed = 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff * 2 - 1; };
  const x = tone(48000, 0.3);
  for (let i = 0; i < x.length; i++) x[i] += 0.1 * rnd() + (i % 4000 === 0 ? 0.5 : 0);
  const r = L.separate(x, {}); let err = 0, ref = 0;
  for (let i = 4096; i < x.length - 4096; i++) {
    const s = r.tonal[i] + r.transient[i] + r.noise[i];
    err += (s - x[i]) ** 2; ref += x[i] ** 2; }
  console.log(" recon rel err", Math.sqrt(err / ref), "maskSumErr", r.stats.maskSumErr);
  return Math.sqrt(err / ref) < 0.02 && r.stats.maskSumErr < 1e-12; });
ok("silence exact zero layers", () => { const r = L.separate(new Float64Array(8192), {});
  return [r.tonal, r.transient, r.noise].every(a => a.every(v => v === 0)); });
ok("deterministic bit-identical + input not mutated", () => {
  const x = tone(8192), c = x[100];
  const a = L.separate(x, {}), b = L.separate(x, {});
  return eqRes(a, b) && x[100] === c; });
ok("plain array + Float32Array accepted, same math", () => {
  const x = tone(4096);
  return eqRes(L.separate(Array.from(x), SMALL), L.separate(x, SMALL)) &&
    finiteRes(L.separate(Float32Array.from(x), SMALL)); });
ok("short / no-full-frame fail-closed null", () =>
  L.separate(tone(255), { frame: 256 }) === null &&
  L.separate(tone(300), {}) === null &&
  L.separate(null, {}) === null && L.separate(undefined, {}) === null &&
  L.separate(5, {}) === null && L.separate(new Float64Array(0), {}) === null);
ok("exact one frame works", () => { const r = L.separate(tone(256), { frame: 256, hop: 64 });
  return !!r && r.stats.frames === 1 && finiteRes(r); });

// hostile samples: real Array/numeric TypedArray only, fail closed null
ok("string input rejected null", () => L.separate("x".repeat(8192), {}) === null);
ok("array-like input rejected null", () =>
  L.separate({ length: 4096, 0: 0.1, 1: 0.1 }, SMALL) === null);
ok("DataView rejected null", () =>
  L.separate(new DataView(new ArrayBuffer(8192)), {}) === null);
ok("BigInt64Array rejected null", () =>
  L.separate(new BigInt64Array(4096).fill(1n), SMALL) === null);
ok("spoofed toStringTag BigInt rejected, tagged Float64 accepted", () => {
  const b = new BigInt64Array(4096);
  Object.defineProperty(b, Symbol.toStringTag, { value: "Float64Array" });
  const f = tone(4096);
  Object.defineProperty(f, Symbol.toStringTag, { value: "BigInt64Array" });
  return L.separate(b, SMALL) === null && finiteRes(L.separate(f, SMALL)); });
ok("revoked proxy samples -> null, no throw", () => {
  const p = Proxy.revocable(tone(4096), {}); p.revoke();
  return L.separate(p.proxy, SMALL) === null; });
ok("throwing element getter -> null, no throw", () => {
  const a = Array(4096).fill(0.1);
  Object.defineProperty(a, "0", { get() { throw new Error("x"); } });
  return L.separate(a, SMALL) === null; });
ok("length captured once (changing-length proxy)", () => {
  let reads = 0; const t = Array.from(tone(4096));
  const p = new Proxy(t, { get(o, k, r) {
    if (k === "length") { reads++; return reads === 1 ? 4096 : 999999; }
    return Reflect.get(o, k, r); } });
  const r = L.separate(p, SMALL);
  return !!r && r.tonal.length === 4096 && reads === 1; });
ok("element captured once (changing getter)", () => {
  let reads = 0; const a = Array.from(tone(4096));
  Object.defineProperty(a, "10", { get() { return reads++ === 0 ? 0.25 : -0.99; } });
  const r = L.separate(a, SMALL); return !!r && reads === 1; });
ok("non-number elements -> 0 without coercion", () => {
  const a = Array.from(tone(4096)), b = Array.from(tone(4096));
  a[0] = "0.5"; a[1] = true; a[2] = Symbol(); a[3] = 1n; a[4] = null; a[5] = NaN; a[6] = Infinity;
  b[0] = b[1] = b[2] = b[3] = b[4] = b[5] = b[6] = 0;
  return eqRes(L.separate(a, SMALL), L.separate(b, SMALL)); });
ok("huge finite samples finite out (clamp)", () =>
  finiteRes(L.separate(new Float64Array(8192).fill(1e308), {})) &&
  finiteRes(L.separate(tone(8192, 1e200), {})) &&
  finiteRes(L.separate(tone(8192, -1e308), SMALL)));
ok("length over MAX_SAMPLES -> null before element reads", () => {
  let elemReads = 0; const p = new Proxy([], { get(o, k, r) {
    if (k === "length") return 33554433;
    if (typeof k === "string" && /^\d+$/.test(k)) { elemReads++; throw new Error("elem"); }
    return Reflect.get(o, k, r); } });
  return L.separate(p, {}) === null && elemReads === 0; });
ok("spectrogram cells over MAX_CELLS -> null before element reads", () => {
  let elemReads = 0; const p = new Proxy([], { get(o, k, r) {
    if (k === "length") return 4000000;
    if (typeof k === "string" && /^\d+$/.test(k)) { elemReads++; throw new Error("elem"); }
    return Reflect.get(o, k, r); } });
  return L.separate(p, { frame: 8192, hop: 64 }) === null && elemReads === 0; });
ok("median work over MAX_WORK -> null before element reads", () => {
  let elemReads = 0; const p = new Proxy([], { get(o, k, r) {
    if (k === "length") return 8000000;
    if (typeof k === "string" && /^\d+$/.test(k)) { elemReads++; throw new Error("elem"); }
    return Reflect.get(o, k, r); } });
  return L.separate(p, { timeMedian: 65, freqMedian: 65 }) === null && elemReads === 0; });

// hostile opts: captured once, own properties only, throwing -> defaults
ok("throwing opts getters -> defaults, no throw", () => {
  const r = L.separate(tone(8192), { get frame() { throw new Error("x"); },
    get hop() { throw new Error("x"); }, get power() { throw new Error("x"); } });
  return !!r && r.stats.frame === 2048 && r.stats.hop === 512; });
ok("revoked proxy opts -> defaults, no throw", () => {
  const p = Proxy.revocable({}, {}); p.revoke();
  const r = L.separate(tone(8192), p.proxy);
  return !!r && r.stats.frame === 2048 && r.stats.hop === 512; });
ok("non-object opts -> defaults", () =>
  [null, undefined, "x", 5, Symbol(), true].every(o => {
    const r = L.separate(tone(4096), o); return !!r && r.stats.frame === 2048; }));
ok("prototype-supplied opts ignored (own properties only)", () => {
  const r = L.separate(tone(8192), Object.create({ frame: 256, hop: 64 }));
  return !!r && r.stats.frame === 2048 && r.stats.hop === 512; });
ok("Object.prototype pollution cannot supply opts", () => {
  Object.prototype.frame = 256;
  try { const r = L.separate(tone(8192), {});
    return !!r && r.stats.frame === 2048; }
  finally { delete Object.prototype.frame; } });
ok("opts fields captured exactly once", () => {
  const counts = {}; const o = {};
  for (const [k, v] of [["frame", 256], ["hop", 128], ["timeMedian", 17],
                        ["freqMedian", 17], ["power", 2]]) {
    counts[k] = 0;
    Object.defineProperty(o, k, { get() { counts[k]++; return counts[k] === 1 ? v : 999; } }); }
  const r = L.separate(tone(4096), o);
  return !!r && r.stats.frame === 256 && r.stats.hop === 128 &&
    Object.values(counts).every(c => c === 1); });

// frame/hop domains: strict integers, invalid truthy -> null, falsy -> default
ok("frame string/Symbol/BigInt/fractional/non-pow2/out-of-range -> null", () =>
  ["2048", Symbol(), 2048n, 2048.5, 1000, 128, 16384, true, {}, []]
    .every(f => L.separate(tone(4096), { frame: f }) === null));
ok("frame falsy -> default 2048 (preserved)", () =>
  [0, null, false, "", NaN, undefined].every(f => {
    const r = L.separate(tone(4096), { frame: f }); return !!r && r.stats.frame === 2048; }));
ok("hop fractional/string/Symbol/too-small/over-frame -> null", () =>
  [512.5, "512", Symbol(), 512n, 32, 4096, -64, true]
    .every(h => L.separate(tone(4096), { hop: h }) === null));
ok("hop falsy -> default 512 (preserved)", () =>
  [0, null, false, "", NaN, undefined].every(h => {
    const r = L.separate(tone(4096), { hop: h }); return !!r && r.stats.hop === 512; }));

// median/power domains: invalid -> default, oversize clamped, never NaN/throw
ok("timeMedian Symbol/string/BigInt -> default 17 equivalent", () => {
  const base = L.separate(tone(4096), SMALL);
  return [Symbol(), "17", 17n, NaN, null].every(v =>
    eqRes(L.separate(tone(4096), { ...SMALL, timeMedian: v }), base)); });
ok("freqMedian Symbol/string/BigInt -> default 17 equivalent", () => {
  const base = L.separate(tone(4096), SMALL);
  return [Symbol(), "17", 17n, NaN, null].every(v =>
    eqRes(L.separate(tone(4096), { ...SMALL, freqMedian: v }), base)); });
ok("median oversize clamped to MAX_MEDIAN equivalent", () =>
  eqRes(L.separate(tone(2048), { ...SMALL, timeMedian: 1000 }),
        L.separate(tone(2048), { ...SMALL, timeMedian: 65 })) &&
  eqRes(L.separate(tone(2048), { ...SMALL, freqMedian: 1000 }),
        L.separate(tone(2048), { ...SMALL, freqMedian: 65 })));
ok("median huge (1e9) bounded, clamped equivalent", () =>
  eqRes(L.separate(tone(512), { frame: 256, hop: 256, timeMedian: 1e9, freqMedian: 1e9 }),
        L.separate(tone(512), { frame: 256, hop: 256, timeMedian: 65, freqMedian: 65 })));
ok("median small/negative/fractional preserved transform", () =>
  eqRes(L.separate(tone(4096), { ...SMALL, timeMedian: 4 }),
        L.separate(tone(4096), { ...SMALL, timeMedian: 5 })) &&
  eqRes(L.separate(tone(4096), { ...SMALL, timeMedian: -9 }),
        L.separate(tone(4096), { ...SMALL, timeMedian: 3 })));
ok("power invalid -> default 2 equivalent", () => {
  const base = L.separate(tone(4096), SMALL);
  return [Symbol(), "2", 2n, NaN, Infinity, 0, -1, null].every(v =>
    eqRes(L.separate(tone(4096), { ...SMALL, power: v }), base)); });
ok("power oversize clamped to 8, finite (was NaN at 1e308)", () =>
  eqRes(L.separate(tone(4096), { ...SMALL, power: 1e308 }),
        L.separate(tone(4096), { ...SMALL, power: 8 })) &&
  finiteRes(L.separate(tone(8192), { power: 1e308 })));
ok("energyFrac finite and sums to ~1 on mixed signal", () => {
  const r = L.separate(tone(16384), {}); const e = r.stats.energyFrac;
  return Math.abs(e.tonal + e.transient + e.noise - 1) < 1e-12; });

console.log(`TOTAL ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
