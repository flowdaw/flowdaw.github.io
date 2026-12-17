// FlowDAW Render Queue — chunked, cancellable, progress-reporting offline
// render scheduler (stress-audit S3: Apply renders freeze the tab on long
// files; this is the shared mechanism they migrate onto, one handler at a
// time — until a handler actually calls runChunked it is NOT cancellable
// and must stay labelled as such).
//
// Contract (measured by tests/test_render_queue.mjs):
// - processRange(start,end) is awaited per chunk, ranges contiguous and
//   ordered, never overlapping; chunked output is bit-identical to the
//   same work done synchronously (caller owns state across chunks).
// - isCancelled() is polled before every chunk: cancel takes effect
//   within one chunk, no further processRange calls (no leak).
// - yieldFn() is awaited between chunks (default setTimeout 0) so the
//   browser can paint progress / receive the Cancel click.
// - onProgress(processed/total) after each chunk, monotonic, ends at
//   exactly 1 on completion; total=0 completes with one progress(1).
// - Hostile options (NaN/Inf/negative/fractional total, chunkSize<1,
//   missing processRange) reject before any work: fail-closed.
// - A throwing processRange propagates; later chunks never run. Same for
//   throwing isCancelled/onProgress/yieldFn. Cancel landing in/after the
//   final chunk reports done (no work remained to cancel).
// Not a Worker: work still runs on the calling thread between yields.
// Chunk size is the caller's latency/throughput trade (32768 samples
// matches the existing Process/encode chunking in index.html).
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWRenderQueue = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var VERSION = "1.0.0";
  var DEFAULT_CHUNK = 32768;
  function isCount(x) { return typeof x === "number" && isFinite(x) && Math.floor(x) === x; }
  function defaultYield() {
    return new Promise(function (resolve) { setTimeout(resolve, 0); });
  }
  async function runChunked(opts) {
    opts = opts || {};
    var total = opts.total;
    var chunkSize = opts.chunkSize === undefined ? DEFAULT_CHUNK : opts.chunkSize;
    if (!isCount(total) || total < 0)
      throw new TypeError("runChunked: total must be a non-negative integer, got " + total);
    if (!isCount(chunkSize) || chunkSize < 1)
      throw new TypeError("runChunked: chunkSize must be a positive integer, got " + chunkSize);
    if (typeof opts.processRange !== "function")
      throw new TypeError("runChunked: processRange must be a function");
    // Optional callbacks: absent is fine, present-but-not-a-function is a
    // caller typo (e.g. a cancel flag that would silently never fire) —
    // fail closed before any work, same as processRange.
    for (var k of ["isCancelled", "onProgress", "yieldFn"])
      if (opts[k] !== undefined && typeof opts[k] !== "function")
        throw new TypeError("runChunked: " + k + " must be a function if given");
    var isCancelled = opts.isCancelled || null;
    var onProgress = opts.onProgress || null;
    var yieldFn = opts.yieldFn || defaultYield;
    if (total === 0) {
      if (onProgress) onProgress(1);
      return { done: true, cancelled: false, processed: 0, total: 0, chunks: 0 };
    }
    var processed = 0, chunks = 0;
    while (processed < total) {
      if (isCancelled && isCancelled())
        return { done: false, cancelled: true, processed: processed, total: total, chunks: chunks };
      var end = Math.min(total, processed + chunkSize);
      await opts.processRange(processed, end);
      processed = end;
      chunks++;
      if (onProgress) onProgress(processed / total);
      if (processed < total) await yieldFn();
    }
    return { done: true, cancelled: false, processed: processed, total: total, chunks: chunks };
  }
  return { VERSION: VERSION, DEFAULT_CHUNK: DEFAULT_CHUNK, runChunked: runChunked };
});
