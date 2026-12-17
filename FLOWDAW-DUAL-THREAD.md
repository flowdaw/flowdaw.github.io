# FlowDAW Dual-Thread Hybrid Architecture — research, corrections, implementation

Manager material 2026-12-17 01:11 CET, distilled delta-only. Evidence law:
no claim without measured anchor (see EVIDENCE.md).

## Architecture adopted (web realisation)

- Real-time path (Web Audio / offline render): DC conditioning → sub-mono
  LR4 120 Hz → dynamic resonance suppression → air shelf → saturation/glue
  → FINISH macro gain → oversampled-peak ceiling trim → translation audition.
- Background path: FFT analysis, health score, LUFS/true-peak integration
  (flowdaw-validation.js), parameter feedback as plain values (no shared
  mutable state; browser has no lock-free SPSC contract claim here).
- ONNX/neural repair: advisory hook only, offline, licence-gated dataset;
  never in the audio callback, never auto-applied without only-improving gate.

## Corrections to supplied material (in writing, before code)

1. Supplied C++ does not compile: `const double mudGainDb = -6.0f,
   deMudAmount * 6.0f);` is a syntax error. Not copied.
2. DC blocker: one biquad highpass is 12 dB/oct, not 24. Implemented as
   4th-order Butterworth (two sections, Q 0.5412/1.3066); measured >20 dB
   attenuation at 5 Hz, unity at 1 kHz (tests/test_finish.mjs).
3. Correlation accumulator omitted mean removal and accumulated unused
   sumL/sumR; DC offset would fake correlation. Implemented Pearson with
   mean removal; oracle proves antiphase + DC offset reads < -0.99.
4. Phase delay lines were prepared but never used in process(). Delay is
   implemented as a measured cross-correlation estimator instead of dead
   state; oracle recovers a known 48-sample delay on seeded noise.
5. "Dynamic resonance suppressor" was static EQ. Implemented genuinely
   dynamic: band-energy detector drives cut depth per 10 ms block; oracle
   proves loud 320 Hz cut < -2 dB while quiet 320 Hz cut ≈ 0.
6. FINISH LUFS mapping (50 → -14, 100 → -9) is a TARGET, not a guarantee;
   achieved loudness depends on input. Module labels
   `targetIsGuarantee: false`; gain only applied from a measured input LUFS.
7. Health Score is a house metric (weighted penalties), labelled as such;
   missing metric => UNKNOWN, fail-closed, listen required.
8. JUCE is dual-licensed AGPLv3 / commercial EULA (revenue tiers); copying
   JUCE-based code into a closed product is a licence trap. No JUCE code
   used; RBJ cookbook equations reimplemented clean-room.
9. BS.1770 current revision is -5 (2023): K-weighting, 400 ms blocks 75%
   overlap, absolute gate -70 LUFS, relative gate -10 LU, true peak 4x
   oversampling (Annex 2). Supplied "-4" references updated.
10. Ceiling here is a 4x interpolation peak-estimate trim, NOT a lookahead
    true-peak limiter; labelled in code. Prompt Studio: zero-artist-copy
    prompts only, queued, not implemented in this slice.

## Implemented this slice (oracle-gated)

- `flowdaw-finish.js` — FINISH macro matrix (Clean/Warm/Loud/Airy,
  preserve blend), DC block, LR4 sub-mono, correlation, delay estimate,
  dynamic resonance, saturation/glue, ceiling trim. 32/32 tests.
- `flowdaw-health.js` — health score from measured metrics. 11/11 tests.
- `flowdaw-translation.js` — AirPods-class/laptop/car/club/mono/phone
  audition chains, own RBJ coefficients, response measurement. 15/15 tests.

## Integration contract (UI wiring owed, index claimed by validation track)

Load the three scripts after flowdaw-validation.js; expose globals
FlowDAWFinish / FlowDAWHealth / FlowDAWTranslation. FINISH slider 0-100 +
vibe buttons + preserve slider call applyFinish with measured input LUFS
from FlowDAWValidation.integratedLufs; health panel renders healthScore()
of validation metrics; translation buttons call process() for audition.
No control ships until it audibly works; Manager PC retest decides.

## Sources

- JUCE licensing (AGPLv3/commercial dual licence): https://github.com/juce-framework/JUCE
- ITU-R BS.1770-5 summary (K-weighting, gating, 4x true peak): https://redbison.dev/audio-volume-normalizer
- RBJ Audio EQ Cookbook equations (reimplemented, not copied code).
