// Oracle: Run verify master must verify the ACTUAL master (measured
// LUFS/TP/crest/corr/DC/clipping via FlowDAWValidation) plus formula
// self-test, fail-closed with no audio. Regression for Manager report
// 2026-12-17: old "Run verify meter" only self-tested formulas on
// synthetic signals and never measured his master.
// Run: node tests/test_verify_master.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Validation = require("../flowdaw-validation.js");
const VerifyMaster = require("../flowdaw-verify-master.js");

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " (" + detail + ")" : ""));
  if (!ok) failures++;
};
const sr = 48000;
const formulaOk = [{ name: "formula A", ok: true, detail: "1.0" }];
const formulaBad = [{ name: "formula A", ok: false, detail: "broken" }];

// 1. No audio: FAIL, never fake PASS, says nothing verified.
{
  const r = VerifyMaster.verifyMaster({ channels: null, sr, label: "none", formulaChecks: formulaOk, validation: Validation });
  check("no audio FAILs closed", r.status === "FAIL" && r.checks.some(c => c.id === "master.input" && c.status === "FAIL"), r.status);
}
// 2. Hot/clipping master: measured FAIL with true-peak + clipping detail.
{
  const n = sr * 2, hot = [new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) { const v = 1.4 * Math.sin(2 * Math.PI * 997 * i / sr); hot[0][i] = v; hot[1][i] = v; }
  const r = VerifyMaster.verifyMaster({ channels: hot, sr, label: "processed output", formulaChecks: formulaOk, validation: Validation });
  const tp = r.checks.find(c => c.id === "master.truePeak");
  const clip = r.checks.find(c => c.id === "master.clipping");
  check("hot master FAILs measured", r.status === "FAIL" && tp && tp.status === "FAIL" && clip && clip.status === "FAIL",
    (tp ? tp.detail : "?") + "; " + (clip ? clip.detail : "?"));
  check("metrics measured not invented", r.metrics && r.metrics.truePeakDb > 0 && r.metrics.lufs > -14,
    "TP " + r.metrics.truePeakDb.toFixed(2) + " LUFS " + r.metrics.lufs.toFixed(2));
}
// 3. Formula failure dominates even with a clean master.
{
  const n = sr * 2, clean = [new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) { const v = 0.2 * Math.sin(2 * Math.PI * 997 * i / sr); clean[0][i] = v; clean[1][i] = v; }
  const r = VerifyMaster.verifyMaster({ channels: clean, sr, label: "processed output", formulaChecks: formulaBad, validation: Validation });
  check("formula FAIL dominates", r.status === "FAIL" && r.checks[0].status === "FAIL", r.status);
}
// 4. Silence master: LUFS FAIL (below gate), not PASS.
{
  const sil = [new Float32Array(sr), new Float32Array(sr)];
  const r = VerifyMaster.verifyMaster({ channels: sil, sr, label: "processed output", formulaChecks: formulaOk, validation: Validation });
  check("silence master FAILs LUFS", r.status === "FAIL" && r.checks.some(c => c.id === "master.lufs" && c.status === "FAIL"), r.status);
}
// 5. Missing validation module: FAIL named, no throw.
{
  const r = VerifyMaster.verifyMaster({ channels: [new Float32Array(100)], sr, label: "x", formulaChecks: formulaOk, validation: null });
  check("missing validation FAILs named", r.status === "FAIL" && r.checks.some(c => /validation module missing/.test(c.detail)), r.status);
}
// 6. Deterministic: same input twice, identical status+details.
{
  const n = sr, a = [new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) { const v = 0.3 * Math.sin(2 * Math.PI * 440 * i / sr); a[0][i] = v; a[1][i] = 0.9 * v; }
  const r1 = VerifyMaster.verifyMaster({ channels: a, sr, label: "processed output", formulaChecks: formulaOk, validation: Validation });
  const r2 = VerifyMaster.verifyMaster({ channels: a, sr, label: "processed output", formulaChecks: formulaOk, validation: Validation });
  check("deterministic repeat", JSON.stringify(r1) === JSON.stringify(r2), r1.status);
  check("label carried through", r1.label === "processed output" && r1.checks.length >= 8, r1.checks.length + " checks");
}
console.log(failures ? failures + " FAIL" : "ALL PASS");
process.exit(failures ? 1 : 0);
