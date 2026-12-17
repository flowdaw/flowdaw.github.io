# Listening modes (generic lessons, 2026-12-17)
One derived mode master|bypass|delta, single gain law (wet/dry): master 1/0, bypass 0/1, delta 1/-1. Unknown mode fail-closed.
Delta residual requires dry latency compensation equal to wet path latency, else comb not residual — proven in tests/test_listen.mjs (aligned RMS <1e-12, unaligned >0.1).
Module flowdaw-listen.js, 9/9 tests. UI wiring owed (index claimed by other tracks).
Other generic lessons: attach media element before transport claims, functional state updates vs stale closure, persist taste/preference vectors with reset, deterministic PRNG + real checksum never random, honest export (real render or labelled unavailable), cap logs, aria tablist, RAF state refs, finalizer must not clobber manual edits without link toggle.
