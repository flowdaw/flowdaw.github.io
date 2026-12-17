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
  before 545/1608 ms and 548/1841 ms at 10/30 s). Width measure
  + verify-master gate still sync (labelled).
- Browser Blob-worker + no-freeze on Manager PC UNVERIFIED — deciding
  proof: long file, Process + Validate + scrub seek while playing,
  page stays responsive, Cancel during Stage 6/7 discards output.
