# FlowDAW Orchestrator — distilled 2026-12-16

Source: Manager HTML Hierarchical Signal Processing Orchestrator &
Modular DSP Prototypes V1 (59,362 bytes). Secrets scan clean
("token" = RVQ conditioning only). Simulation receipts in source are
not audio proof; DAG simulator numbers are illustrative.

## Genuine additions mapped to slices
- L0-L3 hierarchy: RT/offline transport, analyzers+token/RVQ fallback
  bridges, masking budget + master/slave DAG, firewall+rollback+export.
  QUEUED as DAW engine architecture; contracts (TransportContext,
  StageReceipt, MasterLaw veto, SlaveStage) adopted as design.
- Masking budget alpha=0.3 power-law summation: DONE corrected slice
  flowdaw_orchestrator.py, oracle tests/test_orchestrator.py 15/15.
- Master/slave veto laws + strength grid + rollback receipts: QUEUED,
  only-improving gate pattern already in build.
- Fermi-Dirac occupancy exciter 2-8 kHz: headroom function DONE in
  slice; spectral exciter QUEUED behind firewall audit.
- Bark firewall audit + rollback: DONE corrected (24 bands).
- ISO226-weighted TPDF: BLOCKED licence check; shaped dither caution,
  plain seeded TPDF remains export default.
- Token/RVQ fallback bridges: QUEUED, latency accounting required,
  fallback profile on missing/noisy conditioning, never silent.
- DAG step simulator contracts: design adopted, receipts labelled
  simulation, not proof.

## Corrections in writing
- 25 Bark in source vs 24 critical bands: corrected to 24; source
  audit silently ignored wrong-size delta arrays, ours raises.
- Source power_law_masking_budget returned a constant for every bin
  despite per-bin claim; ours is per-band Schroeder spreading.
- Fermi-Dirac is a logistic metaphor, not physics.
- alpha=0.3 house constant, needs measurement before claiming law.
- Source shaped-dither FFT truncates to one block and hard-clips,
  not a true-peak limiter; not adopted.
- Source AtomicSnapshotSlot double-buffer is racy (writer can lap
  reader); use SPSC/triple-buffer with sequence, per RT rules.
- Source optimizer midpoint picks weaker passing strength; ours will
  pick strongest passing, then refine.
- Density xcorr floors 0.97/0.94/0.90 are house gates, labelled.
