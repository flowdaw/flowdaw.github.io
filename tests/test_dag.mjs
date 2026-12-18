// Oracle tests for flowdaw-dag.js — JSON DAG routing validator/planner.
// Run: node tests/test_dag.mjs (exit 1 on any failure)
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const D = require("../flowdaw-dag.js");
let failures = 0, total = 0;
const check = (name, ok, detail = "") => { total++; console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " (" + detail + ")" : "")); if (!ok) failures++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const node = (id, inputs = [], params = {}, type = "Gain") => ({ id, type, params, inputs });

const diamond = { version: "1.0.0", nodes: [node("src"), node("b", ["src"]), node("a", ["src"]), node("mix", ["a", "b"])] };
const plan = D.planDag(diamond);
check("diamond ok", plan.ok === true, JSON.stringify(plan.errors));
check("topo order respects edges, input-order tie-break", eq(plan.order, ["src", "b", "a", "mix"]), plan.order.join(","));
check("layers = longest-path depth", eq(plan.layers, [["src"], ["b", "a"], ["mix"]]), JSON.stringify(plan.layers));
check("deterministic repeat", eq(D.planDag(diamond), plan));
check("input not mutated", eq(diamond.nodes.map(n => n.id), ["src", "b", "a", "mix"]));

const lat = D.planDag({ version: "1", nodes: [node("s", [], { latencySamples: 10 }), node("x", ["s"], { latencySamples: 5 }), node("y", ["s"], { latencySamples: 100 }), node("m", ["x", "y"], { latencySamples: 1 })] });
check("critical-path latency = max branch", lat.ok && lat.criticalLatencySamples === 111, String(lat.criticalLatencySamples));
check("per-node earliest start", lat.startSamples.m === 110 && lat.startSamples.x === 10);

check("cycle rejected + named", (() => { const r = D.planDag({ version: "1", nodes: [node("a", ["b"]), node("b", ["a"])] }); return !r.ok && r.errors.some(e => /cycle/.test(e) && e.includes("a") && e.includes("b")) && r.order.length === 0; })());
check("self-loop rejected", !D.planDag({ version: "1", nodes: [node("a", ["a"])] }).ok);
check("duplicate id rejected", !D.planDag({ version: "1", nodes: [node("a"), node("a")] }).ok);
check("unknown input rejected", !D.planDag({ version: "1", nodes: [node("a", ["ghost"])] }).ok);
check("duplicate input rejected", !D.planDag({ version: "1", nodes: [node("s"), node("a", ["s", "s"])] }).ok);
check("missing version rejected", !D.planDag({ nodes: [node("a")] }).ok);
check("empty nodes rejected", !D.planDag({ version: "1", nodes: [] }).ok);
check("non-object / null fail closed", !D.planDag(null).ok && !D.planDag("x").ok && !D.planDag({ version: "1", nodes: [null] }).ok);
check("NaN param rejected", !D.planDag({ version: "1", nodes: [node("a", [], { gain: NaN })] }).ok);
check("negative latency rejected", !D.planDag({ version: "1", nodes: [node("a", [], { latencySamples: -1 })] }).ok);
check("allowedTypes enforced when given", !D.planDag(diamond, { allowedTypes: ["Other"] }).ok && D.planDag(diamond, { allowedTypes: ["Gain"] }).ok);
check("node cap enforced", !D.planDag({ version: "1", nodes: Array.from({ length: 513 }, (_, i) => node("n" + i)) }).ok);
check("long chain order exact", (() => { const ns = Array.from({ length: 50 }, (_, i) => node("n" + i, i ? ["n" + (i - 1)] : [])); const r = D.planDag({ version: "1", nodes: ns.slice().reverse() }); return r.ok && r.order[0] === "n0" && r.order[49] === "n49" && r.layers.length === 50; })());
check("validateDag alias agrees", D.validateDag(diamond).ok === true);

// --- hostile-input hardening (2026-12-18): fail closed, bounded, no throw ---
const noThrow = (fn) => { try { return fn(); } catch (e) { return { ok: "THREW:" + e.message, errors: [] }; } };
check("proto id plans + own startSamples + no pollution", (() => {
  const r = noThrow(() => D.planDag({ version: "1", nodes: [node("__proto__", [], { latencySamples: 7 }), node("out", ["__proto__"])] }));
  return r.ok === true && eq(r.order, ["__proto__", "out"]) &&
    Object.prototype.hasOwnProperty.call(r.startSamples, "__proto__") && r.startSamples["out"] === 7 &&
    ({}).polluted === undefined && Object.prototype.latencySamples === undefined;
})());
check("toString/constructor ids no false duplicate", (() => {
  const r = noThrow(() => D.planDag({ version: "1", nodes: [node("toString"), node("constructor", ["toString"])] }));
  return r.ok === true && eq(r.order, ["toString", "constructor"]);
})());
check("unknown input named toString rejected not crash", (() => {
  const r = noThrow(() => D.planDag({ version: "1", nodes: [node("a", ["toString"])] }));
  return r.ok === false && r.errors.some(e => /unknown node/.test(e));
})());
check("duplicate __proto__ id rejected", noThrow(() => D.planDag({ version: "1", nodes: [node("__proto__"), node("__proto__")] })).ok === false);
check("throwing getters fail closed", (() => {
  const g1 = { version: "1" }; Object.defineProperty(g1, "nodes", { get() { throw new Error("boom"); } });
  const n1 = node("a"); Object.defineProperty(n1, "params", { get() { throw new Error("boom"); } });
  const n2 = node("a"); Object.defineProperty(n2, "id", { get() { throw new Error("boom"); } });
  return [g1, { version: "1", nodes: [n1] }, { version: "1", nodes: [n2] }]
    .every(g => { const r = noThrow(() => D.planDag(g)); return r.ok === false && r.errors.length > 0; });
})());
check("throwing proxy fail closed", (() => {
  const p = new Proxy({}, { get() { throw new Error("boom"); } });
  const r = noThrow(() => D.planDag(p)); return r.ok === false;
})());
check("nested array/object NaN params rejected", (() => {
  const a = D.planDag({ version: "1", nodes: [node("a", [], { curve: [[NaN]] })] });
  const b = D.planDag({ version: "1", nodes: [node("a", [], { curve: [{ x: Infinity }] })] });
  return !a.ok && !b.ok;
})());
check("cyclic params rejected", (() => {
  const p = { gain: 1 }; p.self = p;
  return !noThrow(() => D.planDag({ version: "1", nodes: [node("a", [], p)] })).ok;
})());
check("symbol/bigint/function params rejected", (() => {
  return !D.planDag({ version: "1", nodes: [node("a", [], { g: Symbol("s") })] }).ok &&
         !D.planDag({ version: "1", nodes: [node("a", [], { g: 10n })] }).ok &&
         !D.planDag({ version: "1", nodes: [node("a", [], { g: () => 1 })] }).ok;
})());
check("huge nodes rejected bounded+fast", (() => {
  const t0 = Date.now();
  const r = D.planDag({ version: "1", nodes: Array.from({ length: 100000 }, (_, i) => node("n" + i)) });
  return !r.ok && r.errors.length <= 8 && Date.now() - t0 < 1000;
})());
check("huge params rejected bounded", (() => {
  const p = {}; for (let i = 0; i < 100000; i++) p["k" + i] = i;
  const t0 = Date.now(); const r = D.planDag({ version: "1", nodes: [node("a", [], p)] });
  return !r.ok && r.errors.length <= 8 && Date.now() - t0 < 1000;
})());
check("huge inputs/param-array rejected bounded", (() => {
  const a = D.planDag({ version: "1", nodes: [node("s"), node("a", Array.from({ length: 100000 }, () => "s"))] });
  const b = D.planDag({ version: "1", nodes: [node("a", [], { curve: new Array(100000).fill(0) })] });
  return !a.ok && a.errors.length <= 8 && !b.ok && b.errors.length <= 8;
})());
check("extreme latency rejected, max chain finite", (() => {
  const bad = D.planDag({ version: "1", nodes: [node("a", [], { latencySamples: 1e308 }), node("b", ["a"], { latencySamples: 1e308 })] });
  const ns = Array.from({ length: 512 }, (_, i) => node("n" + i, i ? ["n" + (i - 1)] : [], { latencySamples: 2147483647 }));
  const good = D.planDag({ version: "1", nodes: ns });
  return !bad.ok && good.ok && isFinite(good.criticalLatencySamples) &&
    good.criticalLatencySamples === 512 * 2147483647;
})());
check("oversize version/type rejected", (() => {
  return !D.planDag({ version: "v".repeat(10000), nodes: [node("a")] }).ok &&
         !D.planDag({ version: "1", nodes: [node("a", [], {}, "T".repeat(10000))] }).ok;
})());
check("allowedTypes bounded + non-string safe", (() => {
  const big = Array.from({ length: 100000 }, (_, i) => "T" + i);
  const t0 = Date.now(); const r = noThrow(() => D.planDag(diamond, { allowedTypes: big }));
  const r2 = noThrow(() => D.planDag(diamond, { allowedTypes: [42, null, "Gain"] }));
  return r.ok === false && Date.now() - t0 < 1000 && r2.ok === true;
})());
check("errors array bounded on many-bad graph", (() => {
  const ns = Array.from({ length: 512 }, (_, i) => node("n" + i, ["ghost" + i], { gain: NaN }));
  const r = D.planDag({ version: "1", nodes: ns });
  return !r.ok && r.errors.length <= 101;
})());
check("normal diamond startSamples values exact", (() => {
  const r = D.planDag({ version: "1", nodes: [node("s", [], { latencySamples: 3 }), node("m", ["s"], { latencySamples: 4 })] });
  return r.ok && r.startSamples.s === 0 && r.startSamples.m === 3 && r.criticalLatencySamples === 7;
})());
console.log(`TOTAL ${total - failures}/${total} PASS, FAILs=${failures}`);
process.exit(failures ? 1 : 0);
