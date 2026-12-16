# FlowDAW — Standalone DAW (engine verified, DAW building)
## Honest status
- Tests: Python contract/hostile/second-pass/AES17-style all PASS (see tests/evidence.txt; it includes formula-arithmetic and tautological null/bypass checks, so it is not full Contract 3.x coverage). C++ compiles warning-clean (g++ C++20 -Wall -Wextra -Wpedantic -Wconversion -Wshadow -Werror) and `--verify` PASS offline on Linux 2026-12-16, ASan/UBSan/LSan clean. Windows/MSVC/WASAPI proof still UNVERIFIED.
- C++ EXE: Windows build UNVERIFIED. Build on Windows with build_windows.bat (static CRT, warnings as errors, deletes stale exe first, verify failure = nonzero exit).
- Merge: BLOCKED (policy, not enforced in repo) until Windows C++ verify 0 FAIL plus RT-alloc proof, loopback latency, WASAPI/ASIO, MMCSS and minidump are verified. Tier 7 ceiling is a hard clip, NOT a true-peak limiter; clipped samples are counted and reported. ADAA1 is stateful (0.5 sample declared latency). Tier 6 is a no-op (mono build; MS helpers and Python FDN exist but are not in the chain).
- SRC stopband (Python taps 256, cutoff 0.125): passband 0-0.10 ripple <0.001 dB, stopband 0.15-0.5 max -105.8 dB measured by numpy FFT, hard-gated in tests/test_aes17.py. THD+N/CCIF/SMPTE measured and hard-gated there. ADAA alias level: UNVERIFIED, no alias-product measurement exists. No scipy cross-check.
- Python and C++ renders are NOT bit-identical (different dither RNGs and stage details); determinism holds within each implementation on one platform. Python reference allocates per sample and is not a real-time path.
- Rules that cannot be met here, why, and stop: see CONTRACT_COMPLIANCE.md.
## Engine web surface
`index.html` is FlowDAW: DAW transport/timeline/4 tracks live (play/pause/stop/loop, BPM, bars/beats ruler, playhead, clips with waveform, mute/solo/arm, click seek, space), plus engine signal chain stages 0-7 (Stage 6 Space no-op and Stage 7 Output hard ceiling labelled honestly). Mixer/piano not yet built; do not call this a complete DAW yet, verify meter, download processed 16-bit TPDF WAV. Headless test: `node tests/test_web.mjs`. To publish: repo Settings -> Pages -> deploy from branch `main`, folder `/ (root)`; expected URL https://flowdaw.github.io/ (Pages enable is a repo-owner setting).
## Build Windows
Double-click build_windows.bat (add /nopause for automation). Or in a VS developer prompt: `cmake -S . -B build -DCMAKE_BUILD_TYPE=Release` then `cmake --build build --config Release` (static CRT is set in CMakeLists.txt).
## Windows CI
`.github/workflows/windows-build.yml` is prepared locally but has NOT landed: pushing workflow files is refused until the Muse GitHub App is granted Workflows permission for the flowdaw organisation, or the file is pasted in via the GitHub web UI. Until a workflow run passes, the Windows exe remains UNVERIFIED.
## Build Python EXE (no C++ compiler)
PowerShell: `pip install pyinstaller; pyinstaller --noconfirm FlowDAW.spec; .\dist\FlowDAW.exe --verify`
The Python executable is an offline reference build, not a real-time audio engine or proof of the C++ Windows build. Note the Python and C++ exes share the name FlowDAW.exe; only the --verify output text differs.
## Run
Double-click `FlowDAW.exe` (no arguments): runs `--verify`, renders `FlowDAW-demo.wav` beside the exe, shows results, waits for Enter.

`.\FlowDAW.exe --help` / `.\FlowDAW.exe --verify` / `.\FlowDAW.exe --render out.wav --freq 997 --freq2 4013 --amp 0.73 --gain-db -0.25 --seconds 2`
Ranges: freq [0,24000), amp [0,1], gain-db [-60,24], seconds (0,3600]. Render writes via temp file + rename; existing files are preserved on failure, clipped samples are reported.
## Files
- src/dsp_contract.h - DSP primitives (float64), validated init, formulas with sources; no Tier 6, no SRC implementation (kaiser_beta only)
- src/logger.h - SPSC ring of fixed records (1023 usable of 1024) + severity enum + dropped counter. No logger thread, JSON formatting, rate-limiting, or consumer implemented
- src/engine.h - sample-by-sample Tier chain; block size declared but unused; no total latency computed
- src/main.cpp - offline streaming render + C++ verify (offline checks)
- FlowDAW.py - Python reference CLI/renderer with related formulas
- flowdaw_session.py - session JSON allowlist parser + atomic text write (bridge.py is a backwards-compatible alias)
- flowdaw_fx_lab.py - FX Lab primitives: oscillator, filter, saturation, compressor, chorus, phaser, FDN (flowdaw_plugin_lab.py alias)
- FLOWDAW-KNOWLEDGE.md / FLOWDAW-2000-QUEUE.md - distilled knowledge and TODO queue
- RENAMES.md - rename map 2026-12-16
- tests/ - contract, hostile, second-pass regression, AES17-style measurements
- ARCHITECTURE.md - signal flow and invariants as implemented
