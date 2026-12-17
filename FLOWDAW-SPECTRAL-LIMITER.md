# FlowDAW Spectral Limiter — 32 Bark bands

Manager order 2026-12-17 01:26 CET. Module `flowdaw-spectral-limiter.js`
(browser global `FlowDAWSpectralLimiter`, Node `module.exports`), oracle
`tests/test_spectral_limiter.mjs`.

## Design
- STFT 2048 Hann periodic, hop 512 (75% overlap, COLA). Declared
  real-time latency 2048 samples; offline output sample-aligned.
- 32 bands equal width on Bark scale (Traunmueller), 20 Hz–20 kHz,
  centres 59 Hz … 16.7 kHz.
- Per-band peak detector (max bin, sine-calibrated): only bands over
  effective threshold get GR. Kick band does not duck vocal band.
- Masking: Schroeder spreading function; effective threshold =
  max(threshold, masked threshold from neighbours). Quiet masked band
  is not limited.
- GR lookahead attack (3 frames, offline; covered by declared latency
  in real time), release smoothing, gain interpolated across Bark.
- Modes: Transparent (spectral, max GR 8 dB, residual peak stage) and
  Loud (max GR 12 dB + tanh soft clipper + makeup recovery).
- GR readout per band: `grMeanDb[32]`, `grMaxDb[32]`, centres Hz.
- Ceiling stage is sample-peak, NOT true-peak — labelled. Pair with
  validation true-peak estimate before export.
- `broadbandBaseline()` included for honest A/B (lookahead peak limiter,
  same ceiling/makeup policy).

## Acceptance measured (oracle, kick+vocal+hat, 4 s stereo 48 kHz)
- Loud (thr −9, ceiling −1): **−9.11 LUFS**
- Transparent (thr −10): −10.54 LUFS
- Broadband baseline: −12.47 LUFS
- **Loud = +3.36 dB over broadband** (target +2 dB: met on this programme)
- Pumping (vocal envelope CV): spectral 0.0358 vs broadband 0.0639
- THD probe 440 Hz: loud −139.2 dB vs broadband −148.8 dB
  (both far below audibility; loud 9.6 dB worse, recorded honestly)
- Isolation: kick band GRmax 6.1 dB, vocal band (460 Hz) GRmax 0.00 dB
- Masking: quiet 376 Hz band GR 0.00 with masking vs 2.33 dB without;
  loud 294 Hz band still limited 8.0 dB
- Oracle 25/25 PASS exit 0. Deterministic bit-identical, hostile
  fail-closed, silence no fake GR, below-threshold identity 5.6e-17.

## Honest reds
- Synthetic programme only; real-music calibration owed.
- Sample-peak ceiling, inter-sample peaks can exceed.
- UI not wired: index.html claimed by integration track at build time.
  Wiring contract: script tag + card with mode toggle, threshold,
  ceiling, drive, 32-bar GR meter from grMaxDb/grMeanDb, SafeBoot wrap,
  run on processed buffer before export, validation gate after.
- Manager PC retest decides audible quality.
