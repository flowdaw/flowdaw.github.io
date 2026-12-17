# FlowDAW Width — micro-detune widener + shimmer octave layer

P2 queue slice (FLOWDAW-PRIORITY-QUEUE.md), clean-room, product-native
names. Module `flowdaw-width.js` (4,957 B, sha256 `0a27717e…8f6f`),
docs copy byte-identical. Oracle `tests/test_width.mjs`.

## What it is
- `microDetune(input, sr, {amount, cents})` → stereo pair, left shifted
  down / right up by `cents` (clamped 0–50, default 9). Grain pitch
  shift: one coherent grain (2,048 samples), local playback rate =
  2^(±cents/1200), 256-sample smoothstep crossfade at each grain reset,
  linear-interpolated reads. Declared latency 2,048 samples, offline
  render, not an AudioWorklet.
- `shimmer(input, sr, {amount, wetOnly})` → octave-up layer (ratio 2,
  8,192-sample grain) plus one bounded feedback delay tap (0.17 s,
  fb 0.35), peak-normalised only if > 0.99. Declared latency 8,192.
- `measure(left, right)` → correlation, mono-sum RMS, side RMS,
  stereo RMS. Silence correlation = 0 (labelled, not NaN).

## Measured evidence (2026-12-17, oracle 21/21 PASS exit 0)
- RED first: module missing exit 1; then a tightened absolute-energy
  check failed (shimmer Goertzel 880 = 0.0016 at peak 0.400 with a
  permanent two-grain Hann pair — phase cancellation) and drove the
  single-coherent-grain redesign. Correction recorded, not hidden.
- 440 Hz sine, cents 12, amount 1: correlation 0.6919, mono-sum /
  stereo RMS 0.920 (no mono collapse), side RMS 0.1351, peak 0.500.
- Metamorphic: cents 3 correlation 0.9788 → cents 12 correlation
  0.6919 (more detune decorrelates more).
- Shimmer wet-only on 440 Hz: Goertzel 880 = 0.1719 vs 440 = 0.0002
  (1094×), peak 0.400.
- Silence exact zero; amount 0 dry bit-exact; input not mutated;
  repeat render bit-identical; NaN/±Inf sanitised to finite output;
  bad sample rate / empty input throw (fail-closed).
- Neighbours: repair 32/32, grab-eq+layers 32/32. Zero other-project
  references (`grep -ci` = 0 module/docs/tests).
- Reproduce: `node tests/test_width.mjs`

## Honest reds / limits
- Wired into index section 11 in web-8 (2026-12-17): Amount/Cents/
  Shimmer controls, SafeBoot-wrapped, measured correlation/mono/side
  shown from measure(), render lands in processed output. Mono mid
  input labelled in UI. Committed ≠ wired ≠ live — live only after
  push + read-back cmp (EVIDENCE.md).
- Grain resets can smear transients; not a phase vocoder. Shimmer
  feedback is one delay tap, not a reverb. Independent verifier
  (fix-no-code) PASS all numeric claims; its caveats fixed/documented:
  stale header comment corrected, shimmer declared latency 8,192 is a
  conservative maximum (impulse onset measured 4,096), inputs shorter
  than the grain render silent at amount 1, shimmer accumulates DC
  (no DC blocker, bounded peak 0.7678 on unit DC), detune has no
  limiter (loud input peak passes through, none claimed).
  No perceived-width claim
  beyond measured correlation/mono/side numbers. Audibility: Manager
  PC retest is deciding proof.
- UI wiring done as contracted (section 11, web-8).

## measure() extreme-scale fix (2026-12-17 ~14:00 CET)
- Defect measured: measure() raw squares overflowed — finite 1e200
  channels returned correlation NaN, RMS Infinity; 1e100 correlation
  collapsed to 0; 1e-200 underflowed to correlation/RMS 0. Fake meter.
- Fix: prescale by maxAbs only outside [1e-70, 1e70]; RMS rescaled,
  correlation scale-invariant. Normal audio path bit-identical
  (verified vs pre-fix backup). Oracle RED 12 FAIL -> GREEN
  tests/test_width.mjs 37/37 (1e100/1e200/1e308/1e-200/1e-300,
  antiphase 1e200 corr=-1 mono=0).
- Independent verifier FAIL (fix-no-code): mixed magnitudes — global
  prescale underflowed smaller channel, corr 1.0000000000000016 at
  ratio 1e155, corr 0 at >=1e170. Fixed: per-channel correlation
  recompute when channel-max ratio >1e70, correlation clamped [-1,1].
  Oracle RED 6 FAIL -> GREEN 52/52; normal audio 500-case bit-identical
  vs pre-fix backup. Stress audit neighbour 48/48.
