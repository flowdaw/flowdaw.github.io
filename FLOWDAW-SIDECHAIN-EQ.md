# FlowDAW Sidechain Dynamic EQ (section 14, web-12)

Clean-room, product-native name. Feature facts only: a dynamic EQ
band whose gain is ducked by a sidechain key signal. No third-party
code or UI copied; DSP is textbook RBJ biquads.

## What is wired (visible, index section 14)

- 4 bands, each: key source (`internal` / `external` / `demo` /
  `off`), freq Hz, Q, threshold dB, ratio, attack ms, release ms,
  range (max cut dB). Global key-source override (per-band default).
- External key file picker (decoded locally, 300 MB / 1200 s / 8 ch
  caps, previous key kept on reject). Key resampled linearly to the
  audio rate when rates differ (labelled); short key = silence after
  its end, long key truncated.
- Demo key button: plays generated kick pulses (0.5 s interval,
  pitch sweep 160→45 Hz, exp decay, small click) and arms demo on
  Band 1. Default Band 1 = demo @ 80 Hz, bands 2–4 off.
- GR curve canvas (one line per band, 512-point max-magnitude
  downsample of the real GR envelope) + per-band readout: source,
  key level max dB, GR max/mean dB, KEY MISSING flag.
- Apply renders offline into processed output via the existing
  `baseChans()` / `setOut()` pattern (Play/Download).

## DSP (`flowdaw-sidechain-eq.js`, docs copy identical)

Per band: key → RBJ bandpass (constant 0 dB peak gain, band freq/Q)
→ peak envelope follower (attack/release one-pole) → level dB →
`GR = -(1 - 1/ratio) * max(0, levelDb - thresholdDb)`, magnitude
capped by range → RBJ peaking biquad on the audio with gain = GR,
coefficients updated per sample. Bands series on audio; internal
key is the original input mono mix (no key feedback from ducked
audio). GR exactly 0 skips the filter: bit-identical identity
(off / external-missing / below-threshold / ratio 1 / range 0).
External key absent → that band 0 GR + `keyMissing`, never invented
ducking. Non-finite audio or used key → fail-closed
(`applied=false`, UI output unchanged). Latency 0, no lookahead:
very fast attacks can let a transient edge through (labelled in UI).
Deterministic.

## Oracle (`tests/test_sidechain_eq.mjs`, 34/34)

External key ducks 100 Hz tone 12.00 dB (range cap), demo kick
ducks 80 Hz overall 5.55 dB with pulsing GR (max −12, mean −7.68),
internal ducks 250 Hz, leak at 8 kHz = 0.0021 dB while GR active,
internal 8 kHz does not trigger 100 Hz band, external-absent and
off are bit-identical identity, global-off override identity,
range cap honoured, release recovers after key ends, hostile
NaN audio/key fail-closed, hostile params clamped, deterministic.

## Honest reds

- Offline render only, not a realtime/AudioWorklet insert; long
  files can pause the tab (busy-labelled by `safe()`).
- No lookahead; envelope is peak (not RMS/LUFS) — threshold
  calibration is peak-of-band-filtered-key, labelled as key level.
- External key alignment is sample-0 aligned; no offset/nudge
  control yet. Linear key resample is key-only, not audio-path.
- Audible result UNVERIFIED here; Manager PC retest is deciding
  proof. This push also carries section 13 removal compensation
  (`flowdaw-subcomp.js`, local web-11) which was not yet live.

## Update 2026-12-17 web-13: lookahead + external key offset

- Lookahead control (UI default 5 ms, range 0-50 ms,
  `opts.lookaheadMs`): offline non-causal GR advance — the GR
  envelope shifts earlier by lookaheadSamples so ducking is in
  place before a key transient. Audio is NOT delayed; latency
  stays 0, alignment preserved; final lookahead-length of GR
  holds its last value. Report declares lookaheadMs/Samples.
  Measured (oracle): key burst at 0.5 s, attack 20 ms — pre-onset
  window 0.48-0.50 s drop 0.000 dB at 0 ms vs 4.772 dB at 25 ms.
- External key offset control (UI -2000..+2000 ms, default 0,
  `opts.externalKeyOffsetMs`): positive delays the external key
  later (silence first), negative advances it (head skipped).
  Internal/demo keys never offset (bit-identical leak test).
  Measured: burst 0.5-1.0 s, +200 ms => 0.00 dB drop at
  0.55-0.65 s and >3 dB at 0.8-0.9 s; -200 ms => 12.00 dB drop
  already at 0.35-0.45 s.
- Hostile NaN/Inf lookahead/offset fail to 0; values capped
  50 ms / 2000 ms. Off/missing-external identity preserved with
  lookahead+offset set. Apply now runs in the worker queue.
- Reds unchanged otherwise: offline render, peak envelope,
  linear key resample (key-only, sync, before queueing).
