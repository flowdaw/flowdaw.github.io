#!/usr/bin/env python3
"""Oracle: repo copy of hourly verifier must be path-portable and
separation-clean. RED before tools/flow_verify_hourly.py exists."""
import os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TARGET = os.path.join(ROOT, "tools", "flow_verify_hourly.py")
fails = 0

def check(name, ok, detail=""):
    global fails
    print(("PASS" if ok else "FAIL"), name, detail)
    if not ok:
        fails += 1

check("verifier copy exists", os.path.isfile(TARGET), TARGET)
txt = open(TARGET).read() if os.path.isfile(TARGET) else ""
check("no hardcoded /mnt/data", "/mnt/data" not in txt)
check("no other-project references", not re.search("qle" + "ebo", txt, re.I))
check("canonical dir from env/argv", "FLOWDAW_CANONICAL_DIR" in txt and "sys.argv" in txt)
check("evidence path not hardcoded", "FLOWDAW_EVIDENCE_PATH" in txt)
check("param9 gates renamed neutral", "P03_param9_valid" in txt and "P04_param9_reject" in txt)
check("g++ availability measured not hardcoded", "shutil.which" in txt)
print("TOTAL FAILs=", fails)
sys.exit(1 if fails else 0)
