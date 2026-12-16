# FlowDAW rename map (Manager authorisation 2026-12-16 23:36 CET)

Rename confusing names to names that suit FlowDAW better. Standalone
DAW, never combined with any other project. Backwards-compatible
aliases kept where code or tests import the old name.

| Old | New | Alias kept |
|---|---|---|
| PARAMS_9_V1 (chain params in FlowDAW.py) | FLOWDAW_CHAIN_9_V1 | yes, same object |
| PARAMS_9_V1 (synth params in knowledge docs) | FLOWDAW_SYNTH_9_V1 | docs only, distinct set |
| params9_validate | flowdaw_chain9_validate | yes |
| bridge.py | flowdaw_session.py | bridge.py re-export shim |
| flowdaw_plugin_lab.py | flowdaw_fx_lab.py | flowdaw_plugin_lab.py re-export shim |
| tools/flow_verify_hourly.py | tools/flowdaw_verify.py | gate IDs unchanged |
| HOURLY-KNOWLEDGE.md | FLOWDAW-KNOWLEDGE.md | no, docs only |
| HOURLY-INTEGRATION.md | FLOWDAW-INTEGRATION-AUDIT.md | no, docs only |
| tests/test_plugin_lab.py | tests/test_fx_lab.py | no |
| tests/test_verify_hourly_paths.py | tests/test_verify_paths.py | no |
| FlowDAW Web Test (page) | FlowDAW Engine — Signal Chain | honest: DAW building, not complete DAW yet |
| Process Tier 0–7 (button) | Process Signal Chain | — |
| Tier 0..7 (user-facing) | Stage 0 Clean, 1 Repair, 2 Crossover, 3 EQ Cut, 4 Saturation, 5 Dynamics, 6 Space, 7 Output | contract Tier mapping kept in ARCHITECTURE.md |

Provenance: source material arrived as a "HOURLY" zip and a plugin-lab
file from Manager's other AI; those words remain only in this changelog
and audit provenance notes, not as product names.
