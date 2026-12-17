# FlowDAW Codec Artifact Research — verified sources

Date: 2026-12-17 CET. Method: primary sources only, numbers recomputed,
corrections in writing before code. No evidence anchor, no claim.

## 1. Upsampling tonal artifacts — Pons et al.

Pons, Pascual, Cengarle, Serra, "Upsampling artifacts in neural audio
synthesis", ICASSP 2021, arXiv:2010.14356.
https://arxiv.org/abs/2010.14356?context=cs

Verified: main sources are (i) tonal/filtering artifacts from problematic
upsampling operators and (ii) spectral replicas emerging while upsampling.
Transposed and subpixel convolutions prone to tonal artifacts; nearest
neighbour interpolation alternative with filtering artifacts instead.
Transposed-conv causes: weight initialisation repeating across time,
overlap (length vs stride: no/partial/full), loss function. MelGAN
strides 8,8,2,2 in their implementation.

Use: detector rationale + architecture guidance (interpolation upsamplers
in our own synthesis paths). Licence: paper text/code check per asset
before reuse; equations/facts clean-room.

## 2. Fourier explanation — Afchar et al.

Afchar, Meseguer-Brocal, Akesbi, Hennequin (Deezer), "A Fourier
Explanation of AI-music Artifacts", ISMIR 2025, arXiv:2506.19108,
CC BY 4.0 per proceedings version.
https://arxiv.org/html/2506.19108v1

Verified mechanism: strided deconvolution = zero-insertion upsampling
(k-1 zeros between values) + stride-1 convolution. Zero-insertion
periodises spectrum; bias/DC peak cloned at integer multiples of latent
rate f_in, up to output Nyquist. Architecture-dependent, not training
data or weights; confirmed across seeds/datasets and commercial
generators in paper. Detection >99% in several scenarios (paper claim,
their datasets; not our measured number).

### Numbers recomputed 2026-12-17

- Single stride k: peaks = floor(k/2)+1 counting DC and Nyquist.
  Stride 8: 5 peaks. At fs 44,100 Hz, f_in = 5,512.5 Hz, peaks at
  0, 5,512.5, 11,025, 16,537.5, 22,050 Hz. VERIFIED arithmetic.
- Stacked strides: Pmax = product of strides, peaks = floor(Pmax/2)+1.
  EnCodec strides {8,5,4,2}: product 320, peaks 161. VERIFIED, matches
  paper formula and count exactly. Spacing fs/320; most peaks weak,
  count is possible positions, not audible tones.
- Correction: "fundamental = integer fraction of frame rate" imprecise.
  Precise: replicas at n*f_in per layer; stacked fingerprint is
  recursive stride product, not one harmonic series.

## 3. EnCodec strides — Defossez et al.

Defossez, Copet, Synnaeve, Adi, "High Fidelity Neural Audio
Compression", arXiv:2210.13438. Encoder strides (2,4,5,8), decoder
transposed convolutions (8,5,4,2), product 320, 75 frames/s at 24 kHz.
Config corroborated: upsampling_ratios (8,5,4,2).
https://huggingface.co/docs/transformers/v4.57.0/en/model_doc/encodec.md

Licence: code/weights separate licences, check before any reuse;
architecture facts/equations only here. No weights used.

## 4. Decoder artifacts speech — Liu & Liu

Liu, Liu, "Tracing Decoder Artifacts for Compact Synthetic Speech
Screening", arXiv:2609.32050 (preprint, not peer-reviewed at check).
https://arxiv.org/html/2609.32050

Verified from abstract/text: learned upsampling + iSTFT synthesis leave
predictable spectral traces; artifact strength varies by generator, so
decoder-guided measurements combined with complementary descriptors;
EER 0.021%, 151 KiB screen (their claim/datasets). Decoder artifacts
alone incomplete evidence — frequencies/prominence depend on
architecture, sample rate, learned filters, post-processing.
Use: three-stage detector design, never single-cue verdict.
Status: preprint, treat performance numbers UNVERIFIED for our use.

## 5. Comb / harmonic notch mitigation

Feedforward comb y[n]=x[n]-x[n-D], D=fs/f0: magnitude
2|sin(pi f D/fs)|, exact nulls at integer multiples of f0, peaks 2.0
(+6.02 dB) midway. Verified arithmetic: D=8, fs 44,100 nulls at
5,512.5/11,025/16,537.5 Hz.
Correction: unnormalised comb boosts passband +6 dB; normalise 0.5x
or bound depth. Wrong f0 removes musical partials sharing spacing.
Safer: harmonic notch filterbank, per-harmonic bounded depth/width,
flagged bands only, fundamental estimated per file, stats recorded.

## 6. Median-MAD detector, alpha calibration

MAD = median(|x - median(x)|), breakdown point 50%.
Modified z-score (Iglewicz & Hoaglin 1993, via NIST handbook):
M = 0.6745*(x-median)/MAD, flag |M|>3.5. 0.6745 = Phi^-1(0.75);
1.4826*MAD estimates sigma under normality.

Alpha mapping recomputed: supplied rule median + alpha*MAD (unscaled).
alpha 3 -> modified-z 2.02 (loose); alpha 5 -> 3.37 (near 3.5 rule);
alpha 5.19 -> exactly 3.5; alpha 8 -> 5.40 (strict).
VERDICT: alpha=5 default justified, alpha range 3-8 spans loose-strict.
Guards: MAD epsilon, silence RMS floor, local background window,
band restriction 5-18 kHz, harmonic-spacing acceptance, isolated bin
rejected. Global rule alone insufficient (spectrum not flat).
Alpha calibrated on labelled material before any accuracy claim.

## 7. Phase coherence / Griffin-Lim

Griffin & Lim 1984, IEEE TASSP 32(2) 236-243,
doi 10.1109/TASSP.1984.1164317: magnitude-only STFT, iterative
projection alternating iSTFT/STFT reapplying target magnitude.
Phase invented, deterministic mapping; learned vocoders likewise.
Correction: coherence evidence valid for noise-like components only;
sustained tonal partials naturally coherent, never flag on coherence
alone. Metric: inter-frame phase residual resultant length R,
tone R~1, noise R~0.15 (supplied executable check, plausible scale).

## 8. Allpass group delay

First-order allpass H(z)=(a+z^-1)/(1+a z^-1), |a|<1: |H|=1 all
frequencies exact. Group delay tau(w)=(1-a^2)/(1+a^2+2a cos w)
samples (sign convention dependent mirror).
Recomputed a=0.5, fs 44,100: tau range 0.333-3.0 samples =
0.0076-0.0680 ms. Matches supplied numbers. Multi-section delay sums;
ceiling in ms mandatory.
Correction: fixed LTI allpass adds constant phase offset per frequency,
does NOT break inter-frame coherence of stationary tone (R stays 1).
Mitigation must be time-varying bank or seeded per-frame phase dither,
unit radians/frame explicit ("0.5%" unitless rejected), single path,
stereo inter-channel phase preserved, no wet-dry flanging mix.

## Implementation contract (codec module track)

Detector: temporal median STFT Hann N=2048 H=512 (75% overlap COLA),
5-18 kHz local MAD alpha=5 log magnitude, epsilon + silence floor,
harmonic-spacing acceptance. Remover: notch filterbank bounded,
flagged only, stats recorded. Phase: R metric noise-like only,
time-varying dither radians/frame seeded, group-delay ceiling.
No accuracy claim until labelled calibration measured.
