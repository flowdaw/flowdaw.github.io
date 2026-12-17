# FlowDAW Dialogue Acceptance (P1)

Queue row (FLOWDAW-PRIORITY-QUEUE.md P1): Dialogue Isolate + De-Reverb
6-band + Mouth De-Click + Spectral De-Esser — acceptance: tail −3 dB,
direct ±0.3 dB. Oracle: `tests/test_dialogue_acceptance.mjs` (18/18).
Synthetic fixtures only (harmonic voice bursts + delayed-copy tail +
seeded noise); no real-voice or perceived-quality claim.

## Measured (2026-12-17, aggressive)
- Fixture A (f0 140 Hz, preserve 0.3): de-reverb tail −9.60 dB, direct
  +0.23 dB vs dry; dialogue tail −10.40 dB, direct +0.19 dB.
- Fixture B (f0 95 Hz, denser tail, default preserve 0.5): dialogue
  tail −8.87 dB, direct −0.21 dB.
- De-esser: sibilant band −18.41 dB, voice body −0.00 dB.
- Mouth de-click: click peak −9.28 dB (3 repaired), tone 0.00 dB.
- Amount/preserve monotonic; silence exact zero; hostile finite;
  bogus intensity processes nothing (tail −0.000 dB); hostile preserve NaN/string finite (verifier-found leak, fixed); repeat
  bit-identical. Neighbour `tests/test_repair.mjs` 32/32.

## Defects found by the oracle, fixed in flowdaw-repair.js
1. RED fixture B (default preserve): tail −1.83 dB, direct −0.53 dB.
   Cause: 350 ms peak-envelope follower chased the tail down so
   env/peak stayed near 1 in the gap (tail capped −2.56 dB even at
   preserve 0); band mean magnitude compressed direct/tail ratio;
   preserve was a linear gain floor (0.5 → max −6 dB cut).
   Fix: 1.0 s follower decay, band RMS magnitude, preserve as squared
   floor (0.5 → 0.19, 0.9 → 0.61).
2. Direct loss inside bursts: smooth onset protection (exponent eases
   to 20% as env approaches peak; no gain discontinuity).
3. Dialogue chain order: de-reverb first, then denoise at half amount
   (reverse order cascaded direct loss to −0.57 dB on fixture B).

## Honest reds
- Synthetic fixtures; real dialogue/music calibration owed, Manager PC
  retest deciding for audible quality.
- Module already wired in index repair section (earlier integration);
  this slice changed module behaviour only, index untouched (concurrent
  main-chat claim). Committed ≠ live until push + read-back recorded.
