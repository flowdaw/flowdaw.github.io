# FlowDAW Signal Priority Research — reliability check

Date: 2026-12-17 CET. Manager material: master signal priority flow,
oscillator physics, nonlinear/filter secrets. Method: primary sources +
own executable measurements (48 kHz, Hann FFT, non-harmonic alias power
relative to harmonic power, inharmonic f0 so aliases do not fold onto
harmonics). No evidence anchor, no claim.

## Verdict table

| Claim | Verdict | Evidence |
|---|---|---|
| DC before tanh: offset makes symmetric shaper asymmetric, even harmonics | TRUE | Measured: drive 2, 1 kHz sine, DC 0 → H2/H1 −212.8 dB; DC 0.01 → −42.8 dB, mean 0.00713; DC 0.1 → −22.8 dB |
| Allpass dispersion before saturation evens peaks | PLAUSIBLE, signal-dependent | Crest reduction 2–4 dB is not a law (prior correction stands); measure per signal, only-improving gate |
| Harmonic/stochastic split before distortion avoids IMD fizz | TRUE mechanism | Nonlinearity on sum creates f1±f2 intermodulation; saturate harmonic path, linear stochastic path. Standard SMS/DDSP structure (Engel et al.) |
| PolyBLEP formula + subtract from naive saw | TRUE, sign correct | Välimäki & Huovilainen 2007; formula matches published form exactly |
| PolyBLEP suppresses aliasing >60 dB | FALSE as stated | Measured alias power: 443 Hz naive −19.5 → PolyBLEP −35.7 dB (16.2 dB better); 997 Hz −15.9 → −32.4 (16.5); 4007 Hz −9.1 → −22.8 (13.7). Absolute alias level is −23…−36 dB, not −60. Literature: 4th-order PolyBLEP perceptually alias-free to ~4 kHz, DPW to ~2 kHz (Lehtonen et al. 2012) |
| DPW p=(2t−1)², y=(p[n]−p[n−1])/(4·dt·(1−dt)) | TRUE, scaling variant exact-peak | Välimäki 2005 original c=fs/(4f)=1/(4dt) gives peak 0.917–0.991 (droops at high f0); supplied /(4dt(1−dt)) gives peak exactly 1.000 at 443/997/4007 Hz. Alias: −29.7/−26.3/−17.9 dB, worse than PolyBLEP, better than naive. Note: DPW is a saw method; "ultra-clean triangles" needs BLAMP/integration, not DPW as written |
| DDSP phase accumulate φk += 2πk·f0/fs, never reset per frame | TRUE | Engel et al. ICLR 2020 Eq.2: φk(n)=2π·Σ k·f0(m)/fs |
| DDSP Nyquist guard mute k·f0 ≥ 0.48fs, 100 Hz cosine fade | SOUND engineering, not in paper | Paper masks c_k=0 for k·f0>fs/2 (hard mask, renormalise). 0.48fs + fade is our smoother variant; label house rule, measure click/alias on pitch bend |
| ADAA2 formula with F2 | TRUE | Parker/Zavalishin/Le Bivic DAFx-16; Bilbao et al. IEEE SPL 2017 higher-order form. Formula matches CCRMA reference |
| ADAA2 exact 1-sample group delay | TRUE (measured) | Identity-function probe: RMS error vs lag-1 sine 0.00424, vs lag-0 0.09231, vs lag-0.5 0.04633. ADAA1 is half-sample (mean of segment) |
| ADAA2 near-8x-oversampled purity at 1x | UNVERIFIED / overstated | No primary source states 8x equivalence. Bilbao: 2nd/3rd order "considerable improvement", suitable at reduced oversampling; CCRMA: ADAA2 + modest 2x oversampling helps immensely — implying ADAA2 alone is not 8x. Own ADAA1 tanh measure: 5003 Hz alias −28.2→−33.5 dB, 10007 Hz −15.2→−24.9 dB. Claim stopped until A/B vs 8x measured |
| ZDF TPT SVF g=tan(πfc/fs), k=1/Q, a1=1/(1+g(g+k)), a2=g·a1, a3=g·a2 | TRUE | Simper Cytomic 2013; Zavalishin Art of VA Filter Design. Coefficients exact |
| ZDF unconditional stability sweeping 20 Hz–20 kHz audio rate | TRUE with bounds | Trapezoidal A-stable for g>0, k≥0; measured sweep 20→20 kHz Q=10 finite, peak 9.12. Bound: fc<0.49fs (tan→∞ at Nyquist), coefficient smoothing still needed vs zipper/clicks; stability ≠ click-free |
| Parallel dry/wet delay must match to sample | TRUE | Comb notch f=(2m+1)·fs/(2D); ADAA1 half-sample, ADAA2 1 sample, oversampling FIR group delay declared + compensated |
| True peak 4x polyphase oversampling | TRUE, with under-read | BS.1770-5 Annex 2: 4x at 48 kHz (2x at 96 kHz sufficient); worst-case under-read 0.688 dB at Nyquist, 0.554 dB to 0.45fs. 4x is conformance floor, not exact; ceiling margin covers it |
| TPDF sum of two uniforms ±1 LSB, final stage only | TRUE | Lipshitz/Wannamaker/Vanderkooy JAES 1992 Thm 8: first+second moments input-independent, total error var Δ²/4. Measured dither var 0.1666≈1/6, mean ~0. Only on bit-depth reduction, once, last, seeded |

## Corrections to supplied material

1. PolyBLEP ">60 dB suppression" — false. ~14–17 dB alias-power
   improvement measured; absolute alias −23…−36 dB. Use PolyBLEP +
   2x oversampling or higher-order PTR when −60 dB class needed.
2. ADAA2 "near-8x purity" — unverified marketing equivalence. Use
   ADAA2 (+2x oversampling where CPU allows), report measured alias.
3. DPW for triangles — wrong tool as written; triangle needs
   PolyBLAMP (integrated BLEP) or integrate antialiased square.
4. DDSP 0.48fs/100 Hz fade — house variant, not Engel; label it.
5. ZDF "unconditional" — bounded fc<0.49fs, smoothing still required.
6. True-peak 4x — estimator with ≤0.69 dB worst under-read, not exact.

## Usable list (adopted)

- Stage order: DC/subsonic → repair/split → phase/mono → EQ cuts →
  ADAA saturation (harmonic path) → dynamics → width/reverb →
  glue/true-peak/dither last. Already hierarchy law, reaffirmed.
- PolyBLEP saw/square (subtract, formula as supplied), DPW saw with
  /(4dt(1−dt)) exact-peak scaling, PolyBLAMP triangle.
- DDSP additive bank: cumulative phase, Nyquist mask + fade guard.
- ADAA1 half-sample / ADAA2 1-sample delay declared, dry compensated.
- ZDF TPT SVF coefficients as supplied, fc clamp 0.49fs, smoothed.
- TPDF once/last/seeded on bit reduction only; TP ceiling with margin.

## Primary sources

- Välimäki & Huovilainen, Antialiasing Oscillators in Subtractive
  Synthesis, IEEE Signal Processing Magazine, March 2007.
- Välimäki, Discrete-time synthesis of the sawtooth waveform with
  reduced aliasing, IEEE Signal Processing Letters 12(3), 2005.
- Lehtonen, Pekonen & Välimäki, Audibility of aliasing distortion in
  sawtooth signals, JASA 132(4), 2012 (DPW alias-free ~2 kHz,
  4th-order PolyBLEP ~4 kHz perceptually).
- Parker, Zavalishin & Le Bivic, Reducing the Aliasing of Nonlinear
  Waveshaping Using Continuous-Time Convolution, DAFx-16, 2016.
- Bilbao, Esqueda, Parker & Välimäki, Antiderivative Antialiasing for
  Memoryless Nonlinearities, IEEE Signal Processing Letters, 2017,
  doi:10.1109/LSP.2017.2675541.
- Simper, Solving the continuous SVF equations using trapezoidal
  integration, Cytomic, 2013; Zavalishin, The Art of VA Filter Design.
- Engel, Hantrakul, Gu & Roberts, DDSP, ICLR 2020, arXiv:2001.04643.
- Lipshitz, Wannamaker & Vanderkooy, Quantization and Dither: A
  Theoretical Survey, JAES 40(5), 1992.
- ITU-R BS.1770-5 (2023), Annex 2 true-peak.
- Reference implementations checked: CCRMA ADAA notebook
  https://ccrma.stanford.edu/~jatin/Notebooks/adaa.html

Licence: equations/facts only, clean-room implementation, no code copied.
