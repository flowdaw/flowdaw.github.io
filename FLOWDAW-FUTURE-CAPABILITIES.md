# FlowDAW Future Capabilities — distilled queue

Source: Manager file FUTURE_PROMPTS_valuable_info.txt, 2026-12-16.
Correction in writing: file claims 100 capabilities, shipped file contains
82 lines / capabilities 1-40 only (sections 1-2). Capabilities 41-100 are
absent, not invented here. Distillation method: read fully, verify claims,
correct errors, genuine additions only, oracle-gated slices, no fake claims,
licences checked, projects separated.

## Mapping (1-40)

| # | Capability | FlowDAW slice | Status |
|---|---|---|---|
|1|Multi-repo impact analysis|repo graph check before push|QUEUED|
|2|Sandbox edge/race/leak tests|hostile suites exist, extend|PARTIAL|
|3|Deterministic build/lint gates|verifier 74/3/0, CI blocked Workflows|PARTIAL|
|4|AST refactoring|manual, no auto-merge|QUEUED|
|5|Performance profiling|block timing oracle|QUEUED|
|6|Shader/Metal optimisation|not FlowDAW web/native yet|DEFERRED|
|7|Memory/pool leak audit|RT alloc proof, Windows blocked|BLOCKED|
|8|API schema/SDK sync|session schema v3|QUEUED|
|9|Migration codemods|rename map done 2026-12-16|DONE pattern|
|10|Incident root-cause|error log + build log|PARTIAL|
|11|Regression bisect|hash-pinned canonicals|PARTIAL|
|12|Security/dependency triage|secrets scan each push|PARTIAL|
|13|Architecture diagrams from code|ARCHITECTURE.md manual|QUEUED|
|14|CLI orchestration + approvals|approval cards system gate|DONE pattern|
|15|Mock/synthetic fixtures|seeded demo tone, synthetic labelled|PARTIAL|
|16|Test flakiness quarantine|repeat-run determinism gates|PARTIAL|
|17|Documentation drift detection|README vs code audit slice|QUEUED|
|18|Agent evaluation harness|verifier/verifier-of-verifier|PARTIAL|
|19|Context compaction/handoff|BUILD-LOG fragments, T3 journal|DONE pattern|
|20|Local-to-cloud model routing|not available, single model family|UNVERIFIED|
|21|Arrangement/section mapping|timeline slice S2+ analysis|QUEUED|
|22|Chord/bassline ideation|piano slice, advisory only|QUEUED|
|23|Harmonic clash/key drift|analysis oracle, soft prior|QUEUED|
|24|Drum groove/micro-timing|sequencer slice|QUEUED|
|25|Stem separation strategy|licence-gated, post-v1, no scraped data|DEFERRED|
|26|Dereverb/room cleanup|only-improving gate|QUEUED|
|27|Low-end phase/mono diagnostics|Stage 2 crossover + correlation|PARTIAL|
|28|M/S stereo imaging plan|Stage 6 Space, honest no-op until real|PARTIAL|
|29|Dynamic EQ/resonance taming|Stage 3 EQ slice|QUEUED|
|30|Gain-staging/headroom audit|-6 dB headroom first|QUEUED|
|31|Loudness/true-peak verification|BS.1770 exact, TP FIR queued|PARTIAL|
|32|Reference-track comparison|reference slot, only-improving|QUEUED|
|33|Synth patch blueprints|FLOWDAW_SYNTH_9_V1 lab|PARTIAL|
|34|Automation lane planning|timeline/automation slice|QUEUED|
|35|DAW template/routing|tracks/mixer slices S3-S4|QUEUED|
|36|Sample catalog/tag/key/BPM|import slice, Manager music untouched|QUEUED|
|37|Lyric rhyme/meter analysis|advisory tool, not engine|DEFERRED|
|38|Vocal double/harmony arrangement|advisory, vocal slice|DEFERRED|
|39|Release metadata checklist|export slice metadata|QUEUED|
|40|Live/DJ harmonic mixing|BPM/key analysis advisory|DEFERRED|

## Genuine additions adopted
Documentation-drift oracle, architecture-from-code diagram, arrangement
energy curve, harmonic-clash soft prior, sample cataloguing on import,
release metadata checklist at export. Rest already in queue or partial.

## Rejected / corrected
- 100 capabilities claim: only 40 present.
- Model routing: unavailable here, do not claim.
- Stem separation: licence/data gates, post-v1.
- Advisory ideation never auto-applies without only-improving gate.
