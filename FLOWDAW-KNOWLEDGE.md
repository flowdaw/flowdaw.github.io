# FlowDAW knowledge distillation (2026-12-16)

Source: Manager's other-AI hourly record (Flowdaw_Current.md,
Flowdaw_Info_Project.json hour 2254, HOURLY zip with FlowDAW.py v8,
bridge.py v11, flowdaw_fx_lab.py (source plugin_lab.py) v6, flowdaw_verify.py, evidence/).
Separation law: FlowDAW is standalone, never combined with any other
project. The hourly 9-parameter set is renamed FLOWDAW_SYNTH_9_V1 here
(already the repo name); no other-project names in pushed files.
Already integrated before this doc: flowdaw_fx_lab.py, knee=0
hard-knee fix, oracle 18/18, commit b5a6a35 live. Not redone.

## Verified facts (reproduced here, not just claimed)

- Verifier path fix: shipped verifier hardcoded a container-specific
  absolute path (imports, file-text gates, evidence output), so it
  crashed outside that container after 18 PASS. With only paths
  fixed, the claimed result reproduces EXACTLY: 74 PASS / 3 WARN /
  0 FAIL, 77 gates, stdout SHA-256
  e28b4fa6773078b6d0fece2c86738969d0ce94061086c23ba20343e3e57968b4,
  identical to the other AI's recorded hash. Repo copy
  tools/flowdaw_verify.py (canonical dir via argv[1] or
  $FLOWDAW_CANONICAL_DIR, evidence via $FLOWDAW_EVIDENCE_PATH,
  P03/P04 renamed param9, g++ availability measured not hardcoded)
  reruns 74/3/0 twice, byte-identical stdout both runs; only diffs
  vs original stdout are the two renamed gates and measured
  g++_available=True on this VM.
- WARN gates: A05 CCIF ADAA IMD -54.87 dB (expected saturator),
  A08 ADAA 0.5-sample delay err 0.0317 (informational), X01 C++
  Windows UNVERIFIED. Python sim verified; C merge BLOCKED.
- Hashes of the four hourly files match Flowdaw_Info_Project.json.
- Plugin lab self-tests 19/19 PASS.
- comp_static_db knee=0 at threshold: ZeroDivisionError in BOTH
  hourly files (soft-knee divides by 2*knee, no knee==0 branch).
  Neighbours pass (-19 -> -19, -17 -> -17.75, 0 -> -13.5 at
  thresh -18 ratio 4). Verifier missed it: C07 uses knee 6.
  Fixed in repo flowdaw_fx_lab.py (hard-knee branch), oracle
  covers at/below/above. Hourly FlowDAW.py/bridge.py NOT adopted
  over repo files; engine diff audit still owed before merge.
- DSP core (hourly v8): classic DSP, AI OFF, deterministic same
  block-size. RBJ, DC blocker, comp HPF+RMS, ADAA stable logcosh,
  fold, TPT one-pole, triangle BLAMP, ladder, halfband 127-tap,
  pan/MS/LR4/comb, loudness (RMS level-only, NOT K-weighted),
  true-peak FFT, SRC FFT offline, render_chain(sr=),
  StatefulRenderChain block-invariant (chunk 512/1024/997 vs whole
  diff 0.0 at 44.1k/48k, reset diff 0.0).
- Measured anchors: TPT HP at fc gain 0.7071067812 phase
  0.7853981634 (fc 300 and 3000). F_tanh extremes clamp-8,
  logcosh overflow-free to 1e30. Triangle BLAMP 440 Hz fund
  0.8103454198 vs ideal 0.8105694691. Halfband roundtrip RMSE
  ~1e-14. Compressor sidechain HPF reduces GR at low freqs as
  expected, +/- symmetry diff 0.0. GRU zero-init output 0.0.
- Plugin lab v6: FDN V1 frozen delays [1557,1617,1491,1422],
  fb 0.72, Householder (2/n)J-I, RT60 only via Schroeder EDC
  -5..-35 dB fit (fb 0.7 -> 0.6224 s, fb 0.9 -> 2.0812 s).
  SVF notch added; at fc LP/HP/BP gain = Q, notch 0, DC correct.
  PolyBLAMP triangle true (v5 silently fell through to saw).
  Post-gain hard limiter +/-1.0 holds at all-ones params.
  FLOWDAW_SYNTH_9_V1 canonical keys: osc_wave, osc_freq, filter_cutoff,
  filter_resonance, gain, drive_fold, attack, release,
  chorus_phaser_mix, all [0,1], dict required; validator rejects
  range/NaN/missing/extra/non-dict with named errors; legacy key
  set reported as missing+extra, never silently accepted.
- Bridge v11: allowlist primary, denylist defence, strict JSON,
  atomic utf-8 write, sanitize never throws. parse_session_json
  alone is looser (version >=0); callers must use
  parse_and_validate (version ==2 exactly). Tempo [20,300],
  bool/string/NaN rejected with named codes; denylist hits on
  eval(/open(/exec(/subprocess incl. unicode-escaped keys, benign
  "evaluation" passes. sanitize_float handles Decimal/Fraction/
  bytes/bool/None, FTZ below 1e-30, clamp +/-8. sanitize_block_deep
  cycle-safe, depth >500 collapses subtree to [0.0]. Atomic write:
  unicode/empty/overwrite exact, missing dir False no file, no
  .tmp leftover. Timeout returns fallback, does not kill thread.
  Track allowlist: name/gain[0,8]/pan[-1,1]/mute/solo/type/
  volume[0,1]/clips/plugins/enabled, strict types, unknown key
  rejected.
- Verifier key measurements: THD+N clean/bypass -113.22 dB,
  active -49.69 dB; CCIF linear -245.22 dB; SRC passband err
  -0.000 dB stopband -240.91 dB (FFT offline); ADAA RMS err
  1.6e-05 vs naive 0.000474; FDN ortho err 0.0 det -1.0.

## Known limits (honest reds)

- No DAW UI in hourly material: no timeline/tracks/mixer/piano/
  sequencer/transport. Engine + plugin lab only.
- C/C++ Windows, WASAPI/ASIO, MMCSS, minidump, RT alloc-0,
  loopback latency, full AES17 in C: UNVERIFIED (Linux only,
  workflow permission still blocks Windows CI).
- SRC is FFT offline, not RT; true-peak is FFT resample, not
  polyphase FIR. logcosh scalar-only; adaa_tanh/fold_adaa
  array-only. ADAA single-sample value is step-average by
  definition, not pointwise tanh.
- Square oscillator is sign(saw): PolyBLEP correction discarded,
  no alias benefit by design. Sine wave falls back to saw.
  PolyBLEP/BLAMP accuracy degrades at high f/sr: 4 kHz/48 kHz
  (f/sr 0.083) H3/H1 errors saw -19.6%, square +9.8%,
  triangle -15.9%; 220 Hz within 0.5%.
- FDN damping single one-pole per line, not RT60-fitted, no damp
  param. Phaser fixed 4 stages. Limiter hard clip, no lookahead.
  Raw SVF peaks at high Q. List params silently fall back to
  defaults (footgun). Stereo into FDN/chorus/param9 render is
  silently zeroed, mono required, not an error.
- Bridge: plugins/clips inner objects not schema-checked
  (list-only). Denylist false-positive on benign "open(" names is
  intentional. Depth-collapse exact boundary counting-dependent.
  File I/O non-RT only.
- Process: canonicals reverted to stubs between hours in the
  other AI's run; re-verify from hashes every time. Verifier
  docstring versions stale (v7/v6/v4 vs v8/v11/v6). Evidence was
  ZIP+JSON, no app save. Merge BLOCKED until C Windows proof
  and knee=0 gate added to verifier (repo lab already fixed).

## Decisions with recommended defaults

1. Square PolyBLEP: implement true two-discontinuity PolyBLEP
   square (correction at phase 0 and 0.5) as versioned change
   with new verifier gate (H3/H1 within 0.5% at 220 Hz, alias
   measured at 4 kHz). Default until then: keep sign(saw),
   labelled no-alias-benefit, never claim otherwise.
2. High f/sr oscillator: oversample oscillator 4x above
   f/sr > 0.02 (about 960 Hz at 48 kHz) with halfband decimation,
   gate H3/H1 error < 2% at 4 kHz. Default until then: document
   PolyBLEP/BLAMP as accurate below f/sr 0.02, degraded above,
   measured numbers above, no silent quality claim.
3. Bridge plugin/clip schema: versioned object schema (schema v3:
   plugin {id, version, params FLOWDAW_SYNTH_9_V1-checked}, clip
   {start, length, source}) with strict validation; v2 sessions
   still load, list-only check only for v2. Default: reject
   unknown inner keys in v3, never silently drop.
4. Stereo handling: explicit error, not silent zeroing. Mono-only
   processors raise/return named STEREO_NOT_SUPPORTED; stereo
   path added only as versioned feature with per-channel state
   and oracle. Default: fail loud, preserve input untouched.
5. SRC: polyphase Kaiser FIR, stopband >= 100 dB, ripple
   <= 0.01 dB, declared latency, swept-sine verified; FFT SRC
   stays offline-only labelled. True-peak: 4x polyphase FIR
   estimator, ceiling -1 dBTP default, labelled estimator.
6. Verifier: path-portable copy is now tools/flowdaw_verify.py
   (done, 74/3/0 reproduced). Next: add knee=0 at/below/above
   gate (78 gates), fix stale docstring versions, hash-pin
   canonicals at run start and FAIL on mismatch instead of
   trusting filenames. Default: any FAIL blocks merge, WARNs
   named, never hidden.
7. Canonical promotion: single-writer, hash-verified, hourly
   engine merge only after diff audit vs repo FlowDAW.py/bridge.py
   with oracle per adopted function. Default: repo files win
   where hourly regresses (knee=0 precedent).

## Manager 18-section summary integrated (2026-12-16 23:33 CET)

Manager clarification: the HOURLY material is FlowDAW. The
9-parameter set is FLOWDAW_SYNTH_9_V1 in all pushed FlowDAW files,
zero other-project references (grep-verified before push).

### 1. Project status / merge rule / canonicals

- Merge BLOCKED until Verify = 0 FAIL in C on Windows + RT
  alloc 0 + loopback latency + full AES17. Python 74 PASS /
  3 WARN / 0 FAIL is NOT merge.
- Canonicals hash-verified here 2026-12-16 against the extracted
  HOURLY zip (sha256sum, prefixes match Manager summary):
  - FlowDAW.py v8, 28502 bytes,
    3fe4e126ead6aff3119dd9cf2d154066e4147928b580238a7464d5f12765ad36
  - bridge.py v11, 12727 bytes,
    ef4ce9c578c9fa19bb4bc806d92929c0475773c182fe85d5750fb024ee2792e6
  - flowdaw_fx_lab.py (source plugin_lab.py) v6, 23702 bytes,
    c5527c80b1e963707105a7efd01a90b8c24f9d15c52e706e14893aa53978bc76
  - flowdaw_verify.py, 31064 bytes,
    0680262a214928b8769d1e608815ebbec589eddc9ecbcdff94eabbe4fe998612
- Root reverts to v3 stubs every hour in the other AI's run:
  backup, promote, re-verify from hashes. Here: repo is the
  single-writer canonical, hash-pin before trusting any import.

### 2. Maths foundations

Sampling, Nyquist, dB 20*log10, RMS, loudness law 6.02 dB per
doubling, true-peak, DFT, SRC FFT, THD, IMD CCIF, ESR/null,
Bark/ERB, pink 1/f, masking. RBJ full cookbook (LPF/HPF/BPF/
Notch/Peaking/LowShelf/HighShelf, w0, alpha, cos w0, normalised
b,a). TPT g=tan(pi*fc/fs), LP/HP/DC-blocker, DC tails ~3.36e-18,
sine at fc gain 0.7071067812. SVF, LR4 LP+HP=1.0, comb, pan
constant-power L^2+R^2=1, MS encode/decode err 0.0.

### 3. RBJ computed sweep

5 filter types x fc x Q with computed w0, alpha, b, a: actual
numbers, not just formulas. Queued as repo oracle (TODO-030).

### 4. Nonlinear DSP

tanh, safe F_tanh, logcosh stable |x|>20 -> |x|-log2, ADAA
(F(x_n)-F(x_{n-1}))/(x_n-x_{n-1}), fold, GRU zero-init, ADAA
measured 500 Hz / 1 kHz, fold const + sine.

### 5. Oscillators

Naive saw/square/triangle, PolyBLEP, PolyBLAMP, alias folding,
ideal H3/H1 saw 0.333, square 0.333, triangle 0.111. Measured
220 Hz within 0.5%; 4000 Hz saw -19.6%; 6000 Hz 0.1716 vs
0.3333, disclosed method limit at f/fs=0.125, not a hidden
FAIL. Square via sign(saw): no alias benefit by design.

### 6. Dynamics, the new FAIL

Static curve hard/soft knee, knee sweep. Expected
comp_static_db(-18,-18,4,0) = -18.0; measured ZeroDivisionError
in both hourly files (divides by 2*knee, no knee==0 branch).
Neighbours pass; verifier misses it (C07 uses knee=6). Fix =
versioned hard-knee branch + new gate. Status: fixed in repo
flowdaw_fx_lab.py, oracle at/below/above (TODO-001 done,
TODO-002 gate queued). Sidechain HPF, envelope
alpha=exp(-1/(tau*fs)), GR, attack/release measured.

### 7. Filters in chain

Ladder k=res*4, halfband 127-tap, sinc, render_chain vs
StatefulRenderChain block-invariance diff 0.0, sr-threaded chain.

### 8. FDN

A=(2/N)J-I, delays [1557,1617,1491,1422], Householder matrix,
first taps 0.0625 x4, DC theory 0.125/(1-fb), Schroeder EDC
-5 to -35 dB fit, RT60=-60/m; fb 0.65 slope -117.323 dB/s ->
0.5114 s; fb 0.9 slope -28.829 dB/s -> 2.0812 s.

### 9. FLOWDAW_SYNTH_9_V1

9 params all [0,1], dict-required, validation errors, cutoff
map fc=20*1080^cutoff (0.5 -> 657.27 Hz), resonance
Q=0.5+9.5*res, limiter hard clip +/-1.0, process vs render
oscillator difference, extremes all-0 / all-1.

### 10. Chorus / Phaser

Chorus fractional delay + LFO; phaser 4x allpass; measured
depth/rate/silence/DC/hostile.

### 11. Bridge

Strict v2, tempo 20-300 bool-rejected, denylist decoded
unicode escapes, eval( vs evaluation distinction, open(
false-positive tradeoff, track allowlist, gain/pan/volume/
mute/solo/enabled boundaries, plugins/clips list-only,
sanitize clamp [-8,8], FTZ 1e-30, cycle-safe, depth >500 ->
single 0.0, atomic UTF-8 no .tmp, timeout does not kill thread.

### 12. Verify / Log / Memory

77 gates, 74 PASS / 3 WARN / 0 FAIL, WARNs A05/A08/X01, C17
promotion trap, gap C07 misses knee=0. Reproduced here after
path fix, stdout hash identical to recorded hash.

### 13. C / Windows EXE / RT / AES17 / VST3

C++20 framework-free core + thin iPlug2 wrapper, parity required
for every Python fix. WASAPI/ASIO/MMCSS/minidump/RT alloc 0/
loopback/AES17/VST3 host proof: all UNVERIFIED.

### 14. Deploy

FlowDAW deploy is done at https://flowdaw.github.io/ (own
organisation, own repo, automatic verified pushes with live
read-back). No domain purchase or DNS step in this queue.

### 15. TODO-001..040 mapped to continuous build

Status key: done = verified in repo/live; blocked = external
gate named; queued = slice in hourly continuous build.
DAW slices: S1 transport, S2 timeline, S3 tracks, S4 mixer,
S5 piano, S6 sequencer/drums, S7 import, S8 meters,
S9 export, S10 save/load. Engine slices: E1 verifier,
E2 oscillator, E3 bridge, E4 SRC/limiter, E5 stereo,
E6 C port, E7 Windows/RT proof.

| TODO | Item | Slice | Status |
|---|---|---|---|
| 001 | knee=0 hard-knee fix | E1 | done, oracle 18/18 |
| 002 | verifier knee=0 gate (78 gates) | E1 | queued |
| 003 | C port plugin lab parity | E6 | queued |
| 004 | C port bridge parity | E6 | queued |
| 005 | Windows compile CI | E7 | blocked, Workflows permission |
| 006 | WASAPI device path | E7 | blocked, Windows proof |
| 007 | ASIO (terms check first) | E7 | blocked |
| 008 | MMCSS Pro Audio | E7 | blocked, Windows proof |
| 009 | minidump local-only | E7 | blocked, Windows proof |
| 010 | VST3 FL Studio proof | E7 | blocked, Windows + host |
| 011 | PolyBLEP square true two-discontinuity | E2 | queued |
| 012 | PolyBLEP high-f oversample 4x | E2 | queued |
| 013 | Bridge plugin/clip schema v3 | E3 | queued |
| 014 | Stereo silent-zeroing -> explicit error | E5 | queued |
| 015 | FDN RT60-fitted damping | E2 | queued |
| 016 | List-params silent fallback footgun | E3 | queued |
| 017 | Duplicate-key strict JSON | E3 | queued |
| 018 | Root revert fix, hash-pinned promotion | E1 | done, repo canonical |
| 019 | Verifier docstring versions | E1 | queued |
| 020 | Polyphase Kaiser SRC | E4 | queued |
| 021 | Lookahead true-peak limiter | E4 | queued |
| 022 | Stereo path per-channel state | E5 | queued |
| 023 | RT alloc-0 proof | E7 | blocked, Windows proof |
| 024 | Loopback latency measure | E7 | blocked, Windows device |
| 025 | Full AES17 in C | E7 | blocked, Windows compile |
| 026 | EXE packaging single-file | E7 | blocked, CI permission |
| 027 | Deploy own site | - | done, flowdaw.github.io live |
| 028 | Hourly continuous build | - | done, hourly cron |
| 029 | Hourly engine diff audit vs repo | E1 | queued |
| 030 | RBJ computed sweep oracle | E2 | queued |
| 031 | Maths foundations reference doc | E2 | queued |
| 032 | Transport play/stop/loop/tempo | S1 | done web-2, oracle 50/50 |
| 033 | Timeline clips/zoom/snap | S2 | clips/ruler/seek/snap done web-2, zoom queued |
| 034 | Tracks audio/MIDI, arm/mute/solo | S3 | audio tracks done web-2, MIDI queued |
| 035 | Mixer fader/pan/sends/meters | S4 | queued |
| 036 | Piano roll | S5 | queued |
| 037 | Step sequencer + drums | S6 | queued |
| 038 | Import WAV/MIDI hostile-safe | S7 | queued |
| 039 | Meters + export mixdown TPDF | S8/S9 | queued |
| 040 | Save/load session strict bridge | S10 | queued |

### 16-18. Extra sweeps + reproduction

Pan, loudness, LR4, Nyquist, FDN, FLOWDAW_SYNTH_9_V1, SVF, envelope,
dB, wavelength, sanitize/schema/track sweeps recorded in the
hourly record. Reproduction anchors kept: knee crash input
comp_static_db(-18,-18,4,0); PolyBLEP 6 kHz H3/H1 0.1716 vs
0.3333; FDN DC 0.125/(1-fb); cutoff 0.5 -> 657.27 Hz; bridge
denylist/sanitize/atomic/timeout probes in section 11. Next
hour checklist: hash-pin canonicals, run verifier, never hide
FAIL, merge stays BLOCKED until section 1 gates pass.
