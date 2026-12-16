"""Oracle for flowdaw_modal. Run: python3 tests/test_modal.py"""
import math
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from flowdaw_modal import ModalResonator, ModalVoiceBank, midi_freq

fails = 0


def check(name, cond, detail=""):
    global fails
    print(("PASS " if cond else "FAIL ") + name + (" " + detail if detail else ""))
    if not cond:
        fails += 1


def rms(x):
    return math.sqrt(sum(v * v for v in x) / max(1, len(x)))


# MIDI freq exactness
check("A4 exact 440", midi_freq(69) == 440.0)
check("C4 exact formula", abs(midi_freq(60) - 261.6255653005986) < 1e-9,
      f"{midi_freq(60):.10f}")
check("octave doubles", abs(midi_freq(81) - 880.0) < 1e-9)
check("bend +1 semitone = note+1", abs(midi_freq(69, 1.0) - midi_freq(70)) < 1e-9)

# Impulse ring: spectral peak near mode freq, decay over time
res = ModalResonator(69, q=40.0)
imp = [1.0] + [0.0] * 47999
y = res.process(imp)
# Goertzel scan 300..600 Hz step 5
best_f, best_p = None, -1.0
for f in range(300, 601, 5):
    w = 2 * math.pi * f / 48000.0
    re = sum(y[n] * math.cos(w * n) for n in range(0, 48000, 2))
    im = -sum(y[n] * math.sin(w * n) for n in range(0, 48000, 2))
    p = re * re + im * im
    if p > best_p:
        best_p, best_f = p, f
check("ring peak near 440 Hz", abs(best_f - 440) <= 10, f"peak={best_f} Hz")
early, late = rms(y[1000:5000]), rms(y[40000:44000])
check("decay late << early", late < 0.2 * early, f"early={early:.5f} late={late:.5f}")
check("finite bounded", all(math.isfinite(v) and abs(v) < 2 for v in y))

# Higher Q rings longer
def ring_rms(q):
    r = ModalResonator(69, q=q)
    yy = r.process([1.0] + [0.0] * 23999)
    return rms(yy[16000:20000])
check("Q100 rings longer than Q5", ring_rms(100.0) > 3 * ring_rms(5.0),
      f"q100={ring_rms(100.0):.6f} q5={ring_rms(5.0):.6f}")

# Voice bank: stealing, determinism, hostile
bank = ModalVoiceBank(max_voices=4)
for n in range(60, 68):
    bank.note_on(n)
check("voice cap 4, stolen 4", len(bank.voices) == 4 and bank.stolen == 4,
      f"voices={len(bank.voices)} stolen={bank.stolen}")
check("oldest stolen, newest kept", [v[1] for v in bank.voices] == [64, 65, 66, 67])

b1 = ModalVoiceBank(seed=7); b1.note_on(69)
b2 = ModalVoiceBank(seed=7); b2.note_on(69)
o1, o2 = b1.render(4800), b2.render(4800)
check("seeded determinism bit-identical", o1 == o2)
check("noise-excited output nonzero finite",
      rms(o1) > 1e-4 and all(math.isfinite(v) for v in o1), f"rms={rms(o1):.5f}")

res2 = ModalResonator(69)
hostile = res2.process([float("nan"), float("inf"), 1e308, "x", None, 0.5])
check("hostile input finite output", all(math.isfinite(v) for v in hostile))

print(f"TOTAL FAILs={fails}")
sys.exit(1 if fails else 0)
