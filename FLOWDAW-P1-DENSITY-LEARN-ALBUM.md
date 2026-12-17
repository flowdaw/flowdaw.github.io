# FlowDAW P1 slice — Density, Learn/Target Blender, Album Montage, DAG wiring

Clean-room, product-native names. No third-party code, presets or UI.
Committed ≠ live ≠ wired: each claimed separately in EVIDENCE.md.

## Modules
- `flowdaw-density.js` — circuit-style saturation, voicings
  console/tube/tape (own tanh-family curves, bias + DC blocker, tape HF
  loss), parallel blend, declared peak-match makeup (output peak =
  min(input peak, 0.99), makeup clamped +6 dB). Claim is measured RMS
  gain at bounded peak only; LUFS must be re-measured by caller.
  amount 0 = exact dry, silence = exact zero, latency 0.
- `flowdaw-learn.js` — Learn v2 profile (8-band FFT shape, crest,
  correlation, vocal-band 300–3400 Hz ratio, RMS dB labelled RMS not
  LUFS), Target Blender (1–3 refs, normalized weights, exact weighted
  mean), editable chain (EQ ±6 dB at 0.5 damping, dynamics, width,
  loudness target), RBJ peaking `applyEq`. Silence profile = null.
- `flowdaw-album.js` — Album Montage loudness report: exact gain to
  target LUFS capped by true-peak ceiling, capped tracks flagged,
  `inverseGainDb` reverses exactly. Pure arithmetic over caller-measured
  LUFS/TP; 1–64 tracks else null.
- `flowdaw-dag.js` (existing planner) wired into index section 10:
  default chain source→density→learnEq→spectral→albumGain→out,
  order/layers/critical latency shown. Planner only, renders no audio.

## UI (index section 10, SafeBoot-wrapped)
DAG plan button; Density amount/voicing → processed output with
measured RMS gain / peak delta / makeup; Learn current as reference
(≤3, oldest dropped), build chain + apply EQ (dynamics/width shown in
chain, not rendered — labelled in UI); Album add current (measured
LUFS/TP via validation module), report to target −14 LUFS / −1 dBTP
(report only, audio unchanged), clear.

## Oracle
`node tests/test_p1_density_learn_album.mjs` — RED first (modules
missing, exit 1), then 31/31. Measured: density RMS gain console
+3.14 dB / tube +2.18 / tape +2.32 at peak delta 0.00 dB; 3rd harmonic
0.074; learn blend exact midpoint and 3:1; applyEq +6.00 dB at fc;
album 12 tracks spread 7.70 → 0.00 dB, ceiling cap exact.
One oracle correction: initial album fixture true-peaks (−6..−3 dBTP)
could not take +6 dB gain under −1 dBTP ceiling — module capped
correctly, fixture fixed to −10..−8.5 dBTP, code unchanged.

## Honest reds
- Density makeup is offline peak-matching; real-time/host version owed.
  No perceived-loudness claim beyond measured RMS/peak.
- Learn dynamics/width steps are editable data, not rendered; only EQ
  renders. Reference capture is from loaded audio, no file-picker refs.
- Album gains are a report; applying gain to files / montage playback
  owed. Audible playback: Manager PC retest is deciding proof.
