# FlowDAW — Godmode Skills Reference, distilled delta-only (2026-12-17)

Source: Manager file `godmode-skills-reference.md`, 25,684 bytes,
562 lines, sha256
`ad4290f68fc353e437bdc27edde62c3be7e1c905613c67f834416c3bd8a6f9f3`.
Secrets scan clean (no keys/tokens/passwords/emails; only 2 public
URLs: json-schema.org, jsdelivr Tesseract CDN). Read fully; only
genuine additions vs already-adopted law are recorded here. Already
adopted, not re-adopted: signal hierarchy, RAG/BIE routing, SafeBoot
(built, web-4), prompt contracts, evidence law, constitutional
method, Council/T3, Bark 24-band + Schroeder spreading, multi-system
sim + residual null (built in `flowdaw-validation.js`, 45/45).

## Implemented slice (this distillation)

- **JSON DAG routing planner** — `flowdaw-dag.js` +
  `tests/test_dag.mjs` **21/21 PASS** (oracle RED first: module
  missing, exit 1). Pure function: schema-shape checks plus what a
  schema cannot express — unique ids, known inputs, no self-loop /
  duplicate inputs, cycle detection naming the nodes, deterministic
  topo order (input-order tie-break), parallel layers (longest-path
  depth), critical-path latency from `params.latencySamples`.
  Fail-closed on hostile input (caps 512 nodes / 16 inputs, NaN
  params rejected). Not yet wired into `index.html`; wiring is a
  separate slice with its own oracle. No audio rendered by this
  module — a plan is not playback.

## Genuine additions queued

1. **WAM 2.0 as an export/host target** (concept only). A real WAM
   needs a descriptor JSON, a `WebAudioModule` constructor
   (`isWebAudioModuleConstructor`, `createInstance`), a `WamNode`
   and a worklet `WamProcessor` — the DAG planner above is the
   routing layer such a host would consume. Licence: WAM API/SDK
   are MIT (npm metadata / WAC-2022 paper); SDK bundles ringbuf.js
   under MPL-2.0 file-level — check before vendoring anything.
   QUEUED behind DAG wiring; no dependency taken.
2. **Chebyshev waveshaping** `y = Σ w_k T_k(x)` for targeted
   2nd/3rd harmonic warmth. QUEUED as DSP slice with oversampling/
   ADAA and DC handling (see corrections).
3. **Hilbert-quadrature side widening** `L=M+S+g·Sq, R=M−S−g·Sq`.
   Mono algebra cancels exactly; finite-FIR Hilbert ripple/latency
   must be measured. QUEUED behind correlation/mono oracle.
4. **YIN pitch + sub-sine + transient-noise augment** as an offline/
   worker analysis idea, not as supplied (see corrections). QUEUED.
5. **CMA-ES offline candidate search** with Bark/LUFS/crest fitness.
   Weights in source are arbitrary house numbers; the already-queued
   error-routing-vs-tournament A/B decides. QUEUED, no new claim.
6. **Skills-reference matrix format** (domain | method | impl |
   failure+recovery) adopted as an index shape only, with one added
   column this project requires: status/evidence anchor, because the
   source matrix lists implementation files that do not exist —
   an index must never read as a fake inventory.

## Corrections in writing (before any code)

1. **"WAM 2.0-compliant JSON DAG schema" is false as stated.** A
   schema is not compliance (see queued 1), and JSON Schema cannot
   express acyclicity, id uniqueness or input existence. The schema
   also lacks `additionalProperties:false`, param ranges, port
   types/arities and latency. Our planner checks the graph
   properties itself.
2. **Supplied worklet violates its own RT claim.** `estimatePitch()`
   runs on the audio thread every 256 samples: 512×512 ≈ 262k
   multiply-adds per hop (≈49M/s at 48 kHz) inside `process()`,
   contradicting the text's "FFT/Bark/optimisation offloaded to
   Workers". Allocation-free ≠ real-time-safe. YIN there is also
   simplified: no parabolic interpolation, first-dip threshold,
   `tau>4` admits ~9.6 kHz "pitch" at 48 kHz, no f0 range gate.
3. **Sub-synth is not phase-locked** (free-running sine at detected
   f0, gain ×1.4 envelope): beating/cancellation vs the real
   fundamental, possible clipping, no limiter/DC block. Envelope
   and click-decay coefficients are per-sample constants, so
   behaviour changes with sample rate. Transient noise is white,
   not "band-limited" as claimed; PolyBLEP appears in the matrix
   but nowhere in the code. `cleanBass = x − lp2` is a crude
   complementary high-pass with unmeasured phase.
4. **Chebyshev exact-harmonic claim holds only for a unit-amplitude
   sine.** For arbitrary signals/amplitudes, `T2` injects DC
   (`2x²−1`), harmonics are not exact, and the polynomial still
   aliases above Nyquist — oversampling/ADAA is mandatory, not a
   matrix footnote. DC blocking required.
5. **Hilbert widening mono proof is algebra, not measurement.**
   `L+R = 2M` (note the ×2 scaling), and a real FIR Hilbert adds
   ripple, latency (PDC owed) and imperfect quadrature at band
   edges. "100% mono compatible" must be an oracle result, not a
   formula claim.
6. **Bark edges list = 25 edges / 24 bands, top edge 15.5 kHz** —
   energy above 15.5 kHz is unbanded; state that or extend. Fitness
   weights (0.35/0.35/0.30), crest score (rewards higher crest up
   to baseline, gameable) and Bark normalisation (`/24·6 dB`) are
   house constants, not psychoacoustic law. Example `lufs_target
   −9.0` is a genre choice, not a default to import.
7. **`.fmx` example is a sketch, not a format.** Its base64 decodes
   to the literal placeholder text
   `…evolution_state_base64_covariance_matrix`; "<15 KB" is
   unproven once a real CMA-ES covariance is stored; runtime
   heuristics are untyped strings (`"limiter_drive -= 0.3"`) —
   code-as-data with undefined variables, no bounds, no
   idempotence. If adopted: typed rules, bounded deltas, schema
   version gate. (`.fmx` worklet-export unknown already recorded
   in FLOWDAW-VALIDATION.md, BLOCKED on Mac hardware.)
8. **Residual thresholds are house defaults.** `g_match` is RMS
   matching, not LUFS matching as the text says; division by a
   silent mastered signal is unguarded; `ΔRMS > −6 dB` can be a
   legitimate master, not proof of over-processing. Already-built
   harness labels these correctly; no change.
9. **SafeBoot React sketch is weaker than the built version** and
   contains a real bug: ESM `import` declarations hoist above the
   error-handler registration, so handlers do not install "before
   any framework imports evaluate"; the shell uses hooks despite
   the "zero top-level hooks" claim; crash counter clears after
   5 s, so a crash at 6 s never trips the watchdog; `localStorage`
   access can throw; fault list is unbounded. Built web-4 version
   stands; nothing imported from the sketch.
10. **Prompt contract (§2.4) is a subset of existing law**
    (constitutional method + evidence law + "WHAT I DID NOT
    VERIFY" already mandatory). No new mechanism.

## Licences (named code/skills; nothing copied)

- WAM API/SDK: MIT; bundled ringbuf.js MPL-2.0 (file-level) —
  verify pinned versions before any vendoring.
- LangChain / langchain-ollama: MIT. `langchain_community` (used
  by the source RAG code) was sunset in 2026 and its package
  metadata no longer reads MIT — do not build on it without a
  pinned-version licence check. Chroma: Apache-2.0. Ollama: MIT.
  `nomic-embed-text`: Apache-2.0. `llama3`: Llama Community
  License (restrictions; not OSI) — per-model check required.
- Tesseract.js / tesseract.js-core / tessdata: Apache-2.0, but the
  source loads it from a CDN with no SRI pin and fetches worker/
  core/language data at runtime — not offline, not private as
  written. React: MIT.
- All DSP formulas used here (DAG/Kahn, Chebyshev recurrence,
  Hilbert, Bark/Schroeder, YIN) are published mathematics;
  implementations are ours, clean-room.

## Honest reds

- DAG planner is verified as a pure function only; not wired into
  the page, renders no audio, WAM host/export not built.
- Chebyshev/Hilbert/YIN/CMA-ES slices are queued, not built.
- Manager PC retest remains deciding proof for audible playback.
