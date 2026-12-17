# FlowDAW Priority Queue (Manager table 2026-12-17 01:28 CET)

Clean-room feature facts only. Product-native names in shipped code/UI;
no third-party brand names, code, presets or UI copied. Every acceptance
criterion is measured with an oracle; no evidence anchor, no claim.
Committed ≠ live ≠ wired — three separate claims.

| Pri | Build (product-native) | Acceptance (measured) | Status |
|---|---|---|---|
| P0 | Spectral Limiter, 32 Bark bands, masking | +2 dB loudness, same THD, no pumping vs broadband limiter, kick+vocal+hat | Module track (disjoint file flowdaw-spectral-limiter.js) |
| P0 | Tri-Engine Space, 3 engines, Decay Rate EQ | 100% wet musical; early engine alone places vocal (early/late/sub isolation + mono measured) | Reverb3 module landed; Decay Rate EQ contract below, wiring owed |
| P0 | Repair Assistant Light/Medium/Aggressive + Layers tonal/transient/noise | Detect 6 issues, 90% correct on test set | Repair module track; Layers module this slice (HPSS oracle) |
| P0 | Spectrum Grab EQ + Snapshots A/B/C/D | Click spectrum makes band; recall in 1 click exact | THIS SLICE: flowdaw-grab-eq.js, oracle 32/32 with layers |
| P1 | Learn v2 custom flow + Target Blender + vocal/dynamics/width meters | 1–3 refs, editable chain, blend measured | QUEUED |
| P1 | Dialogue Isolate + De-Reverb 6-band + Mouth De-Click + Spectral De-Esser | Tail −3 dB, direct ±0.3 dB | Repair track scope; acceptance oracle owed |
| P1 | Inflator-class + Circuit Saturation (console/tube/tape voicings, native names) | +1.5 LUFS perceived, peak <0.3 dB rise | QUEUED; perceived loudness = measured LUFS at matched peak, labelled |
| P1 | Album Montage + Meta Normalizer + Loudness Report | 12 tracks matched −14 LUFS, reversible | QUEUED |
| P2 | MicroPitch-class + Shimmer + Unmask detailed | Width without mono collapse (correlation/mono-sum measured) | QUEUED |
| P2 | Vocal Assistant sung/rapped/spoken | Chain in 1 click, editable | QUEUED |

## This slice evidence (oracle tests/test_grab_eq_layers.mjs)
- Grab: peak click → band at peak, cut gain; dip → boost; Q bounded.
- Solo band response +6.00 dB at fc (tol 0.05), process sine peak
  0.1995 from 0.1 (+6 dB). Snapshots A/B recall exact, empty C
  fail-closed, deep-copy isolated, serialize round-trip.
- Layers HPSS: tone tonal frac 0.889; clicks transient 0.9998;
  seeded noise noise frac 0.539 (plurality); layers sum reconstructs
  input rel. err 8.2e-15; mask partition unity err 2.2e-16;
  silence exact zero; hostile finite.
- Honest reds: modules not wired into index UI (index claimed by
  integration track); Layers offline, latency = frame 2048;
  noise layer is background-floor estimate, not source separation
  proof on real mixes; 90% repair detection acceptance belongs to
  repair track test set, not claimed here.
