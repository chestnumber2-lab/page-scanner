// AI dewarping with the UVDoc model (ONNX, runs on the device via ONNX Runtime Web).
// Model file: models/uvdoc.onnx  — input 1x3x712x488 RGB 0..1, first output 1x2x45x31 sampling grid in -1..1.
// If the file is not present the AI option is shown as unavailable.
import { remapGrid } from './geom.js';

const MODEL = 'models/uvdoc.onnx';
let session = null, avail = null;

function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
}
export async function aiAvailable() {
  if (avail !== null) return avail;
  try { const r = await fetch(MODEL, { method: 'HEAD', cache: 'no-store' }); avail = r.ok; } catch (e) { avail = false; }
  return avail;
}
async function getSession() {
  if (session) return session;
  if (!window.ort) await loadScript('vendor/ort/ort.wasm.min.js');
  const ort = window.ort;
  ort.env.wasm.wasmPaths = new URL('vendor/ort/', location.href).href;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
  session = await ort.InferenceSession.create(MODEL, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  return session;
}

export async function aiDewarp(img) {
  const sess = await getSession(), ort = window.ort;
  const IW = 488, IH = 712;
  const big = document.createElement('canvas'); big.width = img.width; big.height = img.height; big.getContext('2d').putImageData(img, 0, 0);
  const c = document.createElement('canvas'); c.width = IW; c.height = IH;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(big, 0, 0, IW, IH);
  const d = x.getImageData(0, 0, IW, IH).data, n = IW * IH, arr = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) { arr[i] = d[i * 4] / 255; arr[n + i] = d[i * 4 + 1] / 255; arr[2 * n + i] = d[i * 4 + 2] / 255; }
  const out = await sess.run({ [sess.inputNames[0]]: new ort.Tensor('float32', arr, [1, 3, IH, IW]) });
  const t = out[sess.outputNames[0]], [, , gh, gw] = t.dims, g = t.data, m = gh * gw;
  const W = img.width, H = img.height, GX = new Float32Array(m), GY = new Float32Array(m);
  for (let i = 0; i < m; i++) { GX[i] = (g[i] + 1) / 2 * (W - 1); GY[i] = (g[m + i] + 1) / 2 * (H - 1); }
  return remapGrid(img, gw, gh, GX, GY);
}
