"""TODO-002 oracle: verifier knee=0 gate (hard knee must not divide by 2*W).

Covers both compressor statics in this repo: FlowDAW.comp_gain_db(W=0)
and flowdaw_fx_lab.comp_static_db(knee=0), plus Compressor(knee=0)
processing. Presence: exact hard-knee values. Efficacy: monotonic,
ratio law above threshold, identity below. Leak/hostile: negative knee
rejected or clamped per module contract, non-finite rejected/clamped,
no state leak between calls. Run: python3 tests/test_verify_knee0.py
"""
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import numpy as np
import FlowDAW as F
import flowdaw_fx_lab as P

n = 0
def ck(name, cond, detail=""):
    global n; n += 1
    print(("PASS " if cond else "FAIL ") + name + (f" {detail}" if detail else ""))
    assert cond, name

# Presence: exact hard-knee law T=-18 R=4: below/at identity, above T+(x-T)/R
for x, want in [(-30.0, -30.0), (-18.0, -18.0), (-6.0, -15.0), (6.0, -12.0)]:
    ck(f"F_knee0_{x}", abs(F.comp_gain_db(x, -18.0, 4.0, 0.0) - want) < 1e-12)
    ck(f"P_knee0_{x}", abs(P.comp_static_db(x, -18.0, 4.0, 0.0) - want) < 1e-12)
# Efficacy: monotonic non-decreasing, slope 1 below / 1/R above, modules agree
xs = [float(v) for v in range(-60, 13)]
fv = [F.comp_gain_db(x, -18.0, 4.0, 0.0) for x in xs]
pv = [P.comp_static_db(x, -18.0, 4.0, 0.0) for x in xs]
ck("monotonic", all(b >= a for a, b in zip(fv, fv[1:])))
ck("modules_agree", max(abs(a - b) for a, b in zip(fv, pv)) < 1e-12)
ck("slope_above", abs((fv[-1] - fv[-5]) / 4.0 - 0.25) < 1e-12)
# Continuity at threshold (no jump): epsilon either side
ck("continuous_at_T", abs(F.comp_gain_db(-18.0 + 1e-9, -18.0, 4.0, 0.0)
                          - F.comp_gain_db(-18.0 - 1e-9, -18.0, 4.0, 0.0)) < 1e-6)
# Hostile: F rejects negative knee / non-finite; P clamps knee to [0,24]
for bad in [lambda: F.comp_gain_db(0, -18, 4, -1.0),
            lambda: F.comp_gain_db(float("nan"), -18, 4, 0.0),
            lambda: F.comp_gain_db(0, -18, 0.5, 0.0)]:
    try:
        bad(); ck("F_rejects", False)
    except ValueError:
        ck("F_rejects", True)
ck("P_neg_knee_clamps_hard", P.comp_static_db(-6.0, -18.0, 4.0, -3.0) == -15.0)
# Compressor class knee=0: finite, gain reduction present, deterministic, no leak
sig = 0.9 * np.sin(2 * np.pi * 440 * np.arange(4800) / 48000.0)
c1, c2 = F.Compressor(knee=0.0), F.Compressor(knee=0.0)
y1 = np.array([c1.process(float(v)) for v in sig])
y2 = np.array([c2.process(float(v)) for v in sig])
ck("comp_knee0_finite", bool(np.all(np.isfinite(y1))))
ck("comp_knee0_deterministic_no_leak", bool(np.array_equal(y1, y2)))
settled = float(np.max(np.abs(y1[2400:])))
ck("comp_knee0_reduces_settled", settled < 0.85,
   f"settled peak {settled:.4f} < 0.85 (input 0.9000, thr -18dB ratio 4)")
print(f"test_verify_knee0: {n}/{n} PASS")
