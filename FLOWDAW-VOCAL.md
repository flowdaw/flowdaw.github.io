# FlowDAW Vocal Assistant — sung / rapped / spoken chain

Clean-room feature facts only, product-native names, no third-party
code/presets/branding. Module `flowdaw-vocal.js`, docs copy identical.
Oracle `tests/test_vocal_decay.mjs` (shared with Decay Rate EQ).

## What it is
One-click chain, every parameter editable (UI section 11 + overrides):
rumble high-pass 24 dB/oct → presence peaking EQ → feed-forward
soft-knee (6 dB) compressor, linked stereo RMS detector (3 ms
mean-square, attack/release smoothing in dB domain) → makeup gain →
knee soft ceiling (exact below 0.7·ceiling, tanh above, peak ≤ ceiling).
Presets: sung 75 Hz/+3 dB@3.5 k/−18 dB 3:1/+3; rapped 85 Hz/+4@4.5 k/
−16 dB 4:1/+4, fast attack; spoken 65 Hz/+2@3 k/−22 dB 3.5:1/+4.
Amount 0 = dry bit-exact. Unknown style throws (fail-closed).
Declared latency 0 samples. Offline render, not a real-time insert.

## Measured evidence (2026-12-17, oracle 24/24 PASS exit 0)
- RED first: module missing exit 1.
- Phrase dynamic range (loud/quiet quarter RMS, bursty 220 Hz fixture)
  10.63 → sung 5.26 / rapped 4.32 / spoken 5.40; GR max 9.2/8.9/12.8 dB;
  peaks ≤ 0.890 (ceiling −1 dB).
- Corrections recorded: peak/RMS crest metric rejected (dry crest 1.99,
  makeup+ceiling raise it while phrase dynamics compress correctly);
  peak detector with slow release pumped quiet phrases (crest 4.01) →
  RMS + dB-domain smoothing; full-range tanh ceiling saturated
  everything → knee-only soft clip.
- HP: 40 Hz tail RMS 0.044 vs 300 Hz 0.119. Silence exact, hostile
  finite, deterministic, input not mutated, override changes render.
- Reproduce: `node tests/test_vocal_decay.mjs`

## Honest reds / limits
No pitch correction, no de-esser band, no noise gate, no breath
control. Ceiling is soft clip, not true-peak limiter. Presets are
starting points, not a guarantee for any voice. Audibility: Manager
PC retest is deciding proof.
