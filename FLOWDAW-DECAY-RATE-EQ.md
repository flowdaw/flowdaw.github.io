# Decay Rate EQ — Tri-Engine Space (implemented web-8, 2026-12-17)

Feature fact, clean-room: reverb decay time varies by frequency band;
user edits RT60 multiplier per band instead of one global decay.
No third-party name/code/presets in shipped UI/code.

## Implementation (method corrected in writing)
- Bands: 6 centres 125 / 250 / 500 / 1k / 2k / 4k Hz, multipliers
  0.25×–4×, default 1× all (identity). UI: numeric inputs per band in
  section 7 + Reset flat (curve-drag editor still queued, not claimed).
- Method deviation from first contract draft: per-line FDN damping
  cannot isolate 6 bands from 8 lines, and a subtractive crossover
  was measured to phase-smear bands (shaping 500 Hz changed 125 Hz
  Goertzel energy 2×). Implemented instead: STFT per-bin decay
  envelope on the late tail (Hann 4096/hop 1024, log-freq interpolated
  multipliers with ±1/3-octave plateau, relative gain capped
  [0.0001, 256]). Early/sub engines keep own controls.
- Flat/absent multipliers skip shaping: bit-identical pin (oracle).
- Acceptance oracle PASSED 2026-12-17 (`tests/test_vocal_decay.mjs`
  24/24): impulse, 500 Hz band (Q5 BP ×2, Schroeder −5..−35 dB)
  flat RT60 1.20 s → ×2 ratio 1.99, ×0.5 ratio 0.58 (both ±20%);
  hostile clamped [0.25,4] finite; silence exact; deterministic.
- Honest limits: offline shaping of the rendered tail, not in-loop
  FDN physics; sustained (non-decaying) input can swell toward the
  +48 dB relative-gain cap — use on tails; extreme lengthening
  saturates at cap late in tail. Audibility: Manager PC retest.
