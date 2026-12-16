"""FlowDAW orchestrator primitives: masking budget, firewall audit, receipts.

Distilled 2026-12-16 from Manager's Hierarchical Signal Processing
Orchestrator HTML, with corrections:
- 24 critical bands (not 25); wrong-size audit input is an error, never
  silently ignored.
- Power-law masking budget is per-band via Schroeder spreading, not a
  constant returned for every bin.
- Fermi-Dirac occupancy is a logistic metaphor, not physics.
- alpha=0.3 is a house constant pending measurement, labelled as such.
Pure stdlib, deterministic, finite-guarded.
"""
import math

ALPHA_HOUSE = 0.3  # house constant, needs measurement before claiming law
DENSITY_XCORR_FLOORS = {"sparse": 0.97, "moderate": 0.94, "dense": 0.90}
# 24-band RMS excursion limits dB, presence bands tight (house limits)
BARK24_LIMITS_DB = [3.0,2.0,2.0,2.0,1.0,1.0,1.0,1.0,0.8,0.8,0.8,0.8,
                    0.8,0.5,0.5,0.5,0.5,1.5,1.5,1.5,1.5,3.0,3.0,3.0]

def _finite(x):
    return isinstance(x,(int,float)) and not isinstance(x,bool) and math.isfinite(x)

def hz_to_bark(f):
    """Traunmueller Bark scale."""
    if not _finite(f) or f < 0: raise ValueError("freq")
    return 26.81*f/(1960.0+f)-0.53 if f>0 else -0.53

def schroeder_spread_db(dz):
    """Spreading function dB at Bark distance dz from masker."""
    return 15.81+7.5*(dz+0.474)-17.5*math.sqrt(1.0+(dz+0.474)**2)

def masking_budget_db(band_levels_db, alpha=ALPHA_HOUSE, offset_db=-12.0):
    """Per-band masking budget: power-law summation of spread maskers.

    budget[b] = offset + (1/alpha)*10*log10(sum_m 10^(alpha*(L_m+spread(b-m))/10))
    alpha->1 is power summation; alpha<1 emphasises dominant masker.
    """
    lv=list(band_levels_db)
    if not lv or any(not _finite(v) for v in lv): raise ValueError("levels")
    if not _finite(alpha) or alpha<=0 or alpha>2: raise ValueError("alpha")
    out=[]
    for b in range(len(lv)):
        s=0.0
        for m,lm in enumerate(lv):
            s+=10.0**(alpha*(lm+schroeder_spread_db(b-m))/10.0)
        out.append(offset_db+(10.0/alpha)*math.log10(max(s,1e-30)))
    return out

def fermi_headroom(energy_db, mu_db=-24.0, temp_db=6.0):
    """Logistic occupancy headroom in [0,1]; metaphor, not physics."""
    if not all(_finite(v) for v in (energy_db,mu_db,temp_db)) or temp_db<=0:
        raise ValueError("fermi args")
    z=max(-40.0,min(40.0,(energy_db-mu_db)/temp_db))
    return 1.0/(math.exp(z)+1.0)

def firewall_audit(before, after, density="moderate", bark_deltas_db=None):
    """Audit stage output. Returns (passed, violations, metrics, receipt)."""
    violations=[]
    a=list(after); b=list(before)
    if any(not _finite(v) for v in a):
        return False,["non_finite_samples"],{"xcorr":0.0},_receipt(False,True,["non_finite_samples"])
    peak=max((abs(v) for v in a),default=0.0)
    if peak>1.0: violations.append(f"peak_exceeds_unity:{peak:.4f}")
    n=min(len(a),len(b))
    if n>1:
        mb=sum(b[:n])/n; ma=sum(a[:n])/n
        num=sum((b[i]-mb)*(a[i]-ma) for i in range(n))
        den=math.sqrt(sum((b[i]-mb)**2 for i in range(n))*sum((a[i]-ma)**2 for i in range(n)))
        xcorr=num/den if den>0 else 1.0
    else:
        xcorr=1.0
    floor=DENSITY_XCORR_FLOORS.get(density)
    if floor is None: raise ValueError("density")
    if xcorr<floor: violations.append(f"xcorr:{xcorr:.4f}<{floor:.2f}")
    if bark_deltas_db is not None:
        d=list(bark_deltas_db)
        if len(d)!=24 or any(not _finite(v) for v in d):
            raise ValueError("bark_deltas_db must be 24 finite values")
        bad=[i for i,v in enumerate(d) if abs(v)>BARK24_LIMITS_DB[i]]
        if bad: violations.append(f"bark24_limit_exceeded:{bad}")
    passed=not violations
    return passed,violations,{"xcorr":xcorr,"peak":peak},_receipt(passed,not passed,violations)

def _receipt(passed, rolled_back, violations):
    return {"passed":passed,"rolled_back":rolled_back,"violations":list(violations),
            "note":"simulation receipt, not audio proof"}
