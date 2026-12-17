# FlowDAW translation audition — hostile hardening (2026-12-17)

House approximations of playback systems (own RBJ biquad chains), not
measured device responses. Preview runs main-thread from index; wiring
unchanged this slice (main-chat UI claim active).

## Defects found by probe, fixed oracle-first
- Prototype keys (`constructor`, `__proto__`, `toString`,
  `hasOwnProperty`) passed the truthy `SYSTEMS[system]` check, then
  crashed `TypeError: Cannot read properties of undefined (reading
  'map')`. Fix: own-property lookup `defOf()` -> `RangeError`, same as
  any unknown system, in `process`/`responseDbAt`/`coeffs`.
- Exported `SYSTEMS` registry was mutable: setting
  `SYSTEMS.mono.gainDb = 99` made `responseDbAt("mono")` return 99
  (leak into every later call). Fix: deep-freeze registry, each system,
  chain and stage.
- Exported `rbj()` produced NaN/Infinity coefficients for hostile
  arguments (sr NaN/0, gainDb 1e308) and an unstable filter for sr=-1
  (a1=1.935). Fix: sr clamped to [8000,192000] (default 48000),
  gainDb clamped to [-48,48] dB, same law as `process`.
- `sanitize()` accepted any array-like/string by `.length` (fake
  `{length:3,...}` and `"abc"` processed as audio; a huge fake length
  would force a huge allocation). Fix: only `Array` or ArrayBuffer
  views accepted; anything else -> empty, fail-closed.

- Symbol system/type crashed error-message concatenation with
  TypeError instead of RangeError (verifier residual). Fix: String()
  in both error messages; still fail-closed before.

## Evidence
- Oracle `tests/test_translation.mjs` RED 19/30 (11 FAIL) -> GREEN
  32/32 exit 0 (incl. verifier-found Symbol error-type residual,
  RED 30/32 -> fixed String() in error messages).
- Normal path unchanged: 35 system x sample-rate combos vs pre-fix
  backup, process + response bit-identical (0 diffs).
- docs/flowdaw-translation.js identical copy. Zero cross-project refs.

## Assumptions & Limits
- Latency 0 samples claimed only for bypass/mono (no chain); biquad
  chains have frequency-dependent group delay, not PDC-compensated —
  preview only, offline Apply remains render truth.
- Gain clamp +-48 dB and sr clamp are hostile-input guards; house
  chains use |gain| <= 7 dB and sr 8000-192000, unaffected.
- Audible/browser behaviour UNVERIFIED; Manager PC retest deciding
  (translation play per system, mono antiphase content cancels).
