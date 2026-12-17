# FlowDAW Tri-Engine Reverb

Clean-room architecture facts only: three independent engines, no third-party
name, code or presets in shipped UI/code.

- Engine 1 early: series Schroeder allpass diffusion (not discrete delay
  taps), per-engine level + decay envelope.
- Engine 2 late: 8-line Householder FDN, damping one-pole in loop, decay
  gain per line from RT60 design target.
- Engine 3 sub: mono-summed input, cascaded 80 Hz lowpass (24 dB/oct),
  allpass diffusion, re-limited; identical L/R, antiphase cancels.
- Controls: early/late/sub level, early/late/sub decay, pre-delay
  (latency declared in samples), damping, dry level, seed.

## Evidence (oracle tests/test_reverb3.mjs, 16/16 PASS)
- Early crest 25.4 dB vs discrete taps equal energy 32.0 dB (diffused).
- Late tail drop 50.0 dB over 1.5 s window, RT60 estimate 1.80 s
  (design 2.0 s, damping 0.2).
- Late stereo correlation 0.439. Wet mono sum retains energy.
- Sub 200 Hz vs 40 Hz ratio 0.0007 (-63.1 dB). Sub L/R identical.
- Damping 0 -> 0.9 tail RMS 0.00121 -> 0.00013.
- Hostile finite, seeded bit-identical, silence exact.

## Honest reds
- Offline render module; UI wiring owed (index claimed by integration
  track). Committed/live module is not wired UI.
- Sub decay control currently declared, envelope shaping limited;
  band-limit measured, decay shaping queued.
- No equivalence claim to any commercial unit; architecture only.
