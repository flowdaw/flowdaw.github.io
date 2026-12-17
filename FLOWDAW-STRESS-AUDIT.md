# FlowDAW Stress Audit — upload / long / mono / Cancel / narrow / console

Track 4/4, 2026-12-17. Scope: `index.html` 104,942 B, sha256 `a39a20fc…fb91`
(local == live per integrator), standalone FlowDAW only. No index/module edits,
no push. Deliverables: this file + `tests/test_stress_audit.mjs`
(at audit time **44/48 PASS, 4 RED = defects S1–S4 below**; integrator
patched S1/S2/S4/S5 + S3 interim async encode/busy-label 2026-12-17,
oracle now **48/48 PASS exit 0**. S3 worker/chunked Apply renders remain
queued — Apply renders are still offline sync, labelled, not cancellable).

## Method (evidence, not claims)

- **Real headless Chromium** (Playwright `chrome-headless-shell` on VM, driven
  via CDP, `file://…/repo/index.html`): file-input uploads of generated
  fixtures — mono 2 s, stereo 2 s, **long stereo 120 s (23 MB)**, quad 4 ch,
  invalid text `.wav`, empty file, truncated 100 B WAV — then Process, Cancel
  mid-process, 15 Apply buttons on mono, sync-block timing on 120 s, source-swap
  races, viewport emulation 320/360/390/768 (+280→311 min), console/exception/
  Log capture, `window.__faults`.
- Node oracle `tests/test_stress_audit.mjs`: static DOM/CSS checks + pure-module
  mono/long(30 s)/hostile(NaN/±Inf/1e308) inputs.
- Caveats: VM is 1.5 shared CPU with other tracks running — absolute freeze
  times are inflated; ordering/magnitude is real (Node cross-checks given).
  Probe 1 double-fired `change` (my dispatch + native), so its loads logged
  twice; probes 2–3 single-fired. Decode resampled fixtures 48k→44.1k
  (headless AudioContext rate), normal Web Audio behaviour.

## PASS evidence

| Area | Result |
|---|---|
| Boot/console | SafeBoot `Active • System Healthy (0 faults)`, `__faults=[]`, **0 console errors/exceptions** across all probes |
| Invalid upload | `ERROR decoding invalid.wav: Unable to decode audio data`, Process stays disabled, shell intact; empty file same; input reset so same file re-pickable (index:501-507) |
| Mono load+process | 1 ch loads, Process → peak −6.47 dBFS, Download/Play enabled |
| Mono Applies (browser) | finish, spectral, reverb3, width, vocal, density, learn, translation, validate, repair, layers, codec, FX, edit all completed, no fault (mono duplicated `chans[1]\|\|chans[0]` at finish/trans/reverb/width, index:1069/1154/1201/1397) |
| Mono modules (Node) | validation corr=null (unmeasured, not faked), learn corr=null + silence fail-closed, project mixdown mono→stereo constant-power exact, WAV mono header ch=1 exact size, spectral/density/vocal/codec/repair/translation/reverb/layers(mask err 2.1e-14)/studio/width(corr 0.687)/grab-EQ finite |
| Long Process+Cancel | 120 s stereo: progress live (7.4 % at 0.7 s), **Cancel → stopped at 7 %, partial discarded, Download stayed disabled**, buttons restored; full run 7.2 s, peak −6.47. Chunk 32768 + `setTimeout(0)` yield + per-chunk `cancelFlag` poll (index:536-548) works |
| Quad 4 ch | loads + processes (all 4 ch through chain) — see S5 labelling gap |
| Narrow layout | **No horizontal overflow at 320/360/390/768** (`scrollWidth==innerWidth`, 0 elements escaping outside `.tlwrap/.gridwrap/#log` scroll wrappers); viewport meta line 5; 1 media query (≤640 px thead 190→150); auto-fit grids collapse; timeline/piano/seq scroll internally by design |
| SafeBoot | layer-2 capture (index:9-14), status line, 31 `safe()`-wrapped handlers, named-fault fallback text; no fault fired in any probe |

## RED defects (severity + exact integrator patches)

### S1 HIGH — source-swap race corrupts Process result (proven in browser)
Process loop reads the **global** `srcBuf` every chunk (index:541
`srcBuf.getChannelData(c)`); Upload/Demo stay enabled during processing.
- Race A: 120 s process at 9 % → click Demo (2 s) → run "completes",
  `Processed: RMS −27.48` (120 s of mostly `sanitize(undefined)=0`), Download
  enabled — **120 s output attached to a 2 s source**.
- Race B: 120 s stereo process → upload mono → `ERROR processing: channel
  index (1) exceeds number of channels (1)`.
- Gain/drive already have a stale-check (index:550-554); source does not.
Patch (index process handler, ~525-554):
```js
const buf=srcBuf;                       // capture, was: reads of srcBuf.*
const sr=buf.sampleRate,nCh=buf.numberOfChannels,n=buf.length;
…
for(let c=0;c<nCh;c++){const inp=buf.getChannelData(c),…}   // was srcBuf.
…
if(!done)return;
if(srcBuf!==buf){log("Source changed during processing — result discarded as stale, re-process","warn");return;}
```
Oracle: `DEFECT S1` check flips green on exactly this shape.

### S2 MED — no upload size/duration/channel guard (memory freeze/crash)
index:501-507: whole file → `arrayBuffer()` → `decodeAudioData`, no `f.size`
check anywhere. A 10-min stereo WAV decodes to ~230 MB Float32, Process adds
another full copy, Applies copy again as Float64 — tab OOM/freeze on a big or
hostile file, no named error.
Patch (file handler, before `arrayBuffer()`; constants tunable):
```js
if(f.size>300*1024*1024){log("ERROR "+f.name+": "+Math.round(f.size/1048576)+" MB exceeds 300 MB upload cap","bad");
  $("srcInfo").textContent=f.name+" rejected: file too large (300 MB cap). Previous source unchanged.";e.target.value="";return;}
```
plus post-decode: `if(buf.duration>1200||buf.numberOfChannels>8){…reject named…}`.
Oracle: `DEFECT S2` (`f.size` check) flips green.

### S3 HIGH — Cancel/progress cover only Process; every Apply + Download freezes the tab on long files
1 `cancelFlag` poll site vs 31 SafeBoot Apply handlers, all synchronous.
Measured main-thread block on the 120 s file in Chromium (log timestamps;
VM-inflated, Node cross-check in brackets):
validate **~124 s** [30 s stereo validate = 10.8 s Node], finish ~30 s
[30 s = 3.9 s Node; handler also runs validate+health], spectral ~21 s,
reverb ~12 s, repair-scan ~11 s, codec-scan ~10 s, density ~5 s, vocal ~4 s.
Download encode is sync too: `encodeWav16Blob` (index:468) BigInt TPDF RNG
measured 2.33 s/2M samples Node ⇒ **~12 s freeze for 120 s stereo**, no
progress/cancel. During any of these: no paint, no Cancel, browser "page
unresponsive" territory on Manager's PC for a full song.
Patch, staged:
1. Interim (small): busy affordance — in `safe()` (index:~1045) disable the
   button + set text `Working…`, `await new Promise(r=>setTimeout(r,30))`
   before `fn(ev)` so it paints; log a `long file: render may take a while`
   warn when `srcBuf.duration>60`. Honest label, still blocks.
2. Encode: async chunked `encodeWav16BlobAsync(channels,sr,onProg)` reusing
   CHUNK=32768 + `cancelFlag` poll + yield; Download handler awaits it.
   (Oracle `DEFECT S3` flips green when a second poll site exists — floor,
   not ceiling.)
3. Real fix (queue): chunked/worker renders for validate/finish/spectral/
   reverb/repair/codec, or duration-gated `systemSimReport` skip >60 s.
   Do not claim "cancellable" until a module actually polls.

### S4 LOW — invalid upload is log-only; stale source/output look current
After a valid mono process, uploading `invalid.wav` logs the error but
`srcInfo` still shows `mono.wav…`, Download stays enabled (probe-verified).
Correct retention, invisible signal — user can export the old file believing
it's the new one. Patch (index:506 catch):
```js
}catch(err){log("ERROR decoding "+f.name+": "+err.message,"bad");
  $("srcInfo").textContent=f.name+" could not be decoded — previous source unchanged: "+$("srcInfo").textContent;}
```
Oracle: `DEFECT S4` flips green.

### S5 LOW — truncated/tiny and >2 ch files silently mislabelled
100 B truncated WAV decodes to 0.00 s, Process/Download enable, "Processed"
succeeds on ~14 samples. Quad processes 4 ch but finish/translation/reverb/
width/mixdown silently drop ch 3-4 (`Math.min(2,…)` index:983, `chans[1]`
paths). Patch: in `setSource` (index:492) warn-log `buf.length<1024`
("near-empty file") and `buf.numberOfChannels>2` ("stereo modules use ch 1-2
only"); no behaviour change.

### S6 INFO — Cancel edge cases, acceptable
Cancel during the final chunk's yield is ignored (`done=true` set after yield,
index:545) — result is complete anyway. Cancel on re-process with unchanged
settings leaves the previous identical output downloadable — correct, but
unlabelled; optional log line. No patch required.

## Numbers

- Oracle: **44/48 PASS** (4 RED = S1–S4), ~18–30 s Node runtime.
- Browser: 0 console errors, 0 SafeBoot faults, 0 narrow overflows
  (320–768 px), Cancel effective <1 chunk after click at 7 % of 120 s,
  full 120 s Process 7.2 s, mono 15/15 Applies OK.
- Freeze table + race transcripts: S1/S3 above (probe logs in session).

## Integrator order

S1 (correctness, 4-line patch) → S4+S5 (labels, minutes) → S2 (guard) →
S3 interim busy-label + async encode → S3 worker/chunk queue. Re-run
`node tests/test_stress_audit.mjs` after each: RED count must drop 4→0,
no PASS may regress. Index/docs mirror + live read-back remain integrator's.
