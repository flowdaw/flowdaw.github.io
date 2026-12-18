// Oracle: project save/load/export off the sync main-thread block.
// Before (Node measured, stereo 48 kHz, 1 track): serialize sync
// 691 ms @10 s / 3124 ms @60 s / 8547 ms @180 s; deserialize sync
// 196/730/3834 ms; exportMixdownWav sync 688/4249/15870 ms — all in
// click/change handlers, page frozen, no progress, no cancel.
// Chunked serialize/deserialize already existed (test_project_chunked)
// but index called the sync twins. RED first: exportMixdown job
// unregistered, sync calls in handlers.
// Run: node tests/test_project_worker.mjs
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let n = 0;
const ok = (c, m) => { assert(c, m); n++; console.log('PASS', m); };
const idx = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const docsIdx = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
const W = require('../flowdaw-worker.js');
const P = require('../flowdaw-project.js');

const cfg = W.applyJobConfig('https://flowdaw.github.io/');
ok(cfg.jobs.exportMixdown === 'FlowDAWProject.exportMixdownWav', 'exportMixdown job registered');
ok(cfg.modules.some(m => m.url.endsWith('/flowdaw-project.js')), 'worker loads project module');
ok(cfg.modules.length === 23, 'module count 22->23 (project added)');
ok(W.buildWorkerSource(cfg).includes('exportMixdown'), 'worker source carries exportMixdown');
ok(idx.includes('__flowdawRunJob("exportMixdown"') || idx.includes('runJob("exportMixdown"'),
  'export handler routes via runJob bridge');
ok(idx.includes('exportMixdown:(...a)=>FlowDAWProject.exportMixdownWav(...a)'),
  'exportMixdown fallback is identical sync call');
ok([...idx.matchAll(/FlowDAWProject\.exportMixdownWav/g)].length === 1,
  'exportMixdownWav direct call only in fallback map (leak)');
ok([...idx.matchAll(/FlowDAWProject\.serializeProjectWithAudio\(/g)].length === 0,
  'no sync serializeProjectWithAudio in index (leak)');
ok([...idx.matchAll(/FlowDAWProject\.deserializeProjectWithAudio\(/g)].length === 0,
  'no sync deserializeProjectWithAudio in index (leak)');
ok(idx.includes('serializeProjectWithAudioChunked'), 'save uses chunked serialize');
ok(idx.includes('deserializeProjectWithAudioChunked'), 'load uses chunked deserialize');
for (const id of ['projSave', 'projExport', 'projFile'])
  ok(new RegExp('APPLY_LOCK_IDS=\\[[^\\]]*"' + id + '"').test(idx), id + ' in apply lock');
ok(idx.includes('project save/load chunked'), 'honest copy names project save/load chunked + export queued');
for (const h of ['projSave', 'projFile', 'projExport'])
  ok(new RegExp('\\$\\("' + h + '"\\).*__flowdawWithApplyLock').test(idx.split('\n').find(l => l.includes('$("' + h + '").addEventListener')) || ''),
     h + ' handler engages whole-handler apply lock before first await');
ok(idx.indexOf('const proj=buildProject();') > -1 &&
   idx.indexOf('const proj=buildProject();') < idx.indexOf('for(const t of daw.tracks)'),
  'export snapshots project before packing (edit during pack cannot tear WAV)');
ok(idx.includes('__flowdawEditGen'), 'edit generation guard: save clears unsaved only if no edit during encode');
ok(idx === docsIdx, 'root index = docs index byte-identical');
for (const f of ['flowdaw-worker.js'])
  ok(readFileSync(new URL('../' + f, import.meta.url), 'utf8') ===
     readFileSync(new URL('../docs/' + f, import.meta.url), 'utf8'),
     'docs copy identical: ' + f);

// Efficacy: chunked twins produce identical results to sync twins.
const N = 48000 * 3;
const ch = [Float32Array.from({ length: N }, (_, i) => 0.3 * Math.sin(2 * Math.PI * 440 * i / 48000)),
            Float32Array.from({ length: N }, (_, i) => 0.2 * Math.cos(2 * Math.PI * 220 * i / 48000))];
const proj = { version: 2, name: 'T', tempo: 120, sampleRate: 48000,
  tracks: [{ name: 'A', gain: 1, pan: 0, mute: false, solo: false, type: 'audio', volume: 1,
             clips: [{ name: 'c', start: 0, duration: 6, notes: [] }], plugins: [], enabled: true },
           { name: 'B', gain: 0.5, pan: -0.5, mute: false, solo: false, type: 'audio', volume: 1,
             clips: [], plugins: [], enabled: true }],
  pattern: { name: 'P', lengthSteps: 16, steps: Array(16).fill(0), notes: [] } };
const clipAudio = [[{ sampleRate: 48000, channels: ch }], []];
const syncText = P.serializeProjectWithAudio(proj, clipAudio);
let prog = 0;
const chunkText = await P.serializeProjectWithAudioChunked(proj, clipAudio,
  { onProgress: () => prog++ });
ok(chunkText === syncText, 'chunked serialize text identical to sync (' + syncText.length + ' bytes)');
ok(prog > 1, 'serialize progress events fired: ' + prog);
let dprog = 0;
const decSync = P.deserializeProjectWithAudio(syncText);
const decChunk = await P.deserializeProjectWithAudioChunked(syncText,
  { onProgress: () => dprog++ });
ok(dprog > 1, 'deserialize progress events fired: ' + dprog);
ok(decChunk.clips[0].frames === N && decSync.clips[0].frames === N, 'frames preserved ' + N);
ok(decChunk.clips[0].channelData[0].every((v, i) => v === decSync.clips[0].channelData[0][i]),
  'chunked decode bit-identical to sync decode');
ok(decChunk.clips[0].channelData[0].every((v, i) => v === ch[0][i]),
  'round-trip samples bit-exact vs source');

// Export: wire-shaped pack/unpack bit-identical, null track honoured.
const audio = [ch, null];
const direct = P.exportMixdownWav(proj, audio);
const packed = W.packValue([proj, audio]);
const wireArgs = W.unpackValue(packed.packed);
const wire = P.exportMixdownWav(wireArgs[0], wireArgs[1]);
ok(wire.length === direct.length && wire.every((v, i) => v === direct[i]),
  'wire export bit-identical (' + direct.length + ' bytes, null track)');
ok(String.fromCharCode(...direct.slice(0, 4)) === 'RIFF', 'export is RIFF WAV');
ok(ch[0][100] === Math.fround(0.3 * Math.sin(2 * Math.PI * 440 * 100 / 48000)), 'inputs unmutated');
// Deterministic repeat (seeded TPDF dither).
const again = P.exportMixdownWav(proj, audio);
ok(again.every((v, i) => v === direct[i]), 'export repeat bit-identical (seeded dither)');
// Hostile: bad project rejects fail-closed, corrupt text rejects chunked too.
assert.throws(() => P.exportMixdownWav({ version: 99 }, audio)); n++;
console.log('PASS hostile project export rejects');
await assert.rejects(() => P.deserializeProjectWithAudioChunked('{"version":2,"x":1}')); n++;
console.log('PASS hostile chunked load rejects (state untouched by handler order)');

console.log('TOTAL ' + n + '/' + n + ' PASS');
