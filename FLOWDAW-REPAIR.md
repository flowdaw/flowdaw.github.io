# FlowDAW Repair Assistant (clean-room)

Feature-fact spec only; no third-party code, branding, or neural model.
Detectors are classical signal statistics — labelled as such, not ML.

## What is built (`flowdaw-repair.js`, 23,615 B)

- `analyze(x, sr)` — confidence + severity per issue: clip, click, hum
  (50/60 Hz + harmonics), noise, reverb, sibilance, mouth click.
- `suggest(analysis)` — Light / Medium / Aggressive per flagged issue.
- `repair(x, sr, intensity)` — pipeline in hierarchy order (de-click →
  mouth de-click → de-clip → de-hum → denoise/de-reverb/dialogue-isolate
  → spectral de-ess) behind an **only-improving gate**: measured issue
  score must fall or the original is returned (`reverted: true`).
- Mouth de-click: short bursts rising from quiet, attenuated.
- Spectral de-esser: 4.5–11 kHz gain reduction only in frames where that
  band dominates the body, smoothed.
- Dialogue isolate: spectral denoise (tonal-peak protected) + 6-band
  de-reverb. De-reverb bands 0–200–500–1200–3000–6000–20000 Hz,
  per-band peak-envelope follower, `Amount` + `Preserve` knobs; onset
  untouched, decaying tail attenuated.
- `unmask(target, masker, sr, amount)` — ducks the masker track only in
  bins where it exceeds a present target (masking-between-tracks),
  returns ducked-bin count + mean GR dB.

## Evidence (2026-12-17 ~01:30 CET, synthetic oracles)

`node tests/test_repair.mjs` → **32/32 PASS, exit 0**. Measured:
clean tone all confidences 0.00–0.01, repair not applied, output
identical; clip/hum/sibilance/mouth confidence 0.94–1.00; de-hum
50 Hz 0.120 → 0.011 with 440 Hz preserved 0.296; denoise HF energy
6.02e-4 → 2.21e-4, tone 0.340; de-reverb tail RMS 0.0145 → 0.0068,
onset 0.228 → 0.179, Preserve monotonic; de-ess band share
0.66 → 0.03; mouth peak 0.67 → 0.01; unmask 1 kHz 0.60 → 0.32
(mean GR 5.6 dB), non-overlap 200 Hz 0.40 → 0.40 preserved;
intensity score monotonic light ≥ medium ≥ aggressive.
Neighbours: validation 45/45, listen 9/9. Zero other-project
references (`grep -ci` = 0).

Defects caught by oracle and fixed in code, not tests: constant-tone
false noise/reverb (flatness + transient/decay guards added), denoise
eating the tone (tonal-peak protection), unmask leakage ducking
non-overlap bins (target-presence threshold vs frame max).

## Honest reds / integration contract

- **UI not wired**: `index.html` was claimed by the integration track
  (local 70,584 B vs live 56,019 B at build time). Committed ≠ wired.
  Wiring slice: Repair card — Analyse button listing confidence per
  issue, Light/Medium/Aggressive buttons, gate result + score delta in
  log, Amount/Preserve sliders for dialogue isolate, Unmask button
  using selected track as target; SafeBoot-wrapped like sections 4–6.
- Detectors calibrated on synthetic oracles only; labelled-corpus
  calibration owed. Confidence is a statistic, not a probability.
- De-clip peak reconstruction is bounded parabolic estimate, not
  true waveform recovery. De-reverb is envelope spectral gating, not
  neural separation; dense mixes will artefact — gate + Preserve are
  the guards, Manager PC retest decides audibility.
- Mono analysis; stereo applied per channel by caller.
