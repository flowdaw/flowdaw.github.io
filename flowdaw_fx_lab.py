"""FlowDAW FX Lab DSP primitives (standalone, isolated project).

Provenance: clean-room integration 2026-12-16 of Manager-supplied
Manager-supplied FlowDAW engine primitives (PolyBLEP/BLAMP oscillator, TPT SVF,
ADAA tanh/fold, compressor, chorus, phaser, FDN reverb). The source file's other-project parameter-set section was NOT copied:
separation law, FlowDAW naming only. Classic DSP, deterministic, no RNG, AI off.
Guard: sanitize non-finite -> 0, clamp [-8, +8], FTZ below 1e-30.
FDN frozen: delays [1557, 1617, 1491, 1422], fb 0.72, Householder.
"""
import math

import numpy as np

SR = 48000
AI_OFF = True


def sanitize(v):
    if v is None:
        return 0.0
    try:
        f = float(v)
    except Exception:
        return 0.0
    if not math.isfinite(f):
        return 0.0
    if abs(f) < 1e-30:
        return 0.0
    return max(-8.0, min(8.0, f))


def sanitize_block(b):
    return [sanitize(v) for v in b]


def clamp_param(p, lo, hi, default):
    try:
        f = float(p)
    except Exception:
        return float(default)
    if not math.isfinite(f):
        return float(default)
    f = max(float(lo), min(float(hi), f))
    if abs(f) < 1e-30:
        return 0.0
    return f


def db_to_amp(db):
    return 10.0 ** (db / 20.0)


def amp_to_db(a):
    a = abs(float(a))
    if a <= 1e-30:
        return -600.0
    return 20.0 * math.log10(a)


def stats(x):
    """Return (peak, steady_peak_last1000, rms, finite, nonfinite, subnormal)."""
    arr = np.asarray(x, dtype=float)
    if arr.size == 0:
        return (0.0, 0.0, 0.0, 0, 0, 0)
    finite = np.isfinite(arr)
    peak = float(np.max(np.abs(arr[finite]))) if np.any(finite) else 0.0
    tail = arr[-1000:] if arr.size >= 1000 else arr
    tail_finite = tail[np.isfinite(tail)]
    steady = float(np.max(np.abs(tail_finite))) if tail_finite.size else 0.0
    rms = float(np.sqrt(np.mean(arr[finite] ** 2))) if np.any(finite) else 0.0
    sub = int(np.sum(np.isfinite(arr) & (np.abs(arr) > 0) & (np.abs(arr) < 1e-30)))
    return (peak, steady, rms, int(np.sum(finite)), int(np.sum(~finite)), sub)


# ---------------------------------------------------------------- PolyBLEP
def polyblep(t, dt):
    """Finke PolyBLEP correction for a discontinuity at phase 0."""
    if dt <= 0.0:
        return 0.0
    if t < dt:
        u = t / dt
        return u + u - u * u - 1.0
    if t > 1.0 - dt:
        u = (t - 1.0) / dt
        return u * u + u + u + 1.0
    return 0.0


def _blamp_kernel_scalar(ph, dt):
    """Scalar PolyBLAMP kernel, same formula as FlowDAW _blamp_kernel."""
    if dt <= 0.0:
        return 0.0
    ph = ph - math.floor(ph)
    if ph < dt:
        u = ph / dt
        return dt * (-(u ** 3) / 3.0 + u ** 2 - u + 1.0 / 3.0)
    if ph > (1.0 - dt):
        u = (ph - 1.0) / dt
        return dt * ((u ** 3) / 3.0 + u ** 2 + u + 1.0 / 3.0)
    return 0.0


def polyblep_osc(freq, n, sr=SR, wave="saw", phase0=0.0):
    """Saw = 2*phase-1 - polyblep(phase, dt).
    Square = (-1 for phase<0.5 else +1) - polyblep(phase, dt)
    + polyblep(phase+0.5 mod 1, dt): both discontinuities corrected,
    preserving the historical polarity. sign(saw) is not bandlimited.
    Triangle = naive 2*|2*phase-1|-1 - 4*BLAMP(phase) + 4*BLAMP(phase-0.5).
    Unknown wave values fall back to saw (documented)."""
    sr = float(sr) if sr else float(SR)
    f = clamp_param(freq, 20.0, 21600.0, 440.0)
    dt = f / sr
    phase = float(phase0)
    if not math.isfinite(phase):
        phase = 0.0
    phase = phase - math.floor(phase)
    out = np.zeros(int(n), dtype=float)
    is_tri = (wave == "triangle")
    is_sq = (wave == "square")
    for i in range(int(n)):
        phase += dt
        if phase >= 1.0:
            phase -= 1.0
        if is_tri:
            naive = 2.0 * abs(2.0 * phase - 1.0) - 1.0
            out[i] = naive - 4.0 * _blamp_kernel_scalar(phase, dt) + 4.0 * _blamp_kernel_scalar(phase - 0.5, dt)
        elif is_sq:
            naive = -1.0 if phase < 0.5 else 1.0
            shifted = phase + 0.5
            if shifted >= 1.0:
                shifted -= 1.0
            out[i] = naive - polyblep(phase, dt) + polyblep(shifted, dt)
        else:
            out[i] = 2.0 * phase - 1.0 - polyblep(phase, dt)
    return np.array([sanitize(v) for v in out], dtype=float)


class PolyBLEPOsc:
    def __init__(self, sr=SR):
        self.sr = float(sr)
        self.phase = 0.0

    def process_block(self, freq, n, wave="saw"):
        y = polyblep_osc(freq, n, sr=self.sr, wave=wave, phase0=self.phase)
        f = clamp_param(freq, 20.0, 21600.0, 440.0)
        self.phase = (self.phase + (f / self.sr) * int(n)) % 1.0
        return y


# ---------------------------------------------------------------- TPT SVF
class TPTSVF:
    """Implicit trapezoidal SVF. States bp, lp, x_old. Modes lp/hp/bp."""

    def __init__(self, sr=SR):
        self.sr = float(sr)
        self.bp = 0.0
        self.lp = 0.0
        self.x_old = 0.0

    def reset(self):
        self.bp = 0.0
        self.lp = 0.0
        self.x_old = 0.0

    def process_sample(self, x, fc, Q, mode="lp"):
        v = sanitize(x)
        fc_c = clamp_param(fc, 20.0, 21600.0, 1000.0)
        q_c = clamp_param(Q, 0.1, 20.0, 0.70710678)
        g = math.tan(math.pi * fc_c / self.sr)
        k = 1.0 / q_c
        den = 1.0 + g * k + g * g
        hp_old = self.x_old - k * self.bp - self.lp
        bp_n = ((1.0 - g * g) * self.bp + g * (v + hp_old - self.lp)) / den
        lp_n = self.lp + g * (bp_n + self.bp)
        hp_n = v - k * bp_n - lp_n
        self.bp = sanitize(bp_n)
        self.lp = sanitize(lp_n)
        self.x_old = v
        if mode == "hp":
            return sanitize(hp_n)
        if mode == "bp":
            return sanitize(bp_n)
        if mode == "notch":
            return sanitize(hp_n + lp_n)
        return sanitize(lp_n)

    def process_block(self, block, fc, Q, mode="lp"):
        arr = np.asarray(block, dtype=float)
        out = np.zeros_like(arr, dtype=float)
        for i, v in enumerate(arr):
            out[i] = self.process_sample(v, fc, Q, mode=mode)
        return out


# ---------------------------------------------------------------- ADAA
def _logcosh(x):
    ax = abs(float(x))
    return ax + math.log1p(math.exp(-2.0 * ax)) - math.log(2.0)


def adaa_tanh_block(x, drive=1.0):
    """ADAA tanh: (F(u)-F(prev))/(u-prev), F=log(cosh), direct tanh at ~0 diff."""
    drv = clamp_param(drive, 0.0, 10.0, 1.0)
    arr = np.asarray(x, dtype=float)
    out = np.zeros_like(arr, dtype=float)
    prev = 0.0
    for i, raw in enumerate(arr):
        u = sanitize(raw) * drv
        if abs(u - prev) < 1e-12:
            y = math.tanh(u)
        else:
            y = (_logcosh(u) - _logcosh(prev)) / (u - prev)
        prev = u
        out[i] = sanitize(max(-1.0, min(1.0, y)))
    return out


def adaa_tanh(x, drive=1.0):
    return adaa_tanh_block(x, drive=drive)


def fold_adaa(x, drive=1.0):
    drv = clamp_param(drive, 0.0, 10.0, 1.0)
    arr = np.asarray(x, dtype=float)
    folded = np.zeros_like(arr, dtype=float)
    for i, raw in enumerate(arr):
        u = sanitize(raw) * drv
        while u > 1.0:
            u = 2.0 - u
        while u < -1.0:
            u = -2.0 - u
        folded[i] = u
    return adaa_tanh_block(folded, drive=1.0)


# ---------------------------------------------------------------- Compressor
def comp_static_db(indb, thresh=-18.0, ratio=4.0, knee=6.0):
    th = clamp_param(thresh, -60.0, 0.0, -18.0)
    ra = clamp_param(ratio, 1.0, 20.0, 4.0)
    kn = clamp_param(knee, 0.0, 24.0, 6.0)
    if kn == 0.0:  # hard knee: soft-knee formula divides by 2*kn
        return indb if indb <= th else th + (indb - th) / ra
    if 2.0 * (indb - th) < -kn:
        return indb
    if 2.0 * (indb - th) > kn:
        return th + (indb - th) / ra
    return indb + (1.0 / ra - 1.0) * ((indb - th + kn / 2.0) ** 2) / (2.0 * kn)


def compressor_process(x, thresh=-18.0, ratio=4.0, knee=6.0,
                       attack=0.005, release=0.05, sr=SR):
    """Return (y, gain_reduction_dB array). Envelope in gain-dB domain."""
    sr = float(sr) if sr else float(SR)
    atk = clamp_param(attack, 0.0005, 1.0, 0.005)
    rel = clamp_param(release, 0.001, 2.0, 0.05)
    a_att = math.exp(-1.0 / (atk * sr))
    a_rel = math.exp(-1.0 / (rel * sr))
    arr = np.asarray(x, dtype=float)
    y = np.zeros_like(arr, dtype=float)
    gr = np.zeros_like(arr, dtype=float)
    env = 0.0
    for i, raw in enumerate(arr):
        v = sanitize(raw)
        a = abs(v)
        adb = amp_to_db(a) if a > 1e-30 else -120.0
        target = comp_static_db(adb, thresh, ratio, knee)
        gain_db = target - adb
        coeff = a_att if gain_db < env else a_rel
        env = coeff * env + (1.0 - coeff) * gain_db
        if not math.isfinite(env):
            env = 0.0
        if abs(env) < 1e-30:
            env = 0.0
        y[i] = sanitize(v * db_to_amp(env))
        gr[i] = float(env)
    return y, gr


class Compressor:
    def __init__(self, sr=SR):
        self.sr = float(sr)

    def process_block(self, x, **kw):
        return compressor_process(x, sr=self.sr, **kw)


# ---------------------------------------------------------------- Chorus / Phaser
def chorus_process(x, mix=0.5, depth_ms=5.0, rate_hz=0.25,
                   base_ms=20.0, sr=SR):
    """Wrapped linear-interp chorus. Post-clip [-1, 1]."""
    sr = float(sr) if sr else float(SR)
    mix_c = clamp_param(mix, 0.0, 1.0, 0.5)
    depth_c = clamp_param(depth_ms, 0.0, 10.0, 5.0)
    rate_c = clamp_param(rate_hz, 0.01, 5.0, 0.25)
    base_c = clamp_param(base_ms, 1.0, 50.0, 20.0)
    buf_len = int((base_c + depth_c + 4.0) * sr / 1000.0) + 8
    buf = np.zeros(buf_len, dtype=float)
    widx = 0
    phase = 0.0
    arr = np.asarray(x, dtype=float)
    out = np.zeros_like(arr, dtype=float)
    for i, raw in enumerate(arr):
        dry = sanitize(raw)
        buf[widx] = dry
        delay_samp = (base_c + depth_c * (0.5 + 0.5 * math.sin(2.0 * math.pi * phase))) * sr / 1000.0
        rpos = (widx - delay_samp) % buf_len
        i0 = int(math.floor(rpos))
        frac = rpos - i0
        wet = buf[i0] * (1.0 - frac) + buf[(i0 + 1) % buf_len] * frac
        widx = (widx + 1) % buf_len
        phase += rate_c / sr
        if phase >= 1.0:
            phase -= 1.0
        out[i] = max(-1.0, min(1.0, (1.0 - mix_c) * dry + mix_c * sanitize(wet)))
    return out


def phaser_process(x, mix=0.5, depth=0.5, rate_hz=0.5, sr=SR):
    """4x first-order all-pass phaser. g in [0.3, 0.9]. Post-clip [-1, 1]."""
    sr = float(sr) if sr else float(SR)
    mix_c = clamp_param(mix, 0.0, 1.0, 0.5)
    depth_c = clamp_param(depth, 0.0, 1.0, 0.5)
    rate_c = clamp_param(rate_hz, 0.01, 5.0, 0.5)
    x_prev = [0.0, 0.0, 0.0, 0.0]
    y_prev = [0.0, 0.0, 0.0, 0.0]
    phase = 0.0
    arr = np.asarray(x, dtype=float)
    out = np.zeros_like(arr, dtype=float)
    for i, raw in enumerate(arr):
        dry = sanitize(raw)
        g = 0.3 + 0.6 * (0.5 + 0.5 * math.sin(2.0 * math.pi * phase)) * depth_c
        sig = dry
        for s in range(4):
            y = -g * sig + x_prev[s] + g * y_prev[s]
            y = sanitize(y)
            x_prev[s] = sanitize(sig)
            y_prev[s] = y
            sig = y
        phase += rate_c / sr
        if phase >= 1.0:
            phase -= 1.0
        out[i] = max(-1.0, min(1.0, (1.0 - mix_c) * dry + mix_c * sig))
    return out


# ---------------------------------------------------------------- FDN V1
FDN_DELAYS = [1557, 1617, 1491, 1422]
FDN_FB = 0.72
FDN_SHA = "fdn-v1-1557-1617-1491-1422-fb072"


def fdn_matrix():
    n = 4
    return (2.0 / n) * np.ones((n, n)) - np.eye(n)


def fdn_householder(n=4):
    nn = int(n)
    if nn < 1:
        nn = 4
    return (2.0 / nn) * np.ones((nn, nn)) - np.eye(nn)


class FDN:
    def __init__(self, fb=FDN_FB):
        self.fb = clamp_param(fb, 0.0, 0.95, FDN_FB)
        self.matrix = fdn_matrix()
        self.bufs = [np.zeros(d, dtype=float) for d in FDN_DELAYS]
        self.idx = [0] * len(FDN_DELAYS)

    def process_sample(self, x):
        v = sanitize(x)
        taps = np.array([self.bufs[k][self.idx[k]] for k in range(4)], dtype=float)
        fb_vec = self.matrix.dot(taps) * self.fb
        for k in range(4):
            inp = 0.25 * v + float(fb_vec[k])
            self.bufs[k][self.idx[k]] = sanitize(inp)
            self.idx[k] = (self.idx[k] + 1) % FDN_DELAYS[k]
        return sanitize(float(np.mean(taps)))

    def process_block(self, x):
        arr = np.asarray(x, dtype=float)
        out = np.zeros_like(arr, dtype=float)
        for i, raw in enumerate(arr):
            out[i] = self.process_sample(raw)
        return out


def fdn_process(x, sr=48000, fb=FDN_FB):
    return FDN(fb=fb).process_block(x)


