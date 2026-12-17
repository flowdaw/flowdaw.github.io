# Realtime insert preview (2026-12-17)

Module `flowdaw-realtime.js` (+ byte-identical `docs/flowdaw-realtime.js`),
oracle `tests/test_realtime.mjs` — **58/58 PASS** against a mock
AudioContext that records every connection, scheduled param event and
direct `.value` assignment. Index not edited by this track; UI wiring is
owed to whoever claims `index.html` next.

## Honest scope — read before wiring

- **Preview only.** This chain lets a listener hear an approximate
  EQ + dynamics insert during playback. It is not the render and must
  never be labelled sample-identical to one.
- **Offline Apply remains the render truth.** Export/finish decisions come
  from the offline path, not from what this preview sounded like.
- **Spectral processing and repair are not realtime** and are not offered
  by this module (`LIMITS.spectralRealtime/repairRealtime === false`).
  No true-peak stage either (`truePeakRealtime === false`).

## Graph

Wet insert path, in declared order (`GRAPH_ORDER`):

```
source -> inputGain -> eq (BiquadFilter) -> compressor
       (DynamicsCompressor) -> wetGain -> analyser -> masterGain
```

Bypass is a true dry path, not a neutralised wet path:

```
inputGain -> dryGain -> analyser
```

The analyser sits after the wet/dry merge, so metering shows what is
actually heard, bypassed or not. `connectSource()` / `connectDestination()`
(default `ctx.destination`) each accept exactly one connection; a second
call, a hostile node, or any call after `dispose()` returns `false`.

## Click-free control

- Bypass crossfades `wetGain`/`dryGain` with `setTargetAtTime`
  (tau `BYPASS_TAU_SEC = 0.02`, ~100 ms to settle) — never an instant
  switch. Redundant toggles schedule nothing.
- Every parameter move (input/master gain in dB, EQ frequency/gain/Q,
  compressor threshold/ratio/attack/release/knee) is smoothed with
  `setTargetAtTime` (tau `PARAM_TAU_SEC = 0.02`). Initial values are
  scheduled with `setValueAtTime`; no AudioParam `.value` is ever assigned
  directly. The oracle proves both from the mock's event log.
- Patches (`setEq`, `setCompressor`) validate atomically: one hostile
  field rejects the whole patch and schedules nothing.

## Latency — declared, never invented

`estimateLatency(ctx)` / `chain.latency()`:

- `baseLatencySec` / `outputLatencySec` are read only when the context
  provides finite, non-negative numbers; otherwise `null` (unknown).
  Strings/NaN/negative/Infinity are not coerced.
- `totalSec` is the sum only when **both** are known; a partial sum would
  understate the truth, so partial knowledge yields `totalSec: null`,
  `known: false`, `partial: true`.
- The insert's own group delay (biquad phase, compressor behaviour) is
  frequency/level dependent and not exposed by WebAudio:
  `insertLatencySec: null`, `insertLatencyKnown: false` — unknown, not 0.

## Hostile / fail-closed

- Null/garbage context, missing node factories, hostile `currentTime`,
  unknown option keys, non-boolean `bypassed`, out-of-range or
  non-finite values, non-power-of-two `fftSize`, EQ frequency at/above
  Nyquist: creation returns `null`, setters return `false`.
- Options are validated before any node is created. If a factory throws
  or returns a node missing its params mid-build, every already-created
  node is disconnected and creation returns `null` — no partial graph.
- `dispose()` disconnects the source tap and every created node exactly
  once, is idempotent, and one node's `disconnect()` throwing does not
  leak the rest. All setters/connects refuse after dispose.

## Ranges (declared in `RANGES`)

Input gain −48…+24 dB, master −60…+12 dB, EQ 20 Hz…20 kHz (and below
Nyquist), EQ gain ±24 dB, Q 0.1…18, threshold −60…0 dB, ratio 1…20,
attack/release 0…1 s, knee 0…40 dB, analyser fftSize 32…32768
(power of two), smoothing 0…1. Defaults: unity gains, peaking 1 kHz/0 dB,
compressor −24 dB / 4:1 / 3 ms / 250 ms / knee 30, analyser 2048 / 0.8.

## Not proven here

No real-browser or audible proof: the oracle is a mock, so graph order,
ramp scheduling, disposal and latency honesty are proven, but actual
sound, click audibility on hardware, and browser `baseLatency` /
`outputLatency` availability are not. That needs a live-page check once
the chain is wired into the UI.
