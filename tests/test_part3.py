#!/usr/bin/env python3
"""Oracle for flowdaw_part3: pink slope, Bark, masking spread, compliance."""
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from flowdaw_part3 import (bark_traunmuller, bark_zwicker, masking_threshold_db,
                           octave_band_powers_db, pink_compliance_house,
                           pink_kellet, spreading_db)

fails = 0


def check(name, cond, detail=""):
    global fails
    print(("PASS " if cond else "FAIL ") + name, detail)
    if not cond:
        fails += 1


# Bark Traunmuller anchor 1000 Hz = 8.527...; Zwicker close but distinct
check("bark1000", abs(bark_traunmuller(1000) - 8.5274) < 0.01, bark_traunmuller(1000))
check("bark monotonic", bark_traunmuller(100) < bark_traunmuller(1000) < bark_traunmuller(10000))
check("bark hostile", bark_traunmuller(float('nan')) == 0.0 and bark_traunmuller(-5) == 0.0)
check("zwicker differs", abs(bark_zwicker(1000) - bark_traunmuller(1000)) > 0.01,
      (bark_zwicker(1000), bark_traunmuller(1000)))

# Schroeder spread: peak near dz=0, upward steeper than downward
check("spread peak near 0", spreading_db(0) > spreading_db(2) > spreading_db(4),
      (spreading_db(0), spreading_db(2), spreading_db(4)))
up = spreading_db(0) - spreading_db(3)     # fall above masker over 3 Bark
down = spreading_db(0) - spreading_db(-3)  # fall below masker over 3 Bark
check("upward spread shallower (masking extends up)", up < down, (up, down))
check("masking threshold finite hostile",
      masking_threshold_db(float('inf'), 0, 0) == -240.0)
check("masking at masker band", abs(masking_threshold_db(10, -20, 10) - (-20 + spreading_db(0))) < 1e-9)

# Kellet pink: deterministic, finite, octave powers roughly equal (pink = equal/octave)
a = pink_kellet(1 << 18, seed=42)
b = pink_kellet(1 << 18, seed=42)
c = pink_kellet(1 << 18, seed=43)
check("pink deterministic", bool((a == b).all()))
check("pink seed matters", not bool((a == c).all()))
check("pink finite bounded", bool(abs(a).max() < 2.0), float(abs(a).max()))
bands = octave_band_powers_db(a)
vals = [bands[k] for k in (250, 500, 1000, 2000, 4000, 8000)]
spread = max(vals) - min(vals)
check("pink octave equal +-3dB", spread < 3.0, (vals, spread))
# white noise control: octave power rises +3 dB/octave, spread much larger
import random
rng = random.Random(42)
white = [rng.uniform(-1, 1) for _ in range(1 << 18)]
wb = octave_band_powers_db(white)
wvals = [wb[k] for k in (250, 500, 1000, 2000, 4000, 8000)]
check("white control rises", (wvals[-1] - wvals[0]) > 10.0, wvals)
check("pink empty", pink_kellet(0).size == 0)

# House compliance metric anchors
check("compliance 0dB=100", abs(pink_compliance_house(0) - 100) < 1e-9)
check("compliance 3dB~60.65", abs(pink_compliance_house(3) - 60.653) < 0.01,
      pink_compliance_house(3))
check("compliance hostile", pink_compliance_house(float('nan')) == 0.0)

print("TOTAL FAILs=", fails)
sys.exit(1 if fails else 0)
