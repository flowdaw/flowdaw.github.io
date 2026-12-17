import { createRequire } from "node:module";
import { Worker as NodeWorker } from "node:worker_threads";
const require = createRequire(import.meta.url);
const W = require("../flowdaw-worker.js");
let failures = 0, total = 0;
const check = (n, ok, d = "") => { total++; console.log((ok ? "PASS " : "FAIL ") + n + (d ? " (" + d + ")" : "")); if (!ok) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const busy = ms => { const t = Date.now(); while (Date.now() - t < ms) { /* spin */ } };

// ---- 1. Long synthetic job yields: event-loop ticks during, not after ----
{
  let ticks = 0, ticksAtDone = -1;
  const iv = setInterval(() => { ticks++; }, 1);
  const prog = [];
  const job = { name: "long", total: 120, chunkSize: 1, timeBudgetMs: 0,
    step: () => busy(0.4), finish: () => "done" };
  const r = await W.runChunked(job, { onProgress: p => prog.push(p.fraction) });
  ticksAtDone = ticks; clearInterval(iv);
  check("long job result", r === "done");
  check("event loop ticked during job", ticksAtDone >= 5, "ticks=" + ticksAtDone);
  check("progress monotonic", prog.every((v, i) => i === 0 || v >= prog[i - 1]), "n=" + prog.length);
  check("progress ends exactly 1 once", prog[prog.length - 1] === 1 && prog.filter(v => v === 1).length === 1);
  check("progress within [0,1]", prog.every(v => v > 0 && v <= 1));
}

// ---- 2. Chunked result bitwise identical to sync (stateful recurrence) ----
{
  const n = 100000, inp = new Float64Array(n);
  let s = 12345; for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) % 2147483648; inp[i] = s / 2147483648 * 2 - 1; }
  const syncOut = new Float64Array(n); let y = 0;
  for (let i = 0; i < n; i++) { y = 0.98 * y + 0.02 * inp[i]; syncOut[i] = y; }
  const out = new Float64Array(n); let y2 = 0;
  const job = { total: n, chunkSize: 32768, timeBudgetMs: 0,
    step: (a, b) => { for (let i = a; i < b; i++) { y2 = 0.98 * y2 + 0.02 * inp[i]; out[i] = y2; } },
    finish: () => out };
  const r = await W.runChunked(job);
  check("chunked == sync bitwise", r.every((v, i) => v === syncOut[i]));
  const r2 = await W.runChunked({ total: n, chunkSize: 9999, timeBudgetMs: 0,
    step: (a, b) => { for (let i = a; i < b; i++) { /* recompute into out2 */ } }, finish: () => null });
  check("second run completes", r2 === null);
  // sync twin agrees
  const out3 = new Float64Array(n); let y3 = 0;
  const r3 = W.runSync({ total: n, chunkSize: 32768,
    step: (a, b) => { for (let i = a; i < b; i++) { y3 = 0.98 * y3 + 0.02 * inp[i]; out3[i] = y3; } },
    finish: () => out3 });
  check("runSync == sync bitwise", r3.every((v, i) => v === syncOut[i]));
}

// ---- 3. Cancel stops: running, before start; finish never called ----
{
  const token = W.createCancelToken();
  let steps = 0, finished = false;
  const p = W.runChunked({ total: 1000, chunkSize: 1, timeBudgetMs: 0,
    step: () => { steps++; busy(0.2); }, finish: () => { finished = true; } },
    { token, onProgress: pr => { if (pr.fraction >= 0.3) token.cancel(); } });
  let code = null; try { await p; } catch (e) { code = e.code; }
  check("cancel rejects FLOWDAW_CANCELLED", code === "FLOWDAW_CANCELLED", String(code));
  check("cancel stopped early", steps < 1000 && steps >= 300, "steps=" + steps);
  check("cancel: finish not called", finished === false);

  const t2 = W.createCancelToken(); t2.cancel();
  let steps2 = 0, code2 = null;
  try { await W.runChunked({ total: 10, step: () => { steps2++; } }, { token: t2 }); }
  catch (e) { code2 = e.code; }
  check("pre-cancelled: no steps, rejects", steps2 === 0 && code2 === "FLOWDAW_CANCELLED");

  // AbortSignal-shaped token also honoured
  const ac = new AbortController();
  let steps3 = 0, code3 = null;
  const p3 = W.runChunked({ total: 500, chunkSize: 1, timeBudgetMs: 0, step: () => { steps3++; } },
    { signal: ac.signal, onProgress: pr => { if (pr.fraction >= 0.2) ac.abort(); } });
  try { await p3; } catch (e) { code3 = e.code; }
  check("AbortSignal cancel honoured", code3 === "FLOWDAW_CANCELLED" && steps3 < 500, "steps=" + steps3);
}

// ---- 4. Zero-total + hostile fail-closed ----
{
  let prog = [];
  const r = await W.runChunked({ total: 0, step: () => { throw new Error("must not run"); }, finish: () => 42 },
    { onProgress: p => prog.push(p.fraction) });
  check("zero-total finish result + progress 1", r === 42 && prog.length === 1 && prog[0] === 1);

  const bad = [
    ["total NaN", { total: NaN, step: () => {} }],
    ["total -1", { total: -1, step: () => {} }],
    ["total 1e20", { total: 1e20, step: () => {} }],
    ["total fractional", { total: 2.5, step: () => {} }],
    ["step missing", { total: 10 }],
    ["job null", null],
    ["chunkSize NaN", { total: 10, chunkSize: NaN, step: () => {} }],
  ];
  for (const [name, job] of bad) {
    let code = null; try { await W.runChunked(job); } catch (e) { code = e.code; }
    check("hostile rejected: " + name, code === "FLOWDAW_INVALID_JOB", String(code));
  }
  // step throws -> reject, finish not called
  let fin = false, msg = "";
  try { await W.runChunked({ total: 10, chunkSize: 5, timeBudgetMs: 0,
    step: a => { if (a >= 5) throw new Error("boom"); }, finish: () => { fin = true; } }); }
  catch (e) { msg = e.message; }
  check("step throw propagates, finish skipped", msg === "boom" && fin === false);
  // progress callback throws -> job still succeeds, counted
  const stats = {};
  const r2 = await W.runChunked({ total: 20, chunkSize: 1, timeBudgetMs: 0, step: () => {}, finish: () => "ok" },
    { onProgress: () => { throw new Error("ui fault"); }, stats });
  check("progress callback fault isolated", r2 === "ok" && stats.progressErrors >= 1, "errs=" + stats.progressErrors);
}

// ---- 5. Queue serial FIFO order, error isolation, cancel queued, full ----
{
  const q = W.createQueue({ maxPending: 8 });
  const events = [];
  const mk = (name, ms) => ({ name, total: 5, chunkSize: 1, timeBudgetMs: 0,
    step: async a => { if (a === 0) events.push(name + ":start"); await sleep(ms); },
    finish: () => { events.push(name + ":end"); return name; } });
  const h1 = q.enqueue(mk("A", 4)), h2 = q.enqueue(mk("B", 1)), h3 = q.enqueue(mk("C", 1));
  const rs = await Promise.all([h1.promise, h2.promise, h3.promise]);
  check("queue results in order", rs.join(",") === "A,B,C");
  check("queue strictly serial FIFO",
    events.join(" ") === "A:start A:end B:start B:end C:start C:end", events.join(" "));
  check("queue ids monotonic", h1.id < h2.id && h2.id < h3.id);
  check("queue idle after drain", q.size() === 0 && q.running() === null);

  const q2 = W.createQueue({});
  const ran = [];
  const a = q2.enqueue({ name: "a", total: 3, chunkSize: 1, timeBudgetMs: 0, step: async () => { await sleep(5); }, finish: () => { ran.push("a"); return "a"; } });
  const b = q2.enqueue({ name: "b", total: 1, step: () => { ran.push("b"); }, finish: () => "b" });
  const c = q2.enqueue({ name: "c", total: 1, step: () => { ran.push("c"); }, finish: () => "c" });
  b.cancel();
  let bCode = null; b.promise.catch(e => { bCode = e.code; });
  await Promise.allSettled([a.promise, b.promise, c.promise]);
  check("cancelled queued job never ran", !ran.includes("b") && ran.includes("a") && ran.includes("c"), ran.join(","));
  check("cancelled queued rejects cancelled", bCode === "FLOWDAW_CANCELLED");

  const q3 = W.createQueue({});
  const e1 = q3.enqueue({ name: "bad", total: 1, step: () => { throw new Error("nope"); } });
  const e2 = q3.enqueue({ name: "good", total: 1, step: () => {}, finish: () => "good" });
  let e1Msg = ""; e1.promise.catch(e => { e1Msg = e.message; });
  check("error isolation: next job runs", (await e2.promise) === "good");
  await sleep(0);
  check("failed job error delivered", e1Msg === "nope");
  check("queue stats count outcomes", q3.stats().failed === 1 && q3.stats().completed === 1,
    JSON.stringify(q3.stats()));

  const q4 = W.createQueue({ maxPending: 1 });
  const f1 = q4.enqueue({ name: "run", total: 50, chunkSize: 1, timeBudgetMs: 0, step: async () => { await sleep(2); }, finish: () => 1 });
  const f2 = q4.enqueue({ name: "wait", total: 1, step: () => {}, finish: () => 2 });
  const f3 = q4.enqueue({ name: "overflow", total: 1, step: () => {}, finish: () => 3 });
  let f3Code = null; f3.promise.catch(e => { f3Code = e.code; });
  await Promise.allSettled([f1.promise, f2.promise, f3.promise]);
  check("queue full fail-closed", f3Code === "FLOWDAW_QUEUE_FULL", String(f3Code));

  // opaque fn job: cancel during -> result discarded even if fn completes
  const q5 = W.createQueue({});
  const g = q5.enqueue(async () => { await sleep(20); return "late"; }, { name: "opaque" });
  await sleep(5); g.cancel();
  let gCode = null, gVal = null;
  try { gVal = await g.promise; } catch (e) { gCode = e.code; }
  check("opaque cancel discards late result", gCode === "FLOWDAW_CANCELLED" && gVal === null);
}

// ---- 6. Pack/unpack typed arrays (worker transfer encoding) ----
{
  const val = { channels: [new Float64Array([0.1, NaN, -0.5]), new Float32Array([1, 2])],
    stats: { peak: 0.9, n: 3 }, label: "x", ints: new Int16Array([-3, 7]) };
  const { packed, transfer } = W.packValue(val);
  check("pack collects transfer buffers", transfer.length === 3, "n=" + transfer.length);
  const back = W.unpackValue(packed);
  check("pack roundtrip Float64 bitwise-ish", back.channels[0][0] === 0.1 && Number.isNaN(back.channels[0][1]) && back.channels[0][2] === -0.5);
  check("pack roundtrip types", back.channels[1] instanceof Float32Array && back.ints instanceof Int16Array && back.stats.peak === 0.9 && back.label === "x");
  let code = null;
  try { W.unpackValue({ __typed: "EvilArray", buffer: new ArrayBuffer(8) }); } catch (e) { code = e.code; }
  check("unpack hostile tag rejected", code === "FLOWDAW_INVALID_JOB", String(code));
  let deep = { v: 1 }; for (let i = 0; i < 40; i++) deep = { a: deep };
  let code2 = null; try { W.packValue(deep); } catch (e) { code2 = e.code; }
  check("pack hostile depth rejected", code2 === "FLOWDAW_INVALID_JOB", String(code2));
  const cyc = {}; cyc.self = cyc;
  let code3 = null; try { W.packValue(cyc); } catch (e) { code3 = e.code; }
  check("pack cycle rejected", code3 === "FLOWDAW_INVALID_JOB", String(code3));
}

// ---- 7. Worker source: allowlist only, hostile rejected, no eval ----
{
  const src = W.buildWorkerSource({
    modules: [{ url: "https://flowdaw.example/flowdaw-finish.js" }],
    jobs: { finish: "FlowDAWFinish.applyFinish", gain: "Fake.chans" } });
  check("worker source importScripts module", src.includes("importScripts") && src.includes("flowdaw-finish.js"));
  check("worker source allowlist dispatch", src.includes("FlowDAWFinish") && src.includes("applyFinish"));
  check("worker source no eval/Function", !/\beval\s*\(/.test(src) && !/new Function/.test(src));
  const hostile = [
    ["job path injection", { modules: [{ url: "https://x.example/a.js" }], jobs: { x: "a;evil()" } }],
    ["job path proto", { modules: [{ url: "https://x.example/a.js" }], jobs: { x: "__proto__.polluted" } }],
    ["javascript url", { modules: [{ url: "javascript:alert(1)" }], jobs: { x: "A.b" } }],
    ["data url", { modules: [{ url: "data:text/javascript,evil" }], jobs: { x: "A.b" } }],
    ["empty jobs", { modules: [{ url: "https://x.example/a.js" }], jobs: {} }],
    ["no modules", { modules: [], jobs: { x: "A.b" } }],
  ];
  for (const [name, cfg] of hostile) {
    let code = null; try { W.buildWorkerSource(cfg); } catch (e) { code = e.code; }
    check("worker hostile rejected: " + name, code === "FLOWDAW_INVALID_JOB", String(code));
  }
}

// ---- 8. Honest capability + fallback labelling (Node has no browser Worker) ----
{
  const cap = W.workerCapability();
  check("capability honest in Node (no Worker claim)", cap.worker === false && typeof cap.reason === "string" && cap.reason.length > 0,
    JSON.stringify(cap));
  const noFb = W.createWorkerRunner({
    modules: [{ url: "https://x.example/fake.js" }], jobs: { add: "Fake.add" } });
  let code = null;
  try { await noFb.run("add", [1, 2]); } catch (e) { code = e.code; }
  check("no worker + no fallback fail-closed", code === "FLOWDAW_WORKER_UNAVAILABLE", String(code));
  check("never claims worker when fallback/unavailable", noFb.workerUsed() === false && noFb.mode() !== "worker");

  const withFb = W.createWorkerRunner({
    modules: [{ url: "https://x.example/fake.js" }], jobs: { add: "Fake.add" },
    fallback: { add: (a, b) => a + b } });
  const phases = [];
  const r = await withFb.run("add", [20, 22], { onProgress: p => phases.push(p.phase + ":" + p.mode) });
  check("fallback result correct", r === 42);
  check("fallback labelled main-thread, workerUsed false",
    withFb.workerUsed() === false && phases.every(s => s.includes("main-thread")), phases.join(" "));
  let code2 = null;
  try { await withFb.run("unknownJob", []); } catch (e) { code2 = e.code; }
  check("unknown job name rejected", code2 === "FLOWDAW_INVALID_JOB", String(code2));
}

// ---- 9. Real off-thread protocol via Node worker_threads harness ----
// Honest label: this proves the worker SOURCE protocol in a real thread;
// the browser Blob-Worker path itself is PC-retest gated.
{
  const shim = `
    const { parentPort } = require("node:worker_threads");
    global.self = global;
    global.postMessage = (m, t) => parentPort.postMessage(m, t);
    let _om = null;
    Object.defineProperty(global, "onmessage", { get: () => _om, set: f => { _om = f; } });
    parentPort.on("message", data => { if (_om) _om({ data }); });
    global.importScripts = (...urls) => { for (const u of urls) {
      if (u.includes("fake")) { global.Fake = {
        add: (a, b) => a + b,
        busy: ms => { const t = Date.now(); while (Date.now() - t < ms) {} return ms; },
        chans: (ch, g) => ({ channels: ch.map(c => Float64Array.from(c, v => v * g)), peak: 0.5 })
      }; } else throw new Error("no module " + u); } };
  `;
  class HarnessWorker {
    constructor(source) {
      this.w = new NodeWorker(shim + "\n" + source, { eval: true });
      this.onmessage = null; this.onerror = null; this.terminated = false;
      this.w.on("message", data => { if (this.onmessage) this.onmessage({ data }); });
      this.w.on("error", err => { if (this.onerror) this.onerror(err); });
    }
    postMessage(msg, transfer) { this.w.postMessage(msg, transfer); }
    terminate() { this.terminated = true; return this.w.terminate(); }
  }
  const runner = W.createWorkerRunner({
    modules: [{ url: "https://x.example/fake.js" }],
    jobs: { add: "Fake.add", busy: "Fake.busy", chans: "Fake.chans" },
    createWorker: source => new HarnessWorker(source),
    handshakeTimeoutMs: 5000 });
  const phases = [];
  const r = await runner.run("add", [19, 23], { onProgress: p => phases.push(p.phase) });
  check("worker-thread job result", r === 42);
  check("workerUsed true only after real handshake", runner.workerUsed() === true && runner.mode() === "worker");
  check("worker progress phases honest (no fake %)", phases.includes("running-in-worker") && phases[phases.length - 1] === "done",
    phases.join(">"));

  const chans = [new Float64Array([0.25, -0.5]), new Float64Array([1, 0])];
  const out = await runner.run("chans", [chans, 2]);
  check("worker typed-array roundtrip", out.channels[0][0] === 0.5 && out.channels[0][1] === -1 && out.peak === 0.5);
  check("caller buffers not detached by default", chans[0].length === 2 && chans[0][0] === 0.25);

  // Cancel a busy worker job: terminate + respawn, next job succeeds.
  const token = W.createCancelToken();
  const p = runner.run("busy", [3000], { token });
  await sleep(150); token.cancel();
  let code = null; const t0 = Date.now();
  try { await p; } catch (e) { code = e.code; }
  check("worker cancel rejects promptly", code === "FLOWDAW_CANCELLED" && Date.now() - t0 < 1500,
    "code=" + code + " ms=" + (Date.now() - t0));
  const r2 = await runner.run("add", [1, 1]);
  check("worker respawns after cancel-terminate", r2 === 2 && runner.workerUsed() === true);
  check("runner stats count worker jobs", runner.stats().workerJobs >= 3, JSON.stringify(runner.stats()));
  await runner.terminate();
  check("terminate clears workerUsed", runner.workerUsed() === false);

  // Handshake failure -> labelled fallback, never worker claim
  const badRunner = W.createWorkerRunner({
    modules: [{ url: "https://x.example/fake.js" }], jobs: { add: "Fake.add" },
    createWorker: () => ({ postMessage() {}, terminate() {}, onmessage: null, onerror: null }),
    handshakeTimeoutMs: 200, fallback: { add: (a, b) => a + b } });
  const rb = await badRunner.run("add", [2, 3]);
  check("handshake timeout falls back labelled", rb === 5 && badRunner.workerUsed() === false &&
    badRunner.mode() === "main-thread-fallback", badRunner.mode());
  await badRunner.terminate();
}

// ---- 10. Real FlowDAW module dispatched in a real thread ----
{
  const repoRoot = new URL("..", import.meta.url).pathname;
  const shim = `
    const { parentPort } = require("node:worker_threads");
    global.self = global;
    global.postMessage = (m, t) => parentPort.postMessage(m, t);
    let _om = null;
    Object.defineProperty(global, "onmessage", { get: () => _om, set: f => { _om = f; } });
    parentPort.on("message", data => { if (_om) _om({ data }); });
    global.importScripts = (...urls) => { for (const u of urls) {
      const file = u.split("/").pop();
      if (file === "flowdaw-finish.js") global.FlowDAWFinish = require(${JSON.stringify(repoRoot)} + file);
      else if (file === "fake.js") global.Fake = { boom: () => { throw new Error("kaboom"); }, add: (a, b) => a + b, busy: ms => { const t = Date.now(); while (Date.now() - t < ms) {} return ms; } };
      else throw new Error("no module " + u); } };
  `;
  class HarnessWorker {
    constructor(source) {
      this.w = new NodeWorker(shim + "\n" + source, { eval: true });
      this.onmessage = null; this.onerror = null;
      this.w.on("message", data => { if (this.onmessage) this.onmessage({ data }); });
      this.w.on("error", err => { if (this.onerror) this.onerror(err); });
    }
    postMessage(msg, transfer) { this.w.postMessage(msg, transfer); }
    terminate() { return this.w.terminate(); }
  }
  const Finish = require("../flowdaw-finish.js");
  const SR = 48000, n = SR / 2;
  const L = new Float64Array(n), R = new Float64Array(n);
  for (let i = 0; i < n; i++) { L[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / SR); R[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / SR + 0.3); }
  const sync = Finish.applyFinish(L, R, SR, { amount: 50, vibe: "clean", preserve: 0, inputLufs: -23 });
  const runner = W.createWorkerRunner({
    modules: [{ url: "https://x.example/flowdaw-finish.js" }, { url: "https://x.example/fake.js" }],
    jobs: { finish: "FlowDAWFinish.applyFinish", boom: "Fake.boom", add: "Fake.add", busy: "Fake.busy" },
    createWorker: s => new HarnessWorker(s), handshakeTimeoutMs: 5000 });
  const r = await runner.run("finish", [L, R, SR, { amount: 50, vibe: "clean", preserve: 0, inputLufs: -23 }]);
  check("real finish in worker == sync bitwise",
    r.left.every((v, i) => v === sync.left[i]) && r.right.every((v, i) => v === sync.right[i]));
  check("real finish metadata survives pack", r.appliedGainDb === sync.appliedGainDb && r.macro.targetLufs === -14);
  check("source channels intact after worker job", L.length === n && Math.abs(L[100]) > 0);
  let code = null, msg = "";
  try { await runner.run("boom", []); } catch (e) { code = e.code; msg = e.message; }
  check("worker job error isolated + named", code === "FLOWDAW_JOB_FAILED" && msg.includes("kaboom"), msg);
  check("worker survives job error", (await runner.run("add", [40, 2])) === 42 && runner.workerUsed());
  // Cancel a job queued behind a busy worker job: worker untouched.
  const busyP = runner.run("busy", [400]);
  const tkn = W.createCancelToken();
  const queuedP = runner.run("add", [1, 2], { token: tkn });
  await sleep(50); tkn.cancel();
  let qCode = null; queuedP.catch(e => { qCode = e.code; });
  check("busy job completes despite queued cancel", (await busyP) === 400);
  await sleep(0);
  check("queued-behind-worker cancel rejects cancelled", qCode === "FLOWDAW_CANCELLED", String(qCode));
  check("worker still alive after queued cancel", runner.workerUsed() && (await runner.run("add", [1, 1])) === 2);
  await runner.terminate();
}

// ---- 11. applyJobConfig + adaptive budget + queue cancel-running ----
{
  const cfg = W.applyJobConfig("https://flowdaw.example/app/");
  check("applyJobConfig absolute module urls",
    cfg.modules.length === 21 /* +translation/osc (preview-worker slice); was 19 +verify-master */ && cfg.modules.every(m => m.url.startsWith("https://flowdaw.example/app/flowdaw-")));
  check("applyJobConfig builds valid worker source", W.buildWorkerSource(cfg).includes("FlowDAWFinish"));
  let code = null;
  try { W.applyJobConfig("file:///home/user/index.html"); } catch (e) { code = e.code; }
  check("applyJobConfig file:// rejected (fallback route instead)", code === "FLOWDAW_INVALID_JOB");

  const stats = {};
  let steps = 0;
  await W.runChunked({ total: 2000, chunkSize: 1, timeBudgetMs: 8, step: () => { steps++; const t = performance.now(); while (performance.now() - t < 0.05) {} } }, { stats });
  check("adaptive budget: yields << chunks", steps === 2000 && stats.yields > 0 && stats.yields < 200 && stats.chunks === 2000,
    "yields=" + stats.yields + " chunks=" + stats.chunks);

  const q = W.createQueue({});
  let ran = 0;
  const h = q.enqueue({ name: "long", total: 500, chunkSize: 1, timeBudgetMs: 0,
    step: async () => { ran++; await sleep(1); } });
  await sleep(30); h.cancel();
  let hCode = null; try { await h.promise; } catch (e) { hCode = e.code; }
  check("queue cancel running stops job", hCode === "FLOWDAW_CANCELLED" && ran < 500, "ran=" + ran);
  await q.onIdle();
  check("queue idle after cancel", q.size() === 0);
}

console.log(`TOTAL ${total - failures}/${total} FAILs=${failures}`);
process.exit(failures ? 1 : 0);
