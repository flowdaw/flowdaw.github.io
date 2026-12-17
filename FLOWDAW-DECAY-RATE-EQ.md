# Decay Rate EQ — contract for Tri-Engine Space (disjoint doc)

Feature fact, clean-room: reverb decay time varies by frequency band;
user edits RT60 multiplier per band instead of one global decay.
No third-party name/code/presets in shipped UI/code.

## Contract (implementation owed in reverb3 wiring slice)
- Bands: 6 log-spaced centres 125 / 250 / 500 / 1k / 2k / 4k+ Hz
  (top band open), multipliers 0.25×–4×, default 1× all (identity).
- Late FDN: per-line damping one-pole coefficient derived from
  band RT60 target: g_band = 10^(−3·T_line / RT60_band) form,
  declared per line; early/sub engines keep own decay controls.
- UI: curve editor over log freq, drag points, numeric readout,
  reset flat = bit-identical to no-EQ render (oracle pin).
- Acceptance oracle: impulse render, band-filtered tail slope
  (Schroeder integration) per band within ±20% of target RT60
  multiplier ratio vs flat; mono sum retains energy; hostile
  multipliers clamped finite; seeded determinism.
- Honest label until oracle passes: QUEUED, not shipped.
  Current reverb3 damping is single-coefficient; do not claim
  Decay Rate EQ exists in UI before wiring + oracle evidence.
