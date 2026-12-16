# FlowDAW Full 2000 Details — distilled queue

Source: Manager-supplied other-AI document, 309,038 bytes, 4,050 lines,
18 sections, numbered details 1–2000. Honest count: details 1020–2000
are 981 templated extra-maths fill lines (per-frequency w0/sin/cos/g
values); substantive content is details 1–1019. Page/detail count is
not evidence; measured anchors below are.

Separation: this is FlowDAW material. Other-project tabs, domain and
referral material in the source are excluded from this repo. The
9-parameter set is renamed FLOWDAW_SYNTH_9_V1 here. Zero other-project
references in pushed files, grep-verified.

## Cross-checks performed 2026-12-16

- Canonical hashes match source exactly: FlowDAW.py v8 `3fe4e126ead6`,
  bridge.py v11 `ef4ce9c578c9`, plugin_lab.py v6 `c5527c80b1e9`,
  verifier `0680262a2149`.
- Verifier 74 PASS / 3 WARN / 0 FAIL reproduced exactly after path fix
  (see FLOWDAW-KNOWLEDGE.md), stdout hash identical to source record.
- Knee=0 crash: fixed in repo `flowdaw_plugin_lab.py`,
  `comp_static_db(-18,-18,4,0) == -18.0` measured. Hourly canonicals
  still crash; do not re-adopt them over repo files without diff audit.
- Merge rule stands: BLOCKED until C++ on Windows verify 0 FAIL +
  RT alloc 0 + loopback latency + full AES17. Python 0 FAIL is not merge.

## Measured anchors (source, spot-verified where noted)

- THD+N clean/bypass -113.22 dB, active -49.69 dB; CCIF linear
  IMD -245.22 dB; SRC passband err ~0 dB, stopband -240.91 dB
  (FFT offline, not RT); ADAA RMS 1.6e-05 vs naive 4.74e-04.
- WARN A05 CCIF ADAA IMD -54.87 dB (expected saturator behaviour);
  A08 ADAA sample-aligned err 0.0317 = 0.5-sample delay, informational;
  X01 C++ Windows UNVERIFIED.
- PolyBLEP H3/H1: 220 Hz within 0.5% of ideal (saw/square 0.333,
  triangle 0.111); 4 kHz saw -19.6%; 6 kHz 0.1716 vs 0.3333,
  disclosed f/fs=0.125 method limit. Square sign(saw): no alias benefit.
- FDN delays [1557,1617,1491,1422], Householder (2/N)J-I, first taps
  0.0625 x4, DC steady 0.125/(1-fb) (fb 0.7 -> 0.833333), RT60 via
  Schroeder EDC -5 to -35 dB fit (fb 0.65 -> 0.5114 s, fb 0.9 -> 2.0812 s).
- FLOWDAW_SYNTH_9_V1 cutoff map fc = 20*1080^cutoff (0.5 -> 657.27 Hz),
  resonance Q = 0.5+9.5*res, limiter hard clip +-1.0 (not lookahead).
- Bridge strict v2: tempo 20–300 bool-rejected, decoded denylist
  (eval( hit vs evaluation OK), sanitize clamp [-8,8], FTZ 1e-30,
  cycle-safe, depth >500 collapses to single 0.0, atomic UTF-8 write
  no .tmp leftover, timeout returns fallback, does not kill thread.
- StatefulRenderChain block-invariant diff 0.0 (512/1024/997 chunks);
  stateless render_chain not block-invariant by design.
- Root-revert trap: other-AI root canonicals revert to v3 stubs hourly;
  promote-then-verify, hash-check first. Our repo is single-writer,
  hash-pinned, so trap does not apply here; keep the discipline.

## Reproduction commands (adapted, separation-safe)

- Hashes: `sha256sum FlowDAW.py bridge.py plugin_lab.py flow_verify_hourly.py`
  against canonical short hashes above.
- Knee: repo lab returns -18.0; hourly canonicals raise ZeroDivisionError.
- PolyBLEP 6 kHz saw H3/H1 ~0.1716, not 0.3333 without oversampling.
- FDN DC fb 0.7 long window -> 0.833333.
- Bridge: session_id `evaluation-x` OK, `eval(` DENYLIST_HIT;
  sanitize bool -> 0.0; depth 600 -> [0.0].
- Atomic write unicode roundtrip exact, missing dir -> False.
- Timeout slow 0.30 s / limit 0.05 s -> (False, fallback, ~0.05 s).

## TODO-001..040 mapped to continuous build

Status: DONE / QUEUED / BLOCKED (external gate) / EXCLUDED (separation).

- 001 knee=0 fix + gate: DONE in repo lab + oracle; verifier gate QUEUED.
- 002 C++ parity port: QUEUED (diff audit of hourly engine first).
- 003 Windows compile/verify/RT/loopback/AES17: BLOCKED Workflows
  permission for flowdaw org, then CI; Manager PC proof after.
- 004 WASAPI, 005 ASIO, 006 MMCSS, 007 minidump: QUEUED native slices,
  proof BLOCKED on Windows.
- 008 VST3 FL Studio proof: BLOCKED Windows + Manager host test.
- 009 square oscillator decision: DEFAULT true two-discontinuity
  PolyBLEP square + gate, QUEUED.
- 010 PolyBLEP high-f decision: DEFAULT 4x oversampled osc above
  f/fs 0.02 + gate, QUEUED.
- 011 bridge plugin/clip schema: DEFAULT schema v3 objects, QUEUED.
- 012 stereo zeroing: DEFAULT explicit error, then stereo path (032).
- 013 FDN RT60: keep Schroeder EDC fit, document target per fb, QUEUED.
- 014 non-dict params: DEFAULT raise TYPE error, version bump, QUEUED.
- 015 duplicate key: keep JSON_ERROR, document, DONE as decision.
- 016 root revert: not applicable to this repo; single-writer +
  hash-pin discipline adopted, DONE.
- 017 verifier docstring: check in repo tools copy, QUEUED small.
- 018 polyphase SRC, 019 FDN/PARAMS_9 freeze C++, 020 true-peak FIR,
  021 ADAA C++, 022 filters C++, 023 bridge C++ parity: QUEUED native.
- 024 other-project deploy: EXCLUDED from FlowDAW repo.
- 025 app save: superseded by repo + evidence files, DONE as decision.
- 026 new verifier gates (knee, oversampled osc, schema, stereo,
  RT60, list params, duplicate key): QUEUED with each slice.
- 027 manual audio tests: QUEUED, Manager PC/browser reports become FAILs.
- 028 blind A/B AI vs classic: QUEUED, AI OFF default, must beat classic.
- 029 deep research legal-only: QUEUED, classic DSP first, no copied
  weights/code.
- 030 seven-tier DAW: QUEUED as FlowDAW standalone DAW slices
  (transport/timeline/tracks/mixer/piano/sequencer/import/meters/
  export/save-load), telemetry measured only.
- 031 lookahead limiter: QUEUED, replaces hard clip, version bump.
- 032 stereo path: QUEUED after 012.
- 033 RT alloc 0 proof, 034 loopback, 035 AES17: BLOCKED Windows.
- 036 VST3/CLAP/standalone wrapper thin host glue: QUEUED.
- 037 Windows EXE packaging/signing: QUEUED, signing Manager gate.
- 038 other-project website: EXCLUDED. 039 single FlowDAW app at
  flowdaw.github.io: DONE as home, DAW slices QUEUED.
- 040 hourly continuous build: DONE, hourly cron running, automatic
  pushes with live read-back.

## Honest reds

No DAW interface in source material; engine + plugin lab + bridge only.
C++/Windows/WASAPI/ASIO/MMCSS/minidump/RT/loopback/AES17/VST3 all
UNVERIFIED. FFT SRC and FFT true-peak are offline only. Hard-clip
limiter, silent stereo zeroing, list-only plugin/clip schema remain
until queued slices land. Manager PC retest is deciding proof.
