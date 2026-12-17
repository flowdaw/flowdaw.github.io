# FlowDAW project clip-audio embed

Status: built + verified in `flowdaw-project.js` (oracle
`tests/test_project_embed.mjs`, 17 checks). **Wired into `index.html`**
(integrator, 2026-12-17): save embeds clip audio with labelled
EMBED_SIZE_LIMIT fallback to no-audio JSON; load decodes fully before
mutating UI, restores clip 0 per track, logs audioPresent/absent.
Integrator instructions below are the as-built wiring.

## Correction to the task premise

The current schema is already **version 2** (no clip audio), and the
existing oracle requires the strict `deserializeProject` to reject literal
version 1. So "v1 projects still load" is implemented two ways without
breaking that API:

- Legacy **v2 files without clip audio** load unchanged; every clip is
  flagged audio-absent.
- Literal **version-1 files** (assumed same fields, no audio — no v1 writer
  exists in this repo) load only via `deserializeProjectWithAudio`, are
  upgraded to v2 in the result, and are flagged audio-absent. A v1 file
  carrying clip audio, unknown fields, or any other invalid field is
  rejected whole.

## Format

A clip may carry one optional field; all other schema rules unchanged:

```json
"audio": {
  "encoding": "f32le-base64",
  "sampleRate": 48000,
  "channels": 2,
  "frames": 9600,
  "checksum": "fnv1a32:0123abcd",
  "data": "<base64>"
}
```

- `data` is the clip's samples **planar (channel-major)**: all frames of
  channel 0, then channel 1, …, each sample a **little-endian Float32**.
  Bit-exact round-trip, including `-0`, subnormals, values outside ±1.
  NaN/Infinity samples are rejected on encode and on decode.
- `sampleRate` is the clip's own rate (integer 8000–192000); it may differ
  from the project rate. `channels` 1–8. `frames` ≥ 1 per channel
  (absent audio is `null`/no field, never a zero-frame embed).
- `checksum` is FNV-1a-32 over the ASCII header
  `f32le-base64|<sampleRate>|<channels>|<frames>|` plus the raw bytes, so
  metadata tampering is caught as well as data corruption. Integrity
  check only — **not cryptographic**, anyone can recompute it.
- Base64 is strict canonical: exact length for `frames × channels × 4`
  bytes, exact padding, alphabet only, zero pad bits.

## Caps (fail-closed, checked before allocation/decode)

| Cap | Value | Meaning |
|---|---|---|
| `EMBED.maxTotalSamples` | 8,388,608 | sum over all channels of all clips; 32 MiB raw, 44,739,244 base64 chars worst case; ≈87 s stereo or ≈175 s mono at 48 kHz |
| `EMBED.maxTextChars` | 58,720,256 (56 Mi) | `deserializeProjectWithAudio` input bound |
| `EMBED.maxChannels` | 8 | per clip |
| strict `deserializeProject` text cap | 16 Mi chars (unchanged) | large embeds must load via `deserializeProjectWithAudio` |

Callers may **lower** the sample cap per call
(`{ maxTotalSamples: n }`, 1…8,388,608); raising it is rejected.
Corrupt, truncated, extended, checksum-mismatched, non-canonical, or
hostile-count (`frames: 1e12`, `channels: 9`, …) embeds reject the
**whole project** — no partial load is ever returned. Error codes are
prefixed `FLOWDAW_PROJECT:` (`EMBED_SIZE_LIMIT`, `EMBED_CHECKSUM`,
`EMBED_BASE64`, `EMBED_DATA_LENGTH`, `EMBED_ENCODING`, `EMBED_FRAMES`,
`EMBED_CHANNELS`, `EMBED_SAMPLE_RATE`, `SAMPLE_NON_FINITE`, …).

## API (all on `FlowDAWProject`)

```js
encodeClipAudio(channels, sampleRate) -> embedObject
// channels: Float32Array[1..8], equal length >= 1 (Float64/plain arrays
// rejected: they would silently round). sampleRate: int 8000..192000.

decodeClipAudio(embedObject) -> { sampleRate, frames, channelData }
// channelData: Float32Array[] (fresh copies).

serializeProjectWithAudio(project, clipAudio, options?) -> string
// clipAudio[trackIndex][clipIndex] =
//   null | { sampleRate, channels: Float32Array[] }
// Shape must mirror project tracks/clips exactly. Project input must not
// already carry clip.audio. options: { maxTotalSamples } (lower only).
// The emitted text is re-validated whole before returning.

deserializeProjectWithAudio(text, options?) -> {
  project,        // validated v2 project, embed objects retained
  sourceVersion,  // 1 | 2 as found in the file
  audioPresent,   // true iff >= 1 clip carries audio
  clips: [{ trackIndex, clipIndex, audioPresent,
            sampleRate, frames, channelData }],  // nulls/0 when absent
  audioAbsent: [{ trackIndex, clipIndex }]
}

EMBED  // { encoding, maxTotalSamples, maxTextChars, maxChannels,
       //   minSampleRate, maxSampleRate }
```

Existing API unchanged: `validateProject` / `serializeProject` /
`deserializeProject` accept and round-trip projects whose clips carry
`audio` (deep-exact, canonical key order `name,start,duration,notes,audio`);
projects without it behave exactly as before.

## Integrator wiring for `index.html` (not done here)

Save — replace the `projSave` handler's serialize call; `buildProject()`
unchanged (its clips carry no `audio`, as required):

```js
const clipAudio = daw.tracks.map(t => t.clip ? [{
  sampleRate: t.clip.buffer.sampleRate,
  channels: Array.from({length: t.clip.buffer.numberOfChannels},
                       (_, c) => t.clip.buffer.getChannelData(c)),
}] : []);
const text = FlowDAWProject.serializeProjectWithAudio(buildProject(), clipAudio);
```

Cap overflow throws `EMBED_SIZE_LIMIT` into the existing try/catch log —
surface it as "project audio too large to embed", never silently drop
audio. Update the Project card copy (line ~133) and the save log line.

Load — replace `deserializeProject(text)` with
`deserializeProjectWithAudio(text)`, apply `res.project` exactly as today,
then restore clips (current UI holds one clip per track; take the first
clip per track and say so if a file has more):

```js
const res = FlowDAWProject.deserializeProjectWithAudio(text);
const p = res.project;
// ... existing tempo/mixer/piano/sequencer application ...
daw.tracks.forEach(t => { t.clip = null; });
for (const c of res.clips) {
  if (!c.audioPresent || c.clipIndex !== 0 || c.trackIndex >= daw.tracks.length) continue;
  const buf = ctx.createBuffer(c.channelData.length, c.frames, c.sampleRate);
  c.channelData.forEach((ch, i) => buf.copyToChannel(ch, i));
  const clip = p.tracks[c.trackIndex].clips[c.clipIndex];
  daw.tracks[c.trackIndex].clip = {
    buffer: buf, name: clip.name,
    start: clip.start * 60 / p.tempo,   // clip.start is in beats
    duration: buf.duration,
  };
}
```

Log honestly from the result: `res.audioPresent` /
`res.audioAbsent.length` (e.g. "clip audio restored for N clips, M clips
have no embedded audio — re-load WAV files for those"), replacing the
current unconditional "Clip audio is not embedded" line. A corrupt embed
throws before any state is applied only if the integrator decodes first
and mutates UI state after — keep that order.

## Honest reds

- **Size inflation**: base64 is 4/3 of raw bytes; Float32 stereo 48 kHz
  costs 512,000 chars/second of audio. The hard cap (≈87 s stereo total)
  will not hold a full song; longer projects need a binary container or
  IndexedDB/blob storage, not JSON.
- **localStorage**: typical browser quota ≈5–10 MB per origin, i.e. roughly
  10–20 s of stereo embed at most, and quota errors are browser-specific.
  File download (current save route) is the supported path; if
  localStorage autosave is added, lower `maxTotalSamples` accordingly
  (≈750,000 samples ≈ 4M chars) and handle quota failure explicitly.
- **Speed**: encode/decode/validate are offline loops; a 1M-sample mono
  round-trip measured ~1.9 s in Node on this VM, so a cap-size project
  takes on the order of 15 s. Never call on an audio thread; show progress
  or a busy state in the UI for large saves/loads.
- **Checksum** detects corruption, not tampering (FNV-1a, recomputable).
- **One clip per track** in the current UI model: multi-clip files decode
  fully via the API, but the integrator above restores only clip 0.
- Clip sample rates outside 8000–192000 or >8 channels fail closed.
