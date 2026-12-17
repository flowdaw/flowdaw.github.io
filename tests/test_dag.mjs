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
console.log(`TOTAL ${total - failures}/${total} PASS, FAILs=${failures}`);
process.exit(failures ? 1 : 0);
