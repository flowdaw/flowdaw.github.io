# FlowDAW health + listen — hostile hardening (2026-12-17)

Scope: `flowdaw-health.js`, `flowdaw-listen.js` (+ byte-identical `docs/`
copies), oracles `tests/test_health.mjs`, `tests/test_listen.mjs`.
Probe-first, oracle additions written before fixes (RED), then fail-closed
fixes only. No index/EVIDENCE/build-log edits, no push in this slice.

## RED -> GREEN (measured)

- Health: 15/29 before (14 hostile FAIL, all 11 original PASS) -> 30/30.
  (One extra revoked-proxy check added after adversarial re-probe:
  29/30 -> 30/30.)
- Listen: 18/32 before (14 hostile FAIL, all 9 original PASS) -> 33/33.
  (Revoked-proxy check likewise: 32/33 -> 33/33.)
- Neighbours unchanged: `test_width` 52 PASS/0 FAIL,
  `test_translation` 32/32.
- Normal-path bit-identical vs pre-slice backups: 8,444 comparisons,
  0 diffs (health grid 6x6x6x7x5 = 7,560 score objects; mixSample grid;
  200 seeded residual/rms trials, `Object.is` per sample).

## Defects found by probe and fixed

Health (`healthScore`):
1. Mutable registry leak: `COMPONENTS[0].weight = 99` plus a pushed fake
   component scored **10070 PASS**. COMPONENTS, its entries, and the api
   object are now frozen; mutation attempt leaves score at 100.
2. Prototype/array metrics scored 100 PASS (`Object.create(good)`,
   array with metric properties). Metrics must now be own properties of a
   non-array object, snapshotted and read exactly once (was 2 reads;
   mutating getter could flip the value between check and use).
   Throwing getter / revoked proxy => UNKNOWN, never a throw.
3. Physically impossible domains gave fake PASS: correlation 1e200 or 2,
   crest 1e200, `lufs = targetLufs = 1e200`, truePeak -1e200, negative
   crest, negative mean-|deviation|. Now fail-closed UNKNOWN outside:
   dB quantities within +-400 dB, crest >= 0, barkDeviationDb >= 0,
   correlation within [-1, 1] (1e-9 rounding slack each side).

Listen (`modeGains` / `mixSample` / `residual` / `rms`):
1. Type coercion: `mixSample("0.5",0,"master")` returned 0.5, `null`
   returned 0, `true` returned 1; Symbol/BigInt threw TypeError. Samples
   must now be finite numbers, else NaN (mode unknown already failed
   closed, including prototype keys `constructor`/`__proto__`/`toString`).
2. `residual` accepted array-like/string/DataView (strings gave `[0,0]`
   fake null residual), coerced string/null/bool elements, threw on
   Symbol elements and Symbol latency, treated NaN latency as 0 and
   string latency as a number. Now: plain Array or numeric TypedArray
   only (BigInt views rejected), non-number element (including sparse
   holes and the unread dry tail) => null, latency must be finite >= 0
   (undefined = 0), throwing getter / revoked proxy => null.
   Non-finite numeric samples still sanitize to 0 (unchanged).
3. `rms` threw on null/undefined/Symbol elements, coerced strings and
   array-likes, returned 0 for empty (fake null), Infinity at 1e200 and
   0 at 1e-200. Now invalid/empty/non-finite => NaN; max-abs prescaling
   only when peak is outside [1e-150, 1e150], so normal arithmetic is
   bit-identical while rms([1e200,1e200]) = 1e200 and
   rms([1e-200,1e-200]) = 1e-200 exactly.
4. Finite-input overflow returned Infinity (`1e308 - -1e308` in
   mixSample/residual). Now saturates to +-Number.MAX_VALUE.
5. Api object frozen. `modeGains` already returned a fresh object per
   call (no shared-object leak); residual never mutated inputs and its
   output is fresh (both oracle-checked).

## Assumptions & limits

- +-400 dB domain bound is a stated house bound (10^20 amplitude ratio,
  far beyond any real meter), not a physical standard; beyond it the
  meter is treated as broken (UNKNOWN) rather than scored.
- Health score remains a labelled house metric, not a quality standard.
- Saturation at Number.MAX_VALUE is a finite-output guard, not a claim
  that the true residual equals that value.
- Empty-input rms is NaN by design (undefined), callers must not render
  it as 0. The one in-page caller passes a non-empty channel.
- Latency is integer samples (fractional floors, as before); negative
  latency is rejected instead of clamped.

## Anti-cheat note

Tempting shortcuts rejected: clamping impossible metrics into range
(would keep fake PASS), sanitizing non-number elements to 0 (hides
hostile input as silence), and rescaling rms unconditionally (would
break normal-path bit-identity). Each is caught by a named oracle check
above.
