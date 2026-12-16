#!/usr/bin/env python3
"""Oracle for flowdaw_plugin_lab: presence/efficacy/leak + knee=0 regression."""
import math, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import numpy as np
import flowdaw_plugin_lab as P
fails = 0
def check(name, cond, detail=""):
    global fails
    print(("PASS " if cond else "FAIL ") + name, detail)
    if not cond: fails += 1
# knee=0 hard knee (hourly crash regression)
check("knee0_at_threshold", P.comp_static_db(-18,-18,4,0) == -18.0)
check("knee0_above", abs(P.comp_static_db(-6,-18,4,0) - (-15.0)) < 1e-12)
check("knee0_below", P.comp_static_db(-30,-18,4,0) == -30.0)
check("knee_soft_continuous", abs(P.comp_static_db(-18,-18,4,6) - (-18 + (0.25-1)*9/12)) < 1e-9)
# presence/efficacy
saw = P.polyblep_osc(440, 4800); tri = P.polyblep_osc(440, 4800, wave="triangle")
check("polyblep_saw_finite_peak", np.all(np.isfinite(saw)) and abs(np.max(np.abs(saw))-0.981667) < 1e-3, float(np.max(np.abs(saw))))
check("polyblep_tri_distinct", np.max(np.abs(saw-tri)) > 0.5)
svf = P.TPTSVF(); y = np.array([svf.process_sample(1.0, 1000, 0.7071, "lp") for _ in range(4800)])
check("svf_lp_dc_unity", abs(y[-1]-1.0) < 1e-3, float(y[-1]))
x = np.sin(2*np.pi*440*np.arange(4800)/48000)
check("adaa_finite_bounded", np.all(np.isfinite(P.adaa_tanh(x,2.0))) and np.max(np.abs(P.adaa_tanh(x,2.0))) <= 1.0)
check("fold_finite", np.all(np.isfinite(P.fold_adaa(x,2.0))))
yc, gr = P.compressor_process(x*0.9, knee=0.0)
check("compressor_knee0_finite_gr", np.all(np.isfinite(yc)) and np.min(gr) < 0, float(np.min(gr)))
check("chorus_bounded", np.max(np.abs(P.chorus_process(x))) <= 1.0)
check("phaser_bounded", np.max(np.abs(P.phaser_process(x))) <= 1.0)
imp = np.zeros(4800); imp[0]=1.0; wet = P.fdn_process(imp)
check("fdn_finite_decays", np.all(np.isfinite(wet)) and np.max(np.abs(wet[-1000:])) < np.max(np.abs(wet[:2000])))
check("fdn_matrix_orthogonal", abs(np.linalg.det(P.fdn_matrix()) + 1.0) < 1e-9)
# leak/hostile
for name, fn in [("chorus",P.chorus_process),("phaser",P.phaser_process),("fdn",P.fdn_process)]:
    h = fn(np.array([np.nan,np.inf,-np.inf,1e308,0.0]*100))
    check(f"hostile_{name}_finite", np.all(np.isfinite(h)))
check("determinism", np.array_equal(P.polyblep_osc(440,4800), saw))
print(f"TOTAL FAILs={fails}")
sys.exit(1 if fails else 0)
