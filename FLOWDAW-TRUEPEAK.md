# FlowDAW True-Peak Limiter — Stage 7 output stage

Replaces the Stage 7 hard ceiling (±1.0 sample clip, which is **not**
a true-peak limiter and lets inter-sample peaks through). Module
`flowdaw-truepeak.js` (+ byte-identical `docs/` copy), browser global
`FlowDAWTruePeak`, Node `module.exports`, oracle
`tests/test_truepeak.mjs` (**50/50 PASS**, exit 0; RED first: 0/1,
module missing). Neighbour `tests/test_validation.mjs` re-run 45/45.
Wired into `index.html` Stage 7 (integrator, 2026-12-17, ceiling control default -1 dBTP, offline after Space, Channel hard ceiling removed) — integrator contract below.

## Design
- **Detector**: 4× polyphase oversampling, windowed-sinc FIR phases
  ¼/½/¾ (+ sample itself), 48 taps/side, Kaiser β=5, unity-DC
  normalised, parabolic refinement of oversampled extrema,
  zero-padded edges. Same family as `flowdaw-validation.js`
  `truePeakDb` (4× windowed sinc); deliberate measured departures:
  validation's Blackman 16/side under-reads white-noise TP by
  **0.79 dB** vs a 16×/96-tap reference (Blackman 24/side: 0.62 dB);
  Kaiser β=5 at 48/side under-reads by **0.10 dB**. Edges are
  measured, not skipped. Estimate, not a certified BS.1770 Annex 2
  meter. Silence floor −240 dBTP, matching validation.
- **Limiter**: stereo-linked (one gain, all channels) required-gain
  envelope from the detector peak envelope with peak-hold (sliding
  max, radius max(lookahead, 1 ms) — kills within-cycle gain ripple),
  one-pole attack (τ = lookahead/5) / release smoothing, gain applied
  with lookahead so attack is settled before the peak. **No hard
  clipping anywhere**; only nonlinearity is the smooth gain.
- Internal target = ceiling − `safetyMarginDb` (default 0.2 dB,
  covering measured 4×-vs-8× meter disagreement ~0.1 dB) when
  limiting engages. Verify-and-correct pass re-measures output and
  deepens GR proportionally in dB (`gain^(1+α)`) if still over
  ceiling (≤4 iterations; unity regions/release untouched).
- **Below-ceiling input is bit-identical**, gain exactly 1, GR 0
  (Float32 in → Float32 out; verified incl. −0). Boundary measured:
  TP −1.01 dBTP → identity; −0.99 → GR 0.11 dB to target.
- Declared latency `latencySamples = lookahead + hold + 48`
  (**240 samples = 5 ms** at defaults 48 kHz) for PDC; offline
  output is sample-aligned.
- Hostile fail-closed: NaN/Inf → 0 counted, |x|>16 clamped counted,
  structural errors (no/empty/mismatched channels, bad rate) throw,
  `ceilingDb` clamped to [−24, 0]. Deterministic, input not mutated.

## API (integrator)
```js
FlowDAWTruePeak.processTruePeakLimiter(channels, sr, {
  ceilingDb: -1.0,      // default; clamped [-24, 0]
  lookaheadMs: 2.0,     // default; clamped [0, 50]
  releaseMs: 100,       // default; clamped [1, 1000]
  safetyMarginDb: 0.2   // default; clamped [0, 1]
})
// -> { channels,            // same count/length; Float32 preserved
//      gain,                // Float64Array per-sample linked gain
//      latencySamples,
//      stats: { ceilingDb, lookaheadMs, releaseMs, safetyMarginDb,
//        lookaheadSamples, holdSamples, latencySamples,
//        inputTruePeakDb, outputTruePeakDb,
//        inputSamplePeakDb, outputSamplePeakDb,
//        maxGainReductionDb, meanGainReductionDb,
//        nonFiniteCount, clampedCount,
//        corrections, correctionDb, limiting } }
FlowDAWTruePeak.measureTruePeakDb(channels, sr)   // dBTP, -240 floor
FlowDAWTruePeak.measureSamplePeakDb(channels)
FlowDAWTruePeak.VERSION / OVERSAMPLING (4) / DETECTOR_HALF_TAPS (48) / DEFAULTS
```
Wiring: script tag beside the other modules, run on the processed
buffer at Stage 7 in place of the ±1.0 ceiling (keep the clipped-
sample counter reading `stats`), show `maxGainReductionDb` /
`outputTruePeakDb`, validation gate after. Do not re-clip after it.

## Acceptance measured (oracle, 48 kHz, independent 8× meter in test:
8 phases, Blackman 48/side + parabolic — different window/grid)
- **Inter-sample catch**: fs/4 sine A=1.2, 45° phase — sample peak
  −1.43 dBFS (a sample-peak limiter passes it), TP +1.584 dBTP
  (module) / +1.585 (8×). Limited: output TP(8×) **−1.199 dBTP**,
  max GR 2.78 dB. Abrupt-edge (unfaded) variant: −1.181.
- HF phase sweep 16/19.2/21.6 kHz A=1.3: worst output TP(8×)
  −1.160/−1.152/−1.180 (ceiling −1, criterion ≤ −0.95).
- Programme (997 Hz A=1.4 + noise/sine, in TP +7.45): out TP(8×)
  **−1.111**, max GR 8.65 dB. Noise seeds / square wave: ≤ −1.136.
- Ceiling −6: out TP(8×) −6.139. Lower ceiling ⇒ more GR;
  longer lookahead ⇒ larger declared latency (528 @ 5 ms).
- **No hard clip**: steady 1 kHz THD **−152.1 dB** vs −12.6 dB for
  the hard ceiling at same level; max gain step 1.7e-4/sample;
  no flat-top run. (First build without peak-hold measured
  −62.1 dB THD and failed HF/noise ceiling vs 8× — fixed by
  peak-hold + Kaiser 48/side, thresholds unchanged.)
- Release: burst GR 6.31 dB → 3.60 dB at +50 ms → **0.033 dB at
  +500 ms** (release 100 ms); shorter release recovers faster.
- Stereo-linked: quiet channel ducked by loud channel, identical
  gain verified per-sample. Silence exact, no fake GR.
- Consistency: faded 997 Hz TP agrees with validation `truePeakDb`
  to 0.0001 dB; noise TP module 3.196 vs validation 2.539 vs 8×
  3.112 (module deliberately reads higher near Nyquist — safer
  side for a ceiling).
- Timing: 1 s stereo render **~0.41 s** on this VM (offline).

## Honest reds
- **Offline render only.** No AudioWorklet/realtime version;
  realtime needs streaming detector + delay line + PDC using
  `latencySamples`. Cost ~288 MAC/sample/channel/detector pass,
  up to ~3 passes — fine offline, not claimed realtime-safe.
- 4× detector still under-reads a 16× reference by ~0.10 dB on
  white noise; the 0.2 dB margin covers measured cases, it is not
  a proof for all signals. `safetyMarginDb` is exposed for that.
- Zero-pad edge assumption: an abrupt file start/end reconstructs
  with ringing (unfaded fs/4 test reads +1.68 vs steady +1.58 dBTP
  on both meters) and is limited accordingly — conservative.
- Synthetic signals only; real-music calibration + Manager PC
  retest decide audible quality. UI wired 2026-12-17 (see above);
  module-missing fallback is a labelled hard ceiling, not true-peak.
