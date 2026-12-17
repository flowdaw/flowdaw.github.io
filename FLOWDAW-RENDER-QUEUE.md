# FlowDAW Render Queue — S3 chunked/cancellable scheduler

Stress-audit S3 (FLOWDAW-STRESS-AUDIT.md): Cancel/progress cover only
Process + WAV encode; every Apply render is synchronous and freezes the
tab on long files (validate ~124 s on 120 s stereo in headless Chromium,
VM-inflated). This slice lands the shared mechanism those handlers
migrate onto: `flowdaw-render-queue.js` (+ byte-identical `docs/` copy),
see sha256 in build log.

## Contract (oracle `tests/test_render_queue.mjs`, 23/23 PASS exit 0)
- RED first: oracle failed module-missing before implementation.
- `runChunked({total, chunkSize=32768, processRange, isCancelled,
  onProgress, yieldFn})`: ranges contiguous/ordered/awaited; chunked
  output bit-identical to sync at chunk 1/7/1024/100000 (n=10007).
- Cancel polled before every chunk: flag set in chunk 3 of 100 →
  `processed=300, cancelled=true`, zero further `processRange` calls;
  pre-cancelled = zero work.
- Yield awaited between chunks (9 yields / 10 chunks) so the browser
  can paint and receive Cancel; progress monotonic, ends exactly 1;
  `total=0` completes with one `progress(1)`, no work.
- Hostile fail-closed, zero work: NaN/Inf/negative/fractional `total`,
  `chunkSize` 0/NaN, missing `processRange` all reject.
- Throwing `processRange` propagates and stops later chunks; same for
  throwing `isCancelled`/`onProgress`/`yieldFn` (verifier-probed).
  Present-but-non-function optional callbacks reject before any work
  (a typo'd cancel callback must not silently disable cancellation).
  Cancel landing in/after the final chunk reports `done`.
- Deterministic repeat: identical result object.

## Honest reds
- **Not wired into `index.html` yet** (web-9 integrator surface; this
  slice is disjoint). No Apply handler is cancellable until it actually
  calls `runChunked` — labels in the UI stay as they are until then.
- Not a Worker: work runs on the calling thread between yields; chunk
  size is the caller's latency/throughput trade. Stateful DSP handlers
  (validate/finish/spectral/reverb/repair/codec) need per-handler
  state-carrying chunking proofs before migration — a stateless range
  split of a stateful render would change output, so migration is
  one handler at a time with its own bit-identical oracle.
- Audible playback UNVERIFIED here; Manager PC retest deciding proof.
- Windows CI workflow push still 403 Workflows permission (retried
  once per run, logged in build log, no nag).

Reproduce: `node tests/test_render_queue.mjs`
