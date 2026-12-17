# FlowDAW oscillators + nonlinear primitives — verification record

Source: Manager material 2026-12-17 01:17 CET (signal priority flow,
oscillator physics, ADAA2/ZDF/parallel-alignment/TP/TPDF). Every
claim measured before code (numpy probes + `tests/test_osc.mjs`
oracle, Hann FFT, incommensurate f0 — integer f0 folds alias onto
harmonics and fakes a −117 dB floor; that trap is recorded).
Implemented: `flowdaw-osc.js` (+ `docs/` copy), oracle 49/49.

## Claim-by-claim verdicts (measured, sr 48 kHz)

| Claim | Verdict | Evidence |
|---|---|---|
| DC before tanh: +0.01 DC makes symmetric waveshaper asymmetric, even harmonics | TRUE | tanh(2x), 1 kHz: H2 −213 dB clean → −42.4 dB with +0.01 DC; output mean 0.009. DC blocker stage 1 mandatory. |
| All-pass dispersion before saturation evens peaks | UNPROVEN as stated | 4× 1st-order allpass on harmonic stack: crest 15.13 → 15.13–15.26 dB (a=0.3/0.6/0.9). Signal-dependent; can raise crest. House option, not law. |
| Harmonic/stochastic split: nonlinearity on complex signal → IMD f1±f2 | TRUE mechanism | 1 kHz+1.3 kHz through tanh(2x): 2f1−f2=700 Hz product −17.4 dB rel fundamental. Saturate harmonic path, linear stochastic path stands. |
| PolyBLEP formula + subtract from naive saw | TRUE, sign critical | Wrong sign measured worse than naive (−30.7 vs −34.8 dB floor at 440 Hz). Anchors: polyblep(0)=−1, (dt/2)=−0.25, (1−dt/2)=+0.25. |
| PolyBLEP suppresses aliasing ">60 dB" | **FALSE** | Alias floor improvement 7.8–15.1 dB (f0 440.7–11003 Hz); absolute floor −43.1 dB @440.7, −36.2 @997, −19.6 @6133. Alias power improvement ~12–16 dB. Still the right cheap correction; number corrected in writing. |
| Square = sign(polyBLEP saw) (existing fx_lab spec) | **FALSE** | Alias floor = naive square (−13.0 dB @6133). Correct square corrects both edges: −26.4 dB. JS module does both edges; Python fx_lab square remains a known red. |
| DPW formula y=(p[n]−p[n−1])/(4dt(1−dt)), p=(2t−1)² | TRUE for SAW, not triangle | Peak measured 1.000, saw polarity; alias floor −31.9 @997 (naive −27.7, PolyBLEP −36.2). Triangle needs integration (leaky, drifts) or PolyBLAMP — module uses BLAMP, floor −48.8 @440.7. |
| DDSP phase accumulate per sample, never reset; Nyquist guard 0.48·sr, 100 Hz cosine fade | TRUE, implemented | Guard gain 1 below 22940, 0.345 @23000, 0 at 23040 (sr 48 k). Partial above guard muted <−60 dB; f0 step 220→440 max sample delta 0.158 (no reset click). Muted partials keep accumulating phase for continuous re-entry. |
| ADAA2 formula, exact 1-sample delay | TRUE | F2 antiderivative derived (Li2 form + Taylor), derivative err 4.2e-7 vs log(cosh). Alias floor @6133 drive 4: naive −17.9, ADAA1 −25.7, ADAA2 −37.8 dB. Lag-1 correlation 0.986 highest → delay exactly 1 sample (ADAA1: 0.5). "Near-8× purity" not claimed — measured numbers only. Fallback thresholds at small denominators; bounded \|y\|≤1; constant settles tanh exactly. |
| ZDF TPT SVF coefficients g=tan(πfc/sr), k=1/Q, a1=1/(1+g(g+k)) | TRUE | DC gain low=1.000000, high=0; −3.01 dB at fc Q=0.707; audio-rate sweep 20 Hz–20 kHz stable Q=0.707/10/30 (peak 0.65/2.34/3.53, finite). "Unconditional" bounded by clamps fc∈[10,0.49sr], Q∈[0.5,30]. Band output peak gain = Q at fc, declared. |
| Parallel dry/wet delay misalignment → comb | TRUE | 1-sample misalignment: −12.0 dB @20 kHz measured (theory −11.74), first notch sr/(2D)=24 kHz. DelayLine provided; ADAA2 wet path requires dry delayed 1 sample. |
| True peak 4× oversampled detector | ALREADY IN validation module | `flowdaw-validation.js` 4× windowed-sinc estimate, labelled estimate not certified meter. Not duplicated here. |
| TPDF ±1 LSB, final stage only | TRUE | Seeded: mean 0.0005, variance 0.1667 = LSB²/6, range within ±1 LSB. Apply once, last, on bit reduction only. |

## Signal priority order (adopted, matches existing hierarchy)

DC removal → repair/phase → corrective EQ → saturation (harmonic
path; ADAA/oversampled, delay declared + compensated) → dynamics →
width/space → glue/true-peak/dither last. Order is policy justified
by the measurements above (DC→even harmonics, IMD, comb), not
physics law; deviations need measurement.

## Honest reds

- Module committed + live-served ≠ wired into index UI (index claimed
  by concurrent tracks; integration contract: load `flowdaw-osc.js`,
  `FlowDAWOsc.Osc/AdditiveBank/AdaaTanh/TptSvf`).
- Python `flowdaw_fx_lab.py` square still sign(saw); fix queued.
- All-pass dispersion benefit unproven; not implemented as default.
- Manager PC retest deciding for audible quality.
