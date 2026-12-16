"""FlowDAW Part 3 primitives: pink reference, Bark masking, compliance.

Standalone FlowDAW, separation law. Classic DSP, deterministic seeded.
Corrections vs supplied Part 3 text (see FLOWDAW-PART3.md):
- Bark: Traunmuller z=26.81*f/(1960+f)-0.53 (contract), not Zwicker approx.
- Pink compliance score is a house metric, not a standard.
- Determinism via seeded float64, fixed-point not required.
"""
import math
import random

import numpy as np

SR = 48000


def bark_traunmuller(f_hz):
    f = float(f_hz)
    if not math.isfinite(f) or f <= 0:
        return 0.0
    return 26.81 * f / (1960.0 + f) - 0.53


def bark_zwicker(f_hz):
    """Supplied approximation, kept only for comparison in tests."""
    f = float(f_hz)
    if not math.isfinite(f) or f <= 0:
        return 0.0
    return 13.0 * math.atan(0.00076 * f) + 3.5 * math.atan((f / 7500.0) ** 2)


def spreading_db(dz_bark):
    """Schroeder spreading function, dB relative to masker band level.

    spread(dz)=15.81+7.5*(dz+0.474)-17.5*sqrt(1+(dz+0.474)^2)
    dz>0 band above masker: shallow fall (upward spread of masking,
    ~-12 dB/Bark region); dz<0 below masker: steep fall (~-25 dB/Bark).
    Supplied Part 3 slope wording reversed this; formula decides.
    """
    dz = float(dz_bark)
    if not math.isfinite(dz):
        return -240.0
    x = dz + 0.474
    return 15.81 + 7.5 * x - 17.5 * math.sqrt(1.0 + x * x)


def masking_threshold_db(band_bark, masker_level_db, masker_band_bark):
    """Threshold in band_bark from a single masker. Finite-guarded."""
    vals = [float(band_bark), float(masker_level_db), float(masker_band_bark)]
    if not all(math.isfinite(v) for v in vals):
        return -240.0
    return vals[1] + spreading_db(vals[0] - vals[2])


def pink_kellet(n, seed=1):
    """Paul Kellet pink noise, seeded white source, deterministic.

    Coefficients as supplied Part 3 I1. Output scaled 0.11.
    """
    n = int(n)
    if n <= 0:
        return np.zeros(0)
    rng = random.Random(int(seed))
    b0 = b1 = b2 = b3 = b4 = b5 = b6 = 0.0
    out = np.empty(n)
    for i in range(n):
        white = rng.uniform(-1.0, 1.0)
        b0 = 0.99886 * b0 + white * 0.0555179
        b1 = 0.99332 * b1 + white * 0.0750759
        b2 = 0.96900 * b2 + white * 0.1538520
        b3 = 0.86650 * b3 + white * 0.3104856
        b4 = 0.55000 * b4 + white * 0.5329522
        b5 = -0.7616 * b5 + white * -0.0168980
        out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6) * 0.11
        b6 = white * 0.115926
    return out


def octave_band_powers_db(x, sr=SR, centers=(125, 250, 500, 1000, 2000, 4000, 8000)):
    """Welch-ish single FFT band powers, dB relative, finite-guarded."""
    x = np.asarray(x, dtype=np.float64)
    x = np.where(np.isfinite(x), x, 0.0)
    if x.size < 1024:
        return {c: -240.0 for c in centers}
    w = np.hanning(x.size)
    spec = np.fft.rfft(x * w)
    power = (np.abs(spec) ** 2)
    freqs = np.fft.rfftfreq(x.size, 1.0 / sr)
    result = {}
    for c in centers:
        lo, hi = c / math.sqrt(2), c * math.sqrt(2)
        band = power[(freqs >= lo) & (freqs < hi)]
        p = float(np.sum(band)) if band.size else 0.0  # total band power; pink equal per octave
        result[c] = 10.0 * math.log10(p) if p > 0 else -240.0
    return result


def pink_compliance_house(worst_deviation_db):
    """House metric 100*exp(-0.5*(worst/3)^2). NOT a standard."""
    d = float(worst_deviation_db)
    if not math.isfinite(d):
        return 0.0
    return 100.0 * math.exp(-0.5 * (abs(d) / 3.0) ** 2)
