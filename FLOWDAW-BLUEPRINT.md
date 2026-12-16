# FlowDAW Blueprint — Universal AI DAW delta map

Manager blueprint 2026-12-16 23:45 CET, distilled delta-only. Hierarchy,
DDSP principles and dataset licence basics already covered in
FLOWDAW-KNOWLEDGE.md / FLOWDAW-PART3.md; only genuine additions mapped
here. Standalone FlowDAW only, never combined with other projects.

## Genuine additions, slice-mapped

| Addition | Slice | Status |
|---|---|---|
| Noise-first modal resonator synth: noise excites RBJ bandpass modes, MIDI f = 440*2^((n+bend-69)/12), voice stealing, velocity | flowdaw_modal.py + tests/test_modal.py 13/13 (freq exact, ring peak 440 Hz, decay, Q-ring ordering, stealing, seeded determinism, hostile finite) | DONE (Python oracle); AudioWorklet port QUEUED |
| Batch WAV stem slicer: DC removal, silence trim, peak norm, onset detection + pre-onset lookahead, zero-cross snap, raised-cosine fades, timbre auto-tag, JSON/CSV manifest | slicer module + synthetic onset oracle | QUEUED |
| DDSP-style inverse spectral fitter (candidate configs vs target multi-band spectrum) | offline fitter, spectral-distance oracle | QUEUED, offline only |
| 2D latent manifold + bilinear morph between preset anchors | morph UI + interpolation oracle (endpoints exact, midpoint bounded) | QUEUED |
| HITL active learning: rank slices by boundary/SNR/similarity uncertainty, accept/reject/relabel, class balancing | curation queue + manifest labels | QUEUED |
| Pareto optimiser: spectral similarity vs headroom vs correlation, non-dominated set | optimiser + dominance oracle | QUEUED |
| Counterfactual sweeps: drive/Q/width/wet perturbation, safety margins held | sweep harness + margin oracle | QUEUED |
| Curriculum hard-synthesis for underrepresented classes | gated on licensed dataset + leakage audit | BLOCKED (no licensed dataset yet) |
| Leakage audit: stratified train/val/test, KL divergence, cross-split near-duplicate cosine | audit tooling | QUEUED, required before any training |
| Dual-convolver click-free IR swap, Lissajous/correlation metering, 16-step sequencer, Web MIDI + learn | DAW slices S5/S6 + meter slice | QUEUED |

## Corrections in writing

- "Lock-free AudioWorklet noise" is just per-sample generation on the
  audio thread; lock-free refers to parameter queues, not the noise.
- Modal resonator pitch is the filter centre; perceived pitch needs
  harmonic mode stacks, single mode = sine-like ring (measured peak
  exact, decay set by Q). Blueprint implies full instrument; slice
  proves one mode + voice bank only.
- Frontier-model lessons (Riffusion/Suno/Udio/Lyria internals) are
  UNVERIFIED public-architecture summaries; usable as UX/structure
  inspiration only, no weights, no copied code, no scraped music.
- SSM/Mamba + attention hybrid is a research direction, not a
  browser real-time default; classic DSP remains the product.
- One-click auto-mix/master claims require measured only-improving
  gates (Part 3 invariants), never unconditional.

## Dataset licence hygiene (verify per asset before use)

- Slakh2100, GuitarSet, MusicNet: CC BY 4.0 candidates, attribution,
  per-collection terms rechecked at download.
- FMA: per-track CC, filter CC0/CC BY/CC BY-SA only.
- MUSDB18-HQ, MedleyDB, MoisesDB: research/non-commercial,
  benchmark use only, never shipped or trained into product.
- MTG-Jamendo, MusicCaps: check exact terms before redistribution.
- Ledger rule: no licence proof per file = no training, no shipping.
