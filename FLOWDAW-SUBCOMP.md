# Removal compensation (Manager rules 2026-12-17)

Rule: removing 30 Hz bass must be compensated. Same at 16 kHz: removing
air must compensate perceived brightness/air.

Module `flowdaw-subcomp.js`, UI section 13, offline render.

## Sub (30 Hz)
Zero-phase (forward-backward) steep HP at cutoff → removed mono signal →
square/cube harmonic generation (60/90 Hz region for 30 Hz fundamental),
band-limited 50–160 Hz, added dual-mono (mono-safe), low shelf +3 dB·amount
at 90 Hz, loudness makeup capped +5 dB, linked true-peak ceiling
(default −1 dBTP, 4× Catmull-Rom estimate), only-improving gate vs HP-only:
score = |bass40–120 − before| + |loudness proxy − before| + crest/mono
penalties; if not better, output reverts to plain HP and says so.
No sub removed (relative-energy gate) → no harmonics invented.

## Air (16 kHz)
Zero-phase steep LP → exciter = tanh waveshape (capped drive 2.5) of
3 kHz+ body, band-limited 7–13 kHz (alias guard: capped drive + steep LP
above band), dual-mono, high shelf +2.5 dB·amount at 10 kHz, makeup
capped +2 dB, ceiling, gate vs LP-only with brightness target =
max(before 8–12 kHz, before >16 kHz air − 6 dB) — transferred energy,
not the silent band. Alias check: >19 kHz energy must sit ≥20 dB below
8–12 kHz brightness band in score.

## Honest limits
Loudness in module is RMS proxy, labelled; exact LUFS via validation
harness. TP is estimate, not certified meter. Zero-phase offline only
(pre-ringing possible on transients; not realtime). Synthetic oracle
programme only; audible quality = Manager PC retest.

Oracle: `tests/test_subcomp.mjs` 24/24 (sub −8.5→−30.7 dB, bass
−48.6→−13.7 vs HP-only, TP −1.00; air −18.1→−36.6 dB, brightness
−136.4→−38.2 vs LP-only, alias guard, mono-safe, deterministic,
hostile finite, no-invention gates).
