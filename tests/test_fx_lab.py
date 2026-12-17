#!/usr/bin/env python3
"""Oracle for flowdaw_fx_lab: presence/efficacy/leak + knee=0 regression."""
import math, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import numpy as np
import flowdaw_fx_lab as P
fails = 0
def check(name, cond, detail=""):
    global fails
    print(("PASS " if cond else "FAIL ") + name, detail)
    if not cond: fails += 1
# knee=0 hard knee (knee=0 crash regression)
check("knee0_at_threshold", P.comp_static_db(-18,-18,4,0) == -18.0)
check("knee0_above", abs(P.comp_static_db(-6,-18,4,0) - (-15.0)) < 1e-12)
check("knee0_below", P.comp_static_db(-30,-18,4,0) == -30.0)
check("knee_soft_continuous", abs(P.comp_static_db(-18,-18,4,6) - (-18 + (0.25-1)*9/12)) < 1e-9)
# presence/efficacy
saw = P.polyblep_osc(440, 4800); tri = P.polyblep_osc(440, 4800, wave="triangle")
check("polyblep_saw_finite_peak", np.all(np.isfinite(saw)) and abs(np.max(np.abs(saw))-0.981667) < 1e-3, float(np.max(np.abs(saw))))
check("polyblep_tri_distinct", np.max(np.abs(saw-tri)) > 0.5)
# TODO-009: square must be two-edge PolyBLEP, not sign(saw) (naive alias).
def alias_floor_db(x, f0, sr=48000):
    mag = np.abs(np.fft.rfft(x * np.hanning(len(x))))
    freqs = np.fft.rfftfreq(len(x), 1.0 / sr)
    harmonic = np.zeros(len(mag), dtype=bool)
    k = 1
    while k * f0 < sr / 2:
        harmonic |= np.abs(freqs - k * f0) <= 4 * sr / len(x)
        k += 1
    harmonic[:3] = True
    return 20 * np.log10(np.max(mag[~harmonic]) / np.max(mag))
sq = P.polyblep_osc(440, 4800, wave="square")
check("polyblep_square_finite_bounded", np.all(np.isfinite(sq)) and np.max(np.abs(sq)) <= 1.0 + 1e-12, float(np.max(np.abs(sq))))
check("polyblep_square_dc_rms", abs(float(np.mean(sq))) < 0.01 and float(np.sqrt(np.mean(sq ** 2))) > 0.9,
      f"mean={np.mean(sq):.5f} rms={np.sqrt(np.mean(sq ** 2)):.5f}")
sq_polarity = P.polyblep_osc(480, 100, wave="square")
check("polyblep_square_polarity_preserved", sq_polarity[25] == -1.0 and sq_polarity[75] == 1.0,
      f"{sq_polarity[25]} {sq_polarity[75]}")
f0, n = 6133, 65536
sq_hi = P.polyblep_osc(f0, n, wave="square")
phase = ((np.arange(n) + 1) * f0 / 48000) % 1.0
naive_sq = np.where(phase < 0.5, -1.0, 1.0)
sq_floor, naive_floor = alias_floor_db(sq_hi, f0), alias_floor_db(naive_sq, f0)
check("polyblep_square_not_sign_only", np.any((np.abs(sq_hi) > 0.01) & (np.abs(sq_hi) < 0.99))
      and float(np.max(np.abs(np.diff(sq_hi)))) < 2.0,
      f"intermediate={np.sum((np.abs(sq_hi) > 0.01) & (np.abs(sq_hi) < 0.99))} max_step={np.max(np.abs(np.diff(sq_hi))):.4f}")
check("polyblep_square_alias_beats_naive_3db", sq_floor < naive_floor - 3.0,
      f"square={sq_floor:.1f}dB naive={naive_floor:.1f}dB improvement={naive_floor - sq_floor:.1f}dB")
osc_a, osc_b = P.PolyBLEPOsc(), P.PolyBLEPOsc()
split = np.concatenate([osc_a.process_block(6133, 1000, wave="square"),
                        osc_a.process_block(6133, 1000, wave="square")])
# Split phase is advanced by multiplication, one-shot by accumulation;
# continuity is therefore numeric (measured ~5e-13), not bit-exact.
split_diff = float(np.max(np.abs(split - osc_b.process_block(6133, 2000, wave="square"))))
check("polyblep_square_block_continuity", split_diff < 1e-9, f"max_diff={split_diff:.3e}")
for bad_freq in [float("nan"), float("inf"), -float("inf")]:
    hostile_sq = P.polyblep_osc(bad_freq, 480, wave="square")
    check(f"polyblep_square_hostile_freq_{bad_freq}", np.all(np.isfinite(hostile_sq))
          and np.max(np.abs(hostile_sq)) <= 1.0 + 1e-12)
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
