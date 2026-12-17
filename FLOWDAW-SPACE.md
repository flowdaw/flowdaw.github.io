# FlowDAW Stage 6 — Space (real, replaces the labelled no-op)

Module: `flowdaw-space.js` (+ byte-identical `docs/flowdaw-space.js`).
Oracle: `tests/test_space.mjs` — RED first (exit 1, MODULE_NOT_FOUND,
2026-12-17), then GREEN 33/33. Neighbour `tests/test_reverb3.mjs` 16/16.
Clean-room: own code; textbook equations only (Schroeder allpass,
Householder FDN). No third-party code, presets or impulse responses.

## What it is

Offline stereo space for the main chain, additive insert law:

```
out = dry * x + wet * wetSignal
wetSignal = earlyLevel * earlyReflections + lateLevel * lateFDN
```

- **Early reflections**: 8 seeded tapped reflections per channel,
  geometric spacing ≈3.1–87 ms × `size`, different L/R patterns,
  exponential tap gains energy-normalised (Σg² = 0.6²), diffused by
  two series allpasses (g = 0.45 / −0.35), 15% crossfeed.
- **Late tail**: 8-line feedback delay network (≈27–67 ms × `size`),
  Householder feedback, per-line gain `10^(−3D/(decaySec·sr))`
  (−60 dB at `decaySec`), one-pole damping in the loop, orthogonal
  Walsh-sign L/R output vectors. Input gain falls with `decaySec`
  so sustained-input level stays bounded.
- **Pre-delay** feeds both engines; wet is exactly silent before it.

## API (integrator contract)

```js
// Browser: window.FlowDAWSpace   Node: require("./flowdaw-space.js")
const r = FlowDAWSpace.processSpace(chL, chR, sampleRate, {
  wet: 0.18,        // 0..1   wet level (additive; dry stays 1)
  dry: 1,           // 0..1
  decaySec: 1.8,    // 0.2..12  FDN RT60 design target (aliases: rt60Sec, decay)
  predelayMs: 12,   // 0..250   (alias: preDelayMs)
  damping: 0.35,    // 0..0.95  HF damping in FDN loop
  size: 1,          // 0.5..2   scales early taps + FDN line lengths
  earlyLevel: 0.55, // 0..1
  lateLevel: 1,     // 0..1
  seed: 20261217,   // deterministic tap/line jitter
  extendTailSec: 0, // 0..15    extend output so tail rings past input end
  bypass: false,
  components: false // true => also return early{} / late{} wet components
});
// r = { left, right, wet:{left,right}, latencySamples, wetOnsetSamples,
//       peak, wetPeak, sanitized, params (normalised), version }
// render === processSpace (sibling alias). DEFAULTS + VERSION exported.
```

Suggested Stage 6 wiring: run once on the stereo buffer after
Stage 5 dynamics, before Stage 7 output gain/ceiling, with a
Wet % control mapping to `wet = pct/100` (default 18%) and optional
Decay / Pre-delay / Damping controls. Replace the "No-op in this
build" labels (chain card + Channel comment) only when wired.

## Latency / identity / fail-closed

- Dry path latency 0. `latencySamples` = pre-delay samples (wet
  path); `wetOnsetSamples` = pre-delay + first early tap (143
  samples ≈ 3.0 ms at 48 kHz, size 1, predelay 0). −1 when bypassed.
- `bypass: true`, or `wet: 0` with `dry: 1`: bit-identical copy for
  finite |x| ≤ 16. Non-finite → 0, |x| > 16 clamped, counted in
  `sanitized`. Active path clamps input to ±4 (counted).
- Empty/mismatched channels or bad sample rate throw. Hostile
  params clamp to the ranges above (`params` echoes what was used).
- Same seed + params + input ⇒ bit-identical output. Silence in ⇒
  silence out. No limiter inside: `peak` is measured/reported;
  Stage 7 owns the ceiling.

## Measured (48 kHz, oracle + probes, 2026-12-17)

| Quantity | Measured |
|---|---|
| Impulse wet peak (wet=1, dry=0) | 0.127 |
| Early RMS 0–80 ms (impulse, wet=1) | 0.00781 |
| Tail RMS 0.5–1.5 s (impulse, decaySec=2) | 1.61e-4 (−76 dBFS; sibling tri-engine reverb measures 1.35e-4 on the same probe) |
| RT60 estimate, decaySec=2, damping=0.2 | 1.81 s (drop 49.8 dB over 1.5 s window) |
| Decay monotonicity, tail RMS 1–2 s | 8.4e-9 (0.6 s) → 4.2e-5 (2.4 s) |
| Wet L/R correlation (mono impulse, 0.1–1 s) | −0.052 |
| Mono-sum RMS retention | 0.709 |
| Sustained noise wet/dry RMS, default wet | 0.100 |
| Sustained noise wet/dry RMS, wet=1 | 0.556 |
| Unit noise / sine wet peak (wet=1, decaySec=3, damping=0) | 2.23 / 0.81 (reported, not clipped) |
| Pre-delay 100 ms onset shift | exactly 4800 samples, wet silent before |
| Size 0.5 → 2 early centroid | 6.7 ms → 26.8 ms |
| 60 s stereo render (this VM, Node) | ≈1.2 s |

## Honest reds / limits

- **Wired into `index.html`** (integrator, 2026-12-17): Stage 6 controls
  wet % (default 18) / decay s / predelay ms in the chain section, offline
  render after stages 0-5, mono duplicated + left taken (labelled),
  channels 3+ dry. This section originally recorded the disjoint slice.
- Offline render only; not an AudioWorklet/realtime path. Whole
  buffer in memory (Float64); ≈1.2 s per 60 s stereo on this VM.
- Output length = input length by default: tail truncates at the
  buffer end unless `extendTailSec > 0` (or the integrator pads).
- `decaySec` is the FDN design RT60 at low damping; damping adds
  HF decay, so measured RT60 shortens as damping rises.
- Wet=1 on sustained full-scale material can peak > 1 (2.23 on
  unit noise, damping 0) — by design reported, not hidden; the
  downstream ceiling will clip/count it. Default wet=0.18 keeps
  sustained wet ≈10% of dry RMS.
- No perceived-quality claim: audibility/quality is Manager's PC
  listening test after wiring, not these numbers.
