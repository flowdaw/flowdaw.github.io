"""FlowDAW noise-first modal resonator slice.

Blueprint delta 2026-12-16: stochastic noise excites resonant bandpass
modes tuned to MIDI notes. RBJ bandpass (constant 0 dB peak gain),
float64 state, seeded deterministic excitation, bounded voices with
oldest-voice stealing. No neural model, classic DSP only.
"""
import math
import random

SR = 48000.0


def midi_freq(note, bend_semitones=0.0):
    """f = 440 * 2**((n + bend - 69)/12). Exact at note 69."""
    n = float(note)
    b = float(bend_semitones)
    if not (math.isfinite(n) and math.isfinite(b)):
        raise ValueError("note/bend must be finite")
    return 440.0 * (2.0 ** ((n + b - 69.0) / 12.0))


def _sanitize(x):
    try:
        v = float(x)
    except (TypeError, ValueError, OverflowError):
        return 0.0
    if not math.isfinite(v):
        return 0.0
    return max(-8.0, min(8.0, v))


class ModalResonator:
    """One RBJ bandpass mode. Q sets decay: higher Q, longer ring."""

    def __init__(self, note=69, q=40.0, sr=SR, bend=0.0):
        self.sr = float(sr)
        self.freq = midi_freq(note, bend)
        if not (10.0 < self.freq < 0.49 * self.sr):
            raise ValueError("mode freq out of range")
        q = float(q)
        if not math.isfinite(q) or q <= 0:
            raise ValueError("q must be positive finite")
        self.q = q
        w0 = 2.0 * math.pi * self.freq / self.sr
        alpha = math.sin(w0) / (2.0 * q)
        cw = math.cos(w0)
        a0 = 1.0 + alpha
        # RBJ bandpass, constant 0 dB peak gain
        self.b0 = alpha / a0
        self.b1 = 0.0
        self.b2 = -alpha / a0
        self.a1 = -2.0 * cw / a0
        self.a2 = (1.0 - alpha) / a0
        self.x1 = self.x2 = self.y1 = self.y2 = 0.0

    def process_sample(self, x):
        x = _sanitize(x)
        y = (self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2
             - self.a1 * self.y1 - self.a2 * self.y2)
        self.x2, self.x1 = self.x1, x
        self.y2, self.y1 = self.y1, y
        if not math.isfinite(y):  # guard: never emit non-finite
            self.x1 = self.x2 = self.y1 = self.y2 = 0.0
            return 0.0
        return y

    def process(self, block):
        return [self.process_sample(x) for x in block]


class ModalVoiceBank:
    """Bounded polyphony, oldest-voice stealing, seeded noise excitation."""

    def __init__(self, max_voices=8, sr=SR, seed=12345):
        if int(max_voices) < 1:
            raise ValueError("max_voices >= 1")
        self.max_voices = int(max_voices)
        self.sr = float(sr)
        self.rng = random.Random(seed)
        self.voices = []  # list of [age_counter, note, resonator, gain]
        self.counter = 0
        self.stolen = 0

    def note_on(self, note, velocity=1.0, q=40.0):
        vel = _sanitize(velocity)
        gain = max(0.0, min(1.0, vel))
        if len(self.voices) >= self.max_voices:
            self.voices.pop(0)  # oldest first (list kept in age order)
            self.stolen += 1
        self.counter += 1
        self.voices.append([self.counter, note,
                            ModalResonator(note, q=q, sr=self.sr), gain])
        return len(self.voices)

    def render(self, n_samples, excite_samples=256):
        """Noise burst excites all modes, then free decay. Deterministic."""
        out = [0.0] * int(n_samples)
        for i in range(int(n_samples)):
            exc = self.rng.uniform(-1.0, 1.0) if i < excite_samples else 0.0
            acc = 0.0
            for _age, _note, res, gain in self.voices:
                acc += gain * res.process_sample(exc)
            out[i] = acc
        return out
