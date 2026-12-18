// FlowDAW Worker Queue — no-freeze Apply execution: serial job queue,
// chunked main-thread runner with yielding, and a Web Worker runner that
// dispatches allowlisted module methods off-thread. Standalone, browser
// + Node, no third-party code.
//
// Honest labels (measured by tests/test_worker_queue.mjs):
// - Whole-buffer Apply handlers in index.html (FINISH, spectral limiter,
//   reverb, repair, density, vocal, width, codec notch, space, true-peak)
//   are synchronous functions over full channel arrays. They are NOT
//   internally chunkable without changing their results, so this module
//   offers exactly two no-freeze routes and never conflates them:
//   (a) worker route: the sync function runs in a Web Worker (Blob URL +
//       importScripts of the same module files); the tab stays responsive,
//       progress is phase-only (queued/running-in-worker/done) because a
//       sync function cannot report intermediate percent — no fake %;
//       cancel terminates the worker (the only reliable stop) and the
//       next job respawns it.
//   (b) chunked route: for work the caller CAN split into ordered ranges
//       (per-sample engines, encode, analysis), runChunked yields to the
//       event loop between time-budgeted slices; progress is a real
//       fraction, cancel stops at the next slice, finish() never runs
//       on cancel so no partial result is ever delivered.
// - Fallback is labelled, never disguised: if Worker/Blob/importScripts
//   is unavailable or the handshake fails, jobs run only via an explicit
//   caller-supplied fallback and mode() reports "main-thread-fallback"
//   with workerUsed() === false. With no fallback the job rejects
//   FLOWDAW_WORKER_UNAVAILABLE (fail-closed) instead of silently running
//   heavy sync work on the UI thread.
// - The queue is strictly serial FIFO: one job at a time, so two Apply
//   renders can never interleave writes to the processed output.
// - Worker dispatch is allowlist-only: job name -> dotted global path
//   (e.g. "FlowDAWFinish.applyFinish"), validated as plain identifiers.
//   No eval, no Function constructor, no caller code strings ever enter
//   the worker. Module URLs must be http(s); a Blob worker has no base
//   URL, so callers pass absolute URLs (resolve against location.href).
// - Channel buffers are copied before transfer by default, so the
//   caller's source arrays are never detached; opts.transfer:true opts
//   into zero-copy and DOES detach the caller's buffers.
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWWorker = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var VERSION = "1.0.0";
  var MAX_TOTAL = 2147483647;       // 2^31-1 units per chunked job
  var MAX_PENDING_DEFAULT = 32;
  var MAX_DEPTH = 16;               // pack/unpack nesting cap
  var MAX_NODES = 200000;           // pack/unpack node cap
  var IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
  var FORBIDDEN_SEGMENTS = { "__proto__": 1, "constructor": 1, "prototype": 1 };

  function makeError(code, message) {
    var e = new Error(message); e.code = code; return e;
  }
  function invalid(message) { return makeError("FLOWDAW_INVALID_JOB", message); }
  function cancelledError(name) {
    return makeError("FLOWDAW_CANCELLED", "cancelled" + (name ? ": " + name : ""));
  }
  function isCount(x) { return typeof x === "number" && isFinite(x) && Math.floor(x) === x; }
  function nowMs() {
    return (typeof performance !== "undefined" && performance.now)
      ? performance.now() : Date.now();
  }

  // ---- cancellation token (also accepts AbortSignal-shaped objects) ----
  function createCancelToken() {
    var listeners = [];
    var token = {
      cancelled: false,
      cancel: function () {
        if (token.cancelled) return;
        token.cancelled = true;
        var ls = listeners.slice(); listeners.length = 0;
        for (var i = 0; i < ls.length; i++) { try { ls[i](); } catch (e) { /* isolated */ } }
      },
      onCancel: function (cb) {
        if (token.cancelled) { try { cb(); } catch (e) { /* isolated */ } return function () {}; }
        listeners.push(cb);
        return function () {
          var i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1);
        };
      }
    };
    return token;
  }
  function isCancelled(opts) {
    if (!opts) return false;
    if (opts.token && opts.token.cancelled) return true;
    if (opts.signal && opts.signal.aborted) return true;
    return false;
  }
  // Subscribe to token/signal; returns unsubscribe. cb fires at most once
  // per source; caller guards re-entry.
  function onCancel(opts, cb) {
    var unsubs = [];
    if (opts && opts.token && typeof opts.token.onCancel === "function")
      unsubs.push(opts.token.onCancel(cb));
    if (opts && opts.signal && typeof opts.signal.addEventListener === "function") {
      if (opts.signal.aborted) cb();
      else {
        var handler = function () { cb(); };
        opts.signal.addEventListener("abort", handler, { once: true });
        unsubs.push(function () {
          if (typeof opts.signal.removeEventListener === "function")
            opts.signal.removeEventListener("abort", handler);
        });
      }
    }
    return function () { unsubs.forEach(function (u) { try { u(); } catch (e) {} }); };
  }

  // ---- yielding: setTimeout macrotask primary (matches index.html
  // chunking), MessageChannel fallback, microtask last resort. ----
  function yieldKind() {
    if (typeof setTimeout === "function") return "setTimeout";
    if (typeof MessageChannel === "function") return "MessageChannel";
    return "microtask";
  }
  function yieldToEventLoop() {
    if (typeof setTimeout === "function")
      return new Promise(function (resolve) { setTimeout(resolve, 0); });
    if (typeof MessageChannel === "function")
      return new Promise(function (resolve) {
        var ch = new MessageChannel();
        ch.port1.onmessage = function () { resolve(); };
        ch.port2.postMessage(null);
      });
    return Promise.resolve();
  }

  function emitProgress(opts, payload, stats) {
    if (!opts || typeof opts.onProgress !== "function") return;
    try { opts.onProgress(payload); }
    catch (e) { if (stats) stats.progressErrors = (stats.progressErrors || 0) + 1; }
  }

  // ---- chunked job validation (fail-closed on structure) ----
  function validateChunkedJob(job) {
    if (!job || typeof job !== "object") throw invalid("job must be an object");
    if (!isCount(job.total) || job.total < 0 || job.total > MAX_TOTAL)
      throw invalid("job.total must be an integer in [0," + MAX_TOTAL + "], got " + job.total);
    if (typeof job.step !== "function") throw invalid("job.step must be a function");
    if (job.finish !== undefined && typeof job.finish !== "function")
      throw invalid("job.finish must be a function when present");
    var chunkSize = job.chunkSize === undefined ? 32768 : job.chunkSize;
    if (!isCount(chunkSize) || chunkSize < 1)
      throw invalid("job.chunkSize must be a positive integer, got " + job.chunkSize);
    var budget = job.timeBudgetMs === undefined ? 8 : job.timeBudgetMs;
    if (typeof budget !== "number" || !isFinite(budget) || budget < 0)
      throw invalid("job.timeBudgetMs must be a finite number >= 0, got " + job.timeBudgetMs);
    return {
      name: typeof job.name === "string" ? job.name : "job",
      total: job.total, step: job.step, finish: job.finish || null,
      chunkSize: Math.min(chunkSize, Math.max(1, job.total)),
      timeBudgetMs: Math.min(budget, 50)  // cap slice: UI must stay live
    };
  }

  // Chunked async runner. step(start,end) runs in strict order, awaited;
  // slices are time-budgeted (timeBudgetMs:0 = yield after every chunk).
  // A single step() call cannot be preempted: callers keep chunkSize
  // bounded (32768 frames matches Process/encode in index.html).
  async function runChunked(job, opts) {
    opts = opts || {};
    var j = validateChunkedJob(job);
    var stats = opts.stats || null;
    if (stats) { stats.chunks = 0; stats.yields = 0; stats.progressErrors = stats.progressErrors || 0; }
    if (isCancelled(opts)) throw cancelledError(j.name);
    if (j.total === 0) {
      emitProgress(opts, { name: j.name, done: 0, total: 0, fraction: 1, phase: "done", mode: "main-thread-chunked" }, stats);
      return j.finish ? j.finish() : { done: 0, total: 0 };
    }
    var done = 0;
    while (done < j.total) {
      if (isCancelled(opts)) throw cancelledError(j.name);
      var sliceStart = nowMs();
      do {
        var end = Math.min(j.total, done + j.chunkSize);
        await j.step(done, end);
        done = end;
        if (stats) stats.chunks++;
        if (done >= j.total) break;
        if (isCancelled(opts)) throw cancelledError(j.name);
      } while (j.timeBudgetMs > 0 && (nowMs() - sliceStart) < j.timeBudgetMs);
      emitProgress(opts, {
        name: j.name, done: done, total: j.total,
        fraction: done / j.total,
        phase: done >= j.total ? "done" : "running",
        mode: "main-thread-chunked"
      }, stats);
      if (done < j.total) {
        if (isCancelled(opts)) throw cancelledError(j.name);
        await yieldToEventLoop();
        if (stats) stats.yields++;
      }
    }
    if (isCancelled(opts)) throw cancelledError(j.name);
    return j.finish ? j.finish() : { done: done, total: j.total };
  }

  // Synchronous twin: identical step order/result, no yields. Exists so
  // callers/tests can prove chunked == sync bit-for-bit.
  function runSync(job) {
    var j = validateChunkedJob(job);
    var done = 0;
    while (done < j.total) {
      var end = Math.min(j.total, done + j.chunkSize);
      var r = j.step(done, end);
      if (r && typeof r.then === "function")
        throw invalid("runSync: step returned a promise; use runChunked");
      done = end;
    }
    return j.finish ? j.finish() : { done: done, total: j.total };
  }

  // ---- serial FIFO queue ----
  function createQueue(queueOpts) {
    queueOpts = queueOpts || {};
    var maxPending = queueOpts.maxPending === undefined ? MAX_PENDING_DEFAULT : queueOpts.maxPending;
    if (!isCount(maxPending) || maxPending < 0)
      throw invalid("maxPending must be a non-negative integer");
    var pending = [], runningEntry = null, nextId = 1;
    var stats = { enqueued: 0, completed: 0, failed: 0, cancelled: 0 };
    var idleWaiters = [];

    function notifyIdle() {
      if (runningEntry || pending.length) return;
      var ws = idleWaiters.slice(); idleWaiters.length = 0;
      ws.forEach(function (w) { w(); });
    }
    function pump() {
      if (runningEntry || !pending.length) { notifyIdle(); return; }
      var entry = pending.shift();
      runningEntry = entry;
      entry.state = "running";
      (async function () {
        try {
          var result;
          if (typeof entry.job === "function") {
            // Opaque job (e.g. a whole-buffer Apply wrapper). The queue
            // serializes and yields around it, but a synchronous fn still
            // blocks while it runs — use the worker route for no-freeze.
            // Cancel is cooperative; a late result is discarded.
            result = await entry.job({
              token: entry.token,
              isCancelled: function () { return entry.token.cancelled; },
              onProgress: function (p) { emitProgress(entry.opts, p, null); }
            });
            if (entry.token.cancelled) throw cancelledError(entry.name);
          } else {
            result = await runChunked(entry.job, {
              token: entry.token, onProgress: entry.opts.onProgress, stats: entry.opts.stats
            });
          }
          entry.state = "done"; stats.completed++;
          entry.resolve(result);
        } catch (e) {
          if (e && e.code === "FLOWDAW_CANCELLED") { entry.state = "cancelled"; stats.cancelled++; }
          else { entry.state = "failed"; stats.failed++; }
          entry.reject(e);
        } finally {
          runningEntry = null;
          pump();
        }
      })();
    }

    function enqueue(job, opts) {
      opts = opts || {};
      var name = opts.name || (job && typeof job === "object" && job.name) || "job";
      var token = createCancelToken();
      var entry = { id: nextId++, name: name, job: job, opts: opts, token: token, state: "queued" };
      entry.promise = new Promise(function (resolve, reject) {
        entry.resolve = resolve; entry.reject = reject;
      });
      // Avoid unhandled-rejection noise when caller attaches later.
      entry.promise.catch(function () {});
      entry.cancel = function () {
        if (entry.state === "queued") {
          var i = pending.indexOf(entry);
          if (i >= 0) pending.splice(i, 1);
          entry.state = "cancelled"; stats.cancelled++;
          token.cancel();
          entry.reject(cancelledError(name));
          notifyIdle();
        } else if (entry.state === "running") {
          token.cancel();
        }
      };
      var shapeOk = typeof job === "function" ||
        (job && typeof job === "object" && typeof job.step === "function");
      if (!shapeOk) {
        entry.state = "failed"; stats.failed++;
        entry.reject(invalid("enqueue: job must be a chunked job object or a function"));
        return entry;
      }
      if (pending.length >= maxPending && runningEntry) {
        entry.state = "failed"; stats.failed++;
        entry.reject(makeError("FLOWDAW_QUEUE_FULL",
          "queue full (" + maxPending + " pending); job rejected, not dropped silently"));
        return entry;
      }
      stats.enqueued++;
      pending.push(entry);
      pump();
      return entry;
    }

    return {
      enqueue: enqueue,
      size: function () { return pending.length + (runningEntry ? 1 : 0); },
      pendingCount: function () { return pending.length; },
      running: function () {
        return runningEntry ? { id: runningEntry.id, name: runningEntry.name } : null;
      },
      cancelAll: function () {
        pending.slice().forEach(function (e) { e.cancel(); });
        if (runningEntry) runningEntry.cancel();
      },
      onIdle: function () {
        if (!runningEntry && !pending.length) return Promise.resolve();
        return new Promise(function (resolve) { idleWaiters.push(resolve); });
      },
      stats: function () {
        return { enqueued: stats.enqueued, completed: stats.completed,
                 failed: stats.failed, cancelled: stats.cancelled };
      }
    };
  }

  // ---- typed-array pack/unpack for worker transfer ----
  var TYPED = {
    Float64Array: Float64Array, Float32Array: Float32Array,
    Int8Array: Int8Array, Uint8Array: Uint8Array, Uint8ClampedArray: Uint8ClampedArray,
    Int16Array: Int16Array, Uint16Array: Uint16Array,
    Int32Array: Int32Array, Uint32Array: Uint32Array
  };
  function typedName(v) {
    for (var k in TYPED) if (v instanceof TYPED[k]) return k;
    return null;
  }
  // packValue(value, {copy:true}) -> {packed, transfer:[ArrayBuffer]}
  // Plain data + typed arrays only; functions/class instances/cycles/
  // over-deep structures reject fail-closed rather than clone-failing
  // opaquely inside postMessage.
  function packValue(value, packOpts) {
    var copy = !packOpts || packOpts.copy !== false;
    var transfer = [], nodes = 0, path = [];
    function pack(v, depth) {
      if (++nodes > MAX_NODES) throw invalid("pack: too many nodes");
      if (depth > MAX_DEPTH) throw invalid("pack: nesting too deep");
      if (v === null || v === undefined) return v === null ? null : { __undef: 1 };
      var t = typeof v;
      if (t === "number" || t === "string" || t === "boolean") return v;
      if (t !== "object") throw invalid("pack: unsupported type " + t);
      var tn = typedName(v);
      if (tn) {
        var buf;
        if (copy || v.byteOffset !== 0 || v.byteLength !== v.buffer.byteLength) {
          buf = v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength);
        } else buf = v.buffer;
        transfer.push(buf);
        return { __typed: tn, buffer: buf };
      }
      if (v instanceof ArrayBuffer) {
        var ab = copy ? v.slice(0) : v;
        transfer.push(ab);
        return { __typed: "ArrayBuffer", buffer: ab };
      }
      if (path.indexOf(v) >= 0) throw invalid("pack: cycle detected");
      path.push(v);
      var out;
      if (Array.isArray(v)) {
        out = v.map(function (x) { return pack(x, depth + 1); });
      } else {
        var proto = Object.getPrototypeOf(v);
        if (proto !== Object.prototype && proto !== null) {
          path.pop();
          throw invalid("pack: only plain objects are transferable");
        }
        out = {};
        Object.keys(v).forEach(function (k) {
          if (FORBIDDEN_SEGMENTS[k]) throw invalid("pack: forbidden key " + k);
          out[k] = pack(v[k], depth + 1);
        });
      }
      path.pop();
      return out;
    }
    return { packed: pack(value, 0), transfer: transfer };
  }
  function unpackValue(packed) {
    var nodes = 0;
    function unpack(v, depth) {
      if (++nodes > MAX_NODES) throw invalid("unpack: too many nodes");
      if (depth > MAX_DEPTH) throw invalid("unpack: nesting too deep");
      if (v === null || typeof v !== "object") return v;
      if (Array.isArray(v)) return v.map(function (x) { return unpack(x, depth + 1); });
      if (v.__undef === 1 && Object.keys(v).length === 1) return undefined;
      if (typeof v.__typed === "string") {
        if (!(v.buffer instanceof ArrayBuffer))
          throw invalid("unpack: typed payload missing ArrayBuffer");
        if (v.__typed === "ArrayBuffer") return v.buffer;
        var Ctor = TYPED[v.__typed];
        if (!Ctor) throw invalid("unpack: unknown typed tag " + v.__typed);
        if (v.buffer.byteLength % Ctor.BYTES_PER_ELEMENT !== 0)
          throw invalid("unpack: buffer length not a multiple of element size");
        return new Ctor(v.buffer);
      }
      var out = {};
      Object.keys(v).forEach(function (k) {
        if (FORBIDDEN_SEGMENTS[k]) throw invalid("unpack: forbidden key " + k);
        out[k] = unpack(v[k], depth + 1);
      });
      return out;
    }
    return unpack(packed, 0);
  }

  // ---- worker source (allowlist dispatch, no eval) ----
  function validateWorkerConfig(cfg) {
    if (!cfg || typeof cfg !== "object") throw invalid("worker config must be an object");
    var modules = cfg.modules, jobs = cfg.jobs;
    if (!Array.isArray(modules) || modules.length < 1 || modules.length > 32)
      throw invalid("worker config: modules must be 1..32 entries");
    var urls = modules.map(function (m) {
      var url = typeof m === "string" ? m : m && m.url;
      if (typeof url !== "string") throw invalid("worker config: module url must be a string");
      var parsed;
      try { parsed = new URL(url); } catch (e) {
        throw invalid("worker config: module url must be absolute (Blob workers have no base): " + url);
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
        throw invalid("worker config: module url protocol must be http(s): " + url);
      return parsed.href;
    });
    if (!jobs || typeof jobs !== "object" || Array.isArray(jobs))
      throw invalid("worker config: jobs must be an object map");
    var names = Object.keys(jobs);
    if (names.length < 1 || names.length > 64)
      throw invalid("worker config: jobs must be 1..64 entries");
    var jobPaths = {};
    names.forEach(function (name) {
      if (!IDENT.test(name) || FORBIDDEN_SEGMENTS[name])
        throw invalid("worker config: bad job name " + name);
      var path = jobs[name];
      if (typeof path !== "string") throw invalid("worker config: job path must be a string: " + name);
      var segs = path.split(".");
      if (segs.length < 1 || segs.length > 4)
        throw invalid("worker config: job path depth 1..4: " + path);
      segs.forEach(function (s) {
        if (!IDENT.test(s) || FORBIDDEN_SEGMENTS[s])
          throw invalid("worker config: bad job path segment in " + path);
      });
      jobPaths[name] = segs;
    });
    return { urls: urls, jobPaths: jobPaths };
  }

  function buildWorkerSource(cfg) {
    var v = validateWorkerConfig(cfg);
    var header = "\"use strict\";\n" +
      "var __urls = " + JSON.stringify(v.urls) + ";\n" +
      "var __jobs = " + JSON.stringify(v.jobPaths) + ";\n";
    // Worker body: self-contained pack/unpack mirror + allowlist dispatch.
    // Written as a plain string: no caller data is interpolated beyond the
    // validated JSON above.
    var body = [
      "var __TYPED = { Float64Array: Float64Array, Float32Array: Float32Array,",
      "  Int8Array: Int8Array, Uint8Array: Uint8Array, Uint8ClampedArray: Uint8ClampedArray,",
      "  Int16Array: Int16Array, Uint16Array: Uint16Array,",
      "  Int32Array: Int32Array, Uint32Array: Uint32Array };",
      "function __typedName(v) { for (var k in __TYPED) if (v instanceof __TYPED[k]) return k; return null; }",
      "function __pack(value, transfer, depth) {",
      "  if (depth > 16) throw new Error('pack: nesting too deep');",
      "  if (value === null || value === undefined)",
      "    return value === null ? null : { __undef: 1 };",
      "  var t = typeof value;",
      "  if (t === 'number' || t === 'string' || t === 'boolean') return value;",
      "  if (t !== 'object') throw new Error('pack: unsupported type ' + t);",
      "  var tn = __typedName(value);",
      "  if (tn) { var buf = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);",
      "    transfer.push(buf); return { __typed: tn, buffer: buf }; }",
      "  if (value instanceof ArrayBuffer) { var ab = value.slice(0);",
      "    transfer.push(ab); return { __typed: 'ArrayBuffer', buffer: ab }; }",
      "  if (Array.isArray(value)) return value.map(function (x) { return __pack(x, transfer, depth + 1); });",
      "  var out = {};",
      "  Object.keys(value).forEach(function (k) {",
      "    if (k === '__proto__' || k === 'constructor' || k === 'prototype')",
      "      throw new Error('pack: forbidden key ' + k);",
      "    out[k] = __pack(value[k], transfer, depth + 1); });",
      "  return out;",
      "}",
      "function __unpack(v, depth) {",
      "  if (depth > 16) throw new Error('unpack: nesting too deep');",
      "  if (v === null || typeof v !== 'object') return v;",
      "  if (Array.isArray(v)) return v.map(function (x) { return __unpack(x, depth + 1); });",
      "  if (v.__undef === 1 && Object.keys(v).length === 1) return undefined;",
      "  if (typeof v.__typed === 'string') {",
      "    if (!(v.buffer instanceof ArrayBuffer)) throw new Error('unpack: missing buffer');",
      "    if (v.__typed === 'ArrayBuffer') return v.buffer;",
      "    var Ctor = __TYPED[v.__typed];",
      "    if (!Ctor) throw new Error('unpack: unknown typed tag ' + v.__typed);",
      "    return new Ctor(v.buffer); }",
      "  var out = {};",
      "  Object.keys(v).forEach(function (k) {",
      "    if (k === '__proto__' || k === 'constructor' || k === 'prototype')",
      "      throw new Error('unpack: forbidden key ' + k);",
      "    out[k] = __unpack(v[k], depth + 1); });",
      "  return out;",
      "}",
      "try {",
      "  importScripts.apply(null, __urls);",
      "} catch (e) {",
      "  self.postMessage({ type: 'fatal', message: 'importScripts failed: ' + (e && e.message || e) });",
      "  throw e;",
      "}",
      "self.onmessage = function (ev) {",
      "  var msg = ev.data || {};",
      "  if (msg.type !== 'run') return;",
      "  var segs = __jobs[msg.job];",
      "  if (!segs) { self.postMessage({ type: 'error', id: msg.id,",
      "    message: 'job not in allowlist: ' + msg.job }); return; }",
      "  var target = self, parent = null;",
      "  for (var i = 0; i < segs.length; i++) {",
      "    parent = target; target = target && target[segs[i]]; }",
      "  if (typeof target !== 'function') {",
      "    self.postMessage({ type: 'error', id: msg.id,",
      "      message: 'allowlisted job is not a function: ' + msg.job }); return; }",
      "  var args;",
      "  try { args = __unpack(msg.args, 0); }",
      "  catch (e) { self.postMessage({ type: 'error', id: msg.id,",
      "    message: 'bad args: ' + (e && e.message || e) }); return; }",
      "  Promise.resolve()",
      "    .then(function () { return target.apply(parent, args); })",
      "    .then(function (result) {",
      "      var transfer = [];",
      "      var packed = __pack(result, transfer, 0);",
      "      self.postMessage({ type: 'done', id: msg.id, result: packed }, transfer);",
      "    })",
      "    .catch(function (e) {",
      "      self.postMessage({ type: 'error', id: msg.id,",
      "        message: String(e && e.message || e) });",
      "    });",
      "};",
      "self.postMessage({ type: 'ready', jobs: Object.keys(__jobs) });"
    ].join("\n");
    return header + body + "\n";
  }

  function workerCapability(env) {
    var g = env || (typeof globalThis !== "undefined" ? globalThis : {});
    var hasWorker = typeof g.Worker === "function";
    var hasBlob = typeof g.Blob === "function";
    var hasObjectUrl = !!(g.URL && typeof g.URL.createObjectURL === "function");
    var ok = hasWorker && hasBlob && hasObjectUrl;
    return {
      worker: ok, blobUrl: hasBlob && hasObjectUrl,
      reason: ok ? "Worker + Blob URL available (handshake still required before any worker claim)"
        : "unavailable: " + [!hasWorker && "no Worker constructor",
                              !hasBlob && "no Blob",
                              !hasObjectUrl && "no URL.createObjectURL"]
                             .filter(Boolean).join(", ")
    };
  }

  // ---- worker runner: serial, handshake-gated, labelled fallback ----
  function createWorkerRunner(cfg) {
    cfg = cfg || {};
    var source = buildWorkerSource(cfg);  // throws on hostile config
    var jobNames = Object.keys(cfg.jobs);
    var fallback = cfg.fallback || null;
    var handshakeTimeoutMs = cfg.handshakeTimeoutMs === undefined ? 10000 : cfg.handshakeTimeoutMs;
    if (typeof handshakeTimeoutMs !== "number" || !isFinite(handshakeTimeoutMs) || handshakeTimeoutMs <= 0)
      throw invalid("handshakeTimeoutMs must be a positive number");
    var worker = null, workerReady = false, blobUrl = null, nextId = 1;
    var lastMode = "idle";  // idle | worker | main-thread-fallback | unavailable
    var stats = { workerJobs: 0, fallbackJobs: 0, cancels: 0, respawns: 0, handshakeFailures: 0 };
    var tail = Promise.resolve();
    var everSpawned = false;

    function teardownWorker() {
      if (worker) { try { worker.terminate(); } catch (e) {} }
      worker = null; workerReady = false;
      if (blobUrl && typeof URL !== "undefined" && URL.revokeObjectURL) {
        try { URL.revokeObjectURL(blobUrl); } catch (e) {}
      }
      blobUrl = null;
    }

    function spawn() {
      if (typeof cfg.createWorker === "function") return cfg.createWorker(source);
      var cap = workerCapability();
      if (!cap.worker) throw makeError("FLOWDAW_WORKER_UNAVAILABLE", cap.reason);
      var blob = new Blob([source], { type: "text/javascript" });
      blobUrl = URL.createObjectURL(blob);
      return new Worker(blobUrl);
    }

    function ensureWorker() {
      if (worker && workerReady) return Promise.resolve(worker);
      return new Promise(function (resolve, reject) {
        var w;
        try { w = spawn(); }
        catch (e) { reject(e); return; }
        if (everSpawned) stats.respawns++;
        everSpawned = true;
        worker = w; workerReady = false;
        var settled = false;
        var timer = setTimeout(function () {
          if (settled) return; settled = true;
          stats.handshakeFailures++;
          teardownWorker();
          reject(makeError("FLOWDAW_WORKER_UNAVAILABLE",
            "worker handshake timed out after " + handshakeTimeoutMs + " ms"));
        }, handshakeTimeoutMs);
        w.onmessage = function (ev) {
          var msg = ev && ev.data;
          if (!msg || msg.type !== "ready" || settled) return;
          settled = true; clearTimeout(timer);
          workerReady = true; lastMode = "worker";
          resolve(w);
        };
        w.onerror = function (err) {
          if (settled) return; settled = true; clearTimeout(timer);
          stats.handshakeFailures++;
          teardownWorker();
          reject(makeError("FLOWDAW_WORKER_UNAVAILABLE",
            "worker failed to start: " + (err && err.message || err || "unknown")));
        };
      });
    }

    async function exec(jobName, args, opts) {
      if (jobNames.indexOf(jobName) < 0)
        throw invalid("unknown job name (not in allowlist): " + jobName);
      if (!Array.isArray(args)) throw invalid("args must be an array");
      if (isCancelled(opts)) throw cancelledError(jobName);
      var w = null, spawnError = null;
      try { w = await ensureWorker(); }
      catch (e) { spawnError = e; }
      // Cancel during handshake (first job / respawn): settle now.
      // Without this recheck the token is already cancelled when
      // onCancel subscribes below and the job hangs the serial queue.
      // Worker (if it came up) stays ready for the next job; the
      // cancelled job is never posted and fallback never runs.
      if (isCancelled(opts)) { stats.cancels++; throw cancelledError(jobName); }
      if (!w) {
        // Honest fallback: explicit caller function only, labelled.
        if (fallback && typeof fallback[jobName] === "function") {
          lastMode = "main-thread-fallback";
          emitProgress(opts, { name: jobName, fraction: null, phase: "running-main-thread",
                               mode: "main-thread-fallback" }, null);
          var fbResult = await fallback[jobName].apply(null, args);
          if (isCancelled(opts)) throw cancelledError(jobName);
          stats.fallbackJobs++;
          emitProgress(opts, { name: jobName, fraction: 1, phase: "done",
                               mode: "main-thread-fallback" }, null);
          return fbResult;
        }
        lastMode = "unavailable";
        throw makeError("FLOWDAW_WORKER_UNAVAILABLE",
          "worker unavailable and no fallback supplied for " + jobName +
          (spawnError ? " (" + spawnError.message + ")" : ""));
      }
      // Worker route.
      var packedArgs = packValue(args, { copy: !opts.transfer });
      var id = nextId++;
      emitProgress(opts, { name: jobName, fraction: null, phase: "running-in-worker",
                           mode: "worker" }, null);
      return new Promise(function (resolve, reject) {
        var settled = false;
        // Guard: an already-cancelled token fires the callback
        // synchronously inside onCancel, before the assignment below
        // completes; calling the not-yet-assigned unsub would throw
        // (swallowed by the token) and leave the promise unsettled.
        var unsub = null;
        function doUnsub() { if (unsub) { var u = unsub; unsub = null; u(); } }
        unsub = onCancel(opts, function () {
          if (settled) return; settled = true; doUnsub();
          stats.cancels++;
          teardownWorker();  // terminate: only reliable stop for sync work
          if (lastMode === "worker") lastMode = "idle";
          reject(cancelledError(jobName));
        });
        if (settled) { doUnsub(); return; }  // cancelled at subscribe: never post
        w.onmessage = function (ev) {
          var msg = ev && ev.data;
          if (!msg || msg.id !== id || settled) return;
          settled = true; doUnsub();
          if (msg.type === "done") {
            var result;
            try { result = unpackValue(msg.result); }
            catch (e) { reject(e); return; }
            stats.workerJobs++;
            emitProgress(opts, { name: jobName, fraction: 1, phase: "done", mode: "worker" }, null);
            resolve(result);
          } else {
            reject(makeError("FLOWDAW_JOB_FAILED",
              jobName + " failed in worker: " + (msg.message || "unknown")));
          }
        };
        w.onerror = function (err) {
          if (settled) return; settled = true; doUnsub();
          teardownWorker();
          if (lastMode === "worker") lastMode = "idle";
          // Fail-closed: never auto-rerun on main thread after a worker
          // fault mid-job (the job may have partially applied).
          reject(makeError("FLOWDAW_WORKER_UNAVAILABLE",
            "worker fault during " + jobName + ": " + (err && err.message || err || "unknown")));
        };
        try {
          w.postMessage({ type: "run", id: id, job: jobName, args: packedArgs.packed },
                        packedArgs.transfer);
        } catch (e) {
          if (!settled) { settled = true; doUnsub(); reject(e); }
        }
      });
    }

    return {
      // Serial: jobs run one at a time in call order, worker or fallback.
      run: function (jobName, args, opts) {
        opts = opts || {};
        var p = tail.then(function () { return exec(jobName, args, opts); });
        tail = p.then(function () {}, function () {});
        return p;
      },
      workerUsed: function () { return !!(worker && workerReady); },
      mode: function () { return (worker && workerReady) ? "worker" : lastMode; },
      jobs: function () { return jobNames.slice(); },
      stats: function () {
        return { workerJobs: stats.workerJobs, fallbackJobs: stats.fallbackJobs,
                 cancels: stats.cancels, respawns: stats.respawns,
                 handshakeFailures: stats.handshakeFailures };
      },
      terminate: function () {
        teardownWorker();
        if (lastMode === "worker") lastMode = "idle";
        return Promise.resolve();
      }
    };
  }

  // Convenience registry for the index.html Apply shapes. Module file
  // names match the <script src> list; baseUrl must be absolute (in the
  // page: new URL(".", location.href).href). Instance-based handlers
  // (grab EQ) are deliberately absent: they hold UI state and cannot be
  // dispatched by global path.
  function applyJobConfig(baseUrl) {
    var base;
    try { base = new URL(baseUrl); } catch (e) {
      throw invalid("applyJobConfig: baseUrl must be absolute, got " + baseUrl);
    }
    if (base.protocol !== "http:" && base.protocol !== "https:")
      throw invalid("applyJobConfig: baseUrl must be http(s)");
    var files = ["flowdaw-finish.js", "flowdaw-spectral-limiter.js",
      "flowdaw-reverb3.js", "flowdaw-repair.js", "flowdaw-density.js",
      "flowdaw-vocal.js", "flowdaw-width.js", "flowdaw-codec.js",
      "flowdaw-space.js", "flowdaw-truepeak.js", "flowdaw-validation.js",
      "flowdaw-verify-master.js",
      "flowdaw-learn.js", "flowdaw-studio.js", "flowdaw-layers.js",
      "flowdaw-grab-eq.js", "flowdaw-subcomp.js", "flowdaw-sidechain-eq.js",
      "flowdaw-translation.js", "flowdaw-osc.js",
      "flowdaw-listen.js", "flowdaw-auto-optimal.js",
      "flowdaw-project.js"];
    return {
      modules: files.map(function (f) { return { url: new URL(f, base).href }; }),
      jobs: {
        finish: "FlowDAWFinish.applyFinish",          // (L,R,sr,opts)
        spectral: "FlowDAWSpectralLimiter.process",   // (chans,sr,opts)
        reverb: "FlowDAWReverb3.render",              // (L,R,sr,opts)
        repair: "FlowDAWRepair.repair",               // (ch,sr,intensity,opts)
        density: "FlowDAWDensity.process",            // (chans,sr,opts)
        vocal: "FlowDAWVocal.apply",                  // (chans,sr,style,opts)
        width: "FlowDAWWidth.microDetune",            // (mid,sr,opts)
        codecNotch: "FlowDAWCodec.applyNotchFilterbank", // (chans,sr,harmonics,opts)
        codecScan: "FlowDAWCodec.detectCodecArtifacts", // (chans,sr)
        repairAnalyze: "FlowDAWRepair.analyze",       // (ch,sr)
        space: "FlowDAWSpace.processSpace",           // (L,R,sr,opts)
        truePeak: "FlowDAWTruePeak.processTruePeakLimiter", // (chans,sr,opts)
        validate: "FlowDAWValidation.validate",       // (chans,sr,opts)
        verifyMaster: "FlowDAWVerifyMaster.verifyMaster", // (opts; validation resolved in worker scope)
        systemSim: "FlowDAWValidation.systemSimReport", // (chans,sr)
        integratedLufs: "FlowDAWValidation.integratedLufs", // (chans,sr)
        truePeakDb: "FlowDAWValidation.truePeakDb",   // (chans,sr)
        learnEq: "FlowDAWLearn.applyEq",              // (chans,sr,bands)
        trackFx: "FlowDAWStudio.trackFx",             // (ch,sr,opts)
        waveformEdit: "FlowDAWStudio.waveformEdit",   // (ch,opts)
        layers: "FlowDAWLayers.separate",             // (ch,opts)
        grab: "FlowDAWGrabEq.applyBands",             // (chans,sr,bands)
        widthShimmer: "FlowDAWWidth.shimmer",         // (ch,sr,opts)
        widthMeasure: "FlowDAWWidth.measure",         // (L,R)
        learnProfile: "FlowDAWLearn.profile",         // (chans,sr)
        subComp: "FlowDAWSubComp.process",            // (chans,sr,opts)
        airComp: "FlowDAWSubComp.processAir",         // (chans,sr,opts)
        sidechain: "FlowDAWSidechainEq.process",      // (chans,sr,opts)
        translation: "FlowDAWTranslation.process",   // (system,L,R,sr)
        oscPreview: "FlowDAWOsc.renderPreview",      // (wave,freq,sr,n)
        listenDelta: "FlowDAWListen.deltaReport",    // (wetChans,dryChans,latency)
        autoOptimal: "FlowDAWAutoOptimal.runAutoOptimal", // (chans,sr,opts)
        exportMixdown: "FlowDAWProject.exportMixdownWav" // (project,audioByTrack)
      }
    };
  }

  return {
    VERSION: VERSION,
    createCancelToken: createCancelToken,
    yieldToEventLoop: yieldToEventLoop,
    yieldKind: yieldKind,
    runChunked: runChunked,
    runSync: runSync,
    createQueue: createQueue,
    packValue: packValue,
    unpackValue: unpackValue,
    buildWorkerSource: buildWorkerSource,
    workerCapability: workerCapability,
    createWorkerRunner: createWorkerRunner,
    applyJobConfig: applyJobConfig
  };
});
