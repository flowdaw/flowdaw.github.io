# FlowDAW Worker Queue — Apply without freezing the tab

Track A fix slice. New files only: `flowdaw-worker.js`,
`docs/flowdaw-worker.js` (byte-identical copy), `tests/test_worker_queue.mjs`,
this file. `index.html` untouched by this slice (parent integrates/pushes);
until a handler actually routes through this module it stays labelled
"may freeze, not cancellable" exactly as today.

## What the Apply paths actually are (read from index.html, web-9)

Every Apply handler is a synchronous whole-buffer call inside `safe()`:
`FlowDAWFinish.applyFinish(L,R,sr,opts)`, `FlowDAWSpectralLimiter.process(chans,sr,opts)`,
`FlowDAWReverb3.render(L,R,sr,opts)`, `FlowDAWRepair.repair(ch,sr,intensity,opts)`,
`FlowDAWDensity.process`, `FlowDAWVocal.apply`, `FlowDAWWidth.microDetune`,
`FlowDAWCodec.applyNotchFilterbank`, plus Stage 6/7
`FlowDAWSpace.processSpace` / `FlowDAWTruePeak.processTruePeakLimiter` and
export `FlowDAWValidation.validate`. Inputs are `Float32/Float64Array`
channel arrays + plain opts; outputs are plain objects holding typed arrays
+ stats. These functions carry filter/FFT state across the whole buffer, so
splitting one into ranges would change its result — they are not internally
chunkable. Only Process (per-sample `Channel`) and WAV encode are range-
chunkable, and index.html already chunks those at 32768 frames.

## Design: two honest routes, never conflated

1. **Worker route (whole-buffer Apply).** `createWorkerRunner` builds a
   Blob-URL Web Worker whose source `importScripts` the same module files
   and dispatches by allowlist only: job name → dotted global path
   (e.g. `finish → FlowDAWFinish.applyFinish`), validated as plain
   identifiers. No `eval`, no `Function`, no caller code strings. Args and
   results cross via `packValue`/`unpackValue` (typed arrays transferred,
   plain data cloned, cycles/depth/node caps fail-closed). Caller buffers
   are copied before transfer by default, so source channels are never
   detached (`opts.transfer:true` opts into zero-copy and detaches).
   Progress is phase-only (`running-in-worker` → `done`, `fraction:null`)
   because a sync function cannot report intermediate percent — no fake %.
   Cancel terminates the worker (the only reliable stop for sync work);
   the next job respawns it. Jobs are strictly serial FIFO.
2. **Chunked route (range-splittable work).** `runChunked({total, step,
   finish, chunkSize, timeBudgetMs})` runs ordered ranges in time-budgeted
   slices (default 8 ms, cap 50 ms; `timeBudgetMs:0` yields every chunk),
   yielding via `setTimeout(0)` (MessageChannel fallback). Real fraction
   progress, monotonic, ends at exactly 1. Cancel (token or AbortSignal)
   stops at the next slice and `finish()` never runs, so no partial result
   is delivered — the caller keeps the previous output, matching the
   existing stale-discard pattern. `runSync` is the no-yield twin for
   bit-identity proofs. A single `step()` cannot be preempted; keep
   `chunkSize` bounded (32768 frames matches Process/encode).

`createQueue` serializes either kind of job (chunked object or opaque
async function) FIFO with per-job cancel, error isolation, `maxPending`
fail-closed (`FLOWDAW_QUEUE_FULL`), and late-result discard for cancelled
opaque jobs. An opaque synchronous function still blocks while it runs —
the queue labels that honestly; no-freeze for whole-buffer Apply requires
the worker route.

**Fallback is labelled, never disguised.** If Worker/Blob is unavailable,
the handshake times out, or CSP blocks the Blob worker, jobs run only via
an explicit caller-supplied `fallback` map and `mode()` reports
`main-thread-fallback` with `workerUsed() === false`. No fallback →
reject `FLOWDAW_WORKER_UNAVAILABLE`. `workerUsed()` becomes true only
after the worker's `ready` handshake. A worker fault mid-job rejects
fail-closed and is never auto-rerun on the main thread (the job may have
partially applied). Module URLs must be absolute http(s) (a Blob worker
has no base URL); `file://` pages therefore take the labelled fallback.

`applyJobConfig(baseUrl)` returns the ready-made config for the 14 Apply
modules / 15 jobs above (grab EQ excluded: it holds UI instance state and
cannot be dispatched by global path). In the page:
`FlowDAWWorker.applyJobConfig(new URL(".", location.href).href)`.

Note: a parallel track landed `flowdaw-render-queue.js` (range chunking
only) during this slice. It overlaps route 2's primitive; parent should
keep one chunked primitive at integration. The queue + worker runner here
have no counterpart there.

## Integration recipe (parent, index.html)

1. Add `<script src="flowdaw-worker.js"></script>` after the module scripts.
2. Once: `const applyRunner = FlowDAWWorker.createWorkerRunner({...FlowDAWWorker.applyJobConfig(new URL(".",location.href).href), fallback:{finish:(...a)=>FlowDAWFinish.applyFinish(...a), ...}});`
   Fallback entries are the same sync calls used today, so behaviour is
   identical where Workers are unavailable — only the label differs.
3. Per handler, replace the direct call with
   `await applyRunner.run("finish",[L,R,sr,opts],{token,onProgress})`,
   keeping the existing stale-source/settings discard checks after await.
4. Wire the existing Cancel button to the current job's token; show
   `phase`/`mode` in the state line (e.g. "FINISH running in worker…",
   "…main-thread fallback — tab may pause"). Only claim "worker" when
   `applyRunner.workerUsed()` is true.
5. Update the >60 s warning text only for handlers actually migrated.

## Evidence (oracle RED → GREEN)

- RED first: `node tests/test_worker_queue.mjs` → `MODULE_NOT_FOUND`
  (module absent), exit 1.
- GREEN: **79/79 PASS, FAILs=0**, repeat run identical, ~2.8 s.
  - Yielding: 120-chunk busy job, event loop ticked **119 times during**
    the job; progress monotonic, 120 events, ends exactly 1 once.
  - Identity: chunked stateful recurrence over 100 000 samples bitwise
    equal to sync; `runSync` twin bitwise equal.
  - Cancel: running job stopped at step 300/1000, `finish` never called;
    pre-cancelled and AbortSignal cancels run zero/fewer steps; queue
    cancel-queued never runs, cancel-running stops (ran 14/500), opaque
    late result discarded.
  - Queue: strict serial FIFO `A:start A:end B:start B:end C:start C:end`,
    error isolation, queue-full fail-closed, stats counted.
  - Hostile fail-closed: NaN/negative/huge/fractional total, missing
    step, NaN chunkSize, pack cycles/depth/unknown typed tag, worker
    job-path injection, `__proto__` path, `javascript:`/`data:` module
    URLs, empty jobs/modules — all rejected with named codes.
    Progress-callback faults isolated (20 thrown, job still succeeded).
  - Worker protocol in a **real thread** (Node `worker_threads` harness
    adapting `self`/`postMessage`/`importScripts`; honestly labelled —
    the browser Blob-Worker path itself is PC-retest gated): handshake-
    gated `workerUsed()`, typed-array roundtrip with caller buffers
    intact, cancel of a 3 s busy job rejected immediately via terminate,
    respawn succeeded (`respawns:1`), handshake-timeout fell back
    labelled `main-thread-fallback`.
  - Real module: `FlowDAWFinish.applyFinish` dispatched in-thread over
    24 000-sample stereo channels, result **bitwise equal** to the sync
    call, metadata intact, source channels intact; worker job error
    isolated (`FLOWDAW_JOB_FAILED`), worker survived; cancel of a job
    queued behind a busy worker left the worker alive.
  - Adaptive budget: 2000 chunks → 13 yields (8 ms slices), not 2000.
- Separation: zero forbidden-product references in the four claimed files
  (grep-verified); `docs/flowdaw-worker.js` byte-identical (`cmp`);
  `index.html` unchanged at 119051 bytes.

## Honest reds / gates

- Browser Blob-Worker execution, CSP behaviour on the live host, and
  audible/visible no-freeze on Manager's PC are **not** proven here —
  Node harness proves the worker source protocol in a real thread only.
- No handler is migrated yet: until parent wires index.html, Apply still
  freezes on long files and must stay labelled as such.
- Worker progress is phase-only by design; any percent shown for a
  whole-buffer Apply would be fake and must not be added.

## Update 2026-12-17 web-13: all Apply handlers migrated

Every Apply handler now routes through `runJob` in index.html:
FINISH, spectral, codec notch, reverb, grab EQ (pure
`FlowDAWGrabEq.applyBands(chans,sr,bands)`, bit-identical to the
instance process), repair / track FX / waveform edit (per-channel
jobs under one apply lock), Density, Learn profile + EQ, Width
micro-detune + shimmer L/R, Vocal, sub/air compensation, Sidechain
Dynamic EQ, plus Layers separate and Learn-reference profile.
`applyJobConfig`: 17 modules / 21 jobs (added grab-eq, subcomp,
sidechain-eq files; grab, widthShimmer, learnProfile, subComp,
airComp, sidechain jobs). Fallback map in the page covers every
migrated job with the identical sync call, labelled main-thread.
While a job runs, Apply/load/process controls lock (previous
disabled state restored exactly) so renders cannot interleave or
swap source mid-job; Cancel stays live, cancels all in-flight
tokens, leaves output unchanged and records no SafeBoot fault.
Oracle `tests/test_apply_worker_migration.mjs` 71/71 (RED first):
job/config/UI presence, no sync handler calls remain for the
migrated renders, real-thread dispatch of sidechain/grab/subComp
bit-identical to sync, caller buffers not detached.
Reds: browser Blob-worker + audible/no-freeze on Manager PC still
deciding proof; scans (codec/repair), validation harness, album
LUFS/TP measure, width measure scan and Process Stage 6/7 remain
sync on the main thread and can pause on long files (labelled).
