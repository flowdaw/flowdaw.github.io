import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const T = require("../flowdaw-translation.js");
let failures = 0, total = 0;
const check = (n, ok, d = "") => { total++; console.log((ok ? "PASS " : "FAIL ") + n + (d ? " (" + d + ")" : "")); if (!ok) failures++; };
const SR = 48000;
const sine = (f, a, sec, ph = 0) => { const n = Math.round(sec * SR), o = new Float64Array(n);
  for (let i = 0; i < n; i++) o[i] = a * Math.sin(2 * Math.PI * f * i / SR + ph); return o; };
const rms = x => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

check("systems present", ["bypass","airpods","laptop","car","club","mono","phone"].every(s => T.SYSTEMS[s]));
check("bypass response flat 0dB", Math.abs(T.responseDbAt("bypass", SR, 1000)) < 1e-9);
check("laptop kills 60Hz", T.responseDbAt("laptop", SR, 60) < -15, T.responseDbAt("laptop", SR, 60).toFixed(1));
check("laptop passes 1kHz near unity+", T.responseDbAt("laptop", SR, 1000) > -3);
check("club boosts 50Hz", T.responseDbAt("club", SR, 50) > 4, T.responseDbAt("club", SR, 50).toFixed(1));
check("car boosts 60Hz vs 500Hz scoop", T.responseDbAt("car", SR, 60) > T.responseDbAt("car", SR, 500) + 3);
check("airpods presence lift 3kHz", T.responseDbAt("airpods", SR, 3000) > 1.5);
check("phone kills 100Hz", T.responseDbAt("phone", SR, 100) < -15);
check("mono gain -3.01dB", Math.abs(T.responseDbAt("mono", SR, 1000) + 3.01) < 0.01);
// Process behaviour
const L = sine(440, 0.5, 1), R = sine(440, 0.5, 1, Math.PI);
const mono = T.process("mono", L, R, SR);
check("mono antiphase cancels", rms(mono.left) < 1e-9, String(rms(mono.left)));
const byp = T.process("bypass", L, R, SR);
check("bypass exact passthrough", byp.left.every((v, i) => v === L[i]));
const lap60 = T.process("laptop", sine(60, 0.8, 2), sine(60, 0.8, 2), SR);
check("laptop process attenuates 60Hz", rms(lap60.left.slice(SR)) < 0.08, rms(lap60.left.slice(SR)).toFixed(4));
let threw = false; try { T.process("bogus", L, R, SR); } catch (e) { threw = e instanceof RangeError; }
check("unknown system throws RangeError", threw);
const hostile = T.process("car", new Float64Array([NaN, Infinity, 1e9]), new Float64Array([0.5, 0.5, 0.5]), SR);
check("hostile finite out", hostile.left.every(Number.isFinite));
const a = T.process("airpods", L, R, SR), b = T.process("airpods", L, R, SR);
check("deterministic", a.left.every((v, i) => v === b.left[i]));
// Hostile hardening (2026-12-17): prototype keys, mutable registry, rbj extremes
for (const s of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
  let e1 = null, e2 = null;
  try { T.process(s, L, R, SR); } catch (e) { e1 = e; }
  try { T.responseDbAt(s, SR, 1000); } catch (e) { e2 = e; }
  check("prototype key " + s + " RangeError", e1 instanceof RangeError && e2 instanceof RangeError,
    (e1 && e1.constructor.name) + "/" + (e2 && e2.constructor.name));
}
for (const [name, args] of [["sr NaN", ["peaking", NaN, 1000, 1, 6]],
    ["sr 0", ["peaking", 0, 1000, 1, 6]], ["sr -1", ["highpass", -1, 1000, 1, 0]],
    ["gain 1e308", ["peaking", SR, 1000, 1, 1e308]],
    ["gain -1e308", ["lowshelf", SR, 100, 1, -1e308]],
    ["freq Inf q NaN", ["lowpass", SR, Infinity, NaN, 0]]]) {
  const c = T.rbj(...args);
  check("rbj hostile finite " + name, Object.values(c).every(Number.isFinite), JSON.stringify(c));
}
check("SYSTEMS frozen deep", Object.isFrozen(T.SYSTEMS) && Object.isFrozen(T.SYSTEMS.mono) &&
  Object.isFrozen(T.SYSTEMS.car.chain) && Object.isFrozen(T.SYSTEMS.car.chain[0]));
try { T.SYSTEMS.mono.gainDb = 99; } catch (e) { /* strict-mode throw is fine */ }
check("registry mutation no leak", Math.abs(T.responseDbAt("mono", SR, 1000) + 3.01) < 0.01,
  String(T.responseDbAt("mono", SR, 1000)));
const fake = T.process("bypass", { length: 3, 0: 0.1, 1: 0.2, 2: 0.3 }, new Float64Array(3), SR);
check("array-like rejected empty", fake.left.length === 0, String(fake.left.length));
const strIn = T.process("bypass", "abc", new Float64Array(3), SR);
check("string input rejected empty", strIn.left.length === 0, String(strIn.left.length));
const arrIn = T.process("bypass", [0.1, -0.2], new Float32Array([0, 0]), SR);
check("plain array + Float32 accepted", arrIn.left.length === 2 && arrIn.left[0] === 0.1);
let symErr=null; try { T.process(Symbol("x"), L, R, SR); } catch (e) { symErr=e; }
check("symbol system RangeError", symErr instanceof RangeError, symErr && symErr.constructor.name);
let symErr2=null; try { T.rbj(Symbol("x"), SR, 1000, 1, 0); } catch (e) { symErr2=e; }
check("symbol rbj type RangeError", symErr2 instanceof RangeError, symErr2 && symErr2.constructor.name);
console.log(`TOTAL ${total - failures}/${total} FAILs=${failures}`);
process.exit(failures ? 1 : 0);
