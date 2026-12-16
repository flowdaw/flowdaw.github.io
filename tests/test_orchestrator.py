import math,sys
sys.path.insert(0,'.')
from flowdaw_orchestrator import *
fails=0
def check(name,cond):
    global fails
    print(("PASS " if cond else "FAIL ")+name)
    if not cond: fails+=1
check("bark 1000Hz Traunmueller 8.527",abs(hz_to_bark(1000)-8.5274)<0.01)
check("spread peak near 0",abs(schroeder_spread_db(0))<1.0)
check("spread upward shallower",schroeder_spread_db(3)>schroeder_spread_db(-3))
lv=[-60.0]*24; lv[10]=-20.0
bud=masking_budget_db(lv)
check("budget per-band not constant",len(set(round(v,3) for v in bud))>10)
check("budget max at masker band",bud.index(max(bud))==10)
check("budget decays away",bud[10]>bud[13]>bud[20])
check("alpha house labelled",ALPHA_HOUSE==0.3)
check("fermi at mu =0.5",abs(fermi_headroom(-24,-24,6)-0.5)<1e-12)
check("fermi quiet headroom high",fermi_headroom(-60)>0.99)
check("fermi loud headroom low",fermi_headroom(0)<0.02)
sig=[0.5*math.sin(2*math.pi*440*i/48000) for i in range(4800)]
ok,v,m,r=firewall_audit(sig,sig,"moderate",[0.1]*24)
check("audit identical passes",ok and abs(m["xcorr"]-1)<1e-9)
ok,v,m,r=firewall_audit(sig,[-x for x in sig],"sparse")
check("audit inverted fails xcorr",not ok and r["rolled_back"])
try:
    firewall_audit(sig,sig,"moderate",[0.1]*25); check("25 bark rejected",False)
except ValueError: check("25 bark rejected",True)
ok,v,m,r=firewall_audit(sig,sig,"dense",[0.0]*13+[2.0]+[0.0]*10)
check("presence band limit enforced",not ok)
ok,v,m,r=firewall_audit(sig,[float('nan')]*10)
check("nan fails closed",not ok)
check("receipt honest label","not audio proof" in r["note"])
print("TOTAL FAILs=",fails)
sys.exit(1 if fails else 0)
