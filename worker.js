// Feedback Friend: transcription worker. Runs Whisper (base, q8) fully in this browser.
// Nothing is sent anywhere: model files come from this app's own folder.
import { pipeline, env } from './lib/transformers.js';

const base = new URL('./', self.location.href).href;
const MODEL = base + 'models/whisper-base/';
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = base + 'models/';
env.useBrowserCache = false;
env.backends.onnx.wasm.wasmPaths = { mjs: base + 'ort/ort-jsep.js', wasm: base + 'ort/ort-jsep.wasm' };
// Large files are stored in parts under 10 MB, so the app can be uploaded through GitHub's website.
env.backends.onnx.wasm.numThreads = 1;

const PARTS = { 'decoder_model_merged_quantized.onnx': 7, 'encoder_model_quantized.onnx': 3 };
const WASM_PARTS = 3;

async function readAll(url, name, onChunk) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url);
  const bufs = []; let len = 0;
  const reader = r.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bufs.push(value); len += value.length; onChunk(value.length);
  }
  const out = new Uint8Array(len); let o = 0;
  for (const b of bufs) { out.set(b, o); o += b.length; }
  return out;
}

async function fetchJoined(url, name, n) {
  let got = 0;
  const tick = (k) => { got += k; if (n) self.postMessage({ type: 'load', file: name, loaded: got }); };
  if (!n) return readAll(url, name, tick);
  const pieces = [];
  for (let i = 0; i < n; i++) pieces.push(await readAll(url + '.part' + i, name, tick));
  const out = new Uint8Array(pieces.reduce((a, b) => a + b.length, 0)); let o = 0;
  for (const b of pieces) { out.set(b, o); o += b.length; }
  return out;
}

// Small IndexedDB store so the model is downloaded once per device.
const idb = (() => {
  let dbp;
  const open = () => dbp ||= new Promise((res, rej) => {
    const q = indexedDB.open('ff-model', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('f');
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction('f', mode);
      const r = fn(t.objectStore('f'));
      t.oncomplete = () => res(r && r.result);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    get: (k) => tx('readonly', (s) => s.get(k)).catch(() => undefined),
    set: (k, v) => tx('readwrite', (s) => s.put(v, k)).catch(() => undefined),
  };
})();

env.useCustomCache = true;
env.customCache = {
  async match(key) {
    const k = String(key);
    const i = k.indexOf('whisper-base/');
    if (i < 0) return undefined;
    const path = k.slice(i + 'whisper-base/'.length);
    const name = path.split('/').pop();
    let bytes = await idb.get('v2/' + path);
    if (!bytes) {
      try { bytes = await fetchJoined(MODEL + path, name, PARTS[name] || 0); } catch (e) { return undefined; }
      idb.set('v2/' + path, bytes);
    }
    return new Response(bytes, { headers: { 'content-length': String(bytes.length) } });
  },
  async put() {},
};

let asr = null;
async function load() {
  if (asr) return asr;
  self.postMessage({ type: 'status', status: 'loading' });
  if (!env.backends.onnx.wasm.wasmBinary) {
    let wasm = await idb.get('v2/ort-jsep.wasm');
    if (!wasm) { wasm = await fetchJoined(base + 'ort/ort-jsep.wasm', 'ort-jsep.wasm', WASM_PARTS); idb.set('v2/ort-jsep.wasm', wasm); }
    env.backends.onnx.wasm.wasmBinary = wasm.buffer.byteLength === wasm.length ? wasm.buffer : wasm.slice().buffer;
  }
  asr = await pipeline('automatic-speech-recognition', 'whisper-base', { dtype: 'q8', device: 'wasm' });
  self.postMessage({ type: 'status', status: 'ready' });
  return asr;
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'load') { await load(); return; }
    if (m.type === 'transcribe') {
      const p = await load();
      self.postMessage({ type: 'status', status: 'transcribing' });
      const out = await p(m.audio, {
        language: m.lang === 'en' ? 'english' : 'dutch',
        task: 'transcribe',
        chunk_length_s: 30,
        stride_length_s: 5,
      });
      self.postMessage({ type: 'result', text: (out.text || '').trim() });
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err && err.message || err) });
  }
};
