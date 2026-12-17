// FlowDAW stress audit oracle: upload/decode path, long-file chunking + Cancel,
// mono through chain/project/mixer modules, narrow-viewport CSS, SafeBoot.
// Static checks read index.html; pure-module checks run hostile/mono/long inputs.
// DEFECT checks are expected RED until the integrator lands the patches in
// FLOWDAW-STRESS-AUDIT.md. Run: node tests/test_stress_audit.mjs (exit 1 on any FAIL)
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
const require = createRequire(import.meta.url);
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
let pass = 0, fail = 0; const fails = [];
const check = (name, ok, detail = "") => {
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " (" + detail + ")" : ""));
  if (ok) pass++; else { fail++; fails.push(name); }
};
const lineOf = (needle) => { const i = html.indexOf(needle); return i < 0 ? -1 : html.slice(0, i).split("\n").length; };

/* ---------- static: viewport / narrow CSS ---------- */
check("viewport meta width=device-width", /<meta name="viewport" content="width=device-width, initial-scale=1">/.test(html), "line " + lineOf("viewport"));
check("at least one max-width media query", /@media\(max-width:\d+px\)/.test(html), (html.match(/@media/g) || []).length + " media queries");
check("timeline min-width inside overflow-x:auto wrapper", /\.tlwrap\{overflow-x:auto/.test(html) && /\.tlinner\{min-width:720px/.test(html));
check("piano/seq grid min-width inside overflow-x:auto wrapper", /\.gridwrap\{overflow-x:auto/.test(html) && /\.gridrow\{[^}]*min-width:640px/.test(html));
check("log wraps + scrolls (no long-line blowout)", /#log\{[^}]*overflow:auto[^}]*word-break:break-word/.test(html));
check("grids auto-fit minmax (collapse to 1 col at 320px)", (html.match(/repeat\(auto-fit,minmax\(/g) || []).length >= 4,
  (html.match(/repeat\(auto-fit,minmax\(/g) || []).length + " auto-fit grids");
{ // any fixed px width > 320 must live in a scroll wrapper rule
  const wide = [...html.matchAll(/([.#][\w-]+)\{[^}]*?(?:min-)?width:(\d+)px/g)]
    .filter(m => +m[2] > 320).map(m => m[1] + ":" + m[2]);
  check("no fixed width >320px outside scroll wrappers", wide.every(w => w.startsWith(".tlinner") || w.startsWith(".gridrow")), wide.join(",") || "none");
}
check("range inputs <=170px fixed (fit 320px card)", /input\[type=range\]\{width:170px/.test(html));

/* ---------- static: decode / upload path ---------- */
check("file input accept audio", /<input id="file" type="file" accept="audio\/\*,\.wav">/.test(html));
check("decodeAudioData wrapped in try/catch with named log", /try\{const ab=await f\.arrayBuffer\(\);\s*\n?\s*const buf=await ctx\(\)\.decodeAudioData\(ab\);/.test(html)
  && html.includes('log("ERROR decoding "+f.name'), "line " + lineOf("decodeAudioData"));
check("file input reset after decode attempt (re-pick same file works)", html.includes('e.target.value="";});'));
// DEFECT S2: no size/duration/channel guard before whole-file arrayBuffer+decode
check("DEFECT S2 upload size guard before decode (f.size check)", /f\.size\s*[<>]/.test(html),
  "no f.size check in index.html; whole file decoded into RAM");
// DEFECT S4: invalid upload only logs; srcInfo keeps showing previous source
check("DEFECT S4 invalid upload surfaced in srcInfo, not log-only",
  /catch\(err\)\{[^}]*srcInfo/.test(html), "catch at line " + lineOf("ERROR decoding") + " touches log only");

/* ---------- static: chunking + Cancel ---------- */
check("Cancel button exists, starts disabled", /<button id="cancel" type="button" disabled>Cancel<\/button>/.test(html), "line " + lineOf('id="cancel"'));
check("Cancel wired to cancelFlag", html.includes('$("cancel").addEventListener("click",()=>{cancelFlag=true;'), "line " + lineOf("cancelFlag=true"));
check("process loop chunked 32768 + yields via setTimeout(0)", html.includes("const CHUNK=32768") && html.includes("await new Promise(r=>setTimeout(r,0))"));
// Integrator restructure: completion is gated by if(done&&!cancelFlag) then
// if(done){...return} with button restore after — same discard law, new shape.
check("cancelFlag polled per chunk, partial result discarded", /if\(cancelFlag\)\{log\("Processing cancelled at "/.test(html) && (html.includes("if(!done)return;") || html.includes("if(done&&!cancelFlag)")));
check("process/cancel disabled-state toggled around loop", html.includes('$("process").disabled=true;$("cancel").disabled=false;')
  && html.includes('prog.hidden=true;$("process").disabled=false;$("cancel").disabled=true;'));
// DEFECT S1: loop reads global srcBuf per chunk; upload/demo mid-process swaps source
const procBody = html.slice(html.indexOf('$("process").addEventListener'), html.indexOf("function playBuffer"));
check("DEFECT S1 process captures source buffer (no global srcBuf read in loop)",
  !procBody.includes("srcBuf.getChannelData") && /const buf=srcBuf/.test(procBody),
  "loop reads srcBuf.getChannelData at line " + lineOf("srcBuf.getChannelData(c)"));
// DEFECT S3: Cancel covers only the signal-chain loop; every Apply is synchronous
const applyCount = (html.match(/addEventListener\("click",safe\(/g) || []).length;
const cancelPolls = (html.match(/if\(cancelFlag\)/g) || []).length;
check("DEFECT S3 long Apply renders chunked/cancellable (not just Process)",
  cancelPolls > 1, applyCount + " SafeBoot Apply handlers, " + cancelPolls + " cancelFlag poll site(s)");

/* ---------- static: SafeBoot ---------- */
check("SafeBoot layer2 fault capture before features", html.includes("window.__faults=[]") && html.includes('addEventListener("unhandledrejection"'));
check("SafeBoot status line element + named-fault fallback", html.includes('id="safeBootStatus"') && html.includes("validation module failed to load (named fault, shell intact)"));
check("feature handlers SafeBoot-wrapped via safe()", applyCount >= 15, applyCount + " wrapped handlers");

/* ---------- pure modules: mono / long / hostile ---------- */
const SR = 48000;
const sine = (n, f = 440, a = 0.5) => Float64Array.from({ length: n }, (_, i) => a * Math.sin(2 * Math.PI * f * i / SR));
const finite = (ch) => { for (let i = 0; i < ch.length; i++) if (!Number.isFinite(ch[i])) return false; return true; };
const bounded = (ch, b = 4) => { for (let i = 0; i < ch.length; i++) if (Math.abs(ch[i]) > b) return false; return true; };
const load = (f) => require("../" + f);
const mono2s = sine(SR * 2), longMono = sine(SR * 30); // 30 s mono = long-input proxy
const hostile = Float64Array.from({ length: SR }, (_, i) => [NaN, Infinity, -Infinity, 1e308, 8, -8, 0][i % 7]);

{ const V = load("flowdaw-validation.js");
  const r = V.validate([Float32Array.from(mono2s)], SR, { targetLufs: -14, truePeakCeilingDb: -1 });
  check("validation mono: status + correlation null (unmeasured, not faked)", !!r.status && r.metrics.correlation === null, r.status);
  const h = V.validate([Float32Array.from(hostile)], SR, {});
  check("validation hostile NaN/Inf: returns, finite metrics", !!h.status && Number.isFinite(h.metrics.truePeakDb), h.status);
  const t0 = Date.now(); V.validate([Float32Array.from(longMono), Float32Array.from(longMono)], SR, {});
  check("validation 30s stereo completes", true, (Date.now() - t0) + "ms sync (no chunk/cancel API)");
  const boot = V.createSafeBoot({ storage: null });
  check("SafeBoot createSafeBoot without storage", !!boot && typeof boot.safeLazy === "function" && boot.safeMode === false);
}
{ const L = load("flowdaw-learn.js");
  const p = L.profile([mono2s], SR);
  check("learn profile mono: correlation null", !!p && p.correlation === null);
  check("learn profile silence fail-closed null", L.profile([new Float64Array(SR)], SR) === null);
  check("learn profile hostile finite", (() => { const q = L.profile([hostile], SR); return q === null || Number.isFinite(q.rmsDb); })());
}
{ const P = load("flowdaw-project.js");
  check("project module loads", !!P && typeof P.encodeWav16 === "function" && typeof P.mixdown === "function");
  const wav = P.encodeWav16([Float32Array.from(mono2s)], SR, {});
  const v = new DataView(wav.buffer ?? wav);
  check("project WAV mono header channels=1, exact size", v.getUint16(22, true) === 1 && (wav.length ?? wav.byteLength) === 44 + SR * 2 * 2);
  const out = P.mixdown([{ gain: 1, pan: 0, volume: 1, mute: false, solo: false, enabled: true,
    channels: [Float32Array.from(longMono)] }]);
  check("project mixdown 30s mono -> stereo finite, constant-power center",
    out.length === 2 && finite(out[0]) && Math.abs(out[0][12000] - longMono[12000] * Math.SQRT1_2) < 1e-6);
}
{ const F = load("flowdaw-finish.js");
  const r = F.applyFinish(mono2s, mono2s, SR, { amount: 50, vibe: "clean", preserve: 0, inputLufs: -14 });
  check("finish mono-duplicated L=R finite/bounded", finite(r.left) && finite(r.right) && bounded(r.left, 1.01));
}
{ const S = load("flowdaw-spectral-limiter.js");
  const r = S.process([Float64Array.from(mono2s)], SR, { mode: "transparent", thresholdDb: -9, driveDb: 6, ceilingDb: -1, masking: true });
  check("spectral limiter mono 1ch finite", r.applied === false || (r.channels.length === 1 && finite(r.channels[0])), "applied=" + r.applied);
}
{ const D = load("flowdaw-density.js");
  const r = D.process([Float64Array.from(mono2s)], SR, { amount: 70, voicing: "console" });
  check("density mono finite", r.applied === false || finite(r.channels[0]), "applied=" + r.applied);
}
{ const C = load("flowdaw-codec.js");
  const r = C.detectCodecArtifacts([mono2s], SR);
  check("codec detect mono returns verdict", typeof r.detected === "boolean");
}
{ const R = load("flowdaw-repair.js");
  const a = R.analyze(Float64Array.from(mono2s), SR);
  check("repair analyze mono finite score", Number.isFinite(a.score), "score " + a.score.toFixed(3));
  const h = R.analyze(Float64Array.from(hostile), SR);
  check("repair analyze hostile finite score", Number.isFinite(h.score));
}
{ const T = load("flowdaw-translation.js");
  const r = T.process("mono", Float64Array.from(mono2s), Float64Array.from(mono2s), SR);
  check("translation mono-sum finite, L=R", finite(r.left) && r.left[1000] === r.right[1000]);
}
{ const Rv = load("flowdaw-reverb3.js");
  const r = Rv.render(Float64Array.from(mono2s), Float64Array.from(mono2s), SR, {});
  check("reverb3 mono-duplicated finite/bounded", finite(r.left) && bounded(r.left, 4), "peak " + r.peak.toFixed(3));
}
{ const Ly = load("flowdaw-layers.js");
  const r = Ly.separate(Float64Array.from(mono2s), {});
  check("layers separate mono mask-sum err tiny", !!r && r.stats.maskSumErr < 1e-6, r ? r.stats.maskSumErr.toExponential(1) : "null");
}
{ const St = load("flowdaw-studio.js");
  const r = St.trackFx(Float64Array.from(mono2s), SR, { cutoffHz: 8000, drive: 2, delayMs: 180, delayMix: 0.25 });
  check("studio trackFx mono finite", finite(r.samples));
  const e = St.waveformEdit(Float64Array.from(hostile), { startFrac: 0, endFrac: 1, fadeFrac: 0.05, reverse: false, normalize: true });
  check("studio waveformEdit hostile finite", finite(e.samples));
}
{ // width/vocal attach to self, no module.exports
  const sandbox = {}; sandbox.self = sandbox; vm.createContext(sandbox);
  vm.runInContext(readFileSync(new URL("../flowdaw-width.js", import.meta.url), "utf8"), sandbox);
  vm.runInContext(readFileSync(new URL("../flowdaw-vocal.js", import.meta.url), "utf8"), sandbox);
  const w = sandbox.FlowDAWWidth.microDetune(Float32Array.from(mono2s), SR, { amount: 1, cents: 12 });
  const m = sandbox.FlowDAWWidth.measure(w.left, w.right);
  check("width mono->stereo measured correlation in [-1,1]", m.correlation >= -1 && m.correlation <= 1, m.correlation.toFixed(3));
  const v = sandbox.FlowDAWVocal.apply([Float64Array.from(mono2s)], SR, "sung", {});
  check("vocal mono 1ch finite", v.channels.length === 1 && finite(v.channels[0]));
}
{ const G = load("flowdaw-grab-eq.js");
  const eq = G.createEq({ sampleRate: SR }); eq.addBand({ freq: 1000, gainDb: -4, q: 1.4 });
  check("grab-eq process mono finite", finite(eq.process(Float64Array.from(mono2s))));
}
{ // long-input timing evidence for the sync-freeze defect (informational PASS)
  const F = load("flowdaw-finish.js"); const t0 = Date.now();
  F.applyFinish(longMono, longMono, SR, { amount: 50, vibe: "clean", preserve: 0, inputLufs: -14 });
  check("finish 30s mono-duplicated completes (sync, uncancellable)", true, (Date.now() - t0) + "ms main-thread block in Node");
}

console.log(`\nSTRESS AUDIT: ${pass}/${pass + fail} PASS` + (fails.length ? " — RED: " + fails.join(" | ") : ""));
process.exit(fail ? 1 : 0);
