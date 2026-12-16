// Oracle tests for flowdaw-sequencer.js (pure core, no DOM).
// Run: node tests/test_sequencer.mjs   (exit 1 on any failure)
// Expected values below were computed independently of the implementation:
// timing from 60/(bpm*4) and triplet-swing delay = swing*stepDur/3 on odd
// steps; Euclidean from ((i*pulses) mod steps) < pulses; random pattern from
// a Python re-implementation of mulberry32 + the documented draw order.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
let failures = 0, total = 0;
const check = (name, ok, detail = "") => {
  total++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " (" + detail + ")" : ""));
  if (!ok) failures++;
};
const near = (a, b, eps = 1e-12) => Math.abs(a - b) <= eps;
const bits = (steps) => steps.map((s) => (s.on ? "1" : "0")).join("");

let S;
try { S = require("../flowdaw-sequencer.js"); }
catch (e) { console.log("FAIL module loads: " + e.message); process.exit(1); }

// --- presence / shape ---
check("exports lanes kick/snare/hat/clap",
  JSON.stringify(S.LANES) === '["kick","snare","hat","clap"]');
check("no DOM / unseeded randomness / foreign refs in source", (() => {
  const src = readFileSync(new URL("../flowdaw-sequencer.js", import.meta.url), "utf8");
  return !/document|window|Math\.random|Date\.now/.test(src) &&
         !new RegExp("q" + "leebo", "i").test(src);
})());

// --- pattern basics: toggle / velocity / accent ---
{
  const p = new S.DrumPattern();
  check("default length 16, all off, velocity 0.8",
    p.length === 16 && S.LANES.every((l) => bits(p.steps(l)) === "0".repeat(16)) &&
    p.getStep("kick", 0).velocity === 0.8 && p.getStep("kick", 0).accent === false);
  check("toggle on returns true and sets step", p.toggle("kick", 0) === true && p.getStep("kick", 0).on);
  check("toggle off returns false", p.toggle("kick", 0) === false && !p.getStep("kick", 0).on);
  p.setStep("snare", 4, { on: true, velocity: 0.5, accent: true });
  check("setStep velocity+accent", p.getStep("snare", 4).velocity === 0.5 && p.getStep("snare", 4).accent);
  check("effective velocity accent boost 0.5*1.25=0.625",
    near(S.effectiveVelocity(p.getStep("snare", 4)), 0.625));
  check("effective velocity capped at 1 (0.9*1.25)",
    S.effectiveVelocity({ on: true, velocity: 0.9, accent: true }) === 1);
  check("effective velocity 0 when off",
    S.effectiveVelocity({ on: false, velocity: 0.9, accent: true }) === 0);
  p.setVelocity("hat", 2, 2.5); p.setAccent("hat", 2, true);
  check("setVelocity clamps to 1", p.getStep("hat", 2).velocity === 1);
  p.setVelocity("hat", 2, -3);
  check("setVelocity clamps to 0", p.getStep("hat", 2).velocity === 0);
  // leak: returned step/steps are copies
  const s = p.getStep("snare", 4); s.on = false; s.velocity = 0;
  const arr = p.steps("snare"); arr[4].on = false; arr.length = 0;
  check("leak: mutating returned copies does not affect pattern",
    p.getStep("snare", 4).on && p.getStep("snare", 4).velocity === 0.5 && p.steps("snare").length === 16);
  // programmer errors throw (data sanitisation below never does)
  for (const [name, fn] of [
    ["bad lane throws", () => p.toggle("tom", 0)],
    ["index 16 of 16 throws", () => p.toggle("kick", 16)],
    ["negative index throws", () => p.toggle("kick", -1)],
    ["fractional index throws", () => p.toggle("kick", 1.5)],
    ["__proto__ lane throws", () => p.toggle("__proto__", 0)],
  ]) { let threw = false; try { fn(); } catch { threw = true; } check(name, threw); }
}

// --- length 16/32 ---
{
  const p = new S.DrumPattern();
  p.setStep("kick", 15, { on: true });
  p.setLength(32);
  check("16->32 keeps steps, pads off", p.length === 32 && p.getStep("kick", 15).on &&
    bits(p.steps("kick")) === "0".repeat(15) + "1" + "0".repeat(16));
  p.setStep("kick", 31, { on: true });
  p.setLength(16);
  check("32->16 truncates", p.length === 16 && bits(p.steps("kick")) === "0".repeat(15) + "1");
  let threw = false; try { p.setLength(24); } catch { threw = true; }
  check("setLength(24) throws", threw && p.length === 16);
  check("constructor length 32", new S.DrumPattern({ length: 32 }).length === 32);
  check("constructor hostile length defaults 16", new S.DrumPattern({ length: "x" }).length === 16);
}

// --- copy / clear ---
{
  const p = new S.DrumPattern({ length: 32 });
  p.setStep("kick", 0, { on: true, velocity: 0.7 });
  p.setStep("kick", 4, { on: true });
  const c = p.clone();
  c.toggle("kick", 0);
  check("clone is deep-independent", p.getStep("kick", 0).on && !c.getStep("kick", 0).on &&
    c.getStep("kick", 4).on && c.length === 32);
  p.copyLane("kick", "clap");
  check("copyLane copies steps", bits(p.steps("clap")) === bits(p.steps("kick")));
  p.copyFirstHalfToSecond();
  check("copyFirstHalfToSecond mirrors bar", p.getStep("kick", 16).on && p.getStep("kick", 20).on);
  p.clear("kick");
  check("clear(lane) only that lane", bits(p.steps("kick")) === "0".repeat(32) && p.getStep("clap", 0).on);
  p.clear();
  check("clear() all lanes", S.LANES.every((l) => bits(p.steps(l)) === "0".repeat(32)));
  const q = new S.DrumPattern(); let threw = false;
  try { q.copyFirstHalfToSecond(); } catch { threw = true; }
  check("copyFirstHalfToSecond on 16 throws", threw);
  // JSON round-trip
  p.setStep("hat", 3, { on: true, velocity: 0.33, accent: true });
  const r = S.DrumPattern.fromJSON(JSON.parse(JSON.stringify(p)));
  check("JSON round-trip exact", JSON.stringify(r.toJSON()) === JSON.stringify(p.toJSON()));
}

// --- BPM / swing exact math ---
{
  check("step duration 120bpm = 0.125s", S.stepDurationSeconds(120) === 0.125);
  check("step duration 60bpm = 0.25s", S.stepDurationSeconds(60) === 0.25);
  check("step duration 174bpm = 60/696", near(S.stepDurationSeconds(174), 60 / 696));
  check("metamorphic: doubling bpm halves duration",
    near(S.stepDurationSeconds(180), S.stepDurationSeconds(90) / 2));
  check("bpm clamp [20,300]", S.stepDurationSeconds(1) === S.stepDurationSeconds(20) &&
    S.stepDurationSeconds(9999) === S.stepDurationSeconds(300));
  check("bpm hostile -> 120", [NaN, Infinity, -Infinity, "fast", null, undefined, {}, Symbol("x"), 10n]
    .every((v) => S.stepDurationSeconds(v) === 0.125));
  check("straight step times 120bpm", [0, 1, 2, 3].every((i) =>
    S.stepTimeSeconds(i, 120, 0) === i * 0.125));
  check("full triplet swing: step1 = 1/6, step3 = 5/12",
    near(S.stepTimeSeconds(1, 120, 1), 1 / 6) && near(S.stepTimeSeconds(3, 120, 1), 5 / 12));
  check("swing never moves even steps", [0, 2, 4, 14].every((i) =>
    S.stepTimeSeconds(i, 120, 1) === i * 0.125));
  check("swing monotonic in amount, odd step only",
    S.stepTimeSeconds(1, 120, 0.25) < S.stepTimeSeconds(1, 120, 0.5) &&
    near(S.stepTimeSeconds(1, 120, 0.5), 0.125 + 0.5 * 0.125 / 3));
  check("swing clamps [0,1], hostile -> 0",
    S.stepTimeSeconds(1, 120, 5) === S.stepTimeSeconds(1, 120, 1) &&
    S.stepTimeSeconds(1, 120, -1) === 0.125 &&
    S.stepTimeSeconds(1, 120, NaN) === 0.125);
  check("swung odd step stays before next even step (all swing)",
    [0, 0.5, 1].every((w) => S.stepTimeSeconds(1, 120, w) < S.stepTimeSeconds(2, 120, w)));
  check("pattern duration 16 @120 = 2s, 32 = 4s",
    S.patternDurationSeconds(16, 120) === 2 && S.patternDurationSeconds(32, 120) === 4);
  check("hostile step index sanitised finite",
    [NaN, -5, Infinity, "x", null].every((v) => Number.isFinite(S.stepTimeSeconds(v, 120, 0.5))) &&
    S.stepTimeSeconds(-5, 120, 0) === 0);
}

// --- schedule ---
{
  const p = new S.DrumPattern();
  p.setStep("kick", 0, { on: true, velocity: 1 });
  p.setStep("snare", 4, { on: true, velocity: 0.5, accent: true });
  p.setStep("hat", 1, { on: true, velocity: 0.4 });
  const ev = S.schedule(p, { bpm: 120, swing: 1, startTime: 10 });
  check("schedule events sorted, exact times/velocities",
    ev.length === 3 && ev[0].lane === "kick" && ev[0].time === 10 && ev[0].velocity === 1 &&
    ev[1].lane === "hat" && near(ev[1].time, 10 + 1 / 6) && ev[1].velocity === 0.4 &&
    ev[2].lane === "snare" && ev[2].time === 10.5 && near(ev[2].velocity, 0.625) && ev[2].accent === true,
    JSON.stringify(ev));
  const ev2 = S.schedule(p, { bpm: 120, loops: 2 });
  check("schedule loops offset by pattern duration",
    ev2.length === 6 && ev2[3].time === 2 && ev2[3].step === 0 && ev2[3].loop === 1);
  check("schedule hostile options finite",
    S.schedule(p, { bpm: NaN, swing: "x", startTime: -99, loops: 1e9 })
      .every((e) => Number.isFinite(e.time) && e.time >= 0));
  check("schedule empty pattern -> []", S.schedule(new S.DrumPattern(), {}).length === 0);
  check("schedule hostile pattern -> [] or sanitised",
    Array.isArray(S.schedule(null, {})) && S.schedule(null, {}).length === 0);
}

// --- Euclidean ---
{
  const e = (p, s, r) => S.euclidean(p, s, r).map((b) => (b ? "1" : "0")).join("");
  check("E(3,8)=10010010", e(3, 8) === "10010010");
  check("E(5,8)=10101101", e(5, 8) === "10101101");
  check("E(4,16) four-on-floor", e(4, 16) === "1000100010001000");
  check("E(7,16)", e(7, 16) === "1001010100101010");
  check("E(0,16) none, E(16,16) all", e(0, 16) === "0".repeat(16) && e(16, 16) === "1".repeat(16));
  check("E pulses clamp >steps, negative", e(99, 8) === "1".repeat(8) && e(-2, 8) === "0".repeat(8));
  check("E rotation right by 1", e(4, 16, 1) === "0100010001000100");
  check("E rotation wraps / negative", e(4, 16, 17) === e(4, 16, 1) && e(4, 16, -1) === e(4, 16, 15));
  // maximal evenness: gaps between pulses differ by at most 1
  let even = true;
  for (let steps = 1; steps <= 32; steps++) for (let pulses = 1; pulses < steps; pulses++) {
    const pat = S.euclidean(pulses, steps);
    if (pat.filter(Boolean).length !== pulses) even = false;
    const idx = pat.map((b, i) => (b ? i : -1)).filter((i) => i >= 0);
    const gaps = idx.map((v, k) => (idx[(k + 1) % idx.length] - v + steps) % steps || steps);
    if (Math.max(...gaps) - Math.min(...gaps) > 1) even = false;
  }
  check("E pulse count exact + maximally even for all steps<=32", even);
  check("E hostile args sanitised", Array.isArray(S.euclidean(NaN, NaN)) &&
    S.euclidean(3, 0).length === 16 && S.euclidean("x", "y").every((b) => b === false));
  const p = new S.DrumPattern();
  p.applyEuclidean("kick", 4);
  check("applyEuclidean to lane", bits(p.steps("kick")) === "1000100010001000");
  p.applyEuclidean("hat", 5, { rotation: 2, velocity: 0.6 });
  check("applyEuclidean rotation+velocity",
    bits(p.steps("hat")) === e(5, 16, 2) &&
    p.steps("hat").filter((s) => s.on).every((s) => s.velocity === 0.6));
}

// --- seeded random (oracle: Python mulberry32, seed 42, density 0.5) ---
{
  const p = new S.DrumPattern();
  p.randomize({ seed: 42, density: 0.5 });
  const expect = {
    kick: "0110010100111001", snare: "1100110110010110",
    hat: "1100101011001100", clap: "1100101011100110",
  };
  check("random seed42 density0.5 exact oracle pattern",
    S.LANES.every((l) => bits(p.steps(l)) === expect[l]),
    S.LANES.map((l) => l + "=" + bits(p.steps(l))).join(" "));
  check("random seed42 kick velocities oracle",
    p.steps("kick").filter((s) => s.on).every((s, i) =>
      near(s.velocity, [0.93361, 0.786967, 0.662466, 0.638764, 0.761852, 0.816546, 0.577802, 0.627852][i], 1e-6)));
  check("random seed42 accents oracle (kick step11, snare 1+13)",
    p.getStep("kick", 11).accent && p.getStep("snare", 1).accent && p.getStep("snare", 13).accent &&
    S.LANES.every((l) => p.steps(l).filter((s) => s.accent).length ===
      (l === "kick" ? 1 : l === "snare" ? 2 : 0)));
  const q = new S.DrumPattern(); q.randomize({ seed: 42, density: 0.5 });
  check("random deterministic repeat identical", JSON.stringify(q.toJSON()) === JSON.stringify(p.toJSON()));
  const r = new S.DrumPattern(); r.randomize({ seed: 43, density: 0.5 });
  check("random different seed differs", JSON.stringify(r.toJSON()) !== JSON.stringify(p.toJSON()));
  const z = new S.DrumPattern(); z.randomize({ seed: 7, density: 0 });
  const o = new S.DrumPattern(); o.randomize({ seed: 7, density: 1 });
  check("density 0 = none, 1 = all",
    S.LANES.every((l) => bits(z.steps(l)) === "0".repeat(16)) &&
    S.LANES.every((l) => bits(o.steps(l)) === "1".repeat(16)));
  const d = new S.DrumPattern();
  d.randomize({ seed: 9, density: { kick: 1, snare: 0, hat: 0.5, clap: NaN } });
  check("per-lane density, hostile lane density -> default finite",
    bits(d.steps("kick")) === "1".repeat(16) && bits(d.steps("snare")) === "0".repeat(16) &&
    d.steps("clap").every((s) => Number.isFinite(s.velocity)));
  const h = new S.DrumPattern(); h.randomize({ seed: NaN, density: "x" });
  const h2 = new S.DrumPattern(); h2.randomize({ seed: NaN, density: "x" });
  check("hostile seed/density still deterministic + finite",
    JSON.stringify(h.toJSON()) === JSON.stringify(h2.toJSON()));
  check("random velocities in [0.55,1] when on",
    S.LANES.every((l) => o.steps(l).every((s) => s.velocity >= 0.55 && s.velocity <= 1)));
}

// --- hostile sanitisation (fromJSON / sanitizePattern never throw) ---
{
  const hostile = [null, undefined, 42, "x", [], {}, { length: 999 },
    { length: 32, lanes: null }, { lanes: { kick: "nope" } },
    { lanes: { kick: [{ on: true, velocity: NaN }, { on: "yes", velocity: 99 },
      { on: 1, velocity: -5, accent: "true" }, null, 7, { on: true, velocity: Infinity }] } },
    JSON.parse('{"length":16,"lanes":{"__proto__":{"polluted":true},"kick":[{"on":true}]}}'),
    { lanes: { kick: Array(100000).fill({ on: true }) } },
    { get lanes() { throw new Error("boom"); } },
    { lanes: { kick: [{ on: true, velocity: Symbol("v") }, { on: true, velocity: 10n }] } },
  ];
  let ok = true, detail = "";
  for (const h of hostile) {
    try {
      const p = S.DrumPattern.fromJSON(h);
      if (![16, 32].includes(p.length)) { ok = false; detail = "length"; }
      for (const l of S.LANES) for (const s of p.steps(l))
        if (typeof s.on !== "boolean" || !Number.isFinite(s.velocity) ||
            s.velocity < 0 || s.velocity > 1 || typeof s.accent !== "boolean")
          { ok = false; detail = "step " + JSON.stringify(s); }
      if (S.schedule(p, { bpm: 120 }).some((e) => !Number.isFinite(e.time) || !Number.isFinite(e.velocity)))
        { ok = false; detail = "schedule"; }
    } catch (err) { ok = false; detail = String(err); }
  }
  check("hostile fromJSON always yields valid pattern, never throws", ok, detail);
  check("no prototype pollution", ({}).polluted === undefined);
  const p = S.DrumPattern.fromJSON(hostile[9]);
  check("strict on/accent coercion, velocity clamp/default",
    p.getStep("kick", 0).on && p.getStep("kick", 0).velocity === 0.8 &&
    !p.getStep("kick", 1).on && p.getStep("kick", 1).velocity === 1 &&
    p.getStep("kick", 2).on && p.getStep("kick", 2).velocity === 0 && !p.getStep("kick", 2).accent &&
    p.getStep("kick", 5).velocity === 0.8);
  check("sanitizePattern returns plain valid data",
    S.sanitizePattern(null).length === 16 &&
    S.sanitizePattern({ length: 32 }).lanes.hat.length === 32);
}

console.log(`\n${total - failures}/${total} passed`);
process.exit(failures ? 1 : 0);
