# FlowDAW Part 3 — Psychoacoustic / Hierarchical / Pink / Hybrid

Manager-supplied Part 3 + industrial browser-studio description, integrated
2026-12-16. Standalone FlowDAW, separation law. Status tags:
DONE (verified in repo) / QUEUED / BLOCKED / CORRECTED (supplied claim fixed).

## Corrections in writing (before code)

1. **Bark formula**: Traunmüller `z=26.81f/(1960+f)-0.53` is the contract
   formula (already in FlowDAW.py, anchor 1000 Hz = 8.5274 Bark). Zwicker
   `13atan(0.00076f)+3.5atan((f/7500)^2)` is an approximation (8.5105 at
   1 kHz), kept only for comparison. CORRECTED.
2. **Schroeder spread direction**: supplied slope wording reversed the
   formula. Measured from `spread(dz)`: fall 3 Bark **above** masker =
   21.40 dB, 3 Bark **below** = 50.68 dB. Upward spread of masking means
   threshold extends upward with the *shallower* fall. Oracle asserts this.
3. **ISO 226 table**: licence check required before embedding Table 1
   values; use published approximation coefficients with citation or
   measured own table. QUEUED, not embedded.
4. **Pink compliance score** `100exp(-0.5(worst/3)^2)`: house metric,
   not a standard. Labelled as such everywhere. 0 dB=100, 3 dB=60.65.
5. **Fixed-point Q1.31 not required for determinism**: seeded float64
   with fixed order is bit-reproducible on same build; Q1.31 optional
   for embedded targets. CORRECTED.
6. **DeepMind/Udio/Gemini internal claims**: UNVERIFIED, no citation.
   Lexicographic invariants adopted on merit, not borrowed authority.
7. **RPCA 64-frame real-time**: unrealistic (SVD per call); offline
   repair only, labelled. CORRECTED.
8. **Latent Kalman**: an estimator/predictor, not intelligence.
   Divergence flag is a re-measure trigger, nothing more.
9. **Pink skeleton is a corridor, not a law**: genre/target dependent;
   compliance reported, never forced. Assist off by default.
10. **Temporal masking windows** (~5 ms pre, 100–200 ms post) are
    level/frequency dependent ranges, not constants.

## F. Spectral masking & repair
- F1 Bark bands (24, per-band RMS/peak/correlation): Bark function DONE
  (`flowdaw_part3.bark_traunmuller`, oracle); band analyser QUEUED.
- F2 Masking threshold (Schroeder spread): DONE
  (`spreading_db`, `masking_threshold_db`, oracle 17/17 with F/I slice).
  Audible/masked energy per Bark QUEUED.
- F3 STFT Wiener repair, gain floor ≥ −24 dB, no hard zero: QUEUED
  (offline first). RPCA offline only (correction 7).
- F4 Click detection 2nd-difference + LPC-8 AR interpolation: QUEUED.
- F5 ISO 226 equal-loudness: BLOCKED on licence check (correction 3).
- F6 Audibility-delta logging, inaudible-processing flag: QUEUED,
  depends F2 analyser. JSON `masking_map` schema adopted as spec.

## G. Module presence / efficacy / leak
Adopted as constitutional method (already house law). Runtime
ModuleReport + metamorphic tests per class (compressor slope ≤1,
EQ ±0.3 dB, limiter ceiling, reverb RT60, saturator THD/alias,
ducker ≥1 dB 6/8 bursts), leak < −90 dBFS: QUEUED as engine slice;
test-oracle versions already used per-module in repo suites. DONE
(partial, per-module oracles), runtime aggregation QUEUED.

## H. Hierarchical invariants
Tier 0 physical / 1 psychoacoustic / 2 tonal / 3 spatial /
4 aesthetic, lexicographic, tier-4 moves blocked on tier 0–3 failure
with measured/bound/sample logging: QUEUED engine slice. Note tonal
tier needs key detection confidence; until then tier 2 reports
UNKNOWN, never fake pass. JSON `invariants` schema adopted.

## I. Pink reference & compliance
- I1 Kellet generator: DONE (`pink_kellet`, seeded deterministic,
  FFT octave oracle: total band power spread 1.94 dB over
  250 Hz–8 kHz vs white control +15.2 dB rise). Note: total band
  power (sum), not mean PSD — pink is equal energy per octave.
- I2 Per-third-octave deviation vs pink: QUEUED (octave version DONE).
- I3 Compliance score + smiley detector: score DONE (house metric,
  correction 4); smiley detector QUEUED.
- I4 Pink assist, off by default, bounded nudges: QUEUED.

## J. Hybrid mastering
- J1 Dynamic (dyn EQ, adaptive limiter lookahead, M/S mono guard):
  QUEUED, limiter lookahead latency must be declared exact.
- J2 Latent Kalman shadow (6 states, 2σ divergence): QUEUED,
  estimator only (correction 8).
- J3 Deterministic seeded: DONE pattern repo-wide (seeded renders,
  byte-identical repeats); Q1.31 not required (correction 5).
- J4 Rules+inference+measurement decision log: QUEUED.
- J5 Closed-loop controller with rollback: QUEUED, depends H.
- J6 `latent_state` JSON: spec adopted.

## K. Self-audit
Checklist adopted; current truth: F1/F2/I1/I3-score DONE with oracle
`tests/test_part3.py` 17/17; G partial; H/J QUEUED; no stubs claimed
as implemented. This file is the audit record, updated per slice.

## L. CLI flags (spec, QUEUED wiring)
`--pink-ref`, `--pink-ref-level`, `--pink-assist`, `--masking-repair`,
`--module-audit-period`, `--deterministic`, `--latent-model`,
`--invariant-strict`. Fail-closed parsing, unknown flag = error.

## Industrial browser studio description
Signal priority P1–P6, anti-IMD/anti-comb/anti-pump safeguards,
1-click smart mix/master, spectral repair/de-mask, latent morphing,
DDSP fitting, Pareto optimisation, counterfactual sweeps, HITL
slicing, dataset split + KL/leakage audit, JSON/WAV bundle export:
mapped as QUEUED slices after DAW core (transport→save/load).
Dataset pipeline licence gate: own/licensed material only, no scraped
copyrighted music, per-file licence manifest. AudioWorklet claims
UNVERIFIED until measured in browser with worst-block timing.
