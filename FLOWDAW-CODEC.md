# FlowDAW neural-codec artifact detector + mitigation

Source: Manager material 2026-12-17 01:13 CET (upsampling-convolution
harmonic peaks, phase determinism, temporal-median MAD detector).
Implemented clean-room from the equations; no external code copied.
Module: `flowdaw-codec.js` (browser global `FlowDAWCodec`, Node require).
Oracle: `tests/test_codec.mjs` — 32/32 PASS, exit 0 (2026-12-17 ~01:20 CET).
Mutation check: `MIN_EXCESS_DB 3→0` turns musical-only zero-cluster check
RED (31/32), proving the oracle catches the noise-floor false positive.

## Detector — three stages, all required

1. Temporal-median magnitude spectrum: Hann STFT N=2048, H=512 (75%
   overlap, COLA). Median across frames exposes persistent structure,
   suppresses transient musical events.
2. Band-restricted 5–18 kHz local-background flagging on log magnitude:
   `logM(k) > median_local + alpha·MAD_local`, ±25-bin window, guard
   ±2 bins, alpha=5, MAD unscaled (no 1.4826), epsilon-guarded,
   silence floor RMS 1e-4 skips detection. Added measured guard:
   minimum excess 3 dB over local median (noise-floor fluctuation
   measured 1.05 dB; codec tones >100 dB excess in oracle).
3. Harmonic-spacing acceptance: ≥3 clusters fitting `k·f0`, spacing
   consistent with a stride product (`sr/f0` within 2% of integer).
   Isolated flagged bin rejected, never reported.

Physics: transposed convolution = zero-insertion + convolution;
zero-insertion periodises the spectrum, DC-bias replicas at integer
multiples of latent rate `f_in` up to Nyquist. Stacked decoders:
recursive stride product, not one harmonic series. Terminology
correction recorded: replicas at multiples of `f_in`, where
`f_in = sr/stride` per layer.

Measured oracle anchors (44.1 kHz, 4 s): codec tones
5512.5/11025/16537.5 Hz at amplitude 0.02 over vibrato partials
440/554/659 Hz + noise → detected, f0=5512.5 Hz exact, stride
product 8, 3 harmonics. Musical-only → 0 clusters in band.
Isolated persistent 8 kHz tone → rejected. Silence/short/NaN-Inf safe.

## Mitigation

- Default: harmonic notch filterbank, independent RBJ peaking cuts per
  flagged harmonic, depth bounded ≤24 dB, Q=30. Measured: 18.0 dB
  attenuation at each codec tone (depth 18), 440 Hz partial preserved
  0.00 dB. Only flagged frequencies touched; stats recorded.
- Comb `y[n]=x[n]−g·x[n−D]`, D=sr/f0: only clean single series,
  near-integer D enforced (else RangeError → use filterbank).
  Normalised `1/(1+g)` by default because raw form boosts passband
  midpoints up to +6.02 dB (measured 2.0000 in source material);
  `{normalize:false}` reproduces textbook form with warning in stats.
  Measured notch >72 dB at 5512.5 Hz, D=8.

## Phase coherence + mitigation

- `phaseCoherence`: R = |mean e^{j·residual}|. Measured: pure 1 kHz
  tone R=1.0000, white noise R=0.1674. Tonal partials of real
  instruments are also coherent — R is evidence about noise-like
  components only, never a standalone synthetic verdict.
- Correction: FIXED allpass does NOT break coherence (LTI constant
  phase offset; measured R stays 1.0000, `breaksCoherence:false` in
  stats). Group delay a=0.5: 0.0076 ms DC, 0.0680 ms Nyquist.
- Time-varying allpass: seeded coefficient sequence, identical all
  channels (stereo preserved, identical-in → identical-out measured),
  frame-ramped, group-delay ceiling fail-closed. Measured limit:
  shallow modulation R=0.9997 at 1 kHz; deep (a0=0, depth=0.8)
  R=0.9844 at 1 kHz, 0.8058 at 8 kHz.
- Seeded phase dither: unit explicit radians/frame, same offsets all
  channels, single path. 1.0 rad/frame → R=0.872 measured.
  0.031 rad/frame (≈0.5% of cycle) is subtle by design; the 0.5%
  figure without unit is not used anywhere.

## Integration contract (UI wiring owed)

Index was claimed by the validation-harness track at build time, so
this slice ships module + contract, NOT wired UI — claim stopped
there. Wiring slice: script tag `flowdaw-codec.js`, "Codec artifact
scan" button on loaded audio → `detectCodecArtifacts(chans, sr)`,
show f0/stride/harmonics or honest "none detected", "Apply notch
filterbank" enabled only when detected, stats into error log,
SafeBoot-wrapped like validation. Module copied under `docs/` so
Pages serves it from either source.

## Honest reds

- Alpha=5 and 3 dB excess floor calibrated on synthetic oracle only;
  labelled real/synthetic corpus calibration still owed.
- Detector mono-mixes channels; per-channel scan not yet offered.
- Notch/comb group delay frequency-dependent, not linear-phase.
- Phase mitigation audibility (flanging/transient smear) unmeasured
  by ear; group-delay ceiling is the guard, Manager retest decides.
