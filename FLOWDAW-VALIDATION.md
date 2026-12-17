# FlowDAW Validation Harness + SafeBoot — distilled 2026-12-17

Source: Manager material 2026-12-17 01:09 CET (validation harness,
prior art, SafeBoot, LLM prompting contracts, AudioWorklet/.fmx
unknown). Distilled delta-only: read, verify, correct in writing,
genuine additions only. Implemented: `flowdaw-validation.js` +
`tests/test_validation.mjs` (45/45), wired into `index.html` (web-4)
with SafeBoot layers 1–4 and a validation card. Evidence in
`EVIDENCE.md`.

## The harness idea (adopted)

Most validation is measurement, not listening. Smoke test = RMS/LUFS
measurement. Calibrate target profiles once against 3–5 reference
masters listened to properly; after that, listen only to WARN/FAIL
outliers (`listenRequired` in `validate()`). Ears keep: genre intent
calibration, musical dynamics, novel artefacts, emotional impact.

| Metric | Catches | Here |
|---|---|---|
| Integrated LUFS, gated | loudness misses | DONE, K-weighting derived per rate, anchor −3.0103 LKFS (997 Hz, 0 dBFS, 1 ch) |
| True peak dBTP | intersample clipping | DONE as 4× windowed-sinc estimate, labelled estimate, not certified meter |
| Crest factor | over-compression | DONE, thresholds genre-dependent house defaults |
| Bark band energies | mud/harshness/thinness | DONE, 24 critical bands, FFT 4096 Hann |
| Stereo correlation | phase cancellation | DONE, silence = null, never fake 0/1 |
| Null test | audible deviation vs raw | DONE as sample-residual dB; NOT perceptual grading |
| Multi-system simulation | translation failure | DONE, own RBJ chains: phone/laptop/car/club/mono/lowVolume/bypass |
| ViSQOL / PEAQ | perceptual degradation | NOT DONE — see corrections |

## Corrections in writing (before code)

1. **Percentages are house estimates, not measurements.** "85%
   automatable", per-metric confidence 80–100%: no measurement
   behind them. Adopted as direction, never cited as fact.
2. **BS.1770-5 is current**, not -4 as supplied. K-weighting/gating
   used here matches the contract test vector either way.
3. **Prior art licences unverified — nothing copied.** CX Mix
   Translator chains, KianSalem/headroom code, `@audio/assert`:
   licence/terms not checked, so system-sim chains are our own RBJ
   coefficients (house approximations of playback systems, not
   measured device responses), and no code was ported. Revisit only
   after a licence check per project.
4. **Error-routing vs CMA-ES tournament: claim needs A/B
   measurement.** "Converges faster, median 2 renders" is the other
   project's claim, unreproduced here. Queued as an experiment:
   same material, same objective, error-routing loop vs candidate
   tournament, renders-to-target counted. Until then UNVERIFIED.
5. **ViSQOL/PEAQ availability + licence unchecked.** PEAQ
   implementations and ViSQOL (Google) have their own terms;
   residual null test is not a substitute and is labelled as such.
6. **SafeBoot paradox kept:** self-healing cannot catch errors
   before your code runs. Static shell first; if the shell does not
   render, fault is upstream in the platform loader.
7. **LLM prompting lesson = our contract method.** Give contracts,
   not questions; exists/stub/unknown inventory; one recommendation
   with its reversal condition; "WHAT I DID NOT VERIFY" mandatory.
   Already law here (constitutional method, evidence law); no new
   mechanism needed, red-flag list adopted into review habit.

## SafeBoot as built (index.html web-4)

1. Static shell: plain HTML renders with zero JavaScript.
2. Global capture: head script installs `window.__faults`,
   `onerror` + `unhandledrejection` before any feature code.
3. Safe lazy features: `createSafeBoot().safeLazy(loader, fallback,
   source)` — failed feature becomes named fault + fallback, shell
   survives. Validation run goes through it.
4. Watchdog: `crashCount` in localStorage, safe mode at 3,
   status line always visible: "SafeBoot Active • System Healthy
   (N faults)" or SAFE MODE with counts.

## Blocking unknown (recorded, not solved here)

Does custom AudioWorklet DSP survive `.fmx` export? Test: worklet
with fixed 0.25× gain, export, load in Flow Effect on a Mac DAW,
play −6 dBFS sine. PASS = −18 dBFS (custom DSP survives), FAIL =
−6 dBFS (native nodes only; drop worklet-dependent designs from the
export target). Requires Mac + DAW + Flow Effect; Manager has no
MacBook, so this stays BLOCKED on hardware access. Everything else
validates in the browser today.

## Queue

- QUEUED: error-routing vs tournament A/B experiment (correction 4).
- QUEUED: licence checks before any prior-art reuse (correction 3).
- QUEUED: calibrate validate() thresholds against reference masters
  (Manager picks 3–5; targets become measured, not house defaults).
- BLOCKED: .fmx AudioWorklet export test (Mac hardware).
- BLOCKED: ViSQOL/PEAQ integration (licence/availability check).
