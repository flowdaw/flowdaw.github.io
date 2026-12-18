// Oracle: Album Montage hostile hardening. Presence/efficacy/leak.
// Run: node tests/test_album.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const A = require("../flowdaw-album.js");
let failures = 0, total = 0;
const check = (n, ok, d = "") => { total++; console.log((ok ? "PASS " : "FAIL ") + n + (d ? " (" + d + ")" : "")); if (!ok) failures++; };
const noThrow = (n, fn, pred) => { try { const r = fn(); check(n, pred(r), JSON.stringify(r)?.slice(0, 120)); } catch (e) { check(n, false, "THROW " + e.message); } };
const T = (o = {}) => ({ name: "T", lufs: -20, truePeakDb: -10, durationSec: 180, ...o });

// efficacy: normal exact arithmetic preserved
{
  const r = A.montage([T(), T({ name: "B", lufs: -20, truePeakDb: -0.5 })], { targetLufs: -14, ceilingDbTp: -1 });
  check("normal gains exact", r.rows[0].gainDb === 6 && r.rows[0].lufsAfter === -14 && r.rows[1].gainDb === -0.5 && r.rows[1].capped === true);
  check("reversible exact", r.rows.every(x => x.inverseGainDb === -x.gainDb && x.lufsAfter + x.inverseGainDb === x.lufsBefore));
  check("ceiling never exceeded", r.rows.every(x => x.truePeakAfterDb <= -1 + 1e-12));
  check("report totals", r.report.trackCount === 2 && r.report.totalDurationSec === 360 && r.report.cappedCount === 1);
  check("deterministic", JSON.stringify(A.montage([T()], {})) === JSON.stringify(A.montage([T()], {})));
  check("input unmutated", (() => { const t = T(); A.montage([t], {}); return !("gainDb" in t) && t.lufs === -20; })());
}
// hostile: throwing getters / proxies fail closed or default, never throw
noThrow("opts getter -> defaults", () => A.montage([T()], Object.defineProperty({}, "targetLufs", { get() { throw new Error("x"); } })),
  r => r && r.report.targetLufs === -14);
noThrow("track lufs getter -> null", () => A.montage([Object.defineProperty({ truePeakDb: -3 }, "lufs", { get() { throw new Error("x"); } })], {}), r => r === null);
noThrow("name getter -> null", () => A.montage([Object.defineProperty({ lufs: -20, truePeakDb: -3 }, "name", { get() { throw new Error("x"); } })], {}), r => r === null);
noThrow("revoked proxy tracks -> null", () => { const p = Proxy.revocable([], {}); p.revoke(); return A.montage(p.proxy, {}); }, r => r === null);
noThrow("symbol/bigint/string opts -> defaults", () => [Symbol("s"), 1n, "x", null].map(o => A.montage([T()], o).report.targetLufs),
  r => r.every(v => v === -14));
noThrow("changing lufs getter captured once, ceiling held", () => {
  let n = 0; const t = { truePeakDb: -30, get lufs() { return n++ ? -100 : -20; } };
  return A.montage([t], {}).rows[0];
}, r => r.lufsBefore === -20 && r.gainDb === 6 && r.truePeakAfterDb <= -1);
// hostile: impossible domains rejected / clamped, all outputs finite
check("extreme lufs/TP rejected", A.montage([T({ lufs: 1e308 })], {}) === null && A.montage([T({ truePeakDb: -1e308 })], {}) === null &&
  A.montage([T({ lufs: 21 })], {}) === null && A.montage([T({ lufs: -121 })], {}) === null);
noThrow("extreme target/ceiling clamped finite", () => A.montage([T()], { targetLufs: 1e308, ceilingDbTp: 1e308 }),
  r => r && Number.isFinite(r.rows[0].gainDb) && r.report.targetLufs <= 6 && r.report.ceilingDbTp <= 6);
check("boundary domains accepted", !!A.montage([T({ lufs: -120, truePeakDb: 20 })], {}) && !!A.montage([T({ lufs: 20, truePeakDb: -120 })], {}));
check("coerced types rejected", A.montage([T({ lufs: "-20" })], {}) === null && A.montage([T({ lufs: true })], {}) === null &&
  A.montage([T({ lufs: Symbol("s") })], {}) === null);
check("duration neg/huge -> null, total finite", (() => {
  const r = A.montage([T({ durationSec: -999 }), T({ durationSec: 1e308 }), T({ durationSec: 86400 })], {});
  return r.rows[0].durationSec === null && r.rows[1].durationSec === null && r.report.totalDurationSec === 86400;
})());
check("spread finite at domain edges", (() => {
  const r = A.montage([T({ lufs: -120 }), T({ lufs: 20 })], {});
  return Number.isFinite(r.report.spreadBeforeDb) && r.report.spreadBeforeDb === 140;
})());
// name leak: control chars stripped, length capped, report lines exact
check("name newline cannot spoof report line", (() => {
  const r = A.montage([T({ name: "A\nFAKE: 0 LUFS" })], {});
  return !r.rows[0].name.includes("\n") && A.reportText(r).split("\n").length === 2;
})());
check("name capped 120", A.montage([T({ name: "x".repeat(100000) })], {}).rows[0].name.length === 120);
check("empty/control name -> Track N", A.montage([T({ name: "\n\t" })], {}).rows[0].name === "Track 1");
// reportText hostile: never throws, empty on invalid
noThrow("reportText hostile shapes -> empty", () => [null, {}, { rows: [{ name: "x" }], report: {} },
  { rows: { length: 1 }, report: {} }, { rows: [], report: {} }, "x", Symbol("s")].map(x => A.reportText(x)),
  r => r.every(v => v === ""));
noThrow("reportText throwing getter -> empty", () => A.reportText(Object.defineProperty({}, "rows", { get() { throw new Error("x"); } })), r => r === "");
check("reportText normal lines", A.reportText(A.montage([T(), T({ name: "B" })], {})).split("\n").length === 3);
check("VERSION exported", A.VERSION === "1.1.0" && A.MAX_TRACKS === 64);
noThrow("reportText growing-length proxy bounded", () => {
  let reads = 0; const row = { name: "T", lufsBefore: -20, lufsAfter: -14, gainDb: 6, truePeakAfterDb: -4, capped: false };
  const rows = new Proxy([row], { get(t, k) { if (k === "length") return ++reads > 5000 ? reads : 1 + reads; return row; } });
  return A.reportText({ rows, report: { targetLufs: -14, ceilingDbTp: -1, trackCount: 1, cappedCount: 0, spreadBeforeDb: 0, spreadAfterDb: 0 } }).split("\n").length;
}, r => r <= 65);
check("name unicode separators/bidi stripped", (() => {
  const n = A.montage([T({ name: "A\u2028B\u2029C\u0085D\u202eE" })], {}).rows[0].name;
  return !/[\u0085\u2028\u2029\u202a-\u202e]/.test(n);
})());
check("reportText forged header rejected", A.reportText({ rows: [{ name: "T", lufsBefore: -20, lufsAfter: -14, gainDb: 6, truePeakAfterDb: -4, capped: false }],
  report: { targetLufs: -14, ceilingDbTp: -1, trackCount: 999, cappedCount: -5, spreadBeforeDb: -99, spreadAfterDb: 0 } }) === "");
console.log(`TOTAL ${total - failures}/${total} PASS, FAILs=${failures}`);
process.exit(failures ? 1 : 0);
// verifier round: reportText length captured once, unicode separators, forged header
