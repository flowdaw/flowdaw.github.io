// Oracle tests for flowdaw-mixer.js — standalone FlowDAW mixer core.
// Run: node tests/test_mixer.mjs   (exit 1 on any failure)
// Written before implementation (RED first). Exact known-input/known-output,
// metamorphic (linearity, power conservation, monotonicity), presence /
// efficacy / leak, hostile NaN/Inf/out-of-range, determinism.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const M = require("../flowdaw-mixer.js");

let failures = 0, total = 0;
const check = (name, ok, detail = "") => {
  total++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " (" + detail + ")" : ""));
  if (!ok) failures++;
};
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const DB6 = 20 * Math.log10(2); // 6.020599913279624

// ---------- exact dB law ----------
check("dbToGain(0)=1", M.dbToGain(0) === 1);
check("dbToGain(20) clamped to +12dB max", near(M.dbToGain(20), Math.pow(10, 12 / 20), 1e-12), String(M.dbToGain(20)));
check("dbToGain(-20)=0.1", near(M.dbToGain(-20), 0.1, 1e-12));
check("dbToGain(+6.0206)=2", near(M.dbToGain(DB6), 2, 1e-12));
check("dbToGain(-60)=0.001 floor exact, not silence", near(M.dbToGain(-60), 0.001, 1e-15));
check("dbToGain(-100) clamped to -60", near(M.dbToGain(-100), 0.001, 1e-15));
check("dbToGain(NaN)=1 fallback", M.dbToGain(NaN) === 1);
check("dbToGain(+Inf) clamped", near(M.dbToGain(Infinity), Math.pow(10, 0.6), 1e-12));
check("dbToGain(-Inf) clamped", near(M.dbToGain(-Infinity), 0.001, 1e-15));
check("gainToDb(1)=0", M.gainToDb(1) === 0);
check("gainToDb(0.5)=-6.0206", near(M.gainToDb(0.5), -DB6, 1e-12));
check("gainToDb(0)=-Inf honest", M.gainToDb(0) === -Infinity);
check("gainToDb(NaN)=-Inf", M.gainToDb(NaN) === -Infinity);
check("roundtrip db->gain->db", near(M.gainToDb(M.dbToGain(-13.7)), -13.7, 1e-9));

// ---------- constant-power pan law ----------
{
  const c = M.panLaw(0), l = M.panLaw(-1), r = M.panLaw(1);
  check("pan center L=R=sqrt2/2", near(c.l, Math.SQRT1_2, 1e-15) && near(c.r, Math.SQRT1_2, 1e-15));
  check("pan hard-left (1,0)", near(l.l, 1, 1e-15) && near(l.r, 0, 1e-15));
  check("pan hard-right (0,1)", near(r.l, 0, 1e-15) && near(r.r, 1, 1e-15));
  let powerOk = true, monoOk = true, prevL = Infinity;
  for (let i = 0; i <= 40; i++) {
    const p = -1 + i / 20, g = M.panLaw(p);
    if (!near(g.l * g.l + g.r * g.r, 1, 1e-12)) powerOk = false; // metamorphic: power conserved
    if (g.l > prevL + 1e-15) monoOk = false;
    prevL = g.l;
  }
  check("pan power L^2+R^2=1 across sweep", powerOk);
  check("pan L monotonic decreasing", monoOk);
  check("pan NaN -> center", near(M.panLaw(NaN).l, Math.SQRT1_2, 1e-15));
  check("pan out-of-range clamped", near(M.panLaw(5).r, 1, 1e-15) && near(M.panLaw(-5).l, 1, 1e-15));
}

// helpers
const constBlock = (v, n = 64) => new Float32Array(n).fill(v);
function runMixer(mix, inputs, frames = 64) {
  const outL = new Float32Array(frames), outR = new Float32Array(frames);
  const done = mix.process(inputs, outL, outR, frames);
  return { outL, outR, done };
}

// ---------- channel fader/pan exact steady state ----------
{
  const mix = new M.Mixer({ sampleRate: 48000 });
  const ch = mix.addChannel("a", { faderDb: -DB6, pan: -1 }); // gain 0.5, hard left
  const { outL, outR } = runMixer(mix, new Map([["a", { L: constBlock(0.8), R: constBlock(0.8) }]]));
  check("fader -6.02dB halves signal (0.8->0.4 L)", near(outL[10], 0.4, 1e-6), String(outL[10]));
  check("hard-left pan silences R", near(outR[10], 0, 1e-9));
  check("channel meter peak = post-fader 0.4", near(ch.meter.peak(), 0.4, 1e-6), String(ch.meter.peak()));
  check("master meter peak = 0.4", near(mix.masterMeter.peak(), 0.4, 1e-6));
}

// linearity metamorphic: double input -> double output; +6.02dB -> double
{
  const mk = (db) => { const m = new M.Mixer({}); m.addChannel("a", { faderDb: db, pan: 0 }); return m; };
  const inp = (v) => new Map([["a", { L: constBlock(v), R: constBlock(v) }]]);
  const o1 = runMixer(mk(0), inp(0.3)).outL[5];
  const o2 = runMixer(mk(0), inp(0.6)).outL[5];
  const o3 = runMixer(mk(DB6), inp(0.3)).outL[5];
  check("linearity: 2x input = 2x output", near(o2, 2 * o1, 1e-6), `${o1} ${o2}`);
  check("efficacy: +6.02dB fader = 2x output", near(o3, 2 * o1, 1e-6), `${o1} ${o3}`);
  check("presence: silence in = silence out", runMixer(mk(12), inp(0)).outL.every(v => v === 0));
}

// ---------- mute / solo-in-place ----------
{
  const mix = new M.Mixer({});
  mix.addChannel("a", { pan: -1 }); mix.addChannel("b", { pan: 1 });
  const inp = () => new Map([["a", { L: constBlock(0.5), R: constBlock(0.5) }],
                              ["b", { L: constBlock(0.25), R: constBlock(0.25) }]]);
  let o = runMixer(mix, inp());
  check("both audible L=0.5 R=0.25", near(o.outL[3], 0.5, 1e-6) && near(o.outR[3], 0.25, 1e-6));
  mix.getChannel("a").setMute(true);
  o = runMixer(mix, inp());
  check("mute silences a only", near(o.outL[3], 0, 1e-9) && near(o.outR[3], 0.25, 1e-6));
  mix.getChannel("a").setMute(false); mix.getChannel("b").setSolo(true);
  o = runMixer(mix, inp());
  check("solo-in-place: a silenced, b audible", near(o.outL[3], 0, 1e-9) && near(o.outR[3], 0.25, 1e-6));
  mix.getChannel("b").setMute(true);
  o = runMixer(mix, inp());
  check("muted solo channel: all silent (solo still active)", near(o.outL[3], 0, 1e-9) && near(o.outR[3], 0, 1e-9));
  mix.getChannel("b").setMute(false); mix.getChannel("b").setSolo(false);
  o = runMixer(mix, inp());
  check("solo released: both back", near(o.outL[3], 0.5, 1e-6) && near(o.outR[3], 0.25, 1e-6));
}

// ---------- pre/post sends + leak ----------
{
  const mix = new M.Mixer({});
  mix.addBus("verb", { returnDb: -60 }); // return near-silent: isolate send tap
  const ch = mix.addChannel("a", { faderDb: -DB6, pan: 1 }); // half gain, hard right
  check("setSend pre accepted", mix.setSend("a", "verb", { levelDb: 0, preFader: true }) === true);
  const inp = () => new Map([["a", { L: constBlock(0.8), R: constBlock(0.8) }]]);
  runMixer(mix, inp());
  let bus = mix.getBus("verb");
  check("pre-fader send ignores fader+pan (0.8 both sides)", near(bus.L[5], 0.8, 1e-6) && near(bus.R[5], 0.8, 1e-6),
        `${bus.L[5]} ${bus.R[5]}`);
  check("setSend post accepted (replaces)", mix.setSend("a", "verb", { levelDb: 0, preFader: false }) === true);
  runMixer(mix, inp());
  bus = mix.getBus("verb");
  check("post-fader send follows fader+pan (L=0,R=0.4)", near(bus.L[5], 0, 1e-9) && near(bus.R[5], 0.4, 1e-6),
        `${bus.L[5]} ${bus.R[5]}`);
  // leak: solo another channel -> gated channel must not leak into send bus
  mix.addChannel("b", {}); mix.getChannel("b").setSolo(true);
  mix.setSend("a", "verb", { levelDb: 0, preFader: true });
  runMixer(mix, new Map([["a", { L: constBlock(0.8), R: constBlock(0.8) }],
                          ["b", { L: constBlock(0), R: constBlock(0) }]]));
  bus = mix.getBus("verb");
  check("leak: solo-gated channel silent in pre send", near(bus.L[5], 0, 1e-9) && near(bus.R[5], 0, 1e-9));
  check("send to unknown bus rejected", mix.setSend("a", "nope", {}) === false);
  check("send from unknown channel rejected", mix.setSend("nope", "verb", {}) === false);
}
// bus return reaches master
{
  const mix = new M.Mixer({});
  mix.addBus("aux", { returnDb: 0 });
  mix.addChannel("a", { pan: -1 });
  mix.setSend("a", "aux", { levelDb: -DB6, preFader: true });
  const { outL } = runMixer(mix, new Map([["a", { L: constBlock(0.8), R: constBlock(0) }]]));
  check("bus return sums into master (0.8 dry + 0.4 return)", near(outL[5], 1.2, 1e-6), String(outL[5]));
}

// ---------- master summing, headroom, clip honesty ----------
{
  const mix = new M.Mixer({ headroomDb: DB6 });
  mix.addChannel("a", { pan: -1 }); mix.addChannel("b", { pan: -1 });
  const inp = () => new Map([["a", { L: constBlock(0.4), R: constBlock(0) }],
                              ["b", { L: constBlock(0.4), R: constBlock(0) }]]);
  let o = runMixer(mix, inp());
  check("headroom 6.02dB: (0.4+0.4)/2=0.4", near(o.outL[3], 0.4, 1e-6), String(o.outL[3]));
  mix.setHeadroomDb(0); mix.snapMaster();
  o = runMixer(mix, inp());
  check("summing exact 0.4+0.4=0.8", near(o.outL[3], 0.8, 1e-6));
  mix.setMasterDb(-DB6); mix.snapMaster();
  o = runMixer(mix, inp());
  check("master fader -6.02dB halves sum", near(o.outL[3], 0.4, 1e-6));
  mix.setMasterDb(0); mix.snapMaster(); mix.resetClip();
  const hot = new Map([["a", { L: constBlock(0.9), R: constBlock(0) }],
                       ["b", { L: constBlock(0.9), R: constBlock(0) }]]);
  o = runMixer(mix, hot);
  check("over-0dBFS preserved, not silently clipped (1.8)", near(o.outL[3], 1.8, 1e-6), String(o.outL[3]));
  check("clip counted honestly", mix.clipCount() === 64, String(mix.clipCount()));
  mix.resetClip();
  check("clip reset", mix.clipCount() === 0);
}

// ---------- meter ballistics ----------
{
  const sr = 48000;
  const m = new M.Meter({ sampleRate: sr, releaseDbPerSec: 20, rmsTauMs: 300, holdMs: 1000 });
  for (let i = 0; i < sr; i++) m.pushSample(0.5, -0.5); // 1 s const
  check("meter peak const 0.5", near(m.peak(), 0.5, 1e-9));
  // one-pole tau=300ms: after 1s ms=0.25*(1-e^-3.333), rms=0.4910 exact prediction
  check("meter RMS const = 0.5*sqrt(1-e^-3.333)", near(m.rms(), 0.5 * Math.sqrt(1 - Math.exp(-1 / 0.3)), 2e-3), String(m.rms()));
  check("meter peakDb -6.02", near(m.peakDb(), -DB6, 1e-6));
  check("peak hold = 0.5", near(m.peakHold(), 0.5, 1e-9));
  for (let i = 0; i < sr; i++) m.pushSample(0, 0); // 1 s silence: hold expires at 1.0s boundary
  check("peak decays ~20dB after 1s silence", near(m.peakDb(), -DB6 - 20, 0.5), String(m.peakDb()));
  check("RMS decays by e^-3.333 in power", near(m.rms(), 0.5 * Math.sqrt((1 - Math.exp(-1 / 0.3)) * Math.exp(-1 / 0.3)), 5e-3), String(m.rms()));
  const m2 = new M.Meter({ sampleRate: sr });
  for (let i = 0; i < sr * 2; i++) { const s = 0.8 * Math.sin(2 * Math.PI * 1000 * i / sr); m2.pushSample(s, s); }
  check("RMS sine = A/sqrt2", near(m2.rms(), 0.8 / Math.SQRT2, 2e-3), String(m2.rms()));
  check("peak sine <= A and > 0.99A", m2.peak() <= 0.8 + 1e-12 && m2.peak() > 0.792, String(m2.peak()));
  const m3 = new M.Meter({});
  check("fresh meter floor -60dB", m3.peakDb() === -60 && m3.rmsDb() === -60);
  m3.pushSample(NaN, Infinity);
  check("meter hostile samples ignored finite", Number.isFinite(m3.peak()) && m3.peak() === 0);
}

// ---------- smoothing: no zipper, monotonic, settles ----------
{
  const mix = new M.Mixer({ sampleRate: 48000 });
  const ch = mix.addChannel("a", { faderDb: 0, pan: -1 });
  ch.setFaderDb(-DB6); // target gain 0.5, no snap
  const n = 4800, inp = new Map([["a", { L: constBlock(1, n), R: constBlock(0, n) }]]);
  const { outL } = runMixer(mix, inp, n);
  let mono = true, maxStep = 0;
  for (let i = 1; i < n; i++) {
    if (outL[i] > outL[i - 1] + 1e-9) mono = false;
    maxStep = Math.max(maxStep, Math.abs(outL[i] - outL[i - 1]));
  }
  check("fader ramp monotonic, no overshoot", mono && outL[n - 1] >= 0.5 - 1e-6);
  check("no zipper: max per-sample step < 0.01", maxStep < 0.01, String(maxStep));
  check("ramp settles to 0.5 within 100ms", near(outL[n - 1], 0.5, 1e-4), String(outL[n - 1]));
  check("ramp starts near old gain (not instant)", outL[0] > 0.9, String(outL[0]));
}

// ---------- hostile inputs ----------
{
  const mix = new M.Mixer({ sampleRate: NaN }); // -> 48000 fallback
  check("hostile sampleRate fallback 48000", mix.sampleRate === 48000);
  const ch = mix.addChannel("a", { faderDb: NaN, pan: Infinity });
  check("hostile fader NaN -> 0dB, pan Inf clamped right", ch.faderDb === 0 && ch.pan === 1);
  ch.setFaderDb(-6); ch.snap(); ch.setFaderDb(NaN);
  check("NaN fader set rejected, previous kept", ch.faderDb === -6);
  ch.setPan(NaN);
  check("NaN pan set rejected, previous kept", ch.pan === 1);
  const n = 8;
  const bad = new Float32Array([NaN, Infinity, -Infinity, 1e30, -1e30, 1e-320, 0.5, -0.5]);
  const { outL, outR } = runMixer(mix, new Map([["a", { L: bad, R: bad }]]), n);
  check("hostile samples -> all finite out", [...outL, ...outR].every(Number.isFinite));
  check("NaN/Inf samples -> silence", outL[0] === 0 && outR[1] === 0 && outR[2] === 0);
  check("huge sample clamped to MAX_SAMPLE*gain*pan", Math.abs(outR[3]) <= M.MAX_SAMPLE + 1e-6, String(outR[3]));
  check("subnormal flushed to 0", outR[5] === 0);
  check("input buffer not modified (leak)", Number.isNaN(bad[0]) && bad[3] === Math.fround(1e30));
  // frames abuse
  const o = runMixer(mix, new Map([["a", { L: constBlock(0.5, 16), R: constBlock(0.5, 16) }]]), 100000);
  check("frames > buffers clamped, finite", o.done <= 16 && [...o.outL].every(Number.isFinite), String(o.done));
  check("frames NaN -> 0 processed, no throw", mix.process(new Map(), new Float32Array(4), new Float32Array(4), NaN) === 0);
  check("null inputs no throw", mix.process(null, new Float32Array(4), new Float32Array(4), 4) === 4);
  check("null out buffers -> 0, no throw", mix.process(null, null, null, 4) === 0);
}
// caps / duplicates
{
  const mix = new M.Mixer({});
  check("duplicate channel id rejected", mix.addChannel("x", {}) !== null && mix.addChannel("x", {}) === null);
  check("empty id rejected", mix.addChannel("", {}) === null && mix.addChannel(null, {}) === null);
  const big = new M.Mixer({});
  let added = 0;
  for (let i = 0; i < M.MAX_CHANNELS + 10; i++) if (big.addChannel("c" + i, {})) added++;
  check("channel cap enforced", added === M.MAX_CHANNELS, String(added));
  check("removeChannel works + unknown false", mix.removeChannel("x") === true && mix.removeChannel("x") === false);
}

// ---------- determinism + buffer reuse (zero-alloc proxy) ----------
{
  const build = () => {
    const mix = new M.Mixer({ sampleRate: 44100, headroomDb: 3 });
    mix.addBus("aux", { returnDb: -3 });
    mix.addChannel("a", { faderDb: -2.5, pan: -0.3 });
    mix.addChannel("b", { faderDb: 1.5, pan: 0.7 });
    mix.setSend("a", "aux", { levelDb: -9, preFader: false });
    return mix;
  };
  const n = 512, inA = new Float32Array(n), inB = new Float32Array(n);
  for (let i = 0; i < n; i++) { inA[i] = Math.sin(i * 0.11) * 0.7; inB[i] = Math.cos(i * 0.043) * 0.6; }
  const inp = () => new Map([["a", { L: inA, R: inB }], ["b", { L: inB, R: inA }]]);
  const m1 = build(), m2 = build();
  const r1 = runMixer(m1, inp(), n), r2 = runMixer(m2, inp(), n);
  let identical = true;
  for (let i = 0; i < n; i++) if (!Object.is(r1.outL[i], r2.outL[i]) || !Object.is(r1.outR[i], r2.outR[i])) identical = false;
  check("determinism: repeat run bit-identical", identical);
  const busBefore = m1.getBus("aux").L;
  runMixer(m1, inp(), n);
  check("bus buffer identity reused (preallocated)", m1.getBus("aux").L === busBefore);
  check("latency declared 0 samples", M.LATENCY_SAMPLES === 0);
}

// ---------- chunked blocks + browser-global load ----------
{
  const mix = new M.Mixer({ maxBlock: 64 });
  mix.addChannel("a", { pan: -1 });
  const n = 200;
  const { outL, done } = runMixer(mix, new Map([["a", { L: constBlock(0.5, n), R: constBlock(0, n) }]]), n);
  check("chunked process >maxBlock exact everywhere", done === n && [...outL].every(v => near(v, 0.5, 1e-6)));
}
{
  const { readFileSync } = await import("node:fs");
  const vm = await import("node:vm");
  const src = readFileSync(new URL("../flowdaw-mixer.js", import.meta.url), "utf8");
  const sandbox = { console, Math, Number, Float32Array, Map, Array };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  check("browser global FlowDAWMixer loads, no DOM/module needed",
    !!sandbox.FlowDAWMixer && near(sandbox.FlowDAWMixer.dbToGain(-20), 0.1, 1e-12));
}

console.log(`\n${total - failures}/${total} passed`);
process.exit(failures ? 1 : 0);
