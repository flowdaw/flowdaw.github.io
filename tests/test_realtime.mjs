import { createRequire } from "module";
import { readFileSync } from "fs";
const RT = createRequire(import.meta.url)("../flowdaw-realtime.js");
let pass = 0, fail = 0;
const ok = (n, c) => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + n); };
const near = (a, b, e = 1e-12) => Math.abs(a - b) <= e;

// ---- Mock AudioContext oracle -------------------------------------------
// Records every connection, every scheduled param event, and every direct
// .value assignment, so "click-free ramp, not instant" is proven from the
// event log rather than trusted from the module's own claims.
class MockParam {
  constructor(name) {
    this.name = name; this.events = []; this.directSets = [];
    let v = 0;
    Object.defineProperty(this, "value", {
      get: () => v,
      set: (nv) => { this.directSets.push(nv); v = nv; }
    });
  }
  setValueAtTime(value, t) { this.events.push({ kind: "setValueAtTime", value, t }); }
  setTargetAtTime(value, t, tau) { this.events.push({ kind: "setTargetAtTime", value, t, tau }); }
  targets() { return this.events.filter(e => e.kind === "setTargetAtTime"); }
}
class MockNode {
  constructor(kind) {
    this.kind = kind; this.connections = []; this.disconnects = [];
    if (kind === "gain") this.gain = new MockParam("gain");
    if (kind === "biquad") {
      this.frequency = new MockParam("frequency"); this.gain = new MockParam("gain");
      this.Q = new MockParam("Q"); this.type = "lowpass";
    }
    if (kind === "compressor") {
      this.threshold = new MockParam("threshold"); this.ratio = new MockParam("ratio");
      this.attack = new MockParam("attack"); this.release = new MockParam("release");
      this.knee = new MockParam("knee");
    }
    if (kind === "analyser") { this.fftSize = 2048; this.smoothingTimeConstant = 0.8; }
  }
  connect(dest) { this.connections.push(dest); return dest; }
  disconnect(arg) { this.disconnects.push(arg === undefined ? null : arg); }
}
function mockCtx(extra = {}) {
  const made = [];
  const mk = (kind) => () => { const n = new MockNode(kind); made.push(n); return n; };
  return Object.assign({
    currentTime: 1.25, sampleRate: 48000, destination: new MockNode("destination"),
    made,
    createGain: mk("gain"), createBiquadFilter: mk("biquad"),
    createDynamicsCompressor: mk("compressor"), createAnalyser: mk("analyser")
  }, extra);
}
const wired = (from, to) => from.connections.includes(to);

// ---- Presence: graph order ----------------------------------------------
const ctx = mockCtx({ baseLatency: 0.005, outputLatency: 0.01 });
const chain = RT.createInsertChain(ctx, { eq: { gainDb: 3 }, compressor: { ratio: 2 } });
ok("chain created", chain !== null);
const N = chain.nodes;
ok("node kinds", N.input.kind === "gain" && N.eq.kind === "biquad" &&
  N.compressor.kind === "compressor" && N.analyser.kind === "analyser" && N.master.kind === "gain");
const src = new MockNode("source");
ok("connectSource", chain.connectSource(src) === true && wired(src, N.input));
ok("graph input->eq", wired(N.input, N.eq));
ok("graph eq->compressor", wired(N.eq, N.compressor));
ok("graph compressor->wetGain", wired(N.compressor, N.wetGain));
ok("graph wetGain->analyser", wired(N.wetGain, N.analyser));
ok("graph analyser->master", wired(N.analyser, N.master));
ok("bypass tap input->dryGain->analyser", wired(N.input, N.dryGain) && wired(N.dryGain, N.analyser));
ok("declared graph order", JSON.stringify(RT.GRAPH_ORDER) ===
  JSON.stringify(["source", "inputGain", "eq", "compressor", "wetGain", "analyser", "masterGain"]));
ok("connectDestination defaults to ctx.destination",
  chain.connectDestination() === true && wired(N.master, ctx.destination));
ok("double source connect refused", chain.connectSource(new MockNode("source")) === false);
ok("double destination connect refused", chain.connectDestination(new MockNode("destination")) === false);
ok("hostile source refused (fresh chain)", (() => {
  const c = RT.createInsertChain(mockCtx());
  const r = c.connectSource({}) === false && c.connectSource(null) === false && c.state().sourceConnected === false;
  c.dispose(); return r;
})());

// ---- Efficacy: smoothing + click-free bypass ----------------------------
ok("no direct .value assignment anywhere at creation",
  ctx.made.every(n => ["gain", "frequency", "Q", "threshold", "ratio", "attack", "release", "knee"]
    .every(k => !n[k] || n[k].directSets.length === 0)));
ok("initial wet=1 dry=0 scheduled", N.wetGain.gain.events[0].value === 1 && N.dryGain.gain.events[0].value === 0);
ok("setBypass(true) accepted", chain.setBypass(true) === true && chain.state().bypassed === true);
const wetT = N.wetGain.gain.targets(), dryT = N.dryGain.gain.targets();
ok("bypass ramps wet->0 via setTargetAtTime", wetT.length === 1 && wetT[0].value === 0 && wetT[0].t === 1.25);
ok("bypass ramps dry->1 via setTargetAtTime", dryT.length === 1 && dryT[0].value === 1 && dryT[0].t === 1.25);
ok("bypass ramp is not instant (tau>0, no .value set)",
  wetT[0].tau === RT.BYPASS_TAU_SEC && wetT[0].tau > 0 &&
  N.wetGain.gain.directSets.length === 0 && N.dryGain.gain.directSets.length === 0);
ok("redundant bypass schedules nothing", chain.setBypass(true) === true && N.wetGain.gain.targets().length === 1);
ok("un-bypass ramps back (metamorphic round-trip)",
  chain.setBypass(false) === true &&
  N.wetGain.gain.targets()[1].value === 1 && N.dryGain.gain.targets()[1].value === 0 &&
  chain.state().bypassed === false);
ok("non-boolean bypass refused, nothing scheduled",
  chain.setBypass("yes") === false && chain.setBypass(1) === false && N.wetGain.gain.targets().length === 2);

ok("input gain +20dB smoothed to x10", chain.setInputGainDb(20) === true &&
  near(N.input.gain.targets().at(-1).value, 10) && N.input.gain.targets().at(-1).tau === RT.PARAM_TAU_SEC);
ok("master gain -20dB smoothed to x0.1", chain.setMasterGainDb(-20) === true &&
  near(N.master.gain.targets().at(-1).value, 0.1));
ok("dbToLinear law 0/20/-20", RT.dbToLinear(0) === 1 && near(RT.dbToLinear(20), 10) && near(RT.dbToLinear(-20), 0.1));
ok("eq patch smoothed", chain.setEq({ frequencyHz: 2000, gainDb: -6, q: 2 }) === true &&
  N.eq.frequency.targets().at(-1).value === 2000 && N.eq.gain.targets().at(-1).value === -6 &&
  N.eq.Q.targets().at(-1).value === 2);
ok("compressor patch smoothed", chain.setCompressor({ thresholdDb: -12, ratio: 8 }) === true &&
  N.compressor.threshold.targets().at(-1).value === -12 && N.compressor.ratio.targets().at(-1).value === 8);

// ---- Hostile params: atomic, fail-closed --------------------------------
const evCount = () => ctx.made.reduce((s, n) =>
  s + ["gain", "frequency", "Q", "threshold", "ratio", "attack", "release", "knee"]
    .reduce((a, k) => a + (n[k] ? n[k].events.length : 0), 0), 0);
const before = evCount();
ok("NaN/Infinity/string/out-of-range gains refused",
  chain.setInputGainDb(NaN) === false && chain.setInputGainDb(Infinity) === false &&
  chain.setMasterGainDb("-6") === false && chain.setMasterGainDb(99) === false);
ok("hostile eq patch atomic (valid field not applied)",
  chain.setEq({ frequencyHz: 500, gainDb: NaN }) === false && chain.state().eq.frequencyHz === 2000);
ok("eq above Nyquist refused, below accepted",
  chain.setEq({ frequencyHz: 24000 }) === false && chain.setEq({ frequencyHz: 20000 }) === true);
ok("unknown eq type / unknown keys refused",
  chain.setEq({ type: "bogus" }) === false && chain.setEq({ wat: 1 }) === false &&
  chain.setCompressor({ lookahead: 1 }) === false);
ok("hostile compressor values refused",
  chain.setCompressor({ ratio: 0.5 }) === false && chain.setCompressor({ attackSec: -1 }) === false);
ok("only the one valid eq move scheduled events", evCount() === before + 1);

// ---- Latency: declared, never faked --------------------------------------
ok("latency both known sums", (() => {
  const l = chain.latency();
  return l.known === true && near(l.baseLatencySec, 0.005) && near(l.outputLatencySec, 0.01) &&
    near(l.totalSec, 0.015) && l.partial === false;
})());
ok("insert latency unknown, not zero", chain.latency().insertLatencySec === null &&
  chain.latency().insertLatencyKnown === false);
ok("unknown latency not faked (no props)", (() => {
  const l = RT.estimateLatency(mockCtx());
  return l.known === false && l.baseLatencySec === null && l.outputLatencySec === null && l.totalSec === null;
})());
ok("partial latency: total stays null", (() => {
  const l = RT.estimateLatency(mockCtx({ baseLatency: 0.005 }));
  return l.partial === true && l.known === false && l.totalSec === null && near(l.baseLatencySec, 0.005);
})());
ok("hostile latency values not coerced", (() => {
  const l = RT.estimateLatency({ baseLatency: "0.005", outputLatency: -1 });
  const m = RT.estimateLatency({ baseLatency: NaN, outputLatency: Infinity });
  return l.baseLatencySec === null && l.outputLatencySec === null && l.totalSec === null &&
    m.baseLatencySec === null && m.outputLatencySec === null && m.totalSec === null;
})());
ok("latency of null ctx unknown", RT.estimateLatency(null).totalSec === null &&
  RT.estimateLatency(undefined).known === false);

// ---- Honest scope ---------------------------------------------------------
ok("preview-only honesty flags", RT.LIMITS.previewOnly === true &&
  RT.LIMITS.renderTruth === "offline-apply" && RT.LIMITS.sampleIdenticalToRender === false &&
  RT.LIMITS.spectralRealtime === false && RT.LIMITS.repairRealtime === false);
ok("describe carries honesty + latency", (() => {
  const d = chain.describe();
  return d.previewOnly === true && d.spectralRealtime === false && d.repairRealtime === false &&
    near(d.latency.totalSec, 0.015);
})());

// ---- Dispose: leak check --------------------------------------------------
ok("dispose true first time", chain.dispose() === true);
ok("dispose disconnects source tap", src.disconnects.length === 1 && src.disconnects[0] === N.input);
ok("dispose disconnects every node exactly once",
  [N.input, N.eq, N.compressor, N.wetGain, N.dryGain, N.analyser, N.master]
    .every(n => n.disconnects.length === 1));
ok("dispose idempotent", chain.dispose() === false &&
  [N.input, N.eq, N.compressor, N.wetGain, N.dryGain, N.analyser, N.master]
    .every(n => n.disconnects.length === 1));
ok("setters/connect refused after dispose",
  chain.setBypass(true) === false && chain.setInputGainDb(0) === false &&
  chain.setEq({ gainDb: 0 }) === false && chain.connectSource(new MockNode("source")) === false);
ok("state reports disposed", chain.state().disposed === true);
ok("dispose survives a throwing disconnect", (() => {
  const c = RT.createInsertChain(mockCtx());
  c.nodes.eq.disconnect = () => { throw new Error("boom"); };
  const r = c.dispose() === true;
  return r && c.nodes.master.disconnects.length === 1 && c.nodes.input.disconnects.length === 1;
})());

// ---- Hostile construction: fail closed, no partial graph ------------------
ok("null/garbage ctx refused", RT.createInsertChain(null) === null &&
  RT.createInsertChain(undefined) === null && RT.createInsertChain("ctx") === null);
ok("ctx missing factories refused", RT.createInsertChain({ currentTime: 0 }) === null);
ok("ctx with hostile currentTime refused",
  RT.createInsertChain(mockCtx({ currentTime: NaN })) === null &&
  RT.createInsertChain(mockCtx({ currentTime: -1 })) === null);
ok("hostile opts refused before creation", (() => {
  const c = mockCtx();
  return RT.createInsertChain(c, { inputGainDb: NaN }) === null &&
    RT.createInsertChain(c, { bypassed: "yes" }) === null &&
    RT.createInsertChain(c, { analyser: { fftSize: 1000 } }) === null &&
    RT.createInsertChain(c, { analyser: { fftSize: 65536 } }) === null &&
    RT.createInsertChain(c, { unknownKnob: 1 }) === null &&
    RT.createInsertChain(c, { eq: { frequencyHz: 30000 } }) === null &&
    c.made.length === 0;
})());
ok("throwing factory cleans up created nodes", (() => {
  const c = mockCtx();
  c.createDynamicsCompressor = () => { throw new Error("no comp"); };
  const r = RT.createInsertChain(c);
  return r === null && c.made.length === 2 && c.made.every(n => n.disconnects.length === 1);
})());
ok("node missing params cleans up", (() => {
  const c = mockCtx();
  c.createBiquadFilter = () => { const n = new MockNode("gain"); c.made.push(n); return n; };
  const r = RT.createInsertChain(c);
  return r === null && c.made.every(n => n.disconnects.length === 1);
})());
ok("bypassed-at-creation starts dry, no ramp needed", (() => {
  const c = RT.createInsertChain(mockCtx(), { bypassed: true });
  const r = c.state().bypassed === true &&
    c.nodes.wetGain.gain.events[0].value === 0 && c.nodes.dryGain.gain.events[0].value === 1 &&
    c.nodes.wetGain.gain.targets().length === 0;
  c.dispose(); return r;
})());
ok("analyser config applied", (() => {
  const c = RT.createInsertChain(mockCtx(), { analyser: { fftSize: 4096, smoothingTimeConstant: 0.5 } });
  const r = c.nodes.analyser.fftSize === 4096 && c.nodes.analyser.smoothingTimeConstant === 0.5;
  c.dispose(); return r;
})());

// ---- Docs copy sync --------------------------------------------------------
ok("docs copy byte-identical", readFileSync(new URL("../flowdaw-realtime.js", import.meta.url))
  .equals(readFileSync(new URL("../docs/flowdaw-realtime.js", import.meta.url))));

console.log(`TOTAL PASS=${pass} FAIL=${fail}`); process.exit(fail ? 1 : 0);
