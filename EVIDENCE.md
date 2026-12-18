# EVIDENCE — FlowDAW

Format per Manager order 2026-12-17 00:18 CET: no claim without a measured
anchor. Committed ≠ deployed ≠ wired; each needs its own anchor.

## 2026-12-17 00:23–00:35 CET — Mixer/piano/sequencer/project wired into index

Claim: the four DAW modules committed in `37c7b53` are now wired into the
live page with real controls, and the web suite passes.

### Before (measured)
- Live `https://flowdaw.github.io/` 200, 36,483 bytes, version web-2,
  zero `<script src>` tags; mixer/piano labelled "Not yet".
- Live module URLs (`/flowdaw-mixer.js` etc.) 404, 9,379 bytes.
- `node tests/test_web.mjs`: 47 PASS, TOTAL FAILs=0, exit 0, **48.06 s**
  (audit timeout cause: suite duration under VM load, not a hang;
  each full process click ≈5.5 s, 480k-sample loop ≈13.5 s).

### Change (diff confined to claimed files)
- `index.html` + `docs/index.html` (identical): script tags for the four
  modules; mixer strips (fader dB/pan/mute/solo synced to tracks, pan
  applied via StereoPanner in playback); piano roll grid 13×16 toggle
  notes + play/clear/quantize; sequencer grid 4×16 toggle + play with
  swing/euclidean/clear; project save JSON / load JSON / export mixdown
  WAV. Version web-3. Backup:
  `~/workspace/goals/flowdaw-isolated-project-windows-proof/hidden_files/backups/20261217-0023-integrate/`
- Bug found by oracle during wiring: `flowdaw-project.js` is not
  IIFE-wrapped; the inline `encodeWav16`/`makeRng` overwrote its globals,
  so export returned a Blob (`wav.length` undefined, FAIL recorded).
  Inline versions renamed `encodeWav16Blob`/`makeRngSeeded`; re-run GREEN.
- `tests/test_web.mjs`: loads module scripts into the stub, 25 new wiring
  checks; long loops reduced (480k→96k, 48k→12k) with intent unchanged.
- Modules also copied to `docs/` so Pages serves them whether the source
  is repo root or `/docs`.

### Anchors (local, 2026-12-17 ~00:32 CET)
- `index.html` 52,112 bytes, sha256
  `5838729b78830417d0cc6a7f9581d25a3c9c296386760cb6762295632328b02e`,
  `cmp index.html docs/index.html` IDENTICAL.
- `tests/test_web.mjs` 19,062 bytes, sha256
  `ad1bfb924b872efa727964e62fd3e405f6c8aa274668b72f7e35e9e998680662`.
- Modules: mixer 17,358 B `32d1c94e…`, piano 22,111 B `119cb4a7…`,
  sequencer 13,751 B `5f08bf17…`, project 22,011 B `62e5dcc5…`.
- `timeout 90 node tests/test_web.mjs` exit 0, **72 PASS, TOTAL FAILs=0,
  33.6 s** (was 47 PASS / 48.1 s).
- Module suites exit 0: mixer 83/83, piano 107/107, sequencer 73/73,
  project TOTAL FAILs=0/79.
- Zero other-project references: `grep -ci` = 0 in index, docs copy,
  all modules, test file.
- Reproduce: `cd repo && timeout 90 node tests/test_web.mjs`

### Honest reds
- Clip audio is not embedded in project JSON (labelled in UI); re-load
  WAV after project load. Export assumes 48 kHz clips.
- Piano/sequencer playback is one-shot (one bar / notes once), not yet
  locked to the transport loop. Stage 6 Space remains a labelled no-op;
  Stage 7 is a hard ceiling, not a true-peak limiter.
- Live read-back + browser function check recorded in the follow-up
  entry after push; until then "live" is UNVERIFIED.
- Music/email/Drive untouched: yes.

### Follow-up 2026-12-17 ~00:33 CET — pushed + live read-back
- Push commit `b492e235cc48dbeb381a67b40b838f6884d3fd3f` to
  `flowdaw/flowdaw.github.io` main (8 paths: index, docs/index, 4 module
  copies under docs/, tests/test_web.mjs, EVIDENCE.md).
- Live `https://flowdaw.github.io/` after Pages lag (~40 s, web-2 → web-3):
  200, 52,112 bytes, sha256 `5838729b…b02e`, `cmp` vs local IDENTICAL.
- Live module URLs all 200 and `cmp` IDENTICAL to local:
  mixer 17,358 B, piano 22,111 B, sequencer 13,751 B, project 22,011 B.
- Browser render check: headless Chromium `--dump-dom` on the identical
  bytes served locally (external network blocked in this VM's Chrome,
  `ERR_TUNNEL_CONNECTION_FAILED`; live bytes proven identical above):
  DOM 84,025 bytes, 4 mixer strips, 272 grid cells
  (piano 13×16=208 + sequencer 4×16=64), 18 cells on
  (4 piano notes + 14 sequencer steps), ready log line present.
- Manager PC retest remains the deciding proof for audible playback.

## 2026-12-17 ~01:10–01:20 CET — validation harness + SafeBoot (web-4)

Claim: Manager validation-harness/SafeBoot material distilled delta-only
(`FLOWDAW-VALIDATION.md`, corrections in writing: percentages house
estimates, BS.1770-5 current, prior-art licences unverified/nothing
copied, error-routing claim needs A/B, ViSQOL/PEAQ blocked, .fmx
worklet test blocked on Mac) and implemented as
`flowdaw-validation.js` wired into the page with SafeBoot layers 1–4.

### Anchors (local, before push)
- `flowdaw-validation.js` 21,615 B sha256 `a79ec922…8334`;
  `tests/test_validation.mjs` 8,586 B `cca315b0…f8f`.
- Oracle RED first (module missing, exit 1) → GREEN **45/45, exit 0**:
  LUFS anchor −3.0103 LKFS (997 Hz 0 dBFS 1 ch), dual-mono +3.01,
  gating, TP fs/4 phase-45 sample −3.01 → TP 0.0004 dBTP, crest
  3.0103, correlation ±1/null, Bark 24 bands peak band 8, null
  identical floor / +1% gain −40.0 dB, mono antiphase silence,
  phone 50 Hz −26.8 vs 1 kHz −1.2 dB, validate FAIL-closed hostile,
  SafeBoot safeLazy fallback + watchdog safe mode at 3.
  Two oracle corrections recorded: RLB numerator unnormalized
  (0.043 dB), gating boundary blocks legitimately pass relative gate.
- `index.html` = `docs/index.html` 56,019 B sha256 `c0b30894…247f`,
  `cmp` IDENTICAL; SafeBoot head capture + status line + validation
  card + module script tag; version web-4.
- `timeout 120 node tests/test_web.mjs` exit 0, **75 PASS, FAILs=0**
  (72 prior + safeboot status + validation runs + checks rendered;
  harness on demo original honestly FAIL/listenRequired).
  Test extraction fixed for two inline script blocks.
- Zero other-project references: `grep -ci` = 0 in index, module, tests.
- Base check: live page before push 52,112 B `5838729b…b02e` ==
  pre-edit backup, no divergence on claimed paths (concurrent
  dual-thread/codec commits touched other files).
- Reproduce: `node tests/test_validation.mjs && timeout 120 node tests/test_web.mjs`

### Honest reds
- True peak is a 4× estimate, not a certified meter; system-sim
  chains are house approximations; thresholds house defaults until
  calibrated on reference masters; residual null ≠ PEAQ/ViSQOL.
- Live read-back recorded in follow-up after push; until then
  "live" UNVERIFIED. Manager PC retest deciding for audible playback.

### Follow-up 2026-12-17 ~01:22 CET — pushed + live read-back
- First push rejected "Reference cannot be updated" (concurrent
  writers moved main during approval; nothing landed, live still
  base hash — verified before retry). Retry pushed commit
  `62e2b68ae46e85b05ded213e8823c6fd7daa2a12` (8 paths).
- Live https://flowdaw.github.io/ after Pages lag (~45 s): 56,019 B
  sha256 `c0b30894…247f`, `cmp` vs local IDENTICAL.
  Live `flowdaw-validation.js` 21,615 B `a79ec922…8334` IDENTICAL.
- Manager PC retest remains deciding proof for audible playback.

## 2026-12-17 ~01:17–01:25 CET — oscillators + nonlinear primitives

Claim: Manager signal-priority/oscillator/nonlinear material verified
claim-by-claim (`FLOWDAW-OSC.md`) and implemented as
`flowdaw-osc.js` (PolyBLEP saw/square both edges, DPW saw, BLAMP
triangle, additive bank 0.48·sr guard, ADAA1/2 tanh, TPT SVF, DC
blocker, delay alignment, seeded TPDF).

### Anchors (local, before push)
- `flowdaw-osc.js` 13,177 B sha256 `5fbb50dd…42f`;
  `tests/test_osc.mjs` 12,578 B `72902cd8…31f`; oracle **49/49,
  exit 0**. Neighbours: validation 45/45, finish 32/32.
- Corrections measured: PolyBLEP alias improvement 7.8–15.1 dB,
  ">60 dB" FALSE; sign(saw) square = naive alias; DPW = saw not
  triangle; all-pass crest benefit unproven; ADAA2 alias −37.8 dB
  @6133 drive 4 (naive −17.9), delay exactly 1 sample; DC 0.01 →
  H2 −42.4 dB; IMD 700 Hz −17.4 dB; SVF sweep-stable Q≤30;
  1-sample comb −12.0 dB @20 kHz; TPDF var 0.1667.
- Zero other-project references: `grep -ci` = 0 module + tests.
- Reproduce: `node tests/test_osc.mjs`

### Honest reds
- Not wired into index UI (concurrent claim); committed ≠ wired.
- Python fx_lab square still sign(saw), queued.
- Live read-back in follow-up; until then "live" UNVERIFIED.

## 2026-12-17 ~01:21–01:28 CET — integration wiring web-5

Claim: finish/health/translation/codec/listen/osc modules wired into
index UI cards (sections 4–6), each SafeBoot-wrapped; validation gate
on processed-WAV export (FAIL blocks first click, second click labelled
override; WARN logs listen-required). Instruments/modal UI, per-track
FX inserts, waveform trim/edit have no module — labelled not built.

### Anchors (local, before push)
- Base live == local before edit: 56,019 B sha256 `c0b30894…247f`.
- index.html 70,584 B sha256 `cf95a9b5…9fe5`; docs/index identical.
- Web suite: **85 PASS, TOTAL FAILs=0, exit 0** (first run 3 FAIL:
  listen module exported to `window` only, bare global missing in vm;
  fixed to `self` like siblings, listen suite 9/9, rerun green).
  Measured in-suite: FINISH 50 clean measured LUFS −14.38 (target −14,
  not guarantee), Health 84/100, delta residual RMS 0.27529, codec
  scan no series on demo, export gate WARN then download 384,044 B.
- Neighbours: finish 32/32, health 11/11, translation 15/15,
  codec 32/32, listen 9/9, osc 49/49, validation 45/45.
- Browser DOM (headless Chromium, local identical bytes): 102,527 B
  DOM, web-5, SafeBoot Healthy 0 faults, sections 4–6 + control ids
  present. Live-bytes identity proven separately after push.
- Zero other-project references: `grep -ci` = 0 index/docs/tests/listen.
- Reproduce: `timeout 240 node tests/test_web.mjs`

### Honest reds
- Export gate covers processed-WAV download; mixdown export not gated.
- Delta residual assumes wet/dry sample-aligned (FINISH path); no
  latency compensation beyond module residual() integer delay = 0 here.
- Audible playback UNVERIFIED here; Manager PC retest deciding.
- Live read-back in follow-up; until then "live" UNVERIFIED.

### Follow-up 2026-12-17 ~01:28 CET — pushed + live read-back
- Pushed commit `e6dab8059fccca14d1c95cc60b65153f2994337d` (6 paths).
- Live https://flowdaw.github.io/ after Pages lag (~45 s): 70,584 B
  sha256 `cf95a9b5…9fe5`, `cmp` vs local IDENTICAL.
- Module URLs all HTTP 200 + cmp IDENTICAL: finish 11,248 B,
  health 2,800 B, translation 5,816 B, codec 24,010 B,
  listen 1,517 B, osc 13,177 B, validation 21,615 B.
- Manager PC retest remains deciding proof for audible playback.

### Spectral limiter 2026-12-17 01:30 CET
- flowdaw-spectral-limiter.js 19,750 B sha256 cd9d33d7…3ed3cc, oracle
  tests/test_spectral_limiter.mjs 25/25 PASS exit 0.
- Acceptance kick+vocal+hat: Loud -9.11 LUFS vs broadband -12.47
  (+3.36 dB), pumping 0.0358 vs 0.0639, THD -139.2 vs -148.8 dB,
  kick GRmax 6.1 dB vocal band 0.00, masking quiet-band GR 0.00 vs 2.33.
- Commit 37e125653691ab57a80b8eb11df71970813cee8e; live module HTTP 200
  19,750 B cmp IDENTICAL after Pages lag. UI wiring owed (index claim).

## 2026-12-17 ~01:27–01:31 CET — Repair assistant module

Claim: clean-room repair assistant (detectors+confidence, Light/Medium/
Aggressive, only-improving gate, mouth de-click, spectral de-esser,
dialogue isolate + 6-band de-reverb Amount/Preserve, unmask ducking)
committed and live as module; UI not wired (index claimed by
integration track, local 70,584 B vs live 56,019 B at build time).

### Anchors
- `flowdaw-repair.js` 23,615 B sha256 `425aeb18…0340`, docs copy
  identical; `tests/test_repair.mjs` 7,957 B; `FLOWDAW-REPAIR.md`.
- `node tests/test_repair.mjs` exit 0, **32/32 PASS**; neighbours
  validation 45/45, listen 9/9. Measured anchors in FLOWDAW-REPAIR.md.
- Push commit `7f11e1b1aeb2737e58e7886fb2ef1f9d9dc33a52`.
- Live read-back: Pages 404 x3 (lag), then
  https://flowdaw.github.io/flowdaw-repair.js 200, 23,615 B,
  `cmp` IDENTICAL; raw FLOWDAW-REPAIR.md 200.
- Zero other-project references: `grep -ci` = 0 module/tests/docs.
- Reproduce: `node tests/test_repair.mjs`

### Honest reds
- UI wiring owed (contract in FLOWDAW-REPAIR.md); committed ≠ wired.
- Synthetic-oracle calibration only; no neural model, detectors are
  classical statistics labelled as such. Audibility: Manager PC retest.

## 2026-12-17 ~01:31–01:40 CET — Integration wiring pass 2 (web-6)

Claim: spectral limiter GR-per-band, tri-engine reverb, grab EQ +
snapshots A/B/C/D, layers, repair assistant wired into index UI
SafeBoot real controls; instruments/track-FX/waveform-edit built as
simple real studio module and wired (not labelled not-built anymore).

### Anchors
- Divergence check first: live == local 70,584 B sha256
  `cf95a9b5…9fe5` IDENTICAL before edit.
- New `flowdaw-studio.js` 4,504 B sha256 `7036fe08…684`;
  `node tests/test_studio.mjs` exit 0, **10/10 PASS** (modal decay,
  track-FX lowpass, trim/fade/normalize/reverse exact, fail-closed).
- Neighbours: spectral 25/25, reverb3 16/16, grab+layers 32/32,
  repair 32/32, all exit 0.
- `index.html`+`docs/index.html` 87,258 B sha256 `c68501a3…e1`,
  cmp IDENTICAL; 17 module script tags; docs copies of 6 modules.
- `node tests/test_web.mjs` exit 0, **98 PASS, TOTAL FAILs=0**.
  Measured in-suite: spectral GR max 952 Hz 8.0 dB / 4056 Hz 8.0 dB
  (drive 14, thr -18), 32 GR bars rendered; reverb peak 0.295
  latency 864; grab click 632 Hz -4.0 dB, snapshot A store/clear/
  recall exact; layers tonal 54% transient 0% noise 46% mask err
  2.2e-16; repair scan confidences shown, gate verdict shown;
  modal 220 Hz peak 0.70; track FX applied; edit 96,000 samples
  peak 0.990.
- Browser DOM: chrome-headless-shell --dump-dom local identical
  bytes, 119,216 B, web-6, SafeBoot Healthy 0 faults, sections
  7-9 present. Live bytes proven separately by read-back.
- Zero other-project references: `grep -ci` = 0 index/studio/tests.
- Reproduce: `node tests/test_web.mjs && node tests/test_studio.mjs`

### Honest reds
- Repair on demo correctly applied nothing (no issue above
  threshold) — gate working, not a fake repair.
- Spectral GR demo-dependent; acceptance numbers live in module
  evidence. Audible playback UNVERIFIED here; Manager PC retest.
- Push commit `405a060c3dca83ded3da09eddc05b331ca922911`; live
  read-back after Pages lag (2 stale reads caught): index 87,258 B
  sha256 `c68501a3…e1` cmp IDENTICAL; studio/spectral/repair
  module URLs 200 cmp IDENTICAL.

## 2026-12-17 ~01:45 CET — Godmode skills reference distilled + DAG planner

Claim: Manager `godmode-skills-reference.md` (25,684 B, 562 lines,
sha256 `ad4290f6…f9f3`, secrets scan clean) distilled delta-only in
`FLOWDAW-GODMODE-REFERENCE.md` (7,994 B, sha256 `5423999c…f24af`;
corrections: schema != WAM compliance, worklet YIN on audio thread
262k mult/hop, Chebyshev unit-sine/DC/aliasing, Hilbert mono is
algebra not measurement, .fmx placeholder base64 + untyped
heuristics, SafeBoot sketch import-hoisting bug, licences checked,
nothing copied) and genuine DAG slice implemented.

### Anchors
- `flowdaw-dag.js` 6,415 B sha256 `e1fe9d10…fc7a1b`;
  `tests/test_dag.mjs` 3,545 B sha256 `c4418661…684c6a1`.
- Oracle RED first (module missing, exit 1) -> GREEN **21/21,
  exit 0**: diamond topo/layers, determinism, no mutation,
  critical-path latency 111, cycle/self/duplicate/unknown/
  duplicate-input/NaN/negative-latency/cap fail-closed, 50-chain.
- Zero other-project references: `grep -ci` = 0 in all 3 new files.
- Reproduce: `node tests/test_dag.mjs`

### Honest reds
- Pure planner only: not wired into index.html, renders no audio,
  WAM host/export not built. Chebyshev/Hilbert/YIN/CMA-ES queued.
- Push + live read-back recorded in follow-up if pushed; until
  then live UNVERIFIED. Music/email/Drive untouched.
- Follow-up: pushed `9f25b8adb39e6d6b4f7b05c47e23b05d8a2ffe22`
  (3 new files only; shared EVIDENCE.md not pushed to avoid
  concurrent-writer divergence) + docs copy
  `2f2d07bfac02d482ebce2a4c10788a389ce921c1`. Live read-back:
  `https://flowdaw.github.io/flowdaw-dag.js` 200, 6,415 B,
  sha256 `e1fe9d10…fc7a1b`, cmp IDENTICAL after Pages lag.
  Root .md files 404 on Pages (docs/ is served root; same for
  FLOWDAW-VALIDATION.md/EVIDENCE.md) — doc verified via GitHub
  get_file_contents at commit 9f25b8ad instead.

## 2026-12-17 ~02:05 CET — P1 Density + Learn/Blender + Album + DAG wiring (web-7)

Claim: three P1 modules built oracle-first and wired with the DAG
planner into index section 10 SafeBoot real controls. Index claimed
only after live==local check (87,258 B sha256 c68501a3…e1 cmp
IDENTICAL, rechecked before edit; remote head 2f2d07bf unchanged
pre-push). Clean-room product-native names, zero other-project refs.

### Anchors
- `flowdaw-density.js` 4,194 B sha256 `e5fcd494…e5eb`;
  `flowdaw-learn.js` 8,398 B sha256 `e0000de2…dd80`;
  `flowdaw-album.js` 3,063 B sha256 `c5c2052a…4138`; docs copies cmp
  identical. Doc `FLOWDAW-P1-DENSITY-LEARN-ALBUM.md`.
- Oracle RED first (modules missing, exit 1) ->
  `node tests/test_p1_density_learn_album.mjs` **31/31 PASS exit 0**:
  density RMS gain console +3.14 / tube +2.18 / tape +2.32 dB at peak
  delta 0.00 dB, amount0/silence exact, 3rd harmonic 0.074, hostile
  finite; learn blend exact midpoint + 3:1, applyEq +6.00 dB at fc,
  silence profile null; album 12 tracks spread 7.70 -> 0.00 dB,
  ceiling cap exact, inverse gain reversible. One oracle fixture
  correction (true-peak headroom), code unchanged, noted in doc.
- Neighbour `node tests/test_dag.mjs` 21/21 exit 0.
- `index.html`+`docs/index.html` 96,171 B sha256 `5ae79f6f…d7c70`,
  21 module script tags, web-7.
- `node tests/test_web.mjs` exit 0, **105 PASS, TOTAL FAILs=0**
  (first run 1 FAIL: DAG nodes missing params object — wiring fixed
  to params:{latencySamples}, rerun green). In-suite measured: DAG
  order source->density->learnEq->spectral->albumGain->out, critical
  latency 1024; density console 70 RMS gain +1.25 dB peak delta
  0.00 dB; learn ref crest 7.3 corr 0.99 vocal-band -0.6 dB; album
  track -14.38 LUFS TP -10.71, report spread 0.00->0.00 capped 0.
- Zero other-project references: `grep -ci` = 0 index/modules/tests/doc.
- Reproduce: `node tests/test_p1_density_learn_album.mjs && node tests/test_web.mjs`

### Honest reds
- Density makeup is offline peak-matching; no perceived-loudness claim
  beyond measured RMS/peak; real-time version owed.
- Learn dynamics/width are editable chain data, not rendered (labelled
  in UI); only EQ renders. Refs learned from loaded audio only.
- Album is a reversible-gain report; applying gains/montage playback
  owed. DAG planner renders no audio (labelled).
- Audible playback UNVERIFIED here; Manager PC retest deciding proof.
- Push commit + live read-back: follow-up entry after Pages lag.

### Follow-up 2026-12-17 03:19 CET — web-7 push approval re-run
- Tests re-verified before push: P1 oracle 31/31 exit 0;
  `node tests/test_web.mjs` 105 PASS, TOTAL FAILs=0, exit 0.
- First push attempt interrupted by service restart; remote head
  checked unchanged (2f2d07bf) and live still web-6 87,258 B before
  retry — no double-push.
- Pushed commit `ef318e0d4bdfe372e7f117883f1817728a1d5d13`
  (11 paths: index+docs index, density/learn/album root+docs,
  FLOWDAW-P1 doc, P1 oracle, test_web). Approval approved.
- Live read-back after Pages lag (2 stale 87,258 B reads):
  https://flowdaw.github.io/ 200, 96,171 B, sha256
  5ae79f6f8c0c43acb4ee2302688e3f6d5d98c5478137efb3eb25a67f232d7c70,
  cmp IDENTICAL to local index.html. Modules density/learn/album
  live 200 cmp IDENTICAL (see agent report).
- Sync record appended. This evidence follow-up is local only,
  not yet pushed. Audible playback UNVERIFIED; Manager PC retest.

## 2026-12-17 03:32 CET — web-8 Width wire + Vocal Assistant + Decay Rate EQ + loop-lock

Claim: index claimed after live==local check (live https://flowdaw.github.io/
200, 96,171 B, sha256 5ae79f6f…d7c70, cmp IDENTICAL; remote head
ef318e0d4bdfe372e7f117883f1817728a1d5d13; live flowdaw-width.js 404 —
width was built/verified locally, never pushed, no double-push).
All four slices in one web-8 push; clean-room, zero other-project
references (grep -ci = 0 in all pushed files).

### Anchors
- (a) Width wired section 11 SafeBoot: Amount/Cents/Shimmer, measured
  correlation/mono/side shown, mono-mid input labelled. Module unchanged
  4,957 B sha256 0a27717e…8f6f, docs copy identical.
  `node tests/test_width.mjs` 21/21 exit 0.
- (b) Vocal Assistant `flowdaw-vocal.js` 6,550 B sha256 de91b2c5…ae78ae,
  docs copy identical; sung/rapped/spoken 1-click editable chain
  (HP/presence/compressor/makeup/soft ceiling), section 11 controls.
- (c) Decay Rate EQ in `flowdaw-reverb3.js` 12,131 B sha256 79be642c…635,
  docs copy identical; 6 bands 125–4k Hz, 0.25–4x, section 7 numeric
  inputs + Reset flat. Method corrected in FLOWDAW-DECAY-RATE-EQ.md
  (STFT per-bin decay envelope; crossover phase-smear measured/rejected).
- (d) Piano/sequencer transport loop-lock: TransportMath.loopOffsets
  pure math + scheduleLoopLocked every bar aligned to playhead, Loop
  repeats, pause/stop/seek stops scheduled piano/drum nodes (tracked
  in daw.sources), loop-lock checkbox in transport, Play allowed
  without clip when loop-lock content exists.
- Oracle RED first (vocal module missing, exit 1) ->
  `node tests/test_vocal_decay.mjs` **24/24 PASS exit 0**: phrase DR
  10.63 -> 5.26/4.32/5.40, GRmax 9.2/8.9/12.8 dB, peaks <=0.890;
  decay flat bit-identical, 500 Hz x2 RT60 ratio 1.99, x0.5 ratio 0.58
  (flat 1.20 s, Schroeder -5..-35 dB, Q5 BP x2), hostile clamped,
  silence exact, deterministic. Corrections recorded in docs
  (crest metric, peak-detector pumping, tanh saturation, crossover).
- Neighbours: reverb3 16/16, piano 107/107, sequencer 73/73, width 21/21.
- `index.html`+`docs/index.html` 104,942 B sha256 a39a20fc…fb91, 23 modules.
- `node tests/test_web.mjs` exit 0, **115 PASS, TOTAL FAILs=0** (171 s on
  this VM; in-suite: width corr -0.007 mono 0.076 side 0.076, vocal
  rapped GRmax 0.6 dB on demo, decayEQ [1,1,2,1,1,1] applied,
  loop-lock scheduled 120 events/8 bars, pause stops sources).
- Reproduce: `node tests/test_vocal_decay.mjs && node tests/test_web.mjs`

### Honest reds
- Stage 6 no-op, Stage 7 hard ceiling (not true-peak), clip audio not
  in project JSON, Windows CI 403 Workflows permission — unchanged.
- Width/vocal/decay are offline renders, not real-time inserts; decay
  shaping is post-tail STFT, sustained input can swell toward +48 dB
  relative-gain cap; vocal has no pitch correction/de-esser/gate;
  decay curve-drag editor queued (numeric inputs shipped).
- Loop-lock schedules ahead per transport pass; tempo change reschedules
  (existing dawSchedule path), sample-accurate lookahead scheduler owed.
- Audible playback UNVERIFIED here; Manager PC retest deciding proof.
- Push commit + live read-back: follow-up entry after Pages lag.

### Follow-up 2026-12-17 03:33 CET — web-8 push + live read-back
- Pushed commit `7c6851820f042639e7e8a80e4c4d411ea0881560` (15 paths,
  approval approved). Sync record appended (23 entries).
- Live read-back after Pages lag (3 stale 96,171 B reads):
  https://flowdaw.github.io/ 200, 104,942 B, sha256
  a39a20fc9e396a9170e11ca68367ba78929cec9323a1079e3866dfb02c79fb91,
  cmp IDENTICAL. flowdaw-width.js 200 4,957 B cmp IDENTICAL,
  flowdaw-vocal.js 200 6,550 B cmp IDENTICAL,
  flowdaw-reverb3.js 200 12,131 B cmp IDENTICAL.
- This follow-up is local only, not yet pushed. Audible UNVERIFIED;
  Manager PC retest deciding proof.

## 2026-12-17 ~04:00 CET — web-9 Stage 6 Space + Stage 7 true-peak + project clip-audio embed + stress S1-S5

Integrator wiring of three verified modules + stress-audit patches into
`index.html` (+ byte-identical `docs/index.html`), standalone FlowDAW
only, zero cross-project references (grep -ci = 0 in all pushed files).

### Anchors
- Stage 6 Space wired: `flowdaw-space.js` 11,178 B sha256 374dba65…,
  docs copy identical; controls wet % (default 18) / decay s (1.8) /
  predelay ms (12) in chain section, invalidate-on-change, offline
  render after stages 0-5, mono duplicated + left taken (labelled),
  channels 3+ dry, module-missing labelled dry fallback.
  `node tests/test_space.mjs` 33/33 exit 0.
- Stage 7 true-peak limiter wired: `flowdaw-truepeak.js` 16,141 B
  sha256 b3cc2388…, docs copy identical; ceiling control default
  -1 dBTP, Channel hard ceiling removed (over-1.0 count kept as
  pre-limiter count, meter relabelled "Samples over 1.0 pre-limiter ·
  TP max GR"), all channels linked, module-missing labelled hard-ceiling
  fallback (NOT true-peak). `node tests/test_truepeak.mjs` 50/50 exit 0.
- Project clip-audio embed wired: `flowdaw-project.js` 40,500 B sha256
  3bc86d4a…, docs copy identical; save embeds via
  serializeProjectWithAudio (cap 8,388,608 samples), EMBED_SIZE_LIMIT
  falls back to no-audio JSON with named log (never silent); load via
  deserializeProjectWithAudio decoded fully before UI mutation, clip 0
  per track restored via createBuffer+copyToChannel, audioPresent/
  absent + extra clips/tracks logged. `tests/test_project_embed.mjs`
  17/17, `tests/test_project.mjs` 79/79, both exit 0.
- Stress patches: S1 source captured (`const buf=srcBuf`, stale-discard
  on swap), S2 upload guard 300 MB pre-decode + 1200 s / 8 ch
  post-decode named rejects, S4 invalid upload surfaced in srcInfo,
  S5 near-empty (<0.05 s) and >2 ch warnings, S3 interim: async chunked
  encodeWav16BlobAsync (byte-identical to sync, cancelFlag poll,
  Download disabled during, progress) + safe() busy button/yield +
  long-file warnings. `node tests/test_stress_audit.mjs` **48/48 PASS
  exit 0** (was 44/48; one static predicate updated for the restructured
  completion gate, same discard law).
- `index.html`+`docs/index.html` 119,051 B sha256
  92cae39c7e898e8ae07c53aa63485d13d0394cd2f15f368eb348fab9d88b92a6,
  25 modules.
- `node tests/test_web.mjs` exit 0, **125 PASS, TOTAL FAILs=0**
  (in-suite: Stage 6 wet peak -6.05 dBFS, Stage 7 in -2.69 -> out
  -2.69 dBTP GR 0.00 on demo; S1 swap discard, S2/S4 srcInfo, S3 async
  encode byte-identical + cancellable, project save embedded 2 clips
  384,000 samples 2,050,771 bytes, embedded restore 1 clip, legacy
  audio-absent log).
- Headless Chromium smoke (chrome-headless-shell, file://): SafeBoot
  Active • System Healthy (0 faults), __faults=[], 0 console
  errors/exceptions; demo Process log Stage 6 wet 18% wet peak
  -6.05 dBFS, Stage 7 in -2.69 -> out -2.69 dBTP max GR 0.00 dB,
  peak -2.71 dBFS RMS -16.41 dBFS. Hot variant (gain +6 dB, drive 4):
  wet peak 4.28 dBFS, TP in 6.02 -> out -1.19 dBTP, max GR 7.22 dB,
  2,067 samples over 1.0 pre-limiter, peak -1.19 dBFS.
- Reproduce: `node tests/test_space.mjs && node tests/test_truepeak.mjs
  && node tests/test_project_embed.mjs && node tests/test_stress_audit.mjs
  && node tests/test_web.mjs`

### Honest reds
- Stage 6/7 are offline whole-buffer renders, not realtime/AudioWorklet;
  not cancellable mid-render (busy-logged, yield before). Space tail
  truncates at buffer end; mono space is left-of-duplicated, no widening.
- S3 remaining: Apply renders (validate/finish/spectral/reverb/repair/
  codec) still offline sync and can freeze the tab on long files —
  busy-labelled + warned, NOT cancellable; worker/chunked renders queued.
- Project embed cap ~87 s stereo total; longer projects save without
  clip audio (labelled fallback). One clip per track restored.
- Audible playback UNVERIFIED here; Manager PC retest deciding proof.
- Push commit + live read-back: follow-up entry after Pages lag.

### Follow-up 2026-12-17 — web-9 push + live read-back
- First push-files attempt timed out after approval with no result;
  remote head verified unchanged (bdc8a8a0…) before one retry, no
  double-push. Retry pushed commit
  `d7104d51005560487c6c67206f511def996d4b0e` (18 paths, approval
  approved). Sync record appended (25 entries).
- Live read-back after Pages lag (2 stale 104,942 B reads):
  https://flowdaw.github.io/ 200, 119,051 B, sha256
  92cae39c7e898e8ae07c53aa63485d13d0394cd2f15f368eb348fab9d88b92a6,
  cmp IDENTICAL. flowdaw-space.js 200 11,178 B cmp IDENTICAL,
  flowdaw-truepeak.js 200 16,141 B cmp IDENTICAL,
  flowdaw-project.js 200 40,500 B cmp IDENTICAL.
- This follow-up is local only, not yet pushed. Audible UNVERIFIED;
  Manager PC retest deciding proof.

### 2026-12-17 web-10 worker queue + chunked embed + realtime preview
- Worker queue oracle 79/79, realtime 58/58, chunked embed 12/12,
  web suite 125 PASS TOTAL FAILs=0 exit 0 (172s run).
- FINISH + spectral Apply routed via worker queue with labelled
  main-thread fallback, cancel button, phase progress no fake %.
- Embed cap 67,108,864 samples chunked v2 (~11.7 min stereo 48k),
  per-chunk checksum, legacy v1 load, memory warning field.
- Realtime EQ+comp preview wired, preview-only, latency unknown
  unless browser reports both; offline Apply render truth.
- index 123,500 B sha256 3c1c0582... docs identical.
- Reds: browser Blob-worker + audible PC retest owed; other Apply
  handlers still sync; JSON parse/stringify single ops.

## 2026-12-17 05:00 CET removal compensation web-12
- Manager rules: removing 30Hz bass compensated; removing 16kHz air compensated.
- Oracle tests/test_subcomp.mjs 24 PASS 0 FAIL exit 0 (RED first: module missing exit 1; oracle caught invented harmonics + gate target flaw, fixed in code).
- Sub: subEnergy -8.5->-30.7 dB, bass40-120 -48.6 (HP-only) -> -13.7 dB, TP -1.00 dBTP, mono-safe, crest 5.1->7.8.
- Air: airEnergy -18.1->-36.6 dB, brightness8-12k -136.4 (LP-only) -> -38.2 dB, alias guard >19k >=20dB below brightness, TP -4.07.
- Commit 31f655320c5ef44490a53cfd287f01ca962b8d17; live https://flowdaw.github.io/ HTTP 200 138575 B cmp IDENTICAL (Pages lag 3 stale reads caught); flowdaw-subcomp.js 200 11099 B IDENTICAL.
- Web suite: TIMEOUT-INCOMPLETE under parallel CPU load (29 PASS at 110s, stuck pre-existing section, not PASS claimed).
- Audible UNVERIFIED, Manager PC retest deciding.

## 2026-12-17 ~05:06 CET Sidechain Dynamic EQ section 14 (web-12)
- Visible section 14 in index: external key file picker, demo key
  button (generated kick pulses, plays + arms), global + per-band
  key source internal/external/demo/off, 4 bands freq/Q/threshold/
  ratio/attack/release/range, GR curve canvas + per-band GR readout,
  Apply via baseChans/setOut to processed output. Clean-room
  product-native name, zero QLEEBO refs in new files (grep checked).
- DSP flowdaw-sidechain-eq.js 10,012 B sha256
  d1ec5bc3db52130d83e1047adcea703b75647ecaf8aade2a7d1bfe64b19307de,
  docs copy identical: RBJ bandpass-filtered key -> peak envelope
  attack/release -> GR=-(1-1/ratio)*max(0,levelDb-thr) capped by
  range -> per-sample RBJ peaking gain. Off/external-missing/
  below-threshold/ratio-1/range-0 bit-identical identity;
  hostile NaN audio/key fail-closed.
- Oracle tests/test_sidechain_eq.mjs 34 PASS 0 FAIL exit 0:
  external duck 100 Hz 12.00 dB (range cap), demo kick duck 80 Hz
  overall 5.55 dB GR max -12.00 mean -7.68, internal duck 250 Hz,
  leak 8 kHz 0.0021 dB with GR active, external-absent + off
  identity, release recovery, deterministic.
- Neighbours: tests/test_subcomp.mjs 24 PASS 0 FAIL exit 0
  (section 13 compensation, first live in this web-12);
  tests/test_web.mjs 133 PASS TOTAL FAILs=0 exit 0 (sidechain demo
  arm/apply/GR readout/external-missing checks included; first run
  timed out at 280 s under parallel load 85 PASS 0 FAIL, second
  exposed a test-stub bug els.scGlobalSource undefined, fixed in
  test, third green — timeout/crash never claimed as PASS).
- Concurrency: local web-11 (126,791 B, section 13) vs live web-10
  (123,500 B sha256 3c1c0582...) at start; a parallel track pushed
  commit 31f655320c5ef44490a53cfd287f01ca962b8d17 "web-12: removal
  compensation sub/air + sidechain EQ" including this section +
  compensation files before this track's own push, so no duplicate
  push of index/modules. Follow-up push carries only EVIDENCE.md,
  tests/test_sidechain_eq.mjs, tests/test_web.mjs (stub fix).
- Live read-back: https://flowdaw.github.io/ 200, 138,575 B,
  sha256 901f950dd1ab332664d7f994d09de5f31c1b5fadb2ea6544349cef01d6297554,
  cmp IDENTICAL to local index (docs identical); flowdaw-sidechain-eq.js
  200 10,012 B IDENTICAL; flowdaw-subcomp.js 200 11,099 B IDENTICAL.
- Honest reds: offline render not realtime insert, no lookahead
  (fast attack transient edge possible), peak-envelope threshold
  calibration, external key sample-0 aligned no offset control,
  linear key resample key-only. Audible UNVERIFIED; Manager PC
  retest deciding proof.

## 2026-12-17 ~05:20 CET web-13 Apply worker migration + sidechain lookahead/offset
- All remaining Apply handlers migrated to worker queue via runJob:
  codec notch, reverb, grab EQ (new pure applyBands, bit-identical),
  repair/trackFX/edit (per-channel under apply lock), Density,
  Learn profile+EQ, Width+shimmer, Vocal, sub/air compensation,
  Sidechain EQ; plus Layers + Learn-reference profile. FINISH/
  spectral already queued. applyJobConfig 17 modules/21 jobs;
  fallback map covers every job (identical sync call, labelled).
  Apply/load/process controls lock during jobs (prev disabled state
  restored); Cancel cancels in-flight tokens, output unchanged,
  no SafeBoot fault for user cancel.
- Sidechain lookahead control (default 5 ms, 0-50): offline GR
  advance, audio not delayed, latency 0. Measured pre-onset drop
  0.000 dB (0 ms) vs 4.772 dB (25 ms). External key offset control
  (-2000..+2000 ms): +200 => 0.00 dB at 0.55-0.65 s, ducking at
  0.8-0.9 s; -200 => 12.00 dB already at 0.35-0.45 s; internal
  key bit-identical under offset (leak test).
- Oracle tests/test_apply_worker_migration.mjs 71 PASS 0 FAIL
  (RED first: lookahead pre-duck 0.000 dB). Neighbours: sidechain
  34/34, worker queue 79/79 (module pin 14->17), grab/layers
  32/32, subcomp 24/24, width 21/21.
- index.html+docs 142,972 B sha256
  356f7a9dc7a9e6599c8a90472da6f52fc0158885f71dc321c17db1e66be0e700.
  Zero cross-project refs in changed files (grep 0).
- Web suite TIMEOUT-INCOMPLETE twice under parallel CPU load
  (280 s: 118 PASS 0 FAIL incl. migrated reverb/grab/layers/
  repair/FX/edit/density/learn/width/vocal; 600 s rerun slower:
  92 PASS 0 FAIL) — not claimed PASS.
- Reds: browser Blob-worker no-freeze + audible UNVERIFIED,
  Manager PC retest deciding; scans/validation/album measure/
  width measure/Process Stage 6-7 still sync (labelled in UI);
  key resample sync before queueing.
- Push commit + live read-back: follow-up entry after Pages lag.

### Follow-up 2026-12-17 ~05:35 CET — web-13 push + live read-back
- A parallel track built AUTO OPTIMAL on top of this migration
  (same index, autoOptimal added to apply lock/fallback/worker
  jobs) and pushed commit
  9dc07db2ae315ccee9501b367f485469b4403078 (18 paths incl.
  index/docs, flowdaw-worker.js, flowdaw-sidechain-eq.js,
  flowdaw-grab-eq.js + docs copies) before this track's own push,
  so no duplicate index/module push. Correction to entry above:
  live index is the merged web-13, not 142,972 B.
- Live read-back (1 stale 138,575 B read, then): 
  https://flowdaw.github.io/ 200, 152,308 B, sha256
  58c1592869419fa77bdc372053a11abec24b0e40aa2c1e825f68cae4db962585,
  cmp IDENTICAL to local index (docs identical), scLookahead
  control present live. flowdaw-sidechain-eq.js 200 11,097 B
  IDENTICAL, flowdaw-worker.js 200 36,395 B IDENTICAL,
  flowdaw-grab-eq.js 200 8,315 B IDENTICAL.
- Oracle re-run on merged tree: 71 PASS 0 FAIL exit 0.
- This follow-up push carries only EVIDENCE.md, FLOWDAW-WORKER.md,
  FLOWDAW-SIDECHAIN-EQ.md, tests/test_apply_worker_migration.mjs,
  tests/test_web.mjs, tests/test_worker_queue.mjs.
- Audible/no-freeze UNVERIFIED; Manager PC retest deciding proof:
  press each Apply on a long file (should stay responsive, phase
  in section 12, Cancel works), Sidechain lookahead/offset.

## 2026-12-17 ~05:35 CET AUTO OPTIMAL one-button (web-13, merged)
- flowdaw-auto-optimal.js: strict hierarchy [0]trim/DC [1]repair
  [2]phase/stereo/mono-bass [3]sub30+air16k compensated (separate
  candidates) [4]saturation crest-gated [5]spectral dynamics,
  sidechain only with supplied key (never invented) [6]width then
  reverb [7]glue+loudness-to-target within TP headroom+TP limiter
  (dither explicit-only). Tier invariants (finite/length/DC/corr/
  mono) + measured house score gate every candidate; reverted/
  skipped stages logged with measured before/after. Optimal
  defaults on load (single OPTIMAL_DEFAULTS source). Worker-queue
  job + Cancel, A/B loudness-matched original.
- Oracle tests/test_auto_optimal.mjs 20 PASS 0 FAIL exit 0:
  LUFS -17.73 -> -14.00, TP -7.12 dBTP, score 15.342 -> 0.004,
  corr 0.977, deterministic, silence/hostile safe, async stage
  progress + cancel. Oracle caught invariant-length + width-export
  bugs, fixed in code. ~30 s for 1.5 s audio under parallel load
  (measure-heavy) — worker keeps UI alive; perf red.
- Concurrency: parallel track merged AUTO into web-13 and pushed
  commit 9dc07db2ae315ccee9501b367f485469b4403078; this track
  verified live read-back itself: https://flowdaw.github.io/ 200
  152,308 B sha256 58c1592869419fa77bdc372053a11abec24b0e40aa2c1e825f68cae4db962585
  cmp IDENTICAL; flowdaw-auto-optimal.js 200 20,609 B sha256
  54cf805a5e6159da30000f35f5ea0181be51546fb2f5e3a39522b43c9c0307bd IDENTICAL.
  Zero cross-project refs in new files (grep 0).
- Web suite TIMEOUT-INCOMPLETE 280 s (EXIT 124, 0 FAIL in tail
  except stale module-count pin 29->30, fixed in this follow-up).
- Reds: house score != ears; sidechain key not auto-fed from
  section 14; reverb candidate skipped >180 s; audible/no-freeze
  UNVERIFIED, Manager PC retest deciding.

## Verify master gate (2026-12-17 ~05:30 CET, Manager: "run verify master button is false i think it does nothing")
- Audit verdict: handler was NOT dead — live headless click gave 6/6 PASS
  in 675 ms, Manager Chrome browser task also 6/6 — but it only
  self-tested formulas on synthetic signals and never measured his
  master; repeat presses looked identical. False scope, fixed.
- Fix: button "Run verify master", new flowdaw-verify-master.js
  (2,704 B, docs copy identical) combining 6 formula checks with
  measured master gate via FlowDAWValidation (LUFS -14 target, TP
  -1 dBTP ceiling, crest, correlation, DC, clipping, finite) on
  processed output or original labelled; no audio = FAIL 6/7 named,
  never fake PASS. Async yielding handler, Running label, run count
  + timestamp, per-check list under button. Validation skipBark
  opt-in (default unchanged) so gate skips Bark FFT.
- Oracle tests/test_verify_master.mjs RED (module missing exit 1) ->
  8/8 PASS exit 0: no-audio fail-closed, hot master TP 2.92 dBTP +
  clipping FAIL measured, formula FAIL dominates, silence LUFS FAIL,
  missing validation named, deterministic. Neighbour validation
  45/45. test_web verify check updated to measured-gate format.
- Browser proof local docs/index.html headless: no-audio FAIL 6/7
  run #1; demo+process then WARN 12/13 processed output (LUFS
  -12.86 vs -14 honest WARN, TP -2.69 PASS), 13 checks listed,
  0 exceptions. Live headless retest blocked ERR_TUNNEL_CONNECTION
  _FAILED in headless shell (curl live 200) — not claimed.
- Push commit 4e94d1c713feeafa87b1c4f0094996b0e1ff2334 (verify slice
  on live web-12 base, 8 paths); parallel track then pushed local
  index containing same verify edits: live https://flowdaw.github.io/
  200, 152,308 B, sha256 58c15928..., cmp IDENTICAL to local
  index.html and docs/index.html; flowdaw-verify-master.js live 200
  2,704 B IDENTICAL. Zero other-project references.
- Honest reds: gate takes ~0.7-1.4 s under parallel CPU load
  (yielding, labelled Running, not instant); thresholds house
  -14/-1, WARN means listen; audible/visible on Manager PC retest
  deciding (Ctrl+F5 for new button).

## Lag queue measured fix (2026-12-17 ~05:45 CET)
- Before (Node, synthetic stereo 48k, sync block, VM load-inflated):
  10s/30s validate 2372/5039 ms, systemSim 10280/26865, layers
  10287/28408, sub 5204/11529, air 4121/11397, Stage6 space
  377/852, Stage7 TP 1519/3528. Layers/sub/air already worker but
  Float64 pre-copied on main thread; validate/systemSim/Stage6/7 sync.
- Fix: worker jobs +systemSim/integratedLufs/truePeakDb; index
  __flowdawRunJob bridge + runHeavy routes Process Stage6/7, download
  gate, validation harness, FINISH measure, album measure to worker
  (single labelled sync fallback map, no-worker only); Process Cancel
  terminates Stage6/7 job and discards output; layers/sub/air
  pre-copies dropped; Mixer.processAt seek-in-place (bit-identical to
  sliced copy) + createSeekCoalescer (scrub = 1 reschedule/frame,
  latest wins); fader/pan/vol ticks no longer rebuild mixer DOM.
- After main-thread: pack args ~5.5 ms (10s) / ~13 ms (30s) vs
  seconds sync. Detail FLOWDAW-LAG-QUEUE.md.
- Oracle tests/test_lag_queue.mjs RED -> 41/41. Neighbours mixer 83,
  worker_queue 79/79 (stale pin 17->18), validation 46, space 34,
  truepeak 50, apply migration 71, subcomp 24, layers 32 PASS.
  Web TIMEOUT-INCOMPLETE 240 s EXIT124, 110 PASS, 2 stale pins
  (wet 18->12, modules 30->31) fixed, rerun not claimed. Parallel
  defects track unsaved-changes block broke web stub; harness stub
  addEventListener added.
- Push: parallel merged track commit ad839d7 already carried lag
  files; live read-back index 155,340 B sha256 42d5a3ef cmp
  IDENTICAL, worker/mixer IDENTICAL. Zero cross-project refs.
- Reds: file:// fallback still sync labelled; codec/repair/width
  scans + verify gate still sync; browser no-freeze UNVERIFIED,
  Manager PC retest deciding (long file Process/Validate/scrub).

## Scan worker queue (2026-12-17 ~06:24 CET, lag-queue red)
- Before sync main-thread: codec scan 545 ms (10 s) / 1608 ms (30 s),
  repair analyze 548 / 1841 ms (Node, synthetic stereo/mono 48 kHz).
- Fix: worker jobs codecScan=FlowDAWCodec.detectCodecArtifacts,
  repairAnalyze=FlowDAWRepair.analyze; both handlers async via runJob,
  identical labelled fallback map entries, scan buttons added to
  APPLY_LOCK_IDS; stale "scans may pause" copy corrected.
- Oracle tests/test_scan_worker.mjs RED (job unregistered) -> 20/20.
  Independent verifier PASS routing/fallback/lock, found stale
  cross-source codecDet defect (notch kept old file harmonics after
  load/cancel) -> fixed: setSource + scan-start clear codecDet,
  disable notch, clear scan text; oracle +2 RED->GREEN.
  Neighbours lag 41/41, worker_queue 79/79, codec 32/32, repair 32/32.
- Red found, not fixed here: pure 440 Hz sine 1 s stereo is DETECTED
  (f0 58.6 Hz, stride 820) — detector false positive on pure tone;
  musical vibrato+noise fixture correctly not detected. Queued.
- Reds: verify-master gate + translation/osc previews still sync;
  browser no-freeze UNVERIFIED, Manager PC retest deciding.

## CLAIM 2026-12-17 ~06:32 CET codec pure-tone false-positive fix
- Slice: fix queued red (scan-worker entry ~06:24): pure 440 Hz sine
  1 s stereo DETECTED as codec artifact (f0 58.6 Hz stride 820).
- Files claimed: flowdaw-codec.js (+docs/ copy if present),
  tests/test_codec.mjs, EVIDENCE.md. No active claim on codec files
  found in EVIDENCE tail at claim time. HARD: standalone, zero
  cross-project refs, no fake detection, no weakening existing pins
  without measured justification, oracle RED first, presence/
  efficacy/leak, music/email/Drive untouched.

### Result 2026-12-17 ~06:40 CET codec pure-tone false positive FIXED
- Cause measured: pure-tone flagged clusters were numerical-floor
  ripples -165..-273 dB below global spectral peak (440 Hz stereo
  11 clusters f0 187.5 stride 256 reproduced; 100 Hz, 6000, 12000,
  220, 880@32k also detected pre-fix); codec fixture clusters sit
  -26.9 dB rel peak. Local-MAD alone cannot reject a smooth floor.
- Fix: flagged bin must be >= -96 dB rel global spectral peak
  (16-bit LSB level, MIN_REL_PEAK_DB, stats.minRelPeakDb +
  spectralPeakMag). Relative => scale-invariant (codec fixture
  x0.01 still detected f0 5512.5 stride 8). Honest limit: artifacts
  >96 dB below persistent peak not reported.
- Oracle RED 38/46 (8 pure-tone/DC/leak FAILs) -> GREEN
  tests/test_codec.mjs 46/46 exit 0: 10 pure tones (55-12000 Hz,
  0.5-4 s, mono/stereo, 32/44.1/48 kHz) not detected, 440 Hz zero
  clusters, DC+tone and tone+1e-7 noise not detected, codec fixture
  + notch/comb/phase pins unchanged. Codec amp sweep: detected at
  amp 0.0005 (~-60 dB rel), amp 0.0001 masked by fixture noise
  floor (~-64 dB neighbours), not by the -96 floor.
- Neighbours: repair 32/32, scan_worker 20/20, lag_queue 41/41.
  docs/flowdaw-codec.js identical copy. Zero cross-project refs.
- Reds: in-band harmonic partial series (6000/12000/18000) still
  detected f0 6000 stride 8 — inherent ambiguity vs codec series,
  not claimed solved. Browser/audible UNVERIFIED, Manager PC
  retest deciding (scan a pure tone / sparse intro: no detection).

## Verify-master worker queue (2026-12-17 ~08:56 CET, lag-queue red)
- Before: measured gate ran sync on main thread (~0.7-1.4 s under load,
  yielding only before it); copy honestly labelled main-thread.
- Fix: worker job verifyMaster=FlowDAWVerifyMaster.verifyMaster;
  worker module list 18->19 (validation loads first). A function
  cannot cross postMessage, so verify-master resolves validation as:
  opts.validation when key present (explicit null = fail-closed,
  existing pin unchanged), else FlowDAWValidation global of its
  loading scope (worker self / page). Handler routes via runHeavy,
  identical sync fallback in applyFallbacks, "verify" added to
  APPLY_LOCK_IDS (no source/output swap mid-gate) + identity
  recheck after await; cancel/fault = FAIL named "master not
  verified", never fake PASS. Stale main-thread copy corrected.
- Oracle tests/test_verify_worker.mjs RED (job unregistered) ->
  15/15: registration/order/source, handler routing, direct call
  only in fallback map, lock, wire-shaped pack/unpack call identical
  JSON to direct call (WARN 7/8, LUFS -14.66 fixture), explicit-null
  and no-global fail-closed, input unmutated. Neighbours:
  verify_master ALL PASS, worker_queue 79/79 (stale module pin
  18->19), lag_queue 41/41, scan_worker 20/20, codec 46/46.
  Zero cross-project refs in touched files; docs copies identical.
- Reds: translation/osc previews still sync; browser worker
  no-freeze UNVERIFIED, Manager PC retest deciding (Run verify
  master on long file: page responsive, result labelled run #).

## CLAIM 2026-12-17 ~13:58 CET test-all controls audit (Manager 13:56)
- Files claimed: tests/test_all_controls_audit.mjs (new), EVIDENCE.md append.
  Fix slice only if oracle RED proves fault (then claim that module+docs copy).
- Scope: run all suites, live read-back, AUTO+Verify synthetic, enumerate
  every reachable control presence/efficacy/leak. No cross-project refs.
- Fix claim (oracle RED 6): index.html + docs/index.html (lock bridge +
  verify/process/download/validate whole-handler lock). Verifier note
  docs 34,418B NOT reproduced: root=docs=156,724B identical, AUTO/Verify
  present in both; real mismatch = local verify-worker slice ahead of live.

### Result 2026-12-17 ~14:10 CET test-all + simultaneous-lock fix
- Suites: 40 node tests/*.mjs parallel-4 timeout240: 39 exit 0
  (auto_optimal 20, verify_master ALL, verify_worker 15/15, codec 46,
  mixer 83, piano 107, sequencer 73, worker_queue 79, lag 41, ...);
  test_web TIMEOUT-INCOMPLETE exit124 at 240 s under parallel load,
  32 PASS 0 FAIL in log at kill — NOT claimed PASS. Python 10/10 exit 0.
- Controls: 173 static (74 button/86 input/13 select), 165 ids, 0 dup,
  0 dead $() lookups, 0 unreferenced (loop/data-attr wiring counted),
  31 script modules on disk. Root index = docs/index byte-identical;
  all 33 module docs copies identical. Verifier docs-34,418B claim not
  reproduced (156,724B both, AUTO/Verify present).
- AUTO->Verify synthetic 1 s stereo 48k: LUFS -17.96 -> -14.00,
  TP -6.38 dBTP, score 13.273 -> 0.004, tiers [0]-[7] in order,
  A/B gain +3.96 exact, cancel token rejects, Verify on AUTO output
  PASS 8/8 LUFS -14.00 TP -6.38. Oracle test_all_controls_audit.mjs
  RED 6 -> GREEN 32/32 exit 0.
- Fault fixed: verify/process/download/validate yielded before the
  apply lock engaged (only own button disabled; verify re-enabled
  itself unconditionally) — AUTO could interleave/swap output
  mid-handler. Fix: window.__flowdawWithApplyLock bridge; whole
  handlers wrapped in lock before first await; verify re-enable only
  in labelled no-lock fallback; download state resynced after lock.
  Neighbours after fix: verify_worker 15/15, lag 41/41,
  worker_queue 79/79, browser_defects 9/9. Inline script node --check OK.
- Live before push: index 156,724B (verify-worker commit 5418618,
  pushed 13:56 CET by parallel track) vs local 157,807B; all modules
  identical except flowdaw-width.js (active parallel slice 14:05 CET,
  NOT touched/pushed here). Push of this slice + live cmp below/after.
- Reds: test_web timeout-incomplete; AUTO 1 s audio ~10.7 s Node under
  load (worker keeps UI alive, perf red); house score != ears;
  audible/no-freeze = Manager PC retest (Ctrl+F5, AUTO then Verify,
  try clicking Verify during AUTO: must stay locked).
- Push attempt ~14:10-14:40 CET: approval card TIMED OUT
  (approval_expired), action NOT performed, not retried. Local slice
  ready: index/docs 157,807B sha256 c63ac2ea..., oracle 32/32.
  Live still 156,724B pre-fix. Needs Manager approval re-run.

## 2026-12-17 17:40-17:45 CET — Pro DAW functions + own design language (web-14, local, NOT pushed)
- Manager: "flowdaw has too simple daw functions and graphics" + correction: DAW-first own identity, no borrowed workstation layout/palette/naming; mix assist subordinate below arrangement.
- Added/wired: section markers (ruler flags + seek chips), metronome (bar-accent clicks scheduled in transport), tap tempo, clip inspector (gain dB + fade in/out, envelope applied in playback AND mixdown export), volume automation lane (click points, interp, playback+export), undo/redo (buttons + Ctrl+Z/Y, 50-state), localStorage autosave + restore/clear with honest no-clip-audio labelling, track colours (cycle, headers/clips/mixer), measured clip peak dBFS in header+strip, timeline zoom, snap-to-beat toggle, piano note velocity, black-key piano shading.
- Design: matte warm-charcoal studio desk, amber/teal palette, flat squared panels, serif wordmark + mono/uppercase section labels; arrangement first, dashed subordinate Mix assist section after DAW.
- Oracle tests/test_pro_daw.mjs RED 7/60 -> GREEN 85/85 (envelope/automation/tap/metronome/marker/peak math measured, DAW-first order + palette asserted).
- Neighbours: controls audit 32/32, auto-optimal 20/20, mixer 83/83, piano 107/107, sequencer 73/73, project 79/79, browser-defects 9/9. Inline scripts syntax OK.
- index.html = docs/index.html 181,853 B sha256 06cc7e5410d8b003ab643be227ec2cc7fdb4ab437e340c9faf9fbd45e409c087. Backup ../backup-pre-pro-daw-20261217.html (157,807 B c63ac2ea...). NOT pushed; batch push later one card. Manager PC/browser retest still the audible/visual gate.

## Preview worker queue (2026-12-17 19:24 CET, lag-queue red)
- Translation + oscillator previews moved off main thread: worker jobs
  translation/oscPreview, modules 19->21, pure FlowDAWOsc.renderPreview
  bit-identical to instance render, handlers async via runJob with
  identical labelled fallback, preview buttons in apply lock,
  translation stale-source guard discards + logs. Detail:
  FLOWDAW-LAG-QUEUE.md.
- Oracle tests/test_preview_worker.mjs RED -> 52/52; neighbours
  translation 32/32, osc 49/49, lag 41/41, controls 32/32,
  worker_queue 79/79, pro_daw 85/85. test_web harness repaired
  (timer globals, keydown chain, stale pins): re-run exit 0,
  134 PASS 0 FAIL.
- Verifier blocker fixed: cancel-during-handshake queue hang (RED
  TIMEOUT-HANG -> GREEN, job never posted, next job succeeds) +
  state-label/fallback-label/empty guards. Detail FLOWDAW-LAG-QUEUE.md.
- index/docs 184,258 B sha256 cc515e23; worker/docs 37,957 B ad9caf30;
  osc/docs 13,551 B b5f7353a. Zero cross-project refs in touched files.
- Reds: push/live read-back below; browser no-freeze UNVERIFIED,
  Manager PC retest deciding.

## Width measure worker + groove web-15 (2026-12-17 20:24 CET)
- Groove/humanize wiring (web-15, local since 19:14): flowdaw-groove.js
  20,084 B sha c7b4c8ca docs identical, oracle test_groove_wiring 46/46
  (identity defaults, measured max offset, project/autosave carry).
- Width measure moved to worker job widthMeasure (see
  FLOWDAW-LAG-QUEUE.md): oracle 20/20, verifier PASS + probe 8/8.
- index/docs 188,255 B sha d01f0fe2; worker/docs 38,020 B sha 88aa91ef.
  Zero cross-project refs in touched files.
- Reds: push/live read-back below; Manager PC retest deciding.

## Listen delta worker queue (2026-12-17 21:24 CET)
- Delta residual moved off main thread: worker job listenDelta=
  FlowDAWListen.deltaReport, modules 21->22, handler async via runJob
  + apply lock + stale-identity discard, identical labelled fallback.
  Before sync 54/138/695 ms @10/30/180 s stereo; length-mismatch
  crash (residual null -> playChans throw) fixed by common-length
  delta with labelled truncation. Detail FLOWDAW-LAG-QUEUE.md.
- Oracle tests/test_listen_worker.mjs RED -> 41/41 (incl verifier
  getter/proxy blocker RED->GREEN); neighbours listen 33/33,
  worker_queue 79/79, width 20/20, preview 52/52, lag 41/41,
  test_web 134/134 exit 0. index/docs 189,498 B sha 1cfa1ee5;
  worker/docs 38,125 B 56b94266; listen/docs 5,898 B 8ff2af51.
  Zero cross-project refs in touched files.
- Reds: push/live read-back below; Manager PC retest deciding.

## Project save/load/export off sync block (2026-12-18 01:09 CET)
- Before sync main-thread (Node, stereo 48 kHz 1 track): serialize
  691/3124/8547 ms @10/60/180 s, deserialize 196/730/3834 ms,
  exportMixdownWav 688/4249/15870 ms.
- Fix: chunked serialize/deserialize with projState progress
  (identical text/decode, EMBED_SIZE_LIMIT fallback intact, load
  mutates UI only after decode), export worker job exportMixdown
  (modules 22->23, identical labelled fallback, cancel=no file),
  envelope yields between tracks, projSave/projExport/projFile in
  apply lock + whole-handler lock (verifier FAIL interleave window
  -> RED lock pins -> wrapped -> oracle 32/32).
- Oracle tests/test_project_worker.mjs 32/32; neighbours
  worker_queue 79/79, lag 41/41, listen 41/41, preview 52/52,
  width 20/20, controls 32/32, project 79/79. Zero cross-project
  refs in touched files.
- Reds: JSON stringify/strict-parse single passes remain; browser
  no-freeze UNVERIFIED, Manager PC retest deciding.

## DAG planner hostile-input hardening (2026-12-18 07:52 CET)
- Before: flowdaw-dag.js plain-object maps — id "__proto__" lost/
  polluted lookups, "toString"/"constructor" false-duplicate, unknown
  input "toString" passed the known-node check then crashed on
  children push; throwing getters/proxies threw to the caller;
  nested [[NaN]] / [{x:Infinity}] params passed; symbol/bigint/
  function params passed; 100k param keys / inputs / param-array
  looped unbounded with unbounded errors; latencySamples 1e308
  chain overflowed critical path to Infinity; oversize version/type
  accepted.
- Fix: null-prototype maps (proto-named ids plan, own startSamples),
  capture-once node/input reads, fail-closed try/catch, params
  bounded (128 keys/object, 1024 array, 1024 total entries, depth 4)
  and JSON-like finite at any nesting, latencySamples cap 2^31-1
  (512-node max chain critical = 1099511627264 exact, finite),
  version <=32 / type <=64 / allowedTypes <=256, errors capped 100
  + truncation note, caps return early. VERSION 1.1.0.
- Oracle tests/test_dag.mjs RED 12 fails -> 38/38 PASS exit 0;
  differential vs pre-fix module 2000 seeded valid graphs 0 diffs
  (normal path bit-identical); neighbours lag 41/41, controls 32/32.
  flowdaw-dag.js + docs copy 9570 B sha256 c22bb93d identical.
  Zero cross-project refs in touched files.
- Reds: planner only, renders no audio (labelled in UI); browser/
  Manager PC retest deciding for DAW feel.
- Verifier FAIL blocker on 1.1.0 (fix-no-code, measured): proxy
  array `length` re-read per loop iteration — growing-length proxy
  on nodes/inputs/allowedTypes never terminated (timeout exit 124),
  spoofed length (NaN/-1/"x") failed open (empty plan ok, edge
  dropped, NaN param hidden); Map/Set/Date/ArrayBuffer param values
  accepted unchecked. Fix 1.1.1: every array length captured once +
  integer/cap validated, param values must be plain objects
  (null-proto ok). Oracle RED 4 -> 43/43 PASS exit 0, differential
  vs pre-fix 2000 graphs 0 diffs, neighbours lag 41/41 controls
  32/32. flowdaw-dag.js + docs copy 10570 B sha256 fefa2fb5.
- Re-verifier FAIL on 1.1.1: (B) top-level params only isPlainObject
  — Map/Set/Date/class params accepted, latency/NaN invisible.
  Fixed 1.1.2 isPlainParamsObject at top level too, oracle 44/44.
  (A) honest red, not fixable in JS: live Proxy ownKeys trap
  returning length-spoofed array-like makes engine enumeration
  (Object.keys/for-in/JSON.stringify, all measured) loop unbounded
  before user code can cap it. Input contract labelled JSON-origin
  plain data in module header; throwing accessors fail closed,
  array-length spoofs bounded. Planner caller graph is hardcoded;
  any future JSON import yields plain objects by construction.

## Studio hostile-input hardening (2026-12-18 08:24 CET)
- Before: clean() accepted strings/array-likes, re-read x.length per
  iteration (growing-length proxy unbounded), no size cap, and
  Symbol/BigInt elements threw TypeError via isFinite coercion;
  string/null/bool elements silently coerced; throwing opts getters
  threw to caller.
- Fix: input must be real Array/TypedArray (DataView rejected),
  length captured once, integer 1..MAX_SAMPLES=33554432, non-number
  elements -> 0 without coercion, throwing input getters fail
  closed (null), throwing/hostile opts fall back to defaults.
  VERSION 1.1.0. Callers pass Float64Array, unchanged.
- Oracle tests/test_studio.mjs RED (Symbol throw) -> 37/37 PASS
  exit 0; differential vs pre-fix 900 seeded cases 0 diffs;
  neighbours lag 41/41, controls 32/32. Independent verifier PASS
  all claims + 50/50 own hostile probes (revoked proxies, coercion
  traps, detached buffer, cap boundary). flowdaw-studio.js + docs
  copy 5678 B sha256 79f61dc3 identical. Zero cross-project refs.
- Reds: MAX-exact sparse input ~5.9 s (bounded, correct); browser/
  Manager PC retest deciding for DAW feel.

## Album hostile-input hardening (2026-12-18 09:24 CET)
- Before: throwing opts/track/name getters threw to caller; fields
  re-read after validation (changing lufs getter: validated -20,
  planned -100, gain +29); extreme finite LUFS/TP/target (1e308)
  produced gain 1e308, lufsAfter 0, spread Infinity; negative/huge
  durationSec summed to -999/Infinity; name newline spoofed report
  lines, unbounded name length; reportText threw on hostile shapes.
- Fix v1.1.0: every field captured exactly once in try/catch
  (tracks fail closed null, opts to defaults), LUFS/TP domain
  [-120,20] dB else null, target/ceiling clamped [-60,6], duration
  [0,86400]s else null, names control-stripped + capped 120 chars,
  reportText validates and returns "" on invalid input.
  VERSION/MAX_TRACKS exported. UI caller values unchanged.
- Oracle tests/test_album.mjs RED 16 FAIL -> 25/25, then verifier
  FAIL blocker: reportText re-read rows.length per iteration
  (growing-length proxy unbounded, 199998 lines measured) +
  U+2028/U+2029/U+0085/bidi names + forged header accepted.
  Fixed (length captured once, separators stripped, header
  consistency checked) -> 28/28 PASS exit 0;
  differential vs pre-fix 1215 normal cases 0 diffs (montage +
  reportText byte-identical); neighbours p1-density-learn-album
  31/31, lag 41/41, controls 32/32. flowdaw-album.js + docs copy
  5847 B sha256 766da835 identical. Zero cross-project refs.
- Reds: Manager PC retest deciding for DAW feel.

## Density hostile-input hardening (2026-12-18 10:24 CET)
- Before: string/number channels threw TypeError ((channels||[]).map);
  voicing "constructor"/"__proto__"/"toString" inherited a curve object
  (VOICINGS[name] truthy) -> applied:true with NaN samples/stats;
  Symbol/BigInt elements threw via isFinite coercion; string/array-like
  channels silently accepted; throwing opts getters threw to caller;
  channel/sample counts unbounded, lengths re-read per iteration.
- Fix v1.1.0: channels must be real Array/TypedArray (DataView/string/
  array-like rejected), count <=MAX_CHANNELS=8, per-channel length
  captured once 1..MAX_SAMPLES=33554432, total <=67108864, non-number
  elements -> 0 without coercion, throwing element getters fail closed
  (applied:false, channels:[]); opts amount/voicing captured once,
  throwing getters -> defaults; voicing own-property check, unknown
  voicing returns exact dry applied:false; api/VOICINGS frozen,
  VERSION/MAX_* exported. UI/worker caller values unchanged.
- Oracle tests/test_density.mjs RED (string channels throw) -> 47/47,
  then verifier FAIL blocker: revoked-proxy channels argument threw
  (Array.isArray outside try) -> guard moved inside try -> 55/55
  PASS exit 0; differential vs pre-fix 300 seeded normal cases 0 diffs
  (samples+stats bit-identical); neighbours p1-density-learn-album
  31/31, lag 41/41, controls 32/32. flowdaw-density.js + docs copy
  6306 B sha256 c804dd9d identical. Zero cross-project refs.
- Honest note: tube voicing RMS gain on 440 Hz/0.5 fixture at amount
  70 measured -0.251 dB (console +0.752, tape +0.312) — stats report
  the measured value, no gain claim for tube on that fixture.
- Reds: Manager PC retest deciding for DAW feel.

## Width hostile-input hardening (2026-12-18 15:12 CET)
- Before: string/array-like input accepted as silent/zero audio,
  throwing element/opts getters threw to caller, growing-length
  proxy re-read unbounded (200k reads measured), sr any positive
  (1e308 accepted), measure accepted string/array-like channels,
  wetOnly any truthy, api unfrozen, no VERSION/cap.
- Fix v1.1.0: real Array/numeric TypedArray only (DataView/BigInt
  views rejected by element typeof, not spoofable toStringTag),
  length captured once 1..MAX_SAMPLES=33554432, elements captured
  once (non-number/non-finite -> 0, throwing getter -> width Error),
  opts captured once (throwing -> defaults), wetOnly strictly true,
  sr domain 8000..192000, measure captures both channels once,
  finite-huge clamped +-1e30 (Float32 overflow Inf/NaN fix),
  api frozen, VERSION/MAX_SAMPLES exported. Callers unchanged.
- Oracle tests/test_width.mjs RED 6 FAIL + uncaught throw -> 68/68,
  verifier FAIL 2 blockers (finite-huge Inf/NaN, spoofed-tag BigInt
  accepted) -> fixed -> 70/70 PASS exit 0; re-verifier PASS probe
  63/63. Differential vs pre-fix 900 seeded normal cases 0 diffs.
  Neighbours width_worker 20/20, test_web exit 0.
  flowdaw-width.js + docs copy 9284 B sha256 8d73f828 identical.
  Zero cross-project refs in touched files.
- Reds: density slice (10:24) still unpushed ahead of this one;
  Manager PC retest deciding for DAW feel.
- Push 2026-12-18: two push-files attempts (width+docs+oracle)
  interrupted by service restart during approval; head verified
  unchanged 8d864ab after each, no pending approval. NOT pushed,
  retry next run. Workflow push not attempted this run (same
  approval path interrupted); still owed once per run.

## Learn hostile-input hardening (2026-12-18 21:33 CET)
- Before: Symbol/BigInt elements and BigInt-view channels threw
  TypeError via isFinite coercion; digit-string/array-like channels
  and string/bool elements silently coerced; revoked proxies and
  throwing getters (elements, weight, bandDb, opts, band) threw to
  caller; mismatched channel lengths gave NaN bandDb/vocalRatioDb;
  huge finite blend weights (1e308+1e308) gave NaN means, NaN/string/
  extreme bandDb accepted (Inf blend), fields re-read after
  validation (changing weight/bandDb/gainDb); buildChain short/
  string bandDb gave NaN/coerced gains, extreme crest at amount 0
  gave NaN dynamics (Inf*0), hostile correlation/meters passed
  through; applyEq string/array-like channels/bands threw, band
  count unbounded; channel count unbounded; api unfrozen and
  BAND_CENTERS mutable (caller mutation leaked into later profiles),
  no VERSION/caps.
- Fix v2.1.0: channels must be real Array/numeric TypedArray
  (DataView/string/array-like/BigInt views rejected by element
  type, not spoofable toStringTag), count <=MAX_CHANNELS=8,
  per-channel length captured once <=MAX_SAMPLES=33554432, total
  <=67108864, profile channels equal length >=512, non-number
  elements -> 0 without coercion, throwing getters/revoked proxies
  fail closed (profile/blend/chain null, applyEq []); every
  ref/profile/opts/band field captured exactly once, own properties
  only (prototype pollution cannot supply fields), bandDb strict
  8 finite dB in [-200,200], scalars sanitized to domain-or-null,
  blend weights rescaled only outside [1e-150,1e150] max-weight
  range (exact arithmetic inside it), eq bands <=MAX_EQ_BANDS=64;
  api + BAND_CENTERS frozen, VERSION/MAX_* exported. UI caller
  values (Float64Array channels, plain profiles/opts/bands)
  unchanged; null/undefined eqBands still renders dry.
- Oracle tests/test_learn.mjs RED 70 FAIL / 63 PASS -> 135/135
  PASS exit 0; differential vs pre-fix backup 1204 seeded normal
  cases (300 profile + 300 blend + 300 chain + 300 applyEq + 4
  edge) 0 diffs (deep-strict-equal); neighbours
  p1-density-learn-album 31/31, lag 41/41, controls 32/32.
  Independent verifier (fix-no-code) PASS all claims, 661/661 own
  hostile probes, own differential 1201/1201 identical; its one
  non-blocker (negative-length bands proxy rendered dry) fixed
  fail-closed + oracle case added, re-verified 135/135 + diff
  1204/0. flowdaw-learn.js + docs copy 14742 B sha256 b584b5f3
  identical.
  Zero cross-project refs in touched files. Not pushed (parent
  handles push backlog).
- Reds: empty BigInt view carries no samples and is rejected by
  length rules where it matters (profile <512 null; applyEq renders
  an empty channel) — element-type check cannot see it, labelled;
  Manager PC retest deciding for DAW feel.

## Layers hostile-input hardening (2026-12-18 22:49 CET)
- Before: string/array-like/BigInt-view input accepted as silent/zero
  audio; revoked proxies and throwing element/opts getters threw to
  caller; frame "2048" coerced (stats.frame a string, frames wrong),
  frame Symbol/BigInt and timeMedian Symbol/freqMedian BigInt threw,
  frame 2048.5 and hop 512.5 gave NaN layers/maskSumErr, power read
  3x via changing getter, power 1e308 and finite-huge samples
  (1e200/1e308) gave NaN layers, prototype/polluted opts supplied
  frame, median window and input length/spectrogram size unbounded
  (timeMedian 1e9 threw Invalid array length after unbounded work),
  api unfrozen, no VERSION/caps.
- Fix v1.1.0: samples must be real Array/numeric TypedArray
  (DataView/string/array-like/BigInt views rejected by element type,
  not spoofable toStringTag), length captured once
  256..MAX_SAMPLES=33554432, spectrogram cells <=MAX_CELLS=33554432
  and median work cells*(tMed+fMed) <=MAX_WORK=1073741824 checked
  before any element read, elements captured once (non-number/
  non-finite -> 0 without coercion, finite-huge clamped +-1e30,
  throwing getter/revoked proxy -> null); opts fields captured
  exactly once, own properties only (throwing getter -> default,
  prototype pollution cannot supply fields), frame/hop strict
  integers (falsy -> default preserved, other invalid -> null),
  median windows invalid -> 17 and clamped <=MAX_MEDIAN=65, power
  invalid -> 2 and clamped <=8; api frozen, VERSION/MAX_* exported.
  UI/worker caller (Float32Array channel + plain {}) unchanged.
- Oracle tests/test_layers.mjs RED 23 FAIL / 18 PASS -> 41/41 PASS
  exit 0; differential vs pre-fix backup 300 seeded normal cases
  (incl. 8 default-edge) 0 diffs (deep-strict-equal); extra
  adversarial probes 21/21; neighbours lag 41/41, controls 32/32,
  grab_eq_layers 32/32, test_web exit 0 (TOTAL FAILs=0).
  flowdaw-layers.js + docs copy 9158 B sha256 9500e2f2 identical.
  Zero cross-project refs in touched files. Not pushed (parent
  handles push + workflow + live read-back).
- Reds: silence maskSumErr=1 pre-existing (silent bins have all-zero
  masks; layers exact zero, stat unchanged to keep normal path
  bit-identical); cap-edge spectrogram memory still heavy (worker
  render); Manager PC retest deciding for DAW feel.

## Grab EQ hostile hardening v1.1.0 (2026-12-18)
- Defects reproduced on original (8315 B, sha256 9c7f4ad6): opts/band/
  patch/spectrum-point throwing getters and revoked proxies threw;
  inherited opts/band/patch/deserialize fields accepted; sampleRate
  1e308 -> responseDb -Infinity, 1e-300 -> band freq 4.9e-301;
  duplicate/hostile ids kept (string/object/1e308, deserialize dup
  id 1 then addBand id 1 again); addBand/setBand/grab returned live
  references (mutating return set gainDb 999 in state); SNAP_NAMES
  mutable (push "E" made storeSnapshot("E") succeed), api unfrozen;
  process accepted string/array-like/BigInt view and unbounded
  length (array-like length 1e9 allocation hang, killed);
  applyBands accepted string channels, 10000 channels, threw on
  hostile band; deserialize non-atomic (throwing snapshots getter
  returned false after bands already replaced), invalid snapshot
  entries silently dropped, 1e6-band list accepted; spectrum length
  re-read (2 reads via proxy); xToFreq(0.5,20,1e308)=4.47e154.
- Fix v1.1.0: fields captured exactly once, own properties only
  (throwing getter/revoked proxy -> null/false/default 48000);
  sampleRate clamped 8000..192000; ids unique positive safe ints
  <=2147483647 (duplicate/hostile reassigned, nextId advanced/wraps);
  addBand/setBand/grab return copies; process real Array/numeric
  TypedArray only (string/array-like/DataView/BigInt rejected,
  non-number elements -> 0, no coercion), lengths captured once and
  capped MAX_SAMPLES=33554432, MAX_SPECTRUM=262144,
  MAX_CHANNELS=64, MAX_TOTAL=67108864; deserialize atomic (any
  invalid band/snapshot -> false, prior serialize() byte-identical),
  band lists >4096 rejected pre-read (25..4096 keep historical
  24-truncation); axis range clamped; api + SNAP_NAMES frozen,
  VERSION/MAX_* exported. applyBands hostile shape -> null
  (empty channel list still []).
- Oracle tests/test_grab_eq.mjs RED 15 PASS / 38 FAIL -> GREEN
  54/54 PASS exit 0 (incl. +6 dB at fc response and sine peak,
  grab peak->cut, snapshot deep-copy, frozen constants);
  differential vs pre-fix backup 300 seeded normal cases
  (addBand/grab/process/responseDb/snapshot/serialize/deserialize/
  applyBands/axis, sr 22050..96000) 0 diffs; extra adversarial
  probes 14/14 (proto snapshot names, MAX_ID wrap, revoked
  spectrum/process/channels). Neighbours: test_grab_eq_layers.mjs
  32/32, test_lag_queue.mjs 41/41, test_all_controls_audit.mjs
  32/32, test_apply_worker_migration.mjs 71/71, all exit 0.
  Zero cross-project refs in touched files (grep).
  Not pushed (parent handles push + workflow + live read-back).
- Verifier-minors amend (2026-12-18, independent verifier PASS with
  4 minors, all fixed oracle-first): (1) failed deserialize now
  atomic incl nextId (band id 100 + invalid snapshot -> false, next
  addBand id 2 not 101; saved/restored on every failure path);
  (2) non-plain-object snapshots rejected (snapshots: [] and Date
  -> false unchanged; null-proto plain object still accepted);
  (3) empty BigInt64/BigUint64 views rejected by process and
  applyBands (instanceof + toString-tag, not just element 0);
  (4) axis result bounded within clamped range
  (xToFreq(1,1e6,1e6) and xToFreq(1,1e6,20000) = 1e7, was 1e9;
  degenerate hi capped at 1e7, result clamped to [lo,hi]).
  Oracle RED 55 PASS / 6 FAIL -> GREEN 61/61 PASS exit 0;
  differential vs pre-fix backup still 300 seeded normal cases
  0 diffs. Neighbours test_grab_eq_layers.mjs 32/32 and
  test_lag_queue.mjs 41/41, both exit 0.
  flowdaw-grab-eq.js + docs copy 15760 B sha256 edc8adbf identical
  (cmp); tests/test_grab_eq.mjs 14261 B sha256 1fd28987.
  Not pushed.
- Reds: caps are honest fail-closed limits (process >33.5M samples,
  spectrum >262144 points, >64 channels return null, not truncated);
  sampleRate outside 8000..192000 clamped, not honoured; Manager
  PC retest deciding for DAW feel.
- Lookahead hostile hardening (2026-12-19): flowdaw-lookahead.js +
  docs copy 5302 B sha256 3358f38c identical (cmp); tests/
  test_lookahead.mjs 10514 B sha256 fd8a9a30. Oracle RED 18 PASS /
  9 FAIL then hang (growing-length proxy, timeout 124, remaining
  checks unreached) -> GREEN 40/40 PASS exit 0 (17 old checks kept).
  Defects fixed fail-closed, never throws: opts/event throwing
  getters and revoked proxies (was throw + partial unsorted state,
  id reserved on payload-throw); id/sample/payload captured once
  (changing getter swapped delivered id); events length captured
  once (growing length hung), batch >1000000 rejected unscanned;
  array/function opts and function/array events, array-like/string
  batches rejected; string/Symbol/BigInt and fractional
  sampleRate/lookaheadSamples/maxEvents rejected (was silent
  default/floor/accept); sample/now capped at MAX_SAFE_INTEGER
  (1e308 accepted before, exactness/lead now finite); id cap 256.
  Pinned/documented: __proto__/constructor ids, id reuse after
  delivery/reset, payload by-reference, reset keeps cumulative
  scheduled/late + generation++, fractional tick now, fractional
  sample rounding. VERSION 1.1.0 + MAX_BATCH/MAX_ID_LENGTH/
  MAX_SAMPLE exported, api frozen. Differential vs pre-fix backup:
  300 seeded normal cases (add/tick/reset/stats, sr 8000..192000)
  0 diffs. Neighbours: test_lag_queue.mjs 41/41,
  test_all_controls_audit.mjs 32/32, exit 0. Zero cross-project
  refs in touched files (grep). Reds: scheduling math only, not
  wired into transport; tick gap > lookahead still labelled late;
  Manager PC retest deciding. Not pushed.
