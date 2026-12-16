# FlowDAW integration audit (2026-12-16)

Manager-supplied HOURLY zip: FlowDAW.py, bridge.py, flowdaw_fx_lab.py (source plugin_lab.py),
flowdaw_verify.py, evidence/. No DAW UI in the zip: no timeline,
tracks, mixer, piano, sequencer or transport. Engine + plugin lab only.
This is not a complete DAW; the standalone DAW build continues separately.

Verified by running, not by claim:
- flowdaw_fx_lab.py (source plugin_lab.py) self-tests: all PASS (19 checks incl. other-project set).
- flowdaw_verify.py: 18 PASS / 0 FAIL / 0 WARN, then crashes
  FileNotFoundError on hardcoded /mnt/data/FlowDAW.py. The claimed
  74 PASS / 3 WARN / 0 FAIL does NOT reproduce from the shipped zip.
- comp_static_db knee=0: ZeroDivisionError reproduced in both hourly
  flowdaw_fx_lab.py (source plugin_lab.py) and hourly FlowDAW.py (soft-knee divides by 2*knee).
  Current repo FlowDAW.py already hard-knee safe; hourly is a regression
  there, so hourly FlowDAW.py/bridge.py were NOT adopted over repo files.

Integrated clean-room as flowdaw_fx_lab.py (FlowDAW naming only):
PolyBLEP/BLAMP oscillator, TPT SVF, ADAA tanh/fold, compressor with
knee=0 hard-knee fix, chorus, phaser, FDN reverb. The hourly file's
other-project parameter-set section was not copied (separation law);
grep proof: zero such references in pushed files.
Oracle tests/test_fx_lab.py: 18/18 PASS incl. knee=0 regression,
hostile NaN/Inf/1e308 finite, determinism.

Reds: C++ Windows build UNVERIFIED (workflow permission), merge of
hourly engine changes blocked pending diff audit, no DAW UI yet.
