# FlowDAW project clip-audio embed

Status: chunked v2 embed built + verified in `flowdaw-project.js`
(oracles `tests/test_project_embed.mjs` 17 checks +
`tests/test_project_chunked.mjs` 12 checks). `index.html` wiring is the
integrator's (not edited here): it currently calls the sync
`serializeProjectWithAudio` / `deserializeProjectWithAudio`, which still
work and now emit/load chunked v2; see "Integrator wiring" for the async
chunked upgrade and the stale cap copy to fix.

## Correction to the task premise

The project schema was already **version 2** (no clip audio), and the
existing oracle requires the strict `deserializeProject` to reject literal
version 1. "v1 loads" therefore means three things, all implemented:

- Legacy **v1 embeds** (`encoding:"f32le-base64"`, one base64 string)
  still decode bit-exact everywhere a v2 embed does.
- Legacy **v2 projects without clip audio** load unchanged; every clip is
  flagged audio-absent.
- Literal **version-1 projects** (same fields, no audio) load only via
  `deserializeProjectWithAudio[Chunked]`, upgraded to v2, flagged
  audio-absent. A v1 project carrying clip audio is rejected whole.

Also corrected: the raised cap of **67,108,864 total samples** (counting
every channel, as before) is 699.05 s ≈ **11.7 min stereo** / 1398.1 s ≈
23.3 min mono at 48 kHz — not 23 min stereo. The cap value itself is as
specified; doubling it to reach 23 min stereo would mean 512 MiB raw /
~716M base64 chars in one JSON string.

## Format (chunked v2, what new encodes write)

```json
"audio": {
  "encoding": "f32le-base64-chunked",
  "version": 2,
  "sampleRate": 48000,
  "channels": 2,
  "frames": 4500000,
  "chunkSamples": 262144,
  "checksum": "fnv1a32:0123abcd",
  "memoryWarning": "embedded audio memory warning: 9000000 samples, 36000000 raw bytes, 48000000 base64 chars in 35 chunk(s); ...",
  "chunks": [
    { "index": 0, "samples": 262144, "checksum": "fnv1a32:...", "data": "<base64>" },
    { "index": 34, "samples": 87104, "checksum": "fnv1a32:...", "data": "<base64>" }
  ]
}
```

- The sample stream is **planar (channel-major)**: all frames of channel
  0, then channel 1, …, each sample a **little-endian Float32**, split
  into chunks of **262,144 samples** (1 MiB raw, 1,398,104 base64 chars);
  the last chunk holds the remainder. Chunks may span channel
  boundaries. Bit-exact round-trip, including `-0`, subnormals, values
  outside ±1. NaN/Infinity samples are rejected on encode and on decode.
- `sampleRate` is the clip's own rate (integer 8000–192000); it may
  differ from the project rate. `channels` 1–8. `frames` ≥ 1 per channel
  (absent audio is `null`/no field, never a zero-frame embed).
  `chunkSamples` must be exactly 262144 and `version` exactly 2 in this
  format version.
- **Per-chunk checksum**: FNV-1a-32 over the ASCII header
  `f32le-base64-chunked|2|chunk|<index>|<samples>|` plus the chunk's raw
  bytes — binds position and length, so swapped/duplicated chunks fail.
- **Total checksum**: FNV-1a-32 over
  `f32le-base64-chunked|2|<sampleRate>|<channels>|<frames>|262144|` plus
  all raw bytes in order — binds metadata as well as data.
- **`memoryWarning`** is an explicit, deterministic field naming the
  exact sample count, raw bytes, base64 chars and chunk count, and
  warning that JSON text, base64 and decoded Float32Arrays coexist in
  memory and may exceed browser memory/localStorage quota. It is
  recomputed exactly on load; a tampered or missing warning rejects.
- Base64 is strict canonical per chunk: exact length for
  `samples × 4` bytes, exact padding, alphabet only, zero pad bits.
- Checksums detect corruption, not tampering (FNV-1a, recomputable).

Legacy v1 embeds keep their original shape and checksum
(`f32le-base64|<sr>|<channels>|<frames>|` + raw bytes) and are capped at
the **8,388,608 samples** a v1 writer could emit; a hand-crafted v1
embed above that rejects. `serializeProject` re-emits a loaded v1 embed
unchanged; new audio written via `serializeProjectWithAudio[Chunked]`
is always chunked v2.

## Caps (fail-closed, checked before allocation/decode)

| Cap | Value | Meaning |
|---|---|---|
| `EMBED.maxTotalSamples` | 67,108,864 | sum over all channels of all clips; 256 MiB raw, 357,913,824 base64 chars worst case (256 chunks); ≈11.7 min stereo / ≈23.3 min mono at 48 kHz |
| `EMBED.chunkSamples` | 262,144 | samples per chunk (1 MiB raw) |
| `EMBED.legacyMaxTotalSamples` | 8,388,608 | per legacy v1 embed |
| `EMBED.maxTextChars` | 402,653,184 (384 Mi) | `deserializeProjectWithAudio[Chunked]` input bound (worst embed + JSON overhead) |
| `EMBED.maxChannels` | 8 | per clip |
| strict `deserializeProject` text cap | 16 Mi chars (unchanged) | large embeds must load via the WithAudio loaders |

Callers may **lower** the sample cap per call
(`{ maxTotalSamples: n }`, 1…67,108,864); raising it is rejected.
Corruption in **any** chunk, truncated/extended/non-canonical data,
checksum or memoryWarning mismatch, chunk count/index/samples mismatch,
or hostile counts (`frames: 1e12`, `channels: 9`, 257 chunks, …) reject
the **whole project** — no partial load is ever returned. Error codes
are prefixed `FLOWDAW_PROJECT:` (`EMBED_SIZE_LIMIT`, `EMBED_CHECKSUM`,
`EMBED_BASE64`, `EMBED_DATA_LENGTH`, `EMBED_ENCODING`, `EMBED_VERSION`,
`EMBED_CHUNK_COUNT`, `EMBED_CHUNK_INDEX`, `EMBED_CHUNK_SAMPLES`,
`EMBED_MEMORY_WARNING`, `EMBED_FRAMES`, `EMBED_CHANNELS`,
`EMBED_SAMPLE_RATE`, `SAMPLE_NON_FINITE`, …).

## Streaming / async (no freeze)

- `encodeClipAudioChunks(channels, sampleRate)` — generator lazily
  yielding one `{index, samples, checksum, data}` chunk at a time (input
  read per chunk; validation on first `next()`). Return value:
  `{checksum, totalSamples, chunkCount}` (total checksum).
- `decodeClipAudioChunks(embed)` — generator yielding
  `{index, samples, values}` planar-stream Float32 segments; each
  chunk's checksum + finiteness verified before it is yielded, the total
  checksum verified on exhaustion (mismatch throws instead of
  returning). Legacy v1 yields one segment. Stopping early means the
  total checksum was not verified — exhaust it to trust the embed.
- `encodeClipAudioChunked(channels, sampleRate, {onProgress})` /
  `decodeClipAudioChunked(embed, {onProgress})` — async, same
  result/rejection as the sync pair, yielding to the event loop
  (`setTimeout 0`) between chunks. Progress:
  `{phase:"encode"|"decode", chunkIndex, chunkCount, samplesDone,
  totalSamples}` after each chunk.
- `serializeProjectWithAudioChunked(project, clipAudio, options)` —
  async; encodes chunk by chunk, then re-verifies every chunk by
  streaming decode (discarding segments), so what serializes also
  deserializes without one blocking validation pass. Still returns one
  JSON string. Progress adds `trackIndex`/`clipIndex` and a
  `phase:"verify"` pass.
- `deserializeProjectWithAudioChunked(text, options)` — async; same
  result/rejection as the sync loader, decoding clip by clip, chunk by
  chunk. Embed structure/caps are validated before any payload decode.

Honest limits of "no freeze": chunk encode/decode/verify yield between
262,144-sample chunks, but JSON parse (strict, segment-scanned strings)
and `JSON.stringify` of the whole text are single operations, and the
text + base64 + decoded arrays coexist in memory — that is exactly what
`memoryWarning` states. At the 67M-sample cap that is ~358M chars of
JSON; treat cap-size projects as file-download territory, not
localStorage (typical quota ≈5–10 MB/origin ≈ 10–20 s of stereo embed;
lower `maxTotalSamples` to ≈750,000 for ~4M chars if autosave is added).

Measured on this VM (Node 22): 9,000,000-sample stereo async
serialize+deserialize round-trip bit-exact, text 48,007,306 chars,
≈4.9 s total including the verify pass.

## API (all on `FlowDAWProject`)

```js
encodeClipAudio(channels, sampleRate) -> embedObject        // chunked v2
decodeClipAudio(embedObject) -> { sampleRate, frames, channelData,
                                  embedVersion /*1|2*/, memoryWarning }
// channels: Float32Array[1..8], equal length >= 1 (Float64/plain arrays
// rejected: they would silently round). sampleRate: int 8000..192000.

encodeClipAudioChunks / decodeClipAudioChunks               // generators
encodeClipAudioChunked / decodeClipAudioChunked             // async

serializeProjectWithAudio(project, clipAudio, options?) -> string
serializeProjectWithAudioChunked(project, clipAudio, options?) -> Promise<string>
// clipAudio[trackIndex][clipIndex] =
//   null | { sampleRate, channels: Float32Array[] }
// Shape must mirror project tracks/clips exactly. Project input must not
// already carry clip.audio. options: { maxTotalSamples } (lower only),
// plus { onProgress } on the chunked variant.

deserializeProjectWithAudio(text, options?) -> result
deserializeProjectWithAudioChunked(text, options?) -> Promise<result>
// result: {
//   project,        // validated v2 project, embed objects retained
//   sourceVersion,  // 1 | 2 as found in the file
//   audioPresent,   // true iff >= 1 clip carries audio
//   clips: [{ trackIndex, clipIndex, audioPresent,
//             embedVersion /*1|2|null*/, memoryWarning /*string|null*/,
//             sampleRate, frames, channelData }],  // nulls/0 when absent
//   audioAbsent: [{ trackIndex, clipIndex }]
// }

EMBED  // { encoding, legacyEncoding, version, chunkSamples,
       //   maxTotalSamples, legacyMaxTotalSamples, maxTextChars,
       //   maxChannels, minSampleRate, maxSampleRate }
```

Existing API otherwise unchanged: `validateProject` / `serializeProject`
/ `deserializeProject` accept and round-trip projects whose clips carry
`audio` (v1 or chunked v2, deep-exact, canonical key order
`name,start,duration,notes,audio`); projects without it behave exactly
as before. `validateProject` fully payload-verifies embeds.

## Integrator wiring for `index.html` (not done here)

Current sync calls keep working. To get the no-freeze path + honest
memory surfacing, switch save/load to the chunked async pair and fix the
stale cap copy (search `8,388,608` — now 67,108,864):

```js
const text = await FlowDAWProject.serializeProjectWithAudioChunked(
  buildProject(), clipAudio,
  { onProgress: e => log(`saving clip audio ${e.phase} ` +
      `${e.samplesDone}/${e.totalSamples} samples`) });
```

```js
const res = await FlowDAWProject.deserializeProjectWithAudioChunked(text,
  { onProgress: e => log(`loading clip audio ` +
      `${e.samplesDone}/${e.totalSamples} samples`) });
// decode fully before mutating UI state, as today; log
// res.clips[i].memoryWarning for large embeds before allocating buffers.
```

Cap overflow still throws `EMBED_SIZE_LIMIT` — surface it as "project
audio too large to embed", never silently drop audio. A corrupt chunk
throws before any state is applied only if the integrator decodes first
and mutates UI state after — keep that order.

## Honest reds

- **Size inflation**: base64 is 4/3 of raw bytes; Float32 stereo 48 kHz
  costs 512,000 chars/second of audio. Even at the raised cap
  (≈11.7 min stereo total) a long multi-track project will not fit;
  that needs a binary container or IndexedDB/blob storage, not JSON.
- **Memory**: cap-size load holds ~358M chars of text plus 256 MiB of
  decoded Float32 (plus transient chunk bytes). The `memoryWarning`
  field says so in the file itself; browsers may still refuse/OOM —
  the lowered-cap option is the control.
- **localStorage**: file download is the supported save path (above).
- **Checksum** detects corruption, not tampering (FNV-1a, recomputable).
- **One clip per track** in the current UI model: multi-clip files
  decode fully via the API, but the current integrator restores only
  clip 0.
- Clip sample rates outside 8000–192000 or >8 channels fail closed.
- Sync encode/decode/serialize/deserialize remain available and block
  for the whole embed; large saves/loads should use the chunked async
  pair. Nothing here is real-time safe or meant for an audio thread.
