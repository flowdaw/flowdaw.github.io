# FlowDAW Lookahead Scheduler (2026-12-17)

Closes the EVIDENCE red "sample-accurate lookahead scheduler owed" at
module level. Pure scheduling math (`flowdaw-lookahead.js`, docs copy
identical), no DOM/audio/timers. NOT wired into transport yet
(index claimed by main-chat track); committed ≠ wired.

## Contract
- `create({sampleRate, lookaheadSamples, maxEvents})` → scheduler or
  `null` on hostile opts (fail-closed).
- `add([{id, sample, payload}])` → accepted count; duplicate id,
  NaN/negative sample, missing id, over-cap rejected, state unchanged.
- `tick(nowSamples)` → `{due, late}`; due iff `sample < now +
  lookaheadSamples` (strict), ordered sample then insertion, each event
  delivered exactly once; `sample < now` delivered flagged `late`.
  Hostile/backwards clock tick is a no-op.
- `reset()` new generation: pending never leaks, ids reusable.
- Guarantee: tick gaps < lookahead ⇒ every event delivered with
  lead > 0 samples. Larger gaps are labelled late, never hidden.

## Evidence (oracle `tests/test_lookahead.mjs`, RED module-missing first)
- 17 PASS 0 FAIL exit 0. Jitter sim: ticks 1280±600 samples, lookahead
  5760, 80 events/6000-sample spacing → all delivered, minLead 4134
  samples, late 0, dup 0, deterministic repeat identical.
- Mutation `sample <= horizon` → 4 FAIL (boundary oracle catches it).
- Neighbours: sequencer 73/73, piano 107/107. Zero QLEEBO refs.
- Module 3280 B sha256 2bfabf2a…

## Integration contract (when index free)
Transport ticks every ~25 ms with `ctx.currentTime*sampleRate`, lookahead
5760 @48k (120 ms); schedule returned events at `sample/sampleRate`;
tempo change / stop = `reset()` + re-add (generation isolation);
surface `stats().late` honestly in UI, never fake zero.
Audible UNVERIFIED; Manager PC retest deciding proof.

Verifier 2026-12-17 PASS (fix-no-code): oracle 17/17, minLead 4134, mutation 4 FAIL, hostile extras measured. Payload passed by reference (not copied); fractional samples Math.round (.5 up); lookahead cap sr*10.
