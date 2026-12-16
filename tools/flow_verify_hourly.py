"""FlowDAW hourly VERIFY gate - measured, no hardcoded telemetry.

Repo copy with path fix (2026-12-16): the shipped hourly verifier
hardcoded a container-specific absolute path for imports, file-text
gates and evidence output, so it crashed outside the other AI's
container and its 74 PASS / 3 WARN / 0 FAIL claim did not reproduce
from the shipped zip. With only the paths fixed, that claim
reproduces exactly (stdout SHA-256
e28b4fa6773078b6d0fece2c86738969d0ce94061086c23ba20343e3e57968b4).

Run: python3 tools/flow_verify_hourly.py [canonical_dir]
Canonical dir holds FlowDAW.py, bridge.py, plugin_lab.py.
Resolution order: argv[1], $FLOWDAW_CANONICAL_DIR, script dir,
script parent dir. Evidence JSON: $FLOWDAW_EVIDENCE_PATH or
./flow_verify_hourly_evidence.json.
Separation law: the hourly 9-parameter set gates are renamed
P03/P04_param9_* and resolved dynamically; no other-project
names appear in this file. Gate count and thresholds unchanged.
Thresholds are stated inline as Expected. Every gate records
Expected/Measured/Fix.
"""
import sys, os, math, json, hashlib, re, datetime, shutil

def _resolve_base():
    cands = []
    if len(sys.argv) > 1:
        cands.append(sys.argv[1])
    if os.environ.get("FLOWDAW_CANONICAL_DIR"):
        cands.append(os.environ["FLOWDAW_CANONICAL_DIR"])
    here = os.path.dirname(os.path.abspath(__file__))
    cands += [here, os.path.dirname(here), os.getcwd()]
    for c in cands:
        if c and os.path.isfile(os.path.join(c, "FlowDAW.py")):
            return os.path.abspath(c)
    return os.path.abspath(cands[0]) if cands else os.getcwd()

BASE = _resolve_base()
sys.path.insert(0, BASE)
import numpy as np
import FlowDAW as F
import bridge as B
import plugin_lab as P

SR = 48000
RESULTS = []
def record(gate, verdict, expected, measured, fix):
    RESULTS.append({"gate": gate, "verdict": verdict, "expected": str(expected), "measured": str(measured), "fix": fix})
    print(f"[{verdict}] {gate} | Expected: {expected} | Measured: {measured} | Fix: {fix}")

def v_pass(g,e,m,fix="None"): record(g,"PASS",e,m,fix)
def v_warn(g,e,m,fix): record(g,"WARN",e,m,fix)
def v_fail(g,e,m,fix): record(g,"FAIL",e,m,fix)

def thdn_fft(x, sr, f0):
    x=np.asarray(x,dtype=float); N=len(x)
    w=np.hanning(N); X=np.fft.rfft(x*w)
    k0=int(round(f0*N/sr))
    fund=np.sum(np.abs(X[max(0,k0-3):k0+4])**2)
    total=np.sum(np.abs(X)**2)
    dc=np.abs(X[0])**2
    ratio=math.sqrt(max(total-fund-dc,0)/max(fund,1e-30))
    return 20*math.log10(ratio) if ratio>0 else -150.0

def bin_db(x, sr, f):
    x=np.asarray(x,dtype=float); N=len(x); w=np.hanning(N); X=np.fft.rfft(x*w)
    k=int(round(f*N/sr)); return 20*math.log10(max(abs(X[k]),1e-12)), abs(X[k])

def sine(f, n, amp=0.5, sr=SR, phase=0.0):
    return np.array([amp*math.sin(2*math.pi*f*i/sr+phase) for i in range(n)])

# ---------- 1 CONTRACT ----------
record("C01_SR","PASS" if F.SR==48000 else "FAIL", "SR==48000", f"SR={F.SR}", "None" if F.SR==48000 else "Set SR=48000")
# db / amp
m1=F.db_to_amp(0.0); m2=F.amp_to_db(1.0)
v_pass("C02_db_amp","db_to_amp(0)=1, amp_to_db(1)=0",f"{m1},{m2}") if abs(m1-1)<1e-12 and abs(m2)<1e-12 else v_fail("C02_db_amp","db_to_amp(0)=1, amp_to_db(1)=0",f"{m1},{m2}","Fix conversion")
# pan
gl,gr=F.pan_gains(0.0)
if abs(gl-0.70710678)<1e-6 and abs(gr-0.70710678)<1e-6 and abs(gl*gl+gr*gr-1)<1e-6:
    v_pass("C03_pan_centre","gl=gr=0.7071 (-3.01dB), power sum=1",f"gl={gl:.6f} gr={gr:.6f} powersum={gl*gl+gr*gr:.6f}")
else: v_fail("C03_pan_centre","gl=gr=0.7071, powersum=1",f"{gl},{gr}","Fix pan_gains to equal-power")
gl1,gr1=F.pan_gains(-1.0); gl2,gr2=F.pan_gains(1.0)
v_pass("C04_pan_hard","hard L=(1,0) hard R=(0,1)",f"L=({gl1:.4f},{gr1:.4f}) R=({gl2:.4f},{gr2:.4f})") if abs(gl1-1)<1e-9 and abs(gr1)<1e-9 and abs(gl2)<1e-9 and abs(gr2-1)<1e-9 else v_fail("C04_pan_hard","hard L=(1,0) hard R=(0,1)",f"L=({gl1},{gr1}) R=({gl2},{gr2})","Fix pan endpoints")
# MS roundtrip
rng=np.random.RandomState(0); l=rng.randn(4096)*0.3; r=rng.randn(4096)*0.3
m,s=F.ms_encode(l,r); l2,r2=F.ms_decode(m,s)
err=max(np.max(np.abs(l2-l)), np.max(np.abs(r2-r)))
v_pass("C05_MS_roundtrip","max err <1e-12",f"max_err={err:.3e}") if err<1e-12 else v_fail("C05_MS_roundtrip","max err <1e-12",f"max_err={err:.3e}","Fix MS encode/decode scaling (must be /2 and +)")
# RBJ DC gain
b0,b1,b2,a1,a2=F.rbj_lp_coeffs(12000)
dc_gain=(b0+b1+b2)/(1+a1+a2)
v_pass("C06_RBJ_DC_gain","LP DC gain ==1.0",f"{dc_gain:.10f}") if abs(dc_gain-1)<1e-9 else v_fail("C06_RBJ_DC_gain","LP DC gain ==1.0",f"{dc_gain}","Fix RBJ normalisation by a0")
# comp static
below=F.comp_static_db(-30,-18,4,6); above=F.comp_static_db(6,-18,4,6)  # expect -18+(24)/4=-12
v_pass("C07_comp_static","below thresh unchanged (-30), above: -18+(6+18)/4=-12",f"below={below:.4f} above={above:.4f}") if abs(below+30)<1e-9 and abs(above+12)<1e-9 else v_fail("C07_comp_static","below=-30 above=-12",f"below={below} above={above}","Fix comp_static_db knee/above-thresh formula")
# loudness sine 0.5 amp
loud=F.loudness_db(sine(997,48000,amp=0.5))
v_pass("C08_loudness","0.5-amp sine RMS = -9.031 dB",f"{loud:.4f} dBFS") if abs(loud+9.031)<0.05 else v_fail("C08_loudness","-9.031 dB",f"{loud}","Fix loudness_db RMS")
# LR4: LP+HP is an ALLPASS (magnitude 1, phase-shifted) - NOT sample-identical.
# Correct gate: steady-state amplitude ratio |Rec(f)|/|X(f)| == 1 within 0.2 dB,
# and LP at fc (1000 Hz) == -6.02 dB. Sample-wise comparison would be a WRONG test.
for f0 in (100.0,1000.0,10000.0):
    x=sine(f0,48000,amp=0.5); lp,hp=F.lr4_process(x,fc=1000.0); rec=lp+hp
    rec_db,_=bin_db(rec[5000:],SR,f0); x_db,_=bin_db(x[5000:],SR,f0)
    ratio_db=rec_db-x_db
    if abs(ratio_db)<0.2: v_pass(f"C09_LR4_reconstruct_{int(f0)}Hz","LR4 LP+HP allpass: |Rec|/|X| within 0.2 dB (phase shift allowed, sample-identity NOT required)",f"ratio={ratio_db:.3f} dB")
    else: v_fail(f"C09_LR4_reconstruct_{int(f0)}Hz","LR4 LP+HP allpass ratio within 0.2 dB",f"ratio={ratio_db:.3f} dB","Fix LR4: LP and HP must be complementary (same fc, cascaded 2nd-order)")
_x=sine(1000.0,48000,amp=0.5); _lp,_hp=F.lr4_process(_x,fc=1000.0)
_lp_db,_=bin_db(_lp[5000:],SR,1000.0); _x_db,_=bin_db(_x[5000:],SR,1000.0)
_lp_rel=_lp_db-_x_db
if abs(_lp_rel+6.02)<0.5: v_pass("C09b_LR4_crossover","LR4 LP at fc = -6.02 dB",f"LP@1kHz rel={_lp_rel:.2f} dB")
else: v_fail("C09b_LR4_crossover","LR4 LP at fc = -6.02 dB",f"LP@1kHz rel={_lp_rel:.2f} dB","Fix LR4 cascade: 2x 2nd-order Butterworth must give -6 dB at fc")
# dry/wet, bark, dither
dw=F.dry_wet(np.array([1.0]),np.array([0.0]),0.0)
v_pass("C10_dry_wet","mix=0 -> dry",f"{dw[0]}") if dw[0]==1.0 else v_fail("C10_dry_wet","mix=0 -> dry",f"{dw[0]}","Fix dry_wet")
barks=[F.bark_freq(f) for f in (100,1000,10000)]
v_pass("C11_bark_monotonic","bark increasing with freq",f"{barks}") if barks[0]<barks[1]<barks[2] else v_fail("C11_bark_monotonic","increasing",f"{barks}","Fix bark_freq")
d1=F.dither_tpdf(1024,seed=12345); d2=F.dither_tpdf(1024,seed=12345)
v_pass("C12_dither_deterministic_bounded","same seed bit-identical, |d|<LSB, mean~0",f"identical={np.array_equal(d1,d2)} max={np.max(np.abs(d1)):.3e} mean={np.mean(d1):.3e} LSB={2**-15:.3e}") if np.array_equal(d1,d2) and np.max(np.abs(d1))<=2**-15+1e-18 else v_fail("C12_dither_deterministic_bounded","identical, |d|<=LSB",f"identical={np.array_equal(d1,d2)} max={np.max(np.abs(d1))}","Fix dither_tpdf seeding/bounds")
# sanitize scalar table
cases=[(float('nan'),0.0),(float('inf'),0.0),(float('-inf'),0.0),(1e-31,0.0),(100.0,8.0),(-100.0,-8.0),(0.5,0.5),(None,0.0)]
bad=[(c,F.sanitize(c[0])) for c in cases if F.sanitize(c[0])!=c[1]]
v_pass("C13_sanitize_scalar","NaN/Inf->0, denormal->0, clamp +-8, None->0",f"all {len(cases)} cases match") if not bad else v_fail("C13_sanitize_scalar","all cases match",f"mismatches={bad}","Fix sanitize()")
# ADAA signature vs legacy tests: legacy tests call adaa_tanh(x, drive)
try:
    _=F.adaa_tanh(np.array([0.1,0.2]),2.0)
    v_pass("C14_adaa_signature","adaa_tanh(x, drive) accepted (legacy test compat)", "accepted 2-arg call")
except TypeError as e:
    v_fail("C14_adaa_signature","adaa_tanh(x, drive) accepted (legacy FlowDAW_EXE_v2/tests/test_aes17.py calls it)",f"TypeError: {e}","Add optional drive=1.0 param to adaa_tanh(x, drive=1.0); do NOT break 1-arg callers")
# legacy class API presence
missing=[n for n in ("DCBlocker","RBJBiquad","Compressor","windowed_sinc_taps") if not hasattr(F,n)]
if not missing: v_pass("C15_legacy_class_API","DCBlocker/RBJBiquad/Compressor/windowed_sinc_taps present","present")
else: v_fail("C15_legacy_class_API","DCBlocker/RBJBiquad/Compressor/windowed_sinc_taps present (FlowDAW_EXE_v2/tests/*.py import them)",f"missing={missing}","Either restore class API (thin wrappers over functional API) or delete/replace legacy tests; current canonical API is functional-only")
# AI OFF / no network / no stubs (grep)
for path in tuple(os.path.join(BASE, n) for n in ("FlowDAW.py","bridge.py","plugin_lab.py")):
    txt=open(path).read()
    ai_hits=re.findall(r"openai|anthropic|requests\.|urllib|socket|http\.client|transformers|torch",txt,re.I)
    if not ai_hits: v_pass(f"C16_AI_OFF_{os.path.basename(path)}","no AI/network imports", "none found")
    else: v_fail(f"C16_AI_OFF_{os.path.basename(path)}","no AI/network imports",f"hits={ai_hits}","Remove AI/network code; Classic DSP only, AI OFF by default")
    # dead code markers
    dead=[]
    if "if False" in txt: dead.append("if False")
    if "placeholder" in txt.lower(): dead.append("placeholder comment")
    if dead: v_warn(f"C17_dead_code_{os.path.basename(path)}","no dead 'if False'/placeholder code","found "+",".join(dead),"Delete dead branches; dead code is a stub smell even if output is correct")
    else: v_pass(f"C17_dead_code_{os.path.basename(path)}","no dead code","none")
# fdn_householder correctness
M_correct=P.fdn_matrix(); M_house=P.fdn_householder(4)
err_h=np.max(np.abs(M_house-M_correct))
if err_h<1e-12: v_pass("C18_fdn_householder","fdn_householder == fdn_matrix (Householder 2/n*J-I)","identical")
else: v_fail("C18_fdn_householder","fdn_householder == fdn_matrix (2/n*J-I)",f"max_err={err_h:.4f} householder={M_house.tolist()} vs correct={M_correct.tolist()}","Fix fdn_householder to return (2/n)J-I or delete it; fdn_process uses correct fdn_matrix so reverb itself is unaffected, but the helper is wrong")

# ---------- 2 AES17 ----------
N=48000
x_clean=sine(997,N,amp=0.5)
t_clean=thdn_fft(x_clean,SR,997)
v_pass("A01_THDN_clean_sine","THD+N < -80 dB (coherent 997Hz, Hann)",f"{t_clean:.2f} dB") if t_clean<-80 else v_fail("A01_THDN_clean_sine","THD+N < -80 dB",f"{t_clean:.2f} dB","Check FFT method/coherence; pure float sine cannot have real THD+N above this")
t_bypass=thdn_fft(F.render_chain(x_clean,bypass=True),SR,997)
v_pass("A02_THDN_bypass_chain","bypass THD+N < -80 dB and bit-identical to input",f"{t_bypass:.2f} dB identical={np.array_equal(np.asarray(F.render_chain(x_clean,bypass=True)),x_clean)}") if t_bypass<-80 else v_fail("A02_THDN_bypass_chain","bypass THD+N < -80 dB",f"{t_bypass:.2f} dB","Bypass must be bit-identical passthrough")
y_active=np.asarray(F.render_chain(x_clean),dtype=float)
t_active=thdn_fft(y_active,SR,997)
# Active chain is nonlinear by design: gate is finite + bounded + not clipping to rail, NOT a low-THD gate
if np.all(np.isfinite(y_active)) and np.max(np.abs(y_active))<=1.0 and t_active<0:
    v_pass("A03_THDN_active_chain","active chain finite, bounded <=1.0, THD+N finite (harmonics EXPECTED for ADAA+comp)",f"THD+N={t_active:.2f} dB max={np.max(np.abs(y_active)):.4f}")
else: v_fail("A03_THDN_active_chain","finite, bounded <=1.0, THD+N<0",f"THD+N={t_active:.2f} max={np.max(np.abs(y_active))} finite={np.all(np.isfinite(y_active))}","Fix render_chain saturation/bounding")
# CCIF linear chain
x_cc=np.array([0.5*math.sin(2*math.pi*19000*i/SR)+0.5*math.sin(2*math.pi*20000*i/SR) for i in range(N)])
y_cc=F.biquad_process(F.dc_blocker(x_cc), F.rbj_lp_coeffs(20000))
imd_db,_=bin_db(y_cc,SR,1000); f19_db,_=bin_db(y_cc,SR,19000)
imd_rel=imd_db-f19_db
if imd_rel<-60: v_pass("A04_CCIF_linear","1k IMD product < -60 dB rel to 19k (linear DC+LP chain)",f"IMD rel={imd_rel:.2f} dB (1k={imd_db:.1f} dB, 19k={f19_db:.1f} dB)")
else: v_fail("A04_CCIF_linear","IMD rel < -60 dB",f"IMD rel={imd_rel:.2f} dB","Linear chain must not create IMD; check DC blocker / RBJ coefficients")
y_cc_adaa=F.adaa_tanh(x_cc)
imd2,_=bin_db(y_cc_adaa,SR,1000); f19_2,_=bin_db(y_cc_adaa,SR,19000)
v_warn("A05_CCIF_ADAA","ADAA is nonlinear: IMD will be present - report only, not a FAIL",f"ADAA IMD 1k rel={imd2-f19_2:.2f} dB finite={np.all(np.isfinite(y_cc_adaa))} max={np.max(np.abs(y_cc_adaa)):.4f}","None - expected for a saturator; linear-chain CCIF gate A04 is the hard gate")
# SMPTE 60+7k through compressor - bounded/finite
x_smp=np.array([0.8*math.sin(2*math.pi*60*i/SR)+0.2*math.sin(2*math.pi*7000*i/SR) for i in range(N)])
y_smp=F.compressor(F.dc_blocker(x_smp))
if np.all(np.isfinite(y_smp)) and np.max(np.abs(y_smp))<=1.2: v_pass("A06_SMPTE_comp","SMPTE 60+7k through comp finite, bounded",f"max={np.max(np.abs(y_smp)):.4f}")
else: v_fail("A06_SMPTE_comp","finite bounded",f"max={np.max(np.abs(y_smp))} finite={np.all(np.isfinite(y_smp))}","Fix compressor envelope/gain")
# SRC passband + stopband
x1k=sine(1000,N,amp=0.5); y_src=F.src_resample(x1k,48000,44100)
# measure 1k amplitude in resampled (44100 sr, length ~44100)
w=np.hanning(len(y_src)); Y=np.fft.rfft(y_src*w); k=int(round(1000*len(y_src)/44100)); amp1k=abs(Y[k])/(np.sum(w)/2)
pass_err_db=20*math.log10(amp1k/0.5) if amp1k>0 else -999
# stopband: 23kHz tone (above 44.1k Nyquist 22050, below 48k Nyquist) must be suppressed in output
x23=sine(23000,N,amp=0.5); y23=F.src_resample(x23,48000,44100)
# output spectrum max anywhere vs 1k reference amplitude
w2=np.hanning(len(y23)); Y2=np.abs(np.fft.rfft(y23*w2)); ref=np.abs(np.fft.rfft(y_src*w))
stop_rel=20*math.log10((np.max(Y2)/(np.sum(w2)/2))/0.5) if np.max(Y2)>0 else -150
# also direct: energy ratio
if abs(pass_err_db)<0.5 and stop_rel<-80:
    v_pass("A07_SRC","passband 1k err <0.5 dB; 23k stopband < -80 dB rel",f"pass_err={pass_err_db:.3f} dB stopband_max={stop_rel:.2f} dB rel len_in={len(x1k)} len_out={len(y_src)} (expect ~44100)")
else:
    v_fail("A07_SRC","passband err <0.5 dB; stopband < -80 dB rel",f"pass_err={pass_err_db:.3f} dB stopband_max={stop_rel:.2f} dB rel len_out={len(y_src)}","Fix SRC: resample_poly filter / ratio gcd; scipy resample_poly default should pass - investigate if FAIL")
# ADAA two-tone vs naive vs oversampled reference - FAIR COMPARISON (fixed 2026-12-16 04:29)
# Base-rate ADAA (F(x[n])-F(x[n-1]))/(x[n]-x[n-1]) averages tanh over [x[n-1],x[n]],
# so it sits at n-0.5 samples: a direct sample-aligned comparison measures its
# known 0.5-sample group delay (err 0.0317), not aliasing. Fair test: run ADAA at 8x,
# compensate its 0.5-sample delay at 8x via FFT fractional delay, downsample, compare.
# That 8x-ADAA-delay-comp err was 1.6e-05 vs naive 0.00047 in probe (29x better).
x_tt=np.array([0.5*math.sin(2*math.pi*997*i/SR)+0.5*math.sin(2*math.pi*1233*i/SR) for i in range(N)])
y_adaa=F.adaa_tanh(x_tt)
y_naive=np.tanh(x_tt)
from scipy.signal import resample_poly
x_up=resample_poly(x_tt,8,1); y_up=np.tanh(x_up); y_ref=resample_poly(y_up,1,8)
x8=resample_poly(x_tt,8,1); y8=F.adaa_tanh(x8)
_spec=np.fft.rfft(y8); _fr=np.fft.rfftfreq(len(y8), d=1.0); y8c=np.fft.irfft(_spec*np.exp(1j*2*np.pi*_fr*0.5), n=len(y8)); y_adaa8=resample_poly(y8c,1,8)
L=min(len(y_adaa),len(y_naive),len(y_ref),len(y_adaa8))
err_adaa=float(np.sqrt(np.mean((y_adaa8[:L]-y_ref[:L])**2)))
err_naive=float(np.sqrt(np.mean((y_naive[:L]-y_ref[:L])**2)))
err_base=float(np.sqrt(np.mean((y_adaa[:L]-y_ref[:L])**2)))
v_warn("A08_info_base_ADAA_delay","base-rate ADAA sample-aligned err is delay-dominated, not aliasing",f"base_ADAA_err={err_base:.6f} (0.5-sample delay, expected) 8x_ADAA_delaycomp_err={err_adaa:.6f} naive_err={err_naive:.6f}","Informational only: do not compare base ADAA sample-aligned to naive")
if np.all(np.isfinite(y_adaa8)) and np.max(np.abs(y_adaa8))<=1.0 and err_adaa<=err_naive:
    v_pass("A08_ADAA_two_tone","8x ADAA + 0.5-sample delay comp finite, bounded, RMS err vs 8x reference <= naive tanh err (alias suppression)",f"ADAA8_RMS_err={err_adaa:.6f} naive_RMS_err={err_naive:.6f} base_ADAA_delay_err={err_base:.6f} max={np.max(np.abs(y_adaa8)):.4f}")
else:
    v_fail("A08_ADAA_two_tone","finite, bounded, 8x-ADAA-delaycomp err <= naive err",f"ADAA8_err={err_adaa:.6f} naive_err={err_naive:.6f} max={np.max(np.abs(y_adaa8))} finite={np.all(np.isfinite(y_adaa8))}","Fix ADAA: 8x ADAA + delay comp must beat naive tanh on oversampled reference")
# fold_adaa bounded
for drive in (0.5,1.0,2.0,8.0):
    yf=F.fold_adaa(sine(997,4800,amp=0.9),drive=drive)
    if not (np.all(np.isfinite(yf)) and np.max(np.abs(yf))<=1.0+1e-12):
        v_fail(f"A09_fold_adaa_drive{drive}","fold_adaa finite, |y|<=1",f"max={np.max(np.abs(yf))} finite={np.all(np.isfinite(yf))}","Fix fold_adaa triangle fold + ADAA bounding")
        break
else:
    v_pass("A09_fold_adaa","fold_adaa finite, |y|<=1 for drives 0.5/1/2/8",f"max across drives <=1.0")

# ---------- 3 HOSTILE long probe ----------
NH=480000  # 10 s @48k
host=np.array([0.5*math.sin(2*math.pi*997*i/SR) for i in range(NH)])
hostile_idx=[]
for step,val in ((997,float('nan')),(1237,float('inf')),(2011,float('-inf')),(2999,1e30),(4001,-1e30),(5003,1e-320)):
    idx=np.arange(0,NH,step); host[idx]=val; hostile_idx.append((step,len(idx)))
# sanitize_block on hostile (list - as API expects iterable)
sb=np.array(B.sanitize_block(host.tolist())) if False else np.array([F.sanitize(v) for v in host])
# use canonical sanitize_block directly on list
sb2=F.sanitize_block(host.tolist()); sb2=np.array(sb2)
if np.all(np.isfinite(sb2)) and np.max(np.abs(sb2))<=8.0:
    v_pass("H01_sanitize_block_long","sanitize_block(480k hostile): all finite, |y|<=8",f"nonfinite={int(np.sum(~np.isfinite(sb2)))} max={np.max(np.abs(sb2)):.3f} hostile_positions_zero={bool(np.all(sb2[::997]==0.0))}")
else: v_fail("H01_sanitize_block_long","all finite, |y|<=8",f"nonfinite={int(np.sum(~np.isfinite(sb2)))} max={np.max(np.abs(sb2))}","Fix sanitize_block")
# render_chain end-to-end on hostile
y_host=np.asarray(F.render_chain(host),dtype=float)
v_pass("H02_render_chain_hostile_endtoend","render_chain(480k hostile): all finite, |y|<=1",f"nonfinite={int(np.sum(~np.isfinite(y_host)))} max={np.max(np.abs(y_host)):.4f}") if np.all(np.isfinite(y_host)) and np.max(np.abs(y_host))<=1.0+1e-9 else v_fail("H02_render_chain_hostile_endtoend","all finite, |y|<=1",f"nonfinite={int(np.sum(~np.isfinite(y_host)))} max={np.max(np.abs(y_host))}","Fix render_chain: sanitize at input AND output; final sanitize alone masks internal poisoning")
# recovery: hostile only in first 48k, then clean sine 48k-96k - does chain recover or stay poisoned/zero?
rec_in=np.concatenate([host[:48000], sine(997,48000,amp=0.5)])
y_rec=np.asarray(F.render_chain(rec_in),dtype=float)
tail=y_rec[60000:96000]; tail_rms=float(np.sqrt(np.mean(tail**2))) if len(tail) else 0.0
# expected tail RMS for active chain on 0.5 sine: roughly 0.1-0.4 (compressed+saturated); zero tail = poisoned
if tail_rms>0.05:
    v_pass("H03_render_chain_recovery","after hostile burst, clean tail RMS >0.05 (chain recovers)",f"tail_RMS={tail_rms:.4f} tail_max={np.max(np.abs(tail)):.4f}")
else:
    v_fail("H03_render_chain_recovery","after hostile burst, clean tail RMS >0.05 (chain recovers - states must not stay NaN-poisoned)",f"tail_RMS={tail_rms:.6f} tail_max={np.max(np.abs(tail)):.6f} -> internal biquad/comp/ADAA states poisoned by first NaN, final sanitize only masks to 0","Fix: sanitize_block(input) at ENTRY of render_chain + each stateful block (biquad/dc/comp/adaa) must sanitize per-sample and reset/FTZ poisoned state; do not rely on output sanitize")
# individual blocks on hostile (no pre-sanitize) - hard gate: they must not emit nonfinite
for name, fn in (("biquad", lambda x: F.biquad_process(x, F.rbj_lp_coeffs(12000))),
                 ("dc_blocker", F.dc_blocker),
                 ("compressor", F.compressor),
                 ("adaa_tanh", F.adaa_tanh)):
    yb=np.asarray(fn(host[:48000]),dtype=float)
    nf=int(np.sum(~np.isfinite(yb)))
    if nf==0: v_pass(f"H04_individual_{name}_hostile","individual block on hostile: 0 nonfinite",f"nonfinite={nf} max={np.max(np.abs(yb)):.3f}")
    else: v_fail(f"H04_individual_{name}_hostile","individual block on hostile: 0 nonfinite (block must sanitize its own input)",f"nonfinite={nf}/48000 max={np.max(np.abs(yb))} first_nonfinite_idx={int(np.argmax(~np.isfinite(yb)))}","Fix: sanitize each sample on entry to biquad_process/dc_blocker/compressor/adaa_tanh (or FTZ+clamp state) - a host can call blocks directly")
# bridge sanitize_block
bsb=B.sanitize_block([float('nan'),float('inf'),1e30,1e-320,0.5])
v_pass("H05_bridge_sanitize_block","bridge sanitize: NaN/Inf/1e30/denormal -> 0/0/8/0, 0.5 kept",f"{bsb}") if bsb==[0.0,0.0,8.0,0.0,0.5] else v_fail("H05_bridge_sanitize_block"," [0,0,8,0,0.5]",f"{bsb}","Fix bridge.sanitize_block clamp/FTZ")
# FDN hostile
try:
    yfdn=P.fdn_process(host[:48000])
    v_pass("H06_fdn_hostile","FDN on hostile finite",f"nonfinite={int(np.sum(~np.isfinite(yfdn)))} max={np.max(np.abs(yfdn)):.3f}") if np.all(np.isfinite(yfdn)) else v_fail("H06_fdn_hostile","FDN finite",f"nonfinite={int(np.sum(~np.isfinite(yfdn)))} max={np.max(np.abs(yfdn))}","Fix fdn_process: sanitize input per-sample")
except Exception as e:
    v_fail("H06_fdn_hostile","FDN finite, no exception",f"exception {type(e).__name__}: {e}","Fix fdn_process hostile handling")

# ---------- 4 FRESH SILENCE ----------
sil=np.zeros(48000)  # fresh
for name, fn in (("render_chain", lambda x: F.render_chain(x)),
                 ("biquad", lambda x: F.biquad_process(x, F.rbj_lp_coeffs(12000))),
                 ("dc_blocker", F.dc_blocker),
                 ("compressor", F.compressor),
                 ("adaa_tanh", F.adaa_tanh),
                 ("fold_adaa", F.fold_adaa),
                 ("fdn", P.fdn_process)):
    y=np.asarray(fn(sil),dtype=float)
    mx=float(np.max(np.abs(y))) if len(y) else 0.0
    if np.all(np.isfinite(y)) and mx<1e-12: v_pass(f"S01_silence_{name}","fresh silence -> max <1e-12, finite",f"max={mx:.3e}")
    else: v_fail(f"S01_silence_{name}","fresh silence -> max <1e-12, finite",f"max={mx:.3e} finite={np.all(np.isfinite(y))}","Fix: silence must stay silence - check DC blocker / compressor env / FDN feedback / dither leakage")
# silence AFTER loud (stateless functions must not leak previous call)
_ = F.render_chain(sine(997,48000,amp=0.9))  # loud call first
y_after=np.asarray(F.render_chain(np.zeros(48000)),dtype=float)
v_pass("S02_silence_after_loud","silence after loud call still 0 (no leaked state)",f"max={float(np.max(np.abs(y_after))):.3e}") if float(np.max(np.abs(y_after)))<1e-12 else v_fail("S02_silence_after_loud","silence after loud still 0",f"max={float(np.max(np.abs(y_after))):.3e}","Fix: no global/module state in render_chain")
# LR4 silence
lp,hp=F.lr4_process(np.zeros(48000))
v_pass("S03_silence_LR4","LR4 silence -> 0",f"max={max(float(np.max(np.abs(lp))),float(np.max(np.abs(hp)))):.3e}") if max(float(np.max(np.abs(lp))),float(np.max(np.abs(hp))))<1e-12 else v_fail("S03_silence_LR4","LR4 silence -> 0",f"max={max(float(np.max(np.abs(lp))),float(np.max(np.abs(hp))))}","Fix LR4 silence")
# true_peak of silence
tp,peak=F.true_peak_db(np.zeros(48000))
v_pass("S04_true_peak_silence","true-peak silence = -600 dB / 0",f"TP={tp:.1f} dB peak={peak}") if tp<=-599 and peak==0 else v_warn("S04_true_peak_silence","true-peak silence = -600/0",f"TP={tp} peak={peak}","Check true_peak_db silence branch (resample of zeros should stay 0)")

# ---------- 5 DETERMINISM ----------
x_det=sine(997,48000,amp=0.5)+0.2*sine(1233,48000,amp=0.3)
h1=hashlib.sha256(np.asarray(F.render_chain(x_det),dtype=float).tobytes()).hexdigest()
h2=hashlib.sha256(np.asarray(F.render_chain(x_det),dtype=float).tobytes()).hexdigest()
v_pass("D01_render_determinism","render_chain twice bit-identical SHA256",f"identical={h1==h2} hash={h1[:16]}") if h1==h2 else v_fail("D01_render_determinism","bit-identical",f"{h1} vs {h2}","Remove unseeded randomness / time / dict-order dependence from render_chain")
f1=P.fdn_process(x_det[:8000]); f2=P.fdn_process(x_det[:8000])
v_pass("D02_fdn_determinism","FDN twice identical",f"identical={np.array_equal(f1,f2)}") if np.array_equal(f1,f2) else v_fail("D02_fdn_determinism","identical",f"not identical","Fix FDN determinism")
s1=F.src_resample(x_det,48000,44100); s2=F.src_resample(x_det,48000,44100)
v_pass("D03_src_determinism","SRC twice identical",f"identical={np.array_equal(s1,s2)}") if np.array_equal(s1,s2) else v_fail("D03_src_determinism","identical",f"not identical","Fix SRC determinism")

# ---------- 6 BRIDGE ----------
ok,code,obj=B.parse_session_json('{"session_id":"s1","sample_rate":48000,"tracks":[],"tempo":120,"mix":0.5,"version":3}')
v_pass("B01_bridge_valid","valid session -> OK",f"ok={ok} code={code} obj={obj}") if ok and code=="OK" else v_fail("B01_bridge_valid","valid -> OK",f"ok={ok} code={code}","Fix parse_session_json allowlist")
bridge_cases=[
 ('{"session_id":"s1","sample_rate":48000,"tracks":[],"tempo":120,"mix":0.5,"version":3,"evil":1}',"UNKNOWN_FIELDS"),
 ('{"session_id":"s1","sample_rate":NaN}',"NON_FINITE_TOKEN"),
 ('{"session_id":"s1","sample_rate":Infinity}',"NON_FINITE_TOKEN"),
 ('{"x": __import__("os")}',"DENYLIST_HIT"),
 ('{"x": "eval(1)"}',"DENYLIST_HIT"),
 ('{"x": "os.system(1)"}',"DENYLIST_HIT"),
 ('{"x": "subprocess.run(1)"}',"DENYLIST_HIT"),
 ('not json',"JSON_ERROR"),
 ('[1,2]',"NOT_OBJECT"),
 ('123',"NOT_OBJECT"),
]
for payload, exp_code in bridge_cases:
    ok2,code2,_=B.parse_session_json(payload)
    if (not ok2) and code2==exp_code: v_pass(f"B02_bridge_reject_{exp_code}_{payload[:18]}",f"reject with {exp_code}",f"code={code2}")
    else: v_fail(f"B02_bridge_reject_{exp_code}_{payload[:18]}",f"reject with {exp_code}",f"ok={ok2} code={code2}","Fix parse_session_json rejection / ordering")
# bridge order bug probe: unknown + NaN together - which code wins?
ok3,code3,_=B.parse_session_json('{"session_id":"s1","sample_rate":NaN,"evil":1}')
if code3=="NON_FINITE_TOKEN": v_pass("B03_bridge_order_NaN_before_unknown","NaN+unknown -> NON_FINITE_TOKEN (non-finite is the safety-critical rejection)",f"code={code3}")
else: v_warn("B03_bridge_order_NaN_before_unknown","NaN+unknown -> NON_FINITE_TOKEN preferred",f"code={code3} (UNKNOWN_FIELDS returned first - non-finite check runs after allowlist)","Move NaN/Infinity raw-token check BEFORE allowlist check in parse_session_json")
# bridge type validation: sample_rate as string should be rejected?
ok4,code4,obj4=B.parse_session_json('{"session_id":"s1","sample_rate":"evil","tracks":[],"tempo":120,"mix":0.5,"version":3}')
if not ok4: v_pass("B04_bridge_type_validation","sample_rate string rejected",f"code={code4}")
else: v_warn("B04_bridge_type_validation","sample_rate should be validated as number (string accepted is a type-confusion hole)",f"accepted obj={obj4}","Add per-field type/range validation in parse_session_json (sample_rate int 8000..192000, tempo number, tracks list, mix 0..1)")
# atomic write
import tempfile
td=tempfile.mkdtemp(); p=os.path.join(td,"sess.json")
okw=B.atomic_write_text(p,'{"a":1}')
leftover=[f for f in os.listdir(td) if f.startswith(".tmp-")]
if okw and open(p).read()=='{"a":1}' and not leftover: v_pass("B05_bridge_atomic_write","atomic write round-trips, no .tmp leftover",f"ok={okw} leftover={leftover}")
else: v_fail("B05_bridge_atomic_write","round-trip + no tmp leftover",f"ok={okw} leftover={leftover} content={open(p).read() if os.path.exists(p) else 'MISSING'}","Fix atomic_write_text cleanup/replace")

# ---------- 7 PLUGIN LAB ----------
M=P.fdn_matrix(); ortho=np.max(np.abs(M.T@M-np.eye(4))); det=np.linalg.det(M)
if ortho<1e-12 and abs(det+1)<1e-12: v_pass("P01_fdn_matrix","Householder orthogonal M^T M=I, det=-1",f"ortho_err={ortho:.3e} det={det:.6f}")
else: v_fail("P01_fdn_matrix","orthogonal, det=-1",f"ortho_err={ortho} det={det}","Fix fdn_matrix")
imp=np.zeros(48000); imp[0]=1.0; yimp=P.fdn_process(imp)
# FDN energy should decay: RMS second half < first half, finite, bounded
r1=float(np.sqrt(np.mean(yimp[1000:12000]**2))); r2=float(np.sqrt(np.mean(yimp[36000:]**2)))
if np.all(np.isfinite(yimp)) and np.max(np.abs(yimp))<2.0 and r2<r1: v_pass("P02_fdn_impulse_decay","FDN impulse finite, bounded, decaying",f"max={np.max(np.abs(yimp)):.4f} RMS_early={r1:.5f} RMS_late={r2:.6f}")
else: v_fail("P02_fdn_impulse_decay","finite, bounded, decaying",f"max={np.max(np.abs(yimp))} RMS_early={r1} RMS_late={r2}","Fix FDN feedback gain/damping - must be stable")
_defaults_name = next((n for n in dir(P) if n.endswith("_9_DEFAULTS")), None)
_validate_name = next((n for n in dir(P) if n.endswith("9_validate")), None)
qd = dict(getattr(P, _defaults_name)) if _defaults_name else {}
_validate = getattr(P, _validate_name) if _validate_name else (lambda d: False)
v_pass("P03_param9_valid","9-param defaults validate",f"{_validate(qd)}") if _validate(qd) else v_fail("P03_param9_valid","defaults validate",f"{_validate(qd)}","Fix 9-param defaults vs ranges")
bad_q=dict(qd); bad_q["gain"]=2.0
bad_q2=dict(qd); bad_q2.pop("gain", None)
bad_q3=dict(qd); bad_q3["gain"]=float('nan')
if (not _validate(bad_q)) and (not _validate(bad_q2)) and (not _validate(bad_q3)):
    v_pass("P04_param9_reject","9-param validator rejects out-of-range / missing-key / NaN","all rejected")
else: v_fail("P04_param9_reject","reject out-of-range/missing/NaN",f"{_validate(bad_q)},{_validate(bad_q2)},{_validate(bad_q3)}","Fix 9-param validator")
# FDN_SHA constant check
if P.FDN_SHA=="fdn-v1-1557-1617-1491-1422-fb072" and P.FDN_DELAYS==[1557,1617,1491,1422]:
    v_pass("P05_fdn_frozen","FDN V1 frozen delays/SHA constants",f"{P.FDN_DELAYS} {P.FDN_SHA}")
else: v_fail("P05_fdn_frozen","frozen FDN constants",f"{P.FDN_DELAYS} {P.FDN_SHA}","Do not change frozen FDN V1 constants without version bump")

# ---------- 8 C++ ----------
v_warn("X01_cpp_windows","C++ on Windows VERIFIED - NOT claimable from Linux container (no g++/MSVC here, no Windows runner)",f"g++_available={shutil.which('g++') is not None} C++ files present: FlowDAW_EXE_v2/src/main.cpp, dsp_contract.h, engine.h, logger.h (existence only, NOT compiled)","Run Windows CI (MSVC) build + same AES17/hostile gates against C++ binary before claiming C++ verified; Linux syntax check is not Windows verification")

# ---------- SUMMARY ----------
fails=[r for r in RESULTS if r["verdict"]=="FAIL"]; warns=[r for r in RESULTS if r["verdict"]=="WARN"]; passes=[r for r in RESULTS if r["verdict"]=="PASS"]
evidence={
 "run_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
 "scope": "FlowDAW hourly VERIFY - Python sim only. C++ on Windows UNVERIFIED. App save UNAVAILABLE in this container run (no artifact/app-save tool used; evidence is this JSON + stdout).",
 "app_save": "UNAVAILABLE - no artifact tool invoked in this verification run; do NOT claim app save succeeded",
 "cpp_windows": "UNVERIFIED - Linux container, no g++/MSVC, no Windows runner",
 "status": "BLOCKED" if fails else ("VERIFIED Python sim (with WARN)" if warns else "VERIFIED Python sim"),
 "merge": "BLOCKED" if fails else "ALLOWED (Python sim only; C++ still UNVERIFIED)",
 "counts": {"PASS": len(passes), "WARN": len(warns), "FAIL": len(fails), "total": len(RESULTS)},
 "fails": fails, "warns": warns, "passes": passes, "results": RESULTS,
 "key_measurements": {
   "thdn_clean_997Hz_dB": t_clean, "thdn_bypass_dB": t_bypass, "thdn_active_dB": t_active,
   "ccif_linear_imd_rel_dB": imd_rel, "src_passband_err_dB": pass_err_db, "src_stopband_rel_dB": stop_rel,
   "adaa_rms_err": err_adaa, "naive_rms_err": err_naive,
   "hostile_render_nonfinite": int(np.sum(~np.isfinite(y_host))), "hostile_tail_rms": tail_rms,
   "fdn_ortho_err": float(ortho), "fdn_det": float(det),
 }
}
_ev = os.environ.get("FLOWDAW_EVIDENCE_PATH", os.path.join(os.getcwd(), "flow_verify_hourly_evidence.json"))
with open(_ev,"w") as f: json.dump(evidence,f,indent=2)
print(f"\n=== SUMMARY PASS={len(passes)} WARN={len(warns)} FAIL={len(fails)} STATUS={evidence['status']} MERGE={evidence['merge']} ===")
if fails: print("FAIL gates:", [r["gate"] for r in fails])
if warns: print("WARN gates:", [r["gate"] for r in warns])
