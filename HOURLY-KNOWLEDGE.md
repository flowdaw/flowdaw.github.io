# FlowDAW hourly knowledge distillation (2026-12-16)

Source: Manager's other-AI hourly record (Flowdaw_Current.md,
Flowdaw_Info_Project.json hour 2254, HOURLY zip with FlowDAW.py v8,
bridge.py v11, plugin_lab.py v6, flow_verify_hourly.py, evidence/).
Separation law: FlowDAW is standalone, never combined with any other
project. The hourly 9-parameter set is renamed PARAMS_9_V1 here
(already the repo name); no other-project names in pushed files.
Already integrated before this doc: flowdaw_plugin_lab.py, knee=0
hard-knee fix, oracle 18/18, commit b5a6a35 live. Not redone.

## Verified facts (reproduced here, not just claimed)

- Verifier path fix: shipped verifier hardcoded a container-specific
  absolute path (imports, file-text gates, evidence output), so it
  crashed outside that container after 18 PASS. With only paths
  fixed, the claimed result reproduces EXACTLY: 74 PASS / 3 WARN /
  0 FAIL, 77 gates, stdout SHA-256
  e28b4fa6773078b6d0fece2c86738969d0ce94061086c23ba20343e3e57968b4,
  identical to the other AI's recorded hash. Repo copy
  tools/flow_verify_hourly.py (canonical dir via argv[1] or
  $FLOWDAW_CANONICAL_DIR, evidence via $FLOWDAW_EVIDENCE_PATH,
  P03/P04 renamed param9, g++ availability measured not hardcoded)
  reruns 74/3/0 twice, byte-identical stdout both runs; only diffs
  vs original stdout are the two renamed gates and measured
  g++_available=True on this VM.
- WARN gates: A05 CCIF ADAA IMD -54.87 dB (expected saturator),
  A08 ADAA 0.5-sample delay err 0.0317 (informational), X01 C++
  Windows UNVERIFIED. Python sim verified; C merge BLOCKED.
- Hashes of the four hourly files match Flowdaw_Info_Project.json.
- Plugin lab self-tests 19/19 PASS.
- comp_static_db knee=0 at threshold: ZeroDivisionError in BOTH
  hourly files (soft-knee divides by 2*knee, no knee==0 branch).
  Neighbours pass (-19 -> -19, -17 -> -17.75, 0 -> -13.5 at
  thresh -18 ratio 4). Verifier missed it: C07 uses knee 6.
  Fixed in repo flowdaw_plugin_lab.py (hard-knee branch), oracle
  covers at/below/above. Hourly FlowDAW.py/bridge.py NOT adopted
  over repo files; engine diff audit still owed before merge.
- DSP core (hourly v8): classic DSP, AI OFF, deterministic same
  block-size. RBJ, DC blocker, comp HPF+RMS, ADAA stable logcosh,
  fold, TPT one-pole, triangle BLAMP, ladder, halfband 127-tap,
  pan/MS/LR4/comb, loudness (RMS level-only, NOT K-weighted),
  true-peak FFT, SRC FFT offline, render_chain(sr=),
  StatefulRenderChain block-invariant (chunk 512/1024/997 vs whole
  diff 0.0 at 44.1k/48k, reset diff 0.0).
- Measured anchors: TPT HP at fc gain 0.7071067812 phase
  0.7853981634 (fc 300 and 3000). F_tanh extremes clamp-8,
  logcosh overflow-free to 1e30. Triangle BLAMP 440 Hz fund
  0.8103454198 vs ideal 0.8105694691. Halfband roundtrip RMSE
  ~1e-14. Compressor sidechain HPF reduces GR at low freqs as
  expected, +/- symmetry diff 0.0. GRU zero-init output 0.0.
- Plugin lab v6: FDN V1 frozen delays [1557,1617,1491,1422],
  fb 0.72, Householder (2/n)J-I, RT60 only via Schroeder EDC
  -5..-35 dB fit (fb 0.7 -> 0.6224 s, fb 0.9 -> 2.0812 s).
  SVF notch added; at fc LP/HP/BP gain = Q, notch 0, DC correct.
  PolyBLAMP triangle true (v5 silently fell through to saw).
  Post-gain hard limiter +/-1.0 holds at all-ones params.
  PARAMS_9_V1 canonical keys: osc_wave, osc_freq, filter_cutoff,
  filter_resonance, gain, drive_fold, attack, release,
  chorus_phaser_mix, all [0,1], dict required; validator rejects
  range/NaN/missing/extra/non-dict with named errors; legacy key
  set reported as missing+extra, never silently accepted.
- Bridge v11: allowlist primary, denylist defence, strict JSON,
  atomic utf-8 write, sanitize never throws. parse_session_json
  alone is looser (version >=0); callers must use
  parse_and_validate (version ==2 exactly). Tempo [20,300],
  bool/string/NaN rejected with named codes; denylist hits on
  eval(/open(/exec(/subprocess incl. unicode-escaped keys, benign
  "evaluation" passes. sanitize_float handles Decimal/Fraction/
  bytes/bool/None, FTZ below 1e-30, clamp +/-8. sanitize_block_deep
  cycle-safe, depth >500 collapses subtree to [0.0]. Atomic write:
  unicode/empty/overwrite exact, missing dir False no file, no
  .tmp leftover. Timeout returns fallback, does not kill thread.
  Track allowlist: name/gain[0,8]/pan[-1,1]/mute/solo/type/
  volume[0,1]/clips/plugins/enabled, strict types, unknown key
  rejected.
- Verifier key measurements: THD+N clean/bypass -113.22 dB,
  active -49.69 dB; CCIF linear -245.22 dB; SRC passband err
  -0.000 dB stopband -240.91 dB (FFT offline); ADAA RMS err
  1.6e-05 vs naive 0.000474; FDN ortho err 0.0 det -1.0.

## Known limits (honest reds)

- No DAW UI in hourly material: no timeline/tracks/mixer/piano/
  sequencer/transport. Engine + plugin lab only.
- C/C++ Windows, WASAPI/ASIO, MMCSS, minidump, RT alloc-0,
  loopback latency, full AES17 in C: UNVERIFIED (Linux only,
  workflow permission still blocks Windows CI).
- SRC is FFT offline, not RT; true-peak is FFT resample, not
  polyphase FIR. logcosh scalar-only; adaa_tanh/fold_adaa
  array-only. ADAA single-sample value is step-average by
  definition, not pointwise tanh.
- Square oscillator is sign(saw): PolyBLEP correction discarded,
  no alias benefit by design. Sine wave falls back to saw.
  PolyBLEP/BLAMP accuracy degrades at high f/sr: 4 kHz/48 kHz
  (f/sr 0.083) H3/H1 errors saw -19.6%, square +9.8%,
  triangle -15.9%; 220 Hz within 0.5%.
- FDN damping single one-pole per line, not RT60-fitted, no damp
  param. Phaser fixed 4 stages. Limiter hard clip, no lookahead.
  Raw SVF peaks at high Q. List params silently fall back to
  defaults (footgun). Stereo into FDN/chorus/param9 render is
  silently zeroed, mono required, not an error.
- Bridge: plugins/clips inner objects not schema-checked
  (list-only). Denylist false-positive on benign "open(" names is
  intentional. Depth-collapse exact boundary counting-dependent.
  File I/O non-RT only.
- Process: canonicals reverted to stubs between hours in the
  other AI's run; re-verify from hashes every time. Verifier
  docstring versions stale (v7/v6/v4 vs v8/v11/v6). Evidence was
  ZIP+JSON, no app save. Merge BLOCKED until C Windows proof
  and knee=0 gate added to verifier (repo lab already fixed).

## Decisions with recommended defaults

1. Square PolyBLEP: implement true two-discontinuity PolyBLEP
   square (correction at phase 0 and 0.5) as versioned change
   with new verifier gate (H3/H1 within 0.5% at 220 Hz, alias
   measured at 4 kHz). Default until then: keep sign(saw),
   labelled no-alias-benefit, never claim otherwise.
2. High f/sr oscillator: oversample oscillator 4x above
   f/sr > 0.02 (about 960 Hz at 48 kHz) with halfband decimation,
   gate H3/H1 error < 2% at 4 kHz. Default until then: document
   PolyBLEP/BLAMP as accurate below f/sr 0.02, degraded above,
   measured numbers above, no silent quality claim.
3. Bridge plugin/clip schema: versioned object schema (schema v3:
   plugin {id, version, params PARAMS_9_V1-checked}, clip
   {start, length, source}) with strict validation; v2 sessions
   still load, list-only check only for v2. Default: reject
   unknown inner keys in v3, never silently drop.
4. Stereo handling: explicit error, not silent zeroing. Mono-only
   processors raise/return named STEREO_NOT_SUPPORTED; stereo
   path added only as versioned feature with per-channel state
   and oracle. Default: fail loud, preserve input untouched.
5. SRC: polyphase Kaiser FIR, stopband >= 100 dB, ripple
   <= 0.01 dB, declared latency, swept-sine verified; FFT SRC
   stays offline-only labelled. True-peak: 4x polyphase FIR
   estimator, ceiling -1 dBTP default, labelled estimator.
6. Verifier: path-portable copy is now tools/flow_verify_hourly.py
   (done, 74/3/0 reproduced). Next: add knee=0 at/below/above
   gate (78 gates), fix stale docstring versions, hash-pin
   canonicals at run start and FAIL on mismatch instead of
   trusting filenames. Default: any FAIL blocks merge, WARNs
   named, never hidden.
7. Canonical promotion: single-writer, hash-verified, hourly
   engine merge only after diff audit vs repo FlowDAW.py/bridge.py
   with oracle per adopted function. Default: repo files win
   where hourly regresses (knee=0 precedent).
