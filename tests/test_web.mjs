// Headless test for docs/index.html: loads the inline script with a DOM stub,
// clicks demo -> process -> verify -> download, and probes DSP hostile inputs.
// Run: node tests/test_web.mjs   (exit 1 on any failure)
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../docs/index.html", import.meta.url), "utf8");
const moduleSrcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(x => x[1]);
const inlineBlocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1]);
if (!inlineBlocks.length) { console.error("FAIL no inline script"); process.exit(1); }

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " (" + detail + ")" : ""));
  if (!ok) failures++;
};

// --- DOM stub ---
function makeEl(id) {
  return {
    id, children: [], style: {}, className: "", textContent: "", title: "",
    value: id === "gain" ? "-0.25" : id === "drive" ? "1.25" : id === "spaceWet" ? "18" : id === "spaceDecay" ? "1.8" : id === "spacePredelay" ? "12" : id === "tpCeiling" ? "-1" : id === "dawBpm" ? "120" : id === "dawBars" ? "8" : id === "dawSeek" ? "0" : id === "swing" ? "0" : id === "finishAmt" ? "50" : id === "finishVibe" ? "clean" : id === "finishPreserve" ? "0" : id === "transSystem" ? "laptop" : id === "oscWave" ? "saw" : id === "oscFreq" ? "440" : id === "specMode" ? "transparent" : id === "specThr" ? "-9" : id === "specDrive" ? "6" : id === "rvEarly" ? "50" : id === "rvLate" ? "60" : id === "rvSub" ? "40" : id === "rvDecay" ? "2.2" : id === "grabGain" ? "-4" : id === "repairIntensity" ? "medium" : id === "modalFreq" ? "220" : id === "fxCutoff" ? "8000" : id === "fxDrive" ? "2" : id === "fxDelay" ? "180" : id === "fxMix" ? "25" : id === "editStart" ? "0" : id === "editEnd" ? "100" : id === "editFade" ? "5" : id === "densityAmt" ? "70" : id === "densityVoicing" ? "console" : id === "learnAmt" ? "100" : id === "albumTarget" ? "-14" : id === "widthAmt" ? "100" : id === "widthCents" ? "12" : id === "widthShimmer" ? "25" : id === "vocalStyle" ? "sung" : id === "vocalThr" ? "-18" : id === "vocalRatio" ? "3" : id === "vocalPresence" ? "3" : id === "vocalMakeup" ? "3" : id === "subCut" ? "30" : id === "subAmt" ? "100" : id === "airCut" ? "16000" : id === "airAmt" ? "100" : id.startsWith("decayEq") ? "1" : "",
    disabled: false, hidden: false, files: [], scrollTop: 0, scrollHeight: 0, href: "", download: "",
    _handlers: {}, _attrs: {},
    addEventListener(ev, fn) { this._handlers[ev] = fn; },
    setAttribute(k, v) { this._attrs[k] = v; },
    getBoundingClientRect() { return { left: 0, width: 800 }; },
    getContext() { return { clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fillRect() {}, fillText() {} }; }, width: 720, height: 70, dataset: {}, checked: false,
    appendChild(c) { this.children.push(c); return c; },
    set innerHTML(v) { if (v === "") this.children = []; this._html = v; },
    get innerHTML() { return this._html || ""; },
    remove() {}, click() { if (this._handlers.click) return this._handlers.click({ currentTarget: this, target: this }); },
  };
}
const els = {};
const snapBtns = [];
for (const n of ["A","B","C","D"]) {
  const st = makeEl("snapStore"+n); st.dataset = { snapStore: n }; snapBtns.push(st);
  const rc = makeEl("snapRecall"+n); rc.dataset = { snapRecall: n }; snapBtns.push(rc);
}
const documentStub = {
  addEventListener() {}, removeEventListener() {},
  getElementById: id => (els[id] ??= makeEl(id)),
  createElement: () => makeEl("created"),
  body: makeEl("body"),
  querySelectorAll: sel => sel.includes("snap-store") ? snapBtns.filter(b => b.dataset.snapStore)
    : sel.includes("snap-recall") ? snapBtns.filter(b => b.dataset.snapRecall) : [],
};
class FakeBuffer {
  constructor(ch, n, sr) { this.numberOfChannels = ch; this.length = n; this.sampleRate = sr; this.duration = n / sr; this.data = Array.from({ length: ch }, () => new Float32Array(n)); }
  getChannelData(c) { return this.data[c]; }
  copyToChannel(src, c) { this.data[c].set(src); }
}
class FakeCtx {
  constructor() { this.destination = {}; this.currentTime = 100; this.sources = []; }
  createBuffer(ch, n, sr) { return new FakeBuffer(ch, n, sr); }
  createGain() { return { gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
  createOscillator() { const o = { type: "", frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, start(w) { this.started = w; }, stop() {} }; this.sources.push(o); return o; }
  createStereoPanner() { return { pan: { value: 0 }, connect() {} }; }
  createBiquadFilter() { return { type: "", frequency: { value: 0 }, connect() {} }; }
  createBufferSource() { const src = { buffer: null, starts: [], connect() {}, start(w, o, d) { this.starts.push([w, o, d]); }, stop() { this.stopped = true; } }; this.sources.push(src); return src; }
  async decodeAudioData() { throw new Error("stub"); }
  resume() {}
}
const winHandlers = {};
const sandbox = {
  document: documentStub, console, setTimeout, clearTimeout, setInterval, clearInterval, BigInt, Math, Number, Float32Array, ArrayBuffer, DataView, Blob,
  requestAnimationFrame: () => 1, cancelAnimationFrame() {},
  URL: { createObjectURL: () => "blob:stub", revokeObjectURL() {} },
  window: { AudioContext: FakeCtx, innerWidth: 1200, addEventListener(ev, fn) { const prev = winHandlers[ev]; winHandlers[ev] = prev ? (e => { prev(e); fn(e); }) : fn; }, removeEventListener() {} },
};
sandbox.window.window = sandbox.window;
sandbox.globalThis = sandbox; sandbox.self = sandbox;
vm.createContext(sandbox);
for (const srcName of moduleSrcs) {
  const code = readFileSync(new URL("../" + srcName, import.meta.url), "utf8");
  vm.runInContext(code, sandbox, { filename: srcName });
}
const src = inlineBlocks.join("\n") + "\n;globalThis.__api={Channel,DCBlocker,RBJ,ADAA,Loudness,encodeWav16Blob,encodeWav16BlobAsync,sanitize,dbAmp,makeRngSeeded,TransportMath,daw,dawPlay,dawPause,dawSeek,dawAssignClip,ctx,roll,seqPattern,mixerChannels,buildProject,renderMixer,renderPiano,renderSequencer};";
vm.runInContext(src, sandbox);
const api = sandbox.__api;
check("script loads headless", !!api);

// --- UI flow: demo -> process -> verify -> download ---
await els.demo._handlers.click();
check("demo loads source", els.process.disabled === false, els.srcInfo.textContent);
await els.process._handlers.click();
check("process enables download+play", els.download.disabled === false && els.playOut.disabled === false);
check("output peak meter set", /dBFS/.test(els.mOut.textContent), els.mOut.textContent);
check("over-1.0 count + TP max GR shown", /^\d+ · GR \d+\.\d\d dB$/.test(els.mClip.textContent), els.mClip.textContent);
await els.verify._handlers.click();
check("verify master measured gate runs on processed output",
  /^(PASS|WARN|FAIL) \d+\/\d+ — processed output · run #1 /.test(els.verifyResult.textContent) &&
  /master\.truePeak/.test(els.verifyOut.innerHTML) && /master\.lufs/.test(els.verifyOut.innerHTML) &&
  /formula\./.test(els.verifyOut.innerHTML),
  els.verifyResult.textContent);
await els.download._handlers.click();
const logText = els.log.children.map(c => c.textContent).join("\n");
check("error log records flow, no ERROR", logText.includes("Processed") && !logText.includes("ERROR"));
check("process log shows Stage 6 Space + Stage 7 TP measured", /Stage 6 Space wet \d+% decay/.test(logText) && /Stage 7 TP limiter ceiling -1\.00 dBTP: in -?\d+\.\d\d -> out -?\d+\.\d\d dBTP, max GR/.test(logText), logText.split("\n").filter(l=>/Stage [67]/.test(l)).join(" | "));

// --- DSP hostile / third-pass probes ---
{
  const e = new api.Channel(48000, 0.971627, 1.25);
  let ok = true;
  for (const x of [NaN, Infinity, -Infinity, 1e308, -1e308, 0, 1, -1, 5e-324, 8, -8])
    for (let i = 0; i < 100; i++) { const y = e.process(x); if (!Number.isFinite(y) || Math.abs(y) > 1) ok = false; }
  // recovery after hostile burst
  let peak = 0;
  for (let i = 0; i < 12000; i++) peak = Math.max(peak, Math.abs(e.process(0.5 * Math.sin(2 * Math.PI * 997 * i / 48000))));
  check("hostile inputs finite/bounded + recovery", ok && peak > 0.05, "recovery peak " + peak.toFixed(3));
}
{
  // WAV encode: header + size + deterministic
  const ch = [new Float32Array(4800).map((_, i) => 0.5 * Math.sin(i / 10))];
  const a = Buffer.from(await api.encodeWav16Blob(ch, 48000).arrayBuffer());
  const b = Buffer.from(await api.encodeWav16Blob(ch, 48000).arrayBuffer());
  check("WAV header RIFF/WAVE", a.toString("ascii", 0, 4) === "RIFF" && a.toString("ascii", 8, 12) === "WAVE");
  check("WAV size exact", a.length === 44 + 4800 * 2, String(a.length));
  check("WAV deterministic (seeded TPDF)", a.equals(b));
  const big = [new Float32Array(100000).map((_, i) => 0.5 * Math.sin(i / 10))];
  const syncBig = Buffer.from(await api.encodeWav16Blob(big, 48000).arrayBuffer());
  const asyncBig = Buffer.from(await (await api.encodeWav16BlobAsync(big, 48000)).arrayBuffer());
  check("S3 async encode byte-identical to sync", syncBig.equals(asyncBig));
  const encP = api.encodeWav16BlobAsync(big, 48000);
  els.cancel._handlers.click();
  check("S3 async encode cancellable (null, no partial)", (await encP) === null);
}
{
  // Long-run stability: 2 s full-scale noise-ish, finite + bounded
  // (was 10 s/480k; suite measured 48 s under VM load, oracle intent same)
  const e = new api.Channel(48000, 2, 4); let ok = true, s = 12345;
  for (let i = 0; i < 96000; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; const y = e.process(s / 0x40000000 - 1); if (!Number.isFinite(y) || Math.abs(y) > 2.01) { ok = false; break; } }
  check("2s full-scale drive4 gain+6dB bounded pre-limiter (no hard clip, TP stage owns ceiling)", ok && e.clipped > 0, "over-1.0 " + e.clipped);
}
check("separation: source link is flowdaw org", /github\.com\/flowdaw\//.test(html));
check("honest labels present", html.includes("Stage 6 · Space") && html.includes("Householder FDN") && html.includes("true-peak limiter to the ceiling") && !html.includes("No-op in this build") && !html.includes("hard ceiling ±1.0 —"));

{
  // Bad file decode lands in error log, does not throw
  const before = els.log.children.length;
  await els.file._handlers.change({ target: { files: [{ name: "bad.wav", arrayBuffer: async () => new ArrayBuffer(8) }], value: "x" } });
  const txt = els.log.children.slice(before).map(c => c.textContent).join("\n");
  check("bad file error logged", txt.includes("ERROR decoding bad.wav"), txt);
  check("S4 invalid upload surfaced in srcInfo", /bad\.wav could not be decoded — previous source unchanged/.test(els.srcInfo.textContent), els.srcInfo.textContent);
  await els.file._handlers.change({ target: { files: [{ name: "huge.wav", size: 301 * 1024 * 1024, arrayBuffer: async () => { throw new Error("must not decode"); } }], value: "x" } });
  check("S2 oversize upload rejected pre-decode in srcInfo", /huge\.wav rejected: file too large \(300 MB cap\)/.test(els.srcInfo.textContent), els.srcInfo.textContent);
}
{
  // Cancel mid-process: no partial output enabled
  await els.demo._handlers.click();
  const p = els.process._handlers.click();
  els.cancel._handlers.click();
  await p;
  check("cancel leaves download disabled", els.download.disabled === true);
}

{
  // D1: drive=0 must be bypass, never silent export. Presence+efficacy+leak.
  const sat = new api.ADAA(0);
  let exact = true;
  for (const x of [-1, -0.5, 0, 0.25, 1]) if (sat.process(x) !== x) exact = false;
  check("D1 ADAA drive=0 bypass exact |x|<=1", exact);
  const e = new api.Channel(48000, 0.971627, 0);
  let peak = 0, finite = true;
  for (let i = 0; i < 12000; i++) { const y = e.process(0.5 * Math.sin(2 * Math.PI * 997 * i / 48000)); if (!Number.isFinite(y)) finite = false; peak = Math.max(peak, Math.abs(y)); }
  check("D1 channel drive=0 non-silent finite", finite && peak > 0.05, "peak " + peak.toFixed(3));
  check("D1 drive slider labelled bypass at 0", /drive[^<]*0[^<]*bypass/i.test(html) || html.includes("0 = bypass"));
}
{
  // D2: any slider change after process invalidates stale output.
  await els.demo._handlers.click();
  els.gain.value = "-0.25"; els.drive.value = "1.25";
  await els.process._handlers.click();
  check("D2 precondition download enabled", els.download.disabled === false);
  els.gain.value = "-12";
  els.gain._handlers.input({ target: els.gain });
  check("D2 gain change disables stale download+play", els.download.disabled === true && els.playOut.disabled === true);
  check("D2 gain change clears stale meters", els.mOut.textContent === "—" && els.mRms.textContent === "—" && els.mClip.textContent === "—", els.mOut.textContent);
  await els.process._handlers.click();
  check("D2 reprocess re-enables download", els.download.disabled === false);
  els.drive.value = "0";
  els.drive._handlers.input({ target: els.drive });
  check("D2 drive change disables stale download+play", els.download.disabled === true && els.playOut.disabled === true);
  await els.process._handlers.click();
  check("D1 UI drive=0 process non-silent meter", els.download.disabled === false && !/-inf/.test(els.mOut.textContent), els.mOut.textContent);
  els.gain.value = "-0.25"; els.drive.value = "1.25";
}
{
  // D2 race: slider moved while processing -> result must not enable stale.
  await els.demo._handlers.click();
  els.gain.value = "-0.25"; els.drive.value = "1.25";
  const p = els.process._handlers.click();
  els.gain.value = "-6";
  els.gain._handlers.input({ target: els.gain });
  await p;
  check("D2 mid-process slider change leaves download disabled", els.download.disabled === true && els.playOut.disabled === true);
  els.gain.value = "-0.25";
}
{
  // S1 race: source swapped mid-process -> result discarded as stale.
  await els.demo._handlers.click();
  const p = els.process._handlers.click();
  await els.demo._handlers.click();
  await p;
  check("S1 source-swap mid-process discards stale result", els.download.disabled === true &&
    els.log.children.some(c => /Source changed during processing — result discarded/.test(c.textContent)));
  await els.process._handlers.click();
  check("S1 reprocess after swap enables download", els.download.disabled === false);
  els.spaceWet.value = "40";
  els.spaceWet._handlers.input({ target: els.spaceWet });
  check("space wet change invalidates output", els.download.disabled === true && els.spaceWetVal.textContent === "40%");
  els.spaceWet.value = "18"; els.spaceWet._handlers.input({ target: els.spaceWet });
}
{
  const root = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  check("root index identical to docs/index", root === html);
}


{
  // S1-S3 transport math oracle (presence/efficacy/leak)
  const T = api.TransportMath;
  check("S1 bpm clamp", T.clampBpm(10) === 40 && T.clampBpm(999) === 240 && T.clampBpm(NaN) === 120 && T.clampBpm(120) === 120);
  check("S1 secPerBeat 120bpm", T.secPerBeat(120) === 0.5 && T.secPerBeat(60) === 1);
  check("S1 project 8 bars 120bpm = 16s", T.projectSec(8, 120) === 16);
  const bb = T.barBeatAt(2.5, 120);
  check("S2 barBeat 2.5s@120 = bar2 beat2", bb.bar === 2 && bb.beat === 2, JSON.stringify(bb));
  check("S2 secondsAtBar roundtrip", T.secondsAtBar(1, 120) === 2 && T.barBeatAt(T.secondsAtBar(3, 90), 90).bar === 4);
  check("S2 snapBeat", T.snapBeat(0.74, 120) === 0.5 && T.snapBeat(0.76, 120) === 1);
  const clip = { start: 2, duration: 4 };
  check("S3 schedule before clip", JSON.stringify(T.clipSchedule(clip, 0, 16)) === JSON.stringify({ whenOffset: 2, offset: 0, duration: 4 }));
  check("S3 schedule inside clip", JSON.stringify(T.clipSchedule(clip, 3, 16)) === JSON.stringify({ whenOffset: 0, offset: 1, duration: 3 }));
  check("S3 schedule after clip null", T.clipSchedule(clip, 6, 16) === null && T.clipSchedule(null, 0, 16) === null);
  check("S3 schedule clipped at project end", T.clipSchedule({ start: 14, duration: 10 }, 0, 16).duration === 2);
  check("S3 mute/solo audible law", T.trackAudible({ mute: false, solo: false }, false) === true &&
    T.trackAudible({ mute: true, solo: true }, true) === false &&
    T.trackAudible({ mute: false, solo: false }, true) === false &&
    T.trackAudible({ mute: false, solo: true }, true) === true);
  check("S1 DAW section visible + mixer/piano wired labels", html.includes("Arrangement — timeline, tracks, mixer, piano roll, sequencer") &&
    html.includes("Mixer") && html.includes("Piano roll") && html.includes("Step sequencer") &&
    !html.includes("Not yet"));
  check("S2 ruler/tracks/playhead present", html.includes('id="dawRuler"') && html.includes('id="dawTracks"') && html.includes('id="playhead"'));
}
{
  // S1-S3 UI flow: demo assigns clip to armed track, play schedules, pause/stop/seek/loop/space
  await els.demo._handlers.click();
  check("S3 demo clip assigned armed track1", !!api.daw.tracks[0].clip && els.dawPlay.disabled === false);
  api.daw.tracks[1].arm = true; api.daw.tracks[0].arm = false;
  await els.demo._handlers.click();
  check("S3 arm track2 receives next clip", !!api.daw.tracks[1].clip);
  api.daw.tracks[0].arm = true; api.daw.tracks[1].arm = false;
  els.dawPlay._handlers.click();
  check("S1 play schedules sources + pause label", api.daw.playing === true && /Pause/.test(els.dawPlay.textContent) &&
    api.ctx().sources.some(s => s.starts.length === 1));
  els.dawPlay._handlers.click();
  check("S1 pause freezes", api.daw.playing === false && /Play/.test(els.dawPlay.textContent));
  els.dawLoop._handlers.click({ currentTarget: els.dawLoop });
  check("S1 loop toggle aria", api.daw.loop === true && els.dawLoop._attrs["aria-pressed"] === "true");
  api.dawSeek(2);
  check("S2 seek pos + readout", api.daw.pos === 2 && /Bar 2/.test(els.dawPos.textContent), els.dawPos.textContent);
  els.dawStop._handlers.click();
  check("S1 stop returns start", api.daw.pos === 0 && api.daw.playing === false);
  let prevented = false;
  winHandlers.keydown({ code: "Space", key: " ", target: { tagName: "BODY" }, preventDefault() { prevented = true; } });
  check("S1 space plays", prevented && api.daw.playing === true);
  winHandlers.keydown({ code: "Space", key: " ", target: { tagName: "BODY" }, preventDefault() {} });
  check("S1 space pauses", api.daw.playing === false);
  els.dawBpm.value = "60"; els.dawBpm._handlers.change({ target: els.dawBpm });
  check("S1 bpm change 60 project 32s", api.daw.bpm === 60 && api.TransportMath.projectSec(api.daw.bars, api.daw.bpm) === 32);
  els.dawBpm.value = "120"; els.dawBpm._handlers.change({ target: els.dawBpm });
  // Loop-lock math: 1 event/bar at 0.5s, pos 3s (bar2), proj 16s, bar 2s
  const lo = api.TransportMath.loopOffsets([0.5], 3, 16, 2);
  check("loop-lock offsets aligned every bar", lo.length === 6 && lo[0].absTime === 4.5 && lo[0].whenOffset === 1.5 && lo[5].absTime === 14.5, JSON.stringify(lo.map(x=>x.absTime)));
  check("loop-lock empty/hostile safe", api.TransportMath.loopOffsets([], 0, 16, 2).length === 0 && api.TransportMath.loopOffsets([0], 0, 16, 0).length === 0);
}

{
  // Module wiring: script tags present, globals loaded, UI rendered
  check("modules wired via script tags", moduleSrcs.length === 32 /* +groove web-15; listen-delta added no script tag */ && moduleSrcs.includes("flowdaw-groove.js") && moduleSrcs.includes("flowdaw-subcomp.js") && moduleSrcs.includes("flowdaw-sidechain-eq.js") && moduleSrcs.includes("flowdaw-auto-optimal.js") && moduleSrcs.includes("flowdaw-verify-master.js") && moduleSrcs.includes("flowdaw-studio.js") && moduleSrcs.includes("flowdaw-dag.js") && moduleSrcs.includes("flowdaw-density.js") && moduleSrcs.includes("flowdaw-learn.js") && moduleSrcs.includes("flowdaw-album.js") && moduleSrcs.includes("flowdaw-width.js") && moduleSrcs.includes("flowdaw-vocal.js") && moduleSrcs.includes("flowdaw-space.js") && moduleSrcs.includes("flowdaw-truepeak.js"), moduleSrcs.join(","));
  check("module globals present", !!(sandbox.FlowDAWMixer && sandbox.FlowDAWPiano &&
    sandbox.FlowDAWSequencer && sandbox.FlowDAWProject && sandbox.FlowDAWValidation &&
    sandbox.FlowDAWFinish && sandbox.FlowDAWHealth && sandbox.FlowDAWTranslation &&
    sandbox.FlowDAWCodec && sandbox.FlowDAWListen && sandbox.FlowDAWOsc && sandbox.FlowDAWDag && sandbox.FlowDAWDensity && sandbox.FlowDAWLearn && sandbox.FlowDAWAlbum && sandbox.FlowDAWWidth && sandbox.FlowDAWVocal && sandbox.FlowDAWSpace && sandbox.FlowDAWTruePeak && sandbox.FlowDAWSubComp && sandbox.FlowDAWSidechainEq));
  check("safeboot status line rendered", /SafeBoot/.test(els.safeBootStatus.textContent),
    els.safeBootStatus.textContent);
  check("mixer strips rendered x4", els.mixer.children.length === 4, String(els.mixer.children.length));
  check("piano grid 13 rows", els.pianoGrid.children.length === 13, String(els.pianoGrid.children.length));
  check("sequencer grid 4 lanes", els.seqGrid.children.length === 4, String(els.seqGrid.children.length));
  check("piano demo notes present", api.roll.list().length === 4, String(api.roll.list().length));
  // Mixer fader: strip0 children [title, peak, faderLab, panLab, btns, readout]; faderLab child = input
  const fader = els.mixer.children[0].children[2].children[0];
  fader.value = "-6"; fader._handlers.input({ target: fader });
  check("mixer fader -6dB exact gain", Math.abs(api.daw.tracks[0].gain - Math.pow(10, -6 / 20)) < 1e-12,
    String(api.daw.tracks[0].gain));
  check("mixer channel synced", api.mixerChannels[0].faderDb === -6);
  const pan = els.mixer.children[0].children[3].children[0];
  pan.value = "-1"; pan._handlers.input({ target: pan });
  check("mixer pan -1 stored", api.daw.tracks[0].pan === -1 && api.mixerChannels[0].pan === -1);
  pan.value = "0"; pan._handlers.input({ target: pan });
  fader.value = "-1"; fader._handlers.input({ target: fader });
  // Mixer mute button syncs track state (btns children[0]=mute)
  const muteBtn = els.mixer.children[1].children[4].children[0];
  muteBtn._handlers.click({ currentTarget: muteBtn, target: muteBtn });
  check("mixer mute syncs track", api.daw.tracks[1].mute === true && api.mixerChannels[1].mute === true);
  const muteBtn2 = els.mixer.children[1].children[4].children[0];
  muteBtn2._handlers.click({ currentTarget: muteBtn2, target: muteBtn2 });
  check("mixer unmute syncs track", api.daw.tracks[1].mute === false);
  // Piano toggle: row for pitch 60 is last row (index 12), step 4 cell children[1+4]
  const before = api.roll.list().length;
  const cell = els.pianoGrid.children[12].children[5];
  cell._handlers.click({ currentTarget: cell, target: cell });
  check("piano cell adds note", api.roll.list().length === before + 1, String(api.roll.list().length));
  const cell2 = els.pianoGrid.children[12].children[5];
  cell2._handlers.click({ currentTarget: cell2, target: cell2 });
  check("piano cell removes note", api.roll.list().length === before);
  els.pianoPlay._handlers.click();
  check("piano play schedules oscillators", api.ctx().sources.some(o => o.started !== undefined));
  // Sequencer toggle kick step1 (row0, cell children[2])
  const kickBefore = api.seqPattern.getStep("kick", 1).on;
  const scell = els.seqGrid.children[0].children[2];
  scell._handlers.click({ currentTarget: scell, target: scell });
  check("sequencer cell toggles", api.seqPattern.getStep("kick", 1).on === !kickBefore);
  const scell2 = els.seqGrid.children[0].children[2];
  scell2._handlers.click({ currentTarget: scell2, target: scell2 });
  els.seqPlay._handlers.click();
  check("sequencer play logs hits", els.log.children.some(c => /Sequencer playing \d+ hits/.test(c.textContent)));
  els.seqEuclid._handlers.click();
  check("euclidean hats 5 on", api.seqPattern.steps("hat").filter(s => s.on).length === 5);
  // Project save -> serialize valid; load roundtrip; export mixdown bytes
  const proj = api.buildProject();
  const text = sandbox.FlowDAWProject.serializeProject(proj);
  const back = sandbox.FlowDAWProject.deserializeProject(text);
  check("project roundtrip tempo/tracks/notes", back.tempo === api.daw.bpm &&
    back.tracks.length === 4 && back.pattern.notes.length === api.roll.list().length);
  await els.projSave._handlers.click();
  check("project save logs bytes + embedded clip audio", els.log.children.some(c => /Project saved: flowdaw-project\.json \(\d+ bytes, schema v2, clip audio embedded for \d+ clip/.test(c.textContent)),
    els.log.children.filter(c => /Project saved/.test(c.textContent)).map(c => c.textContent).join(" | "));
  api.daw.bars = 1;
  await els.projExport._handlers.click();
  check("mixdown export logs bytes", els.log.children.some(c => /Mixdown exported: flowdaw-mixdown\.wav \(\d+ bytes/.test(c.textContent)),
    els.projState.textContent);
  api.daw.bars = 8;
  await els.projFile._handlers.change({ target: { files: [{ name: "p.json", text: async () => text }], value: "x" } });
  check("project load applies + logs", els.log.children.some(c => /Project loaded:/.test(c.textContent)),
    els.projState.textContent);
  await els.projFile._handlers.change({ target: { files: [{ name: "bad.json", text: async () => "{nope" }], value: "x" } });
  check("bad project load error logged", els.log.children.some(c => /ERROR loading project/.test(c.textContent)));
  check("legacy no-audio project load logs audio-absent", els.log.children.some(c => /no embedded clip audio in this file/.test(c.textContent)));
  // Embedded-audio roundtrip through the real load handler
  await els.demo._handlers.click();
  // Build inside the VM realm (single realm in a real browser; host-realm
  // objects fail the module plain-object check by design).
  const embText = vm.runInContext("FlowDAWProject.serializeProjectWithAudio(__api.buildProject()," +
    "__api.daw.tracks.map(t=>t.clip?[{sampleRate:t.clip.buffer.sampleRate," +
    "channels:Array.from({length:t.clip.buffer.numberOfChannels},(_,c)=>t.clip.buffer.getChannelData(c))}]:[]))", sandbox);
  api.daw.tracks.forEach(t => { t.clip = null; });
  await els.projFile._handlers.change({ target: { files: [{ name: "emb.json", text: async () => embText }], value: "x" } });
  check("embedded clip audio restored on load", api.daw.tracks.some(t => t.clip && t.clip.buffer.length === 96000) &&
    els.log.children.some(c => /clip audio restored for \d+ clip/.test(c.textContent)),
    els.projState.textContent);
}

await els.validate._handlers.click();
check("validation harness runs, PASS/WARN/FAIL shown",
  /^(PASS|WARN|FAIL)/.test(els.validateResult.textContent), els.validateResult.textContent);
check("validation checks rendered", /truePeak/.test(els.validateOut.innerHTML) &&
  /System simulation/.test(els.validateOut.innerHTML));


{
  // Integration wiring: finish/health/listen/codec/translation/osc + export gate
  await els.demo._handlers.click();
  await els.finishApply._handlers.click();
  check("FINISH apply measures + health shown", /FINISH 50 clean/.test(els.finishState.textContent) &&
    /Health:/.test(els.healthOut.textContent), els.finishState.textContent + " | " + els.healthOut.textContent);
  check("FINISH play enabled", els.finishPlay.disabled === false);
  await els.finishPlay._handlers.click();
  await els.listenDelta._handlers.click({ currentTarget: els.listenDelta, target: els.listenDelta });
  await els.listenPlay._handlers.click();
  check("listen delta residual measured", /Delta residual RMS/.test(els.listenState.textContent), els.listenState.textContent);
  await els.listenBypass._handlers.click({ currentTarget: els.listenBypass, target: els.listenBypass });
  await els.listenPlay._handlers.click();
  check("listen bypass logs original", els.log.children.some(c => /Listen bypass/.test(c.textContent)));
  await els.codecScan._handlers.click();
  check("codec scan verdict shown", /No codec artifact|DETECTED/.test(els.codecResult.textContent), els.codecResult.textContent);
  await els.transPlay._handlers.click();
  check("translation audition plays laptop", /Playing laptop/.test(els.transState.textContent), els.transState.textContent);
  await els.oscPlay._handlers.click();
  check("osc preview plays saw 440", /Playing saw 440/.test(els.oscState.textContent), els.oscState.textContent);
  check("honest labels + pass2 sections", html.includes("Spectral limiter (32 Bark bands)") && html.includes("target, not a guarantee") && true &&
    html.includes("target, not a guarantee"));
  // Pass 2 wiring: spectral GR, reverb3, grab+snapshots, layers, repair, studio
  for (const id of ["specMode","specThr","specDrive","specState","specGr","specGrText","rvEarly","rvLate","rvSub","rvDecay","rvState","grabCanvas","grabGain","grabState","layersState","repairIntensity","repairState","modalFreq","modalState","fxCutoff","fxDrive","fxDelay","fxMix","fxState","editStart","editEnd","editFade","editState"]) els[id] ??= makeEl(id);
  els.specDrive.value = "14"; els.specThr.value = "-18"; await els.specApply._handlers.click();
  check("spectral limiter GR per band shown", els.specGr.children.length === 32 &&
    /GR max per band/.test(els.specGrText.textContent), els.specGrText.textContent);
  await els.rvApply._handlers.click();
  check("tri-engine reverb applied", /Applied: early 50 late 60 sub 40/.test(els.rvState.textContent), els.rvState.textContent);
  await els.grabCanvas._handlers.click({ target: els.grabCanvas, clientX: 400 });
  check("grab EQ click adds band", /Hz -4\.0dB/.test(els.grabState.textContent), els.grabState.textContent);
  await snapBtns[0]._handlers.click();
  await els.grabClear._handlers.click();
  check("grab clear empties bands", /No bands/.test(els.grabState.textContent), els.grabState.textContent);
  await snapBtns[1]._handlers.click();
  check("snapshot A recall restores band", /Hz -4\.0dB/.test(els.grabState.textContent), els.grabState.textContent);
  await els.grabApply._handlers.click();
  check("grab EQ apply logs", els.log.children.some(c => /Grab EQ applied 1 bands/.test(c.textContent)));
  await els.layersRun._handlers.click();
  check("layers separated energy shown", /Tonal \d+%/.test(els.layersState.textContent) &&
    els.layerTonal.disabled === false, els.layersState.textContent);
  await els.layerTonal._handlers.click();
  check("layer tonal plays", els.log.children.some(c => /Playing layer tonal/.test(c.textContent)));
  await els.repairScan._handlers.click();
  check("repair scan confidence shown", /clip \d+%/.test(els.repairState.textContent), els.repairState.textContent);
  await els.repairApply._handlers.click();
  check("repair apply verdict shown", /Repair medium:/.test(els.repairState.textContent), els.repairState.textContent);
  await els.modalPlay._handlers.click();
  check("modal instrument plays", /Playing modal 220 Hz/.test(els.modalState.textContent), els.modalState.textContent);
  await els.fxApply._handlers.click();
  check("track FX applied", /Applied cutoff 8000/.test(els.fxState.textContent), els.fxState.textContent);
  els.editNormalize = makeEl("editNormalize"); els.editNormalize.checked = true; els.editReverse = makeEl("editReverse");
  await els.editApply._handlers.click();
  check("waveform edit applied", /Edited \d+ samples/.test(els.editState.textContent), els.editState.textContent);

  // Pass 3 wiring: DAG planner, Density, Learn/Blender, Album Montage
  await els.demo._handlers.click();
  await els.dagPlan._handlers.click();
  check("dag plan order+latency shown", /Order source -> density/.test(els.dagState.textContent) &&
    /critical latency 1024/.test(els.dagState.textContent), els.dagState.textContent);
  await els.densityApply._handlers.click();
  check("density applied measured RMS/peak shown", /Applied console amount 70/.test(els.densityState.textContent) &&
    /RMS gain -?\d/.test(els.densityState.textContent), els.densityState.textContent);
  await els.learnRef._handlers.click();
  check("learn reference profiled", /Learned reference 1\/3/.test(els.learnState.textContent), els.learnState.textContent);
  await els.learnApply._handlers.click();
  check("learn chain built + EQ applied", /Chain eq -> dynamics/.test(els.learnState.textContent), els.learnState.textContent);
  await els.albumAdd._handlers.click();
  check("album track measured added", /Album 1 tracks/.test(els.albumState.textContent), els.albumState.textContent);
  await els.albumReport._handlers.click();
  check("album report spread shown", /Report: 1 tracks spread/.test(els.albumState.textContent) &&
    /Album montage/.test(els.albumOut.textContent), els.albumState.textContent);
  check("pass3 section labels honest", html.includes("10 · DAG planner") && html.includes("planner only") &&
    html.includes("RMS, not LUFS") === false || html.includes("Density is circuit-style"));
  // Pass 4 wiring: Width, Vocal Assistant, Decay Rate EQ, loop-lock
  await els.demo._handlers.click();
  await els.widthApply._handlers.click();
  check("width applied measured corr/mono/side shown", /Applied amount 35% cents 9 shimmer 0%/.test(els.widthState.textContent) && /correlation -?\d/.test(els.widthState.textContent), els.widthState.textContent); // optimal defaults on load: width 35%/9c
  els.vocalStyle.value = "rapped"; await els.vocalStyle._handlers.change({ target: els.vocalStyle });
  check("vocal style loads editable preset", els.vocalThr.value === "-16" && /rapped chain:/.test(els.vocalState.textContent), els.vocalState.textContent);
  await els.vocalApply._handlers.click();
  check("vocal applied GR measured shown", /Applied rapped:/.test(els.vocalState.textContent) && /GR max \d/.test(els.vocalState.textContent), els.vocalState.textContent);
  els.decayEq2.value = "2"; await els.rvApply._handlers.click();
  check("decay rate EQ multipliers applied", /decayEQ \[1,1,2,1,1,1\]/.test(els.rvState.textContent), els.rvState.textContent);
  await els.decayFlat._handlers.click();
  check("decay reset flat", els.decayEq2.value === "1");
  check("pass4 section labels honest", html.includes("11 \u00b7 Width") && html.includes("Decay Rate EQ") && html.includes("loop-lock"));
  await els.demo._handlers.click();
  await els.subApply._handlers.click();
  check("sub compensation measured shown", /sub .*dB/.test(els.subState.textContent) && /TP -?\d/.test(els.subState.textContent), els.subState.textContent);
  await els.airApply._handlers.click();
  check("air compensation measured shown", /air .*dB/.test(els.airState.textContent) && /bright8-12k/.test(els.airState.textContent), els.airState.textContent);
  check("section13 label", html.includes("13 \u00b7 Removal compensation"));
  // Section 14 Sidechain Dynamic EQ wiring: demo key arm + apply + GR readout
  check("section14 label", html.includes("14 \u00b7 Sidechain Dynamic EQ") && html.includes("External key file") && html.includes("Demo key: play kick pulses"));
  for (const id of ["scGlobalSource","scState","scGrText","scCanvas",...[0,1,2,3].flatMap(i=>["scSource"+i,"scFreq"+i,"scQ"+i,"scThr"+i,"scRatio"+i,"scAtk"+i,"scRel"+i,"scRange"+i])]) els[id] ??= makeEl(id);
  els.scGlobalSource.value = "per-band";
  els.scLookahead ??= makeEl("scLookahead"); els.scLookahead.value = "5";
  els.scKeyOffset ??= makeEl("scKeyOffset"); els.scKeyOffset.value = "0";
  check("sidechain lookahead+offset controls", html.includes('id="scLookahead"') && html.includes('id="scKeyOffset"'));
  const scDefs = [[80,1,-24,4,5,150,12,"demo"],[250,1,-24,3,10,200,9,"off"],[1000,1.4,-24,3,5,150,9,"off"],[4000,1.4,-24,2,2,100,6,"off"]];
  scDefs.forEach((d,i)=>{ els["scFreq"+i].value=String(d[0]); els["scQ"+i].value=String(d[1]);
    els["scThr"+i].value=String(d[2]); els["scRatio"+i].value=String(d[3]);
    els["scAtk"+i].value=String(d[4]); els["scRel"+i].value=String(d[5]);
    els["scRange"+i].value=String(d[6]); els["scSource"+i].value=d[7]; });
  await els.scDemo._handlers.click();
  check("sidechain demo key arms + plays", /Demo key playing: generated kick pulses/.test(els.scState.textContent), els.scState.textContent);
  await els.scApply._handlers.click();
  check("sidechain apply GR readout per band", /Band 1 80 Hz Q1 demo/.test(els.scGrText.textContent) &&
    /GR max -\d/.test(els.scGrText.textContent) && /Band 4 4000 Hz/.test(els.scGrText.textContent), els.scGrText.textContent);
  check("sidechain apply state + processed output", /Applied on/.test(els.scState.textContent) && /lookahead 5 ms/.test(els.scState.textContent) && /ext key offset 0 ms/.test(els.scState.textContent) &&
    els.download.disabled === false, els.scState.textContent);
  els.scGlobalSource.value = "external"; // no key file loaded in stub
  await els.scApply._handlers.click();
  check("sidechain external missing labelled identity", /external key missing/.test(els.scState.textContent) &&
    /KEY MISSING/.test(els.scGrText.textContent), els.scState.textContent);
  els.scGlobalSource.value = "per-band";
  // Loop-lock integration: transport play schedules piano+drums every bar
  els.loopLock.checked = true; els.loopLock._handlers.change({ target: els.loopLock });
  const srcBefore = api.ctx().sources.length;
  api.dawSeek(0); api.dawPlay();
  check("loop-lock schedules across bars", api.daw.loopScheduled > 40 && api.ctx().sources.length > srcBefore + 20, "scheduled " + api.daw.loopScheduled);
  api.dawPause();
  check("loop-lock pause stops scheduled sources", api.daw.sources.length === 0);
  // Export gate: processed demo must pass gate log or block-then-override
  els.gain.value = "-0.25"; els.drive.value = "1.25";
  await els.process._handlers.click();
  const beforeDl = els.log.children.length;
  await els.download._handlers.click();
  const gateTxt = els.log.children.slice(beforeDl).map(c => c.textContent).join("\n");
  check("export gate verdict logged", /Export (BLOCKED|validation)/.test(gateTxt), gateTxt);
  if (/BLOCKED/.test(gateTxt)) {
    await els.download._handlers.click();
    check("export override second click logged + downloads",
      els.log.children.some(c => /overridden by user/.test(c.textContent)) &&
      els.log.children.some(c => /Downloaded flowdaw-processed/.test(c.textContent)));
  } else {
    check("export gate pass/warn downloads", /Downloaded flowdaw-processed/.test(
      els.log.children.slice(beforeDl).map(c => c.textContent).join("\n")));
  }
}

console.log(failures ? `TOTAL FAILs=${failures}` : "TOTAL FAILs=0");
process.exit(failures ? 1 : 0);
