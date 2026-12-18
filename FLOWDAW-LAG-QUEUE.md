# FlowDAW lag queue — measured fix (2026-12-17)

## Before (Node harness, synthetic stereo 48 kHz, sync = main-thread block)
VM under parallel load; absolute numbers inflated, ratios are the signal.

| job | 10 s | 30 s | was |
|---|---|---|---|
| validate | 2372 ms | 5039 ms | sync (download gate, validate button, FINISH) |
| systemSimReport | 10280 ms | 26865 ms | sync (validate button) |
| layers separate (mono) | 10287 ms | 28408 ms | worker already, + Float64 pre-copy |
| subComp process | 5204 ms | 11529 ms | worker already, + Float64 pre-copy |
| airComp processAir | 4121 ms | 11397 ms | worker already, + Float64 pre-copy |
| Stage 6 space | 377 ms | 852 ms | sync in Process |
| Stage 7 true-peak | 1519 ms | 3528 ms | sync in Process |
| mixer process 4tr full | 265 ms | 477 ms | offset seek forced slice copies |
| seek slice-copy x8 | 1.3 ms | 3.9 ms | + allocation/GC churn |

## Fix
- Worker jobs added: `systemSim`, `integratedLufs`, `truePeakDb`
  (validate/space/truePeak/layers/subComp/airComp already registered).
- Index: `window.__flowdawRunJob` bridge + `runHeavy()` so Process
  Stage 6/7, download validation gate, validation harness +
  system-sim, FINISH LUFS/validate and album measure all queue in the
  worker; single labelled main-thread fallback map (identical sync
  calls) only when no worker (e.g. file://). Process Cancel polls
  into the job token (worker terminate); cancelled Stage 6/7 discards
  output, never sets it. Download/validate added to apply lock.
- Layers/sub/air: dropped main-thread Float64 pre-copies (worker pack
  copies for transfer; sync fallbacks copy internally, inputs intact).
- Mixer: `Mixer.processAt(inputs,outL,outR,frames,inputOffset)` —
  seek reads in place, bit-identical to sliced-copy `process()`,
  hostile offsets clamp/fail-closed. `createSeekCoalescer` — scrub
  storm reschedules at most once per animation frame, latest wins,
  wired into `dawSeek` (pause cancels pending).
- Mixer/track fader+pan ticks no longer rebuild mixer DOM
  (`renderMixer()` per input event); readout text updates in place.

## After (main-thread cost only; compute runs in worker)
| path | 10 s | 30 s |
|---|---|---|
| pack validate/space/sub args | ~5.5 ms | ~13-14 ms |
| pack layers arg (was Float64+pack 10.5/53.7 ms) | 4.3 ms | 8.6 ms |
| mixer seek processAt vs slice+process | 108 vs 184 ms | 220 vs 233 ms (load noise) |

## Tests
- Oracle `tests/test_lag_queue.mjs` RED (systemSim job missing) ->
  41/41 PASS: job registry, no sync heavy call outside fallback map,
  no pre-copies, processAt bit-identity/metamorphic/hostile,
  coalescer storm/cancel/flush, no DOM rebuild per tick.
- Neighbours: mixer 83, worker_queue 79/79 (stale modules pin
  17->18 fixed), validation 46, space 34, truepeak 50,
  apply_worker_migration 71, subcomp 24, grab_eq_layers 32 — all PASS.
- Web suite TIMEOUT-INCOMPLETE 240 s (EXIT 124, 110 PASS, 2 stale
  pins: space wet default 18->12 optimal, modules 30->31; pins fixed,
  full rerun not claimed).
- Live: parallel merged track pushed commit ad839d7; read-back
  flowdaw.github.io index 155,340 B sha256 42d5a3ef… cmp IDENTICAL,
  worker/mixer modules IDENTICAL. Zero cross-project refs (grep 0).

## Honest reds
- No-worker fallback (file://) is still a sync main-thread block,
  labelled in UI/log; chunked-async twins for validate/space/TP not
  built (worker is the route on https).
- Codec/repair scans moved to worker 2026-12-17 06:24 (jobs
  codecScan/repairAnalyze, oracle test_scan_worker.mjs 20/20;
  before 545/1608 ms and 548/1841 ms at 10/30 s). Width measure still sync (labelled). Verify-master gate moved
  to worker 2026-12-17 08:56 (job verifyMaster, oracle
  test_verify_worker.mjs 15/15; cancel/fault FAIL named).
- Browser Blob-worker + no-freeze on Manager PC UNVERIFIED — deciding
  proof: long file, Process + Validate + scrub seek while playing,
  page stays responsive, Cancel during Stage 6/7 discards output.

## Preview worker queue (2026-12-17 19:24 CET, lag-queue red closed)
- Before: translation audition rendered synchronously on the main
  thread (whole file, Float64 pre-copies); oscillator preview built an
  Osc instance inline. UI copy said "translation/osc previews remain
  main-thread".
- Fix: worker jobs `translation`=FlowDAWTranslation.process(system,L,R,sr)
  and `oscPreview`=FlowDAWOsc.renderPreview(wave,freq,sr,n) (new pure
  entry point, bit-identical to Osc instance render incl. hostile
  clamps; unknown wave = documented saw). Worker modules 19 -> 21.
  Handlers async via runJob, identical sync calls only in the labelled
  fallback map; transPlay/oscPlay added to apply lock; translation
  source/output/finish identity rechecked after await, stale preview
  discarded + logged, never played. No Float64 pre-copy (worker pack
  copies; fallback sanitize copies).
- Oracle tests/test_preview_worker.mjs RED (job unregistered) ->
  52/52: registry/copy/lock/stale-guard, renderPreview bit-identical
  4 waves + deterministic + hostile finite/bounded + count cap 2^24,
  wire-shaped pack/unpack bit-identical both jobs, inputs unmutated.
  Neighbours: translation 32/32, osc 49/49, lag 41/41, controls
  32/32, worker_queue 79/79 (pin 19->21), pro_daw 85/85.
- test_web harness repaired (sandbox lacked clearTimeout/setInterval/
  clearInterval, crashed at demo click; two keydown handlers overwrote;
  stale heading/mixer-strip/width-default pins updated to current UI):
  First run 131 PASS 1 FAIL (width pin) + TIMEOUT-INCOMPLETE 240 s
  under parallel load; after width pin fix, re-run exit 0,
  134 PASS 0 FAIL TOTAL FAILs=0. Translation + osc handlers executed
  PASS in DOM stub (fallback path).
- Independent verifier FAIL (blocker) then fixed: cancel during worker
  handshake hung the serial queue permanently (token already cancelled
  at onCancel subscribe; unsub TDZ throw swallowed). Fix: recheck
  isCancelled after ensureWorker (job never posted, fallback never
  runs, worker stays ready), guarded doUnsub, settled-at-subscribe
  never posts. Oracle RED TIMEOUT-HANG -> GREEN incl. cancel in
  progress callback + next job succeeds. Minors fixed: preview state
  label reset on cancel/error, early (file://) fallback labelled in
  rtState, empty translation guarded before playChans.
- Reds: browser Blob-worker no-freeze UNVERIFIED, Manager PC retest
  deciding (long file, Play translation: page responsive, Cancel in
  section 12 discards, incl. first job of session). Width measure
  still sync (labelled).

## Width measure worker queue (2026-12-17 20:24 CET, lag-queue red closed)
- Before: FlowDAWWidth.measure(r.left,r.right) ran synchronously on the
  main thread after the worker width/shimmer renders (whole file).
- Fix: worker job widthMeasure=FlowDAWWidth.measure (module already
  loaded, count stays 21), handler awaits it inside the apply lock via
  runJob, identical sync call only in labelled fallback map. Cancel/
  failure throws before setOut: output unchanged, no partial/stale.
- Oracle tests/test_width_worker.mjs RED (job unregistered) -> 20/20:
  registry/fallback-only direct call, wire pack/unpack measure
  JSON-identical (sine corr=1, antiphase corr=-1, silence 0, one-sided),
  inputs unmutated, deterministic, hostile 1e200 finite corr=1.
  Neighbours width 52/52, preview 52/52 (copy pin updated),
  worker_queue 79/79, groove 46/46, lag 41/41. Verifier PASS fix-no-code
  + own hostile probe 8/8 (fallback identical+labelled, bad channels
  reject setOutCalls=0, pre-cancelled fallback never runs).
- Reds: browser no-freeze UNVERIFIED, Manager PC retest deciding
  (long-file Width Apply responsive, Cancel discards).

## Listen delta worker queue (2026-12-17 21:24 CET, lag-queue red closed)
- Before: delta (residual solo) ran synchronously on main thread with
  Float64 pre-copies (Node measured 54 ms @10 s, 138 ms @30 s, 695 ms
  @180 s stereo). Defect: wet/dry length mismatch -> residual null ->
  rms NaN -> playChans([null]) crash.
- Fix: pure FlowDAWListen.deltaReport(wetChans,dryChans,latency) —
  per-channel residual over common length (truncation labelled with
  frame count), mono-dry clamp, equal lengths bit-identical to legacy
  residual+rms, hostile/empty/throwing-getter/revoked-proxy -> null
  fail-closed. Worker job listenDelta, modules 21->22. Handler async
  via runJob, identical labelled fallback, listenPlay in apply lock,
  source/wet/mode identity rechecked after await (stale discarded,
  never played), cancel/failure plays nothing, no Float64 pre-copies.
- Oracle tests/test_listen_worker.mjs RED (job unregistered) -> 38/38,
  verifier FAIL blocker (getter/proxy throw) -> 3 RED cases -> try/catch
  fail-closed -> 41/41. Neighbours listen 33/33, worker_queue 79/79,
  width 20/20, preview 52/52, lag 41/41, controls 32/32, test_web
  134 PASS 0 FAIL exit 0 (stale script-tag pin 31->32 groove fixed).
- Reds: browser no-freeze UNVERIFIED, Manager PC retest deciding
  (long file, Listen delta responsive, Cancel discards, trimmed wet
  shows common-frames label).

## Project save/load/export queue (2026-12-18 01:09 CET, lag-queue red closed)
- Before: projSave/projFile/projExport ran sync on main thread.
  Node measured stereo 48 kHz 1 track: serialize 691/3124/8547 ms
  @10/60/180 s, deserialize 196/730/3834 ms, exportMixdownWav
  688/4249/15870 ms. Page frozen, no progress, no cancel.
- Fix: save uses serializeProjectWithAudioChunked (progress in
  projState, EMBED_SIZE_LIMIT fallback unchanged), load uses
  deserializeProjectWithAudioChunked (decode+validate fully before
  UI mutation, unchanged), export queues worker job exportMixdown
  =FlowDAWProject.exportMixdownWav (modules 22->23, identical
  labelled fallback, cancel writes no file), envelope loop yields
  between tracks. projSave/projExport/projFile in apply lock.
- Oracle tests/test_project_worker.mjs RED (job unregistered) ->
  29/29: chunked serialize text identical to sync (1,537,858 B
  fixture), chunked decode bit-identical + round-trip bit-exact,
  wire export bit-identical 576,044 B incl null track, seeded
  dither repeat identical, hostile rejects. Neighbours worker_queue
  79/79, lag 41/41, listen 41/41, preview 52/52, width 20/20,
  controls 32/32, project 79/79 (module/copy pins updated).
- Reds: JSON.stringify/strict-parse single native passes remain
  (labelled in module docs); browser no-freeze UNVERIFIED, Manager
  PC retest deciding (long-clip Save/Load progress, Export
  responsive + Cancel discards).
