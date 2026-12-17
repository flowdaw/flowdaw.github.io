import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const H = require("../flowdaw-health.js");
let failures = 0, total = 0;
const check = (n, ok, d = "") => { total++; console.log((ok ? "PASS " : "FAIL ") + n + (d ? " (" + d + ")" : "")); if (!ok) failures++; };
const good = { lufs: -14, targetLufs: -14, truePeakDb: -1.2, crestDb: 10, correlation: 0.6, barkDeviationDb: 1 };
const g = H.healthScore(good);
check("ideal metrics score 100 PASS", g.score === 100 && g.grade === "PASS" && !g.listenRequired, String(g.score));
check("house metric labelled", g.houseMetric === true);
const loud = H.healthScore({ ...good, lufs: -8 });
check("6 LU over target penalised", loud.score < 100 && loud.components.loudness.score === 0, String(loud.score));
const clip = H.healthScore({ ...good, truePeakDb: 0.5 });
check("true peak over ceiling penalised hard", clip.components.truePeak.score === 10, String(clip.components.truePeak.score));
const anti = H.healthScore({ ...good, correlation: -0.9 });
check("antiphase correlation component 0", anti.components.correlation.score === 0);
const squashed = H.healthScore({ ...good, crestDb: 2 });
check("crest 2dB component 25", squashed.components.crest.score === 25);
const missing = H.healthScore({ lufs: -14 });
check("missing metrics UNKNOWN fail-closed", missing.score === null && missing.grade === "UNKNOWN" && missing.listenRequired && missing.unknown.length === 5);
const nan = H.healthScore({ ...good, lufs: NaN });
check("NaN metric UNKNOWN not fake pass", nan.score === null && nan.unknown.includes("loudness"));
const mid = H.healthScore({ lufs: -16, targetLufs: -14, truePeakDb: -0.5, crestDb: 6, correlation: 0.1, barkDeviationDb: 3 });
check("mid metrics WARN/FAIL + listen", mid.grade !== "PASS" && mid.listenRequired, mid.grade + " " + mid.score);
check("weights sum to 1", Math.abs(H.COMPONENTS.reduce((s, c) => s + c.weight, 0) - 1) < 1e-9);
check("deterministic", H.healthScore(good).score === H.healthScore(good).score);
// Hostile hardening (2026-12-17): prototype/array metrics, getter traps,
// physically impossible domains, mutable registry leak. Fail-closed UNKNOWN.
const unk = (m, key) => { try { const r = H.healthScore(m);
  return r.score === null && r.grade === "UNKNOWN" && r.listenRequired &&
    (key === undefined || r.unknown.includes(key)); } catch (e) { return false; } };
check("inherited metrics UNKNOWN (no prototype PASS)", unk(Object.create(good)));
check("array-with-metrics UNKNOWN", unk(Object.assign([], good)));
check("string/number/symbol metrics UNKNOWN", unk("abc") && unk(5) && unk(Symbol("x")) && unk(true));
check("correlation 1e200 UNKNOWN", unk({ ...good, correlation: 1e200 }, "correlation"));
check("correlation 2 / -2 UNKNOWN", unk({ ...good, correlation: 2 }, "correlation") &&
  unk({ ...good, correlation: -2 }, "correlation"));
check("correlation exactly +-1 valid", !unk({ ...good, correlation: 1 }) && !unk({ ...good, correlation: -1 }));
check("crest negative UNKNOWN", unk({ ...good, crestDb: -5 }, "crest"));
check("crest 1e200 UNKNOWN", unk({ ...good, crestDb: 1e200 }, "crest"));
check("bark negative UNKNOWN (mean |dev| >= 0)", unk({ ...good, barkDeviationDb: -1 }, "bark"));
check("lufs=target=1e200 UNKNOWN not PASS", unk({ ...good, lufs: 1e200, targetLufs: 1e200 }, "loudness"));
check("truePeak -1e200 UNKNOWN", unk({ ...good, truePeakDb: -1e200 }, "truePeak"));
check("dB boundary +-400 valid, 401 UNKNOWN", !unk({ ...good, lufs: -400, targetLufs: -400 }) &&
  unk({ ...good, lufs: 401, targetLufs: 401 }, "loudness"));
check("string/boxed/bigint metric UNKNOWN", unk({ ...good, lufs: "-14" }, "loudness") &&
  unk({ ...good, lufs: new Number(-14) }, "loudness") && unk({ ...good, lufs: 14n }, "loudness"));
check("throwing getter UNKNOWN no throw", unk(Object.defineProperty({ ...good }, "lufs",
  { get() { throw new Error("boom"); } }), "loudness"));
{ let reads = 0; const m = Object.defineProperty({ ...good }, "lufs",
    { get() { reads++; return -14; } });
  const r = H.healthScore(m);
  check("getter read exactly once, score 100", reads === 1 && r.score === 100, "reads=" + reads); }
{ const inp = { ...good }; const snap = JSON.stringify(inp); H.healthScore(inp);
  check("input not mutated", JSON.stringify(inp) === snap); }
{ const rev = Proxy.revocable({ ...good }, {}); rev.revoke();
  check("revoked proxy metrics UNKNOWN no throw", unk(rev.proxy)); }
check("COMPONENTS + entries + api frozen", Object.isFrozen(H) && Object.isFrozen(H.COMPONENTS) &&
  H.COMPONENTS.every(c => Object.isFrozen(c)));
try { H.COMPONENTS[0].weight = 99; } catch (e) { /* strict throw ok */ }
try { H.COMPONENTS.push({ key: "x", weight: 1, ideal: "", score: () => 100 }); } catch (e) { /* ok */ }
check("registry mutation no leak (score still 100)", H.healthScore(good).score === 100,
  String(H.healthScore(good).score));
console.log(`TOTAL ${total - failures}/${total} FAILs=${failures}`);
process.exit(failures ? 1 : 0);
