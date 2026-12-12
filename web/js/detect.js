// Page boundary detection.
// 1) OpenCV: remove text with a closing filter, find edges (several Canny thresholds), take contour hulls -> quads.
// 2) Brightness/saturation segmentation (works without OpenCV).
// Every candidate is scored by how much real edge lies along its four sides; best wins. Curved sides get
// their middle handle moved onto the strongest nearby edge.
import { mids, inset, orderQuad, hull, maxQuad, quadArea, blur } from './geom.js';
import { cvReady } from './cvload.js';

function smallCanvas(src, maxSide) {
  const W = src.width, H = src.height, sc = Math.min(1, maxSide / Math.max(W, H));
  const w = Math.max(8, Math.round(W * sc)), h = Math.max(8, Math.round(H * sc));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d', { willReadFrequently: true }).drawImage(src, 0, 0, w, h);
  return { c, w, h, sc };
}

// ---------- brightness based (v1) ----------
function classicQuad(c, w, h) {
  const n = w * h, d = c.getContext('2d').getImageData(0, 0, w, h).data;
  let s0 = new Float32Array(n);
  for (let i = 0; i < n; i++) { const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b); s0[i] = Math.max(0, Math.min(255, (r + g + b) / 3 - 0.6 * (mx - mn))); }
  s0 = blur(s0, w, h, 2);
  const hist = new Float64Array(256); for (let i = 0; i < n; i++) hist[s0[i] | 0]++;
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sB = 0, wB = 0, best = 0, th = 128;
  for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += t * hist[t]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2; if (v > best) { best = v; th = t; } }
  const m = new Uint8Array(n); for (let i = 0; i < n; i++) m[i] = s0[i] > th ? 1 : 0;
  const lab = new Int32Array(n), st = new Int32Array(n); let bestL = 0, bestA = 0, L = 0;
  for (let i = 0; i < n; i++) {
    if (!m[i] || lab[i]) continue; L++; let sp = 0, a = 0; st[sp++] = i; lab[i] = L;
    while (sp) {
      const p = st[--sp]; a++; const px = p % w, py = (p / w) | 0;
      if (px > 0 && m[p - 1] && !lab[p - 1]) { lab[p - 1] = L; st[sp++] = p - 1; }
      if (px < w - 1 && m[p + 1] && !lab[p + 1]) { lab[p + 1] = L; st[sp++] = p + 1; }
      if (py > 0 && m[p - w] && !lab[p - w]) { lab[p - w] = L; st[sp++] = p - w; }
      if (py < h - 1 && m[p + w] && !lab[p + w]) { lab[p + w] = L; st[sp++] = p + w; }
    }
    if (a > bestA) { bestA = a; bestL = L; }
  }
  if (bestA < n * 0.08) return null;
  const pts = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (lab[i] !== bestL) continue;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || lab[i - 1] !== bestL || lab[i + 1] !== bestL || lab[i - w] !== bestL || lab[i + w] !== bestL) pts.push([x, y]);
  }
  const q = maxQuad(hull(pts));
  return q ? orderQuad(q) : null;
}

// ---------- gradient magnitude for scoring ----------
function gradMag(gray, w, h) {
  const g = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = gray[i - w + 1] + 2 * gray[i + 1] + gray[i + w + 1] - gray[i - w - 1] - 2 * gray[i - 1] - gray[i + w - 1];
    const gy = gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1] - gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1];
    g[i] = Math.hypot(gx, gy);
  }
  return g;
}
function magAt(M, w, h, x, y) {
  const ix = Math.round(x), iy = Math.round(y);
  if (ix < 1 || iy < 1 || ix >= w - 1 || iy >= h - 1) return 0;
  return M[iy * w + ix];
}
// fraction of points along the 4 sides that sit on a real edge
function support(q, M, w, h, T) {
  let hit = 0, tot = 0;
  for (let e = 0; e < 4; e++) {
    const A = q[e], B = q[(e + 1) % 4], len = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, nx = -(B[1] - A[1]) / len, ny = (B[0] - A[0]) / len;
    for (let k = 1; k < 40; k++) {
      const t = k / 40, x = A[0] + (B[0] - A[0]) * t, y = A[1] + (B[1] - A[1]) * t;
      let m = 0; for (let o = -3; o <= 3; o++) m = Math.max(m, magAt(M, w, h, x + nx * o, y + ny * o));
      tot++; if (m > T) hit++;
    }
  }
  return hit / tot;
}
function minAngle(q) {
  let mn = 180;
  for (let i = 0; i < 4; i++) {
    const p = q[(i + 3) % 4], c = q[i], n = q[(i + 1) % 4];
    const a1 = Math.atan2(p[1] - c[1], p[0] - c[0]), a2 = Math.atan2(n[1] - c[1], n[0] - c[0]);
    let d = Math.abs(a1 - a2) * 180 / Math.PI; if (d > 180) d = 360 - d; mn = Math.min(mn, d);
  }
  return mn;
}
// move the 4 middle handles onto the strongest nearby edge (curved sides)
function curveMids(C, M, w, h, T) {
  const H8 = mids(C), cx = C.reduce((s, p) => s + p[0], 0) / 4, cy = C.reduce((s, p) => s + p[1], 0) / 4;
  [[0, 1, 4], [1, 2, 5], [3, 2, 6], [0, 3, 7]].forEach(([a, b, mi]) => {
    const A = C[a], B = C[b], mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2, len = Math.hypot(B[0] - A[0], B[1] - A[1]);
    let nx = -(B[1] - A[1]) / len, ny = (B[0] - A[0]) / len; if (nx * (mx - cx) + ny * (my - cy) < 0) { nx = -nx; ny = -ny; }
    const lim = Math.max(3, len * 0.12) | 0;
    // average along a short stretch of the side so text inside doesn't win
    const val = t => { let s = 0; for (let k = -2; k <= 2; k++) { const u = 0.5 + k * 0.03; s += magAt(M, w, h, A[0] + (B[0] - A[0]) * u + nx * t, A[1] + (B[1] - A[1]) * u + ny * t); } return s / 5; };
    let bt = 0, bv = val(0);
    for (let t = -lim; t <= lim; t++) { const v = val(t) * (1 - 0.25 * Math.abs(t) / lim); if (v > bv) { bv = v; bt = t; } }
    if (Math.abs(bt) >= 2 && val(bt) > T && val(bt) > 1.3 * val(0)) H8[mi] = [mx + nx * bt, my + ny * bt];
  });
  return H8;
}

function cvCandidates(cv, c, w, h, quick) {
  const out = [];
  const src = cv.imread(c), gray = new cv.Mat(), closed = new cv.Mat(), bl = new cv.Mat(), edges = new cv.Mat();
  const k = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(9, 9)), k3 = cv.Mat.ones(3, 3, cv.CV_8U);
  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    cv.morphologyEx(gray, closed, cv.MORPH_CLOSE, k, new cv.Point(-1, -1), quick ? 1 : 2);
    cv.GaussianBlur(closed, bl, new cv.Size(5, 5), 0);
    const g = bl.data, hist = new Uint32Array(256); for (let i = 0; i < g.length; i++) hist[g[i]]++;
    let acc = 0, med = 128; for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= g.length / 2) { med = i; break; } }
    const sets = quick ? [[0.5 * med, 1.2 * med]] : [[0.66 * med, 1.33 * med], [30, 90], [10, 35]];
    for (const [lo, hi] of sets) {
      cv.Canny(bl, edges, Math.max(5, lo), Math.max(15, hi));
      cv.dilate(edges, edges, k3);
      const cs = new cv.MatVector(), hy = new cv.Mat();
      cv.findContours(edges, cs, hy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
      for (let i = 0; i < cs.size(); i++) {
        const ct = cs.get(i), hl = new cv.Mat();
        cv.convexHull(ct, hl, false, true);
        const area = cv.contourArea(hl);
        if (area > 0.1 * w * h) {
          const ap = new cv.Mat();
          cv.approxPolyDP(hl, ap, 0.02 * cv.arcLength(hl, true), true);
          let q = null;
          if (ap.rows === 4) { q = []; for (let r = 0; r < 4; r++) q.push([ap.data32S[r * 2], ap.data32S[r * 2 + 1]]); }
          else { const pts = []; for (let r = 0; r < hl.rows; r++) pts.push([hl.data32S[r * 2], hl.data32S[r * 2 + 1]]); q = maxQuad(pts); }
          if (q) out.push(orderQuad(q));
          ap.delete();
        }
        hl.delete(); ct.delete();
      }
      cs.delete(); hy.delete();
    }
    return { quads: out, gray: Float32Array.from(bl.data) };
  } finally { src.delete(); gray.delete(); closed.delete(); bl.delete(); edges.delete(); k.delete(); k3.delete(); }
}

function pick(cands, M, w, h, T) {
  let best = null;
  for (const q of cands) {
    const af = quadArea(q) / (w * h); if (af < 0.1 || af > 0.985) continue;
    const ma = minAngle(q); if (ma < 40) continue;
    const s = support(q, M, w, h, T), score = s * (0.6 + af) * Math.min(1, ma / 70);
    if (!best || score > best.score) best = { q, s, score };
  }
  return best;
}

function threshold(M) {
  const v = Array.from(M.filter((_, i) => i % 7 === 0)).sort((a, b) => a - b);
  return Math.max(25, v[Math.floor(v.length * 0.9)] * 0.35);
}

// Full detection for a still photo. Returns 8 handles in source pixels.
export function detect(src) {
  const { c, w, h, sc } = smallCanvas(src, 640), W = src.width, H = src.height, cv = cvReady();
  let cands = [], gray = null;
  if (cv) { try { const r = cvCandidates(cv, c, w, h, false); cands = r.quads; gray = r.gray; } catch (e) { console.warn('cv detect', e); } }
  const cq = classicQuad(c, w, h); if (cq) cands.push(cq);
  if (!gray) { const d = c.getContext('2d').getImageData(0, 0, w, h).data; gray = new Float32Array(w * h); for (let i = 0; i < w * h; i++) gray[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3; gray = blur(gray, w, h, 2); }
  const M = gradMag(gray, w, h), T = threshold(M);
  const best = pick(cands, M, w, h, T);
  if (!best || best.s < 0.3) return { handles: inset(W, H), found: false };
  const H8 = curveMids(best.q, M, w, h, T);
  return { handles: H8.map(p => [p[0] / sc, p[1] / sc]), found: true };
}

// Fast detection for live camera frames. Returns {quad (4 corners, frame pixels), s} or null.
export function detectQuick(frame) {
  const cv = cvReady(); const { c, w, h, sc } = smallCanvas(frame, 360);
  let cands = [], gray;
  if (cv) { try { const r = cvCandidates(cv, c, w, h, true); cands = r.quads; gray = r.gray; } catch (e) { } }
  if (!gray) { const cq = classicQuad(c, w, h); if (cq) cands.push(cq); const d = c.getContext('2d').getImageData(0, 0, w, h).data; gray = new Float32Array(w * h); for (let i = 0; i < w * h; i++) gray[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3; }
  const M = gradMag(gray, w, h), T = threshold(M), best = pick(cands, M, w, h, T);
  if (!best || best.s < 0.45) return null;
  return { quad: best.q.map(p => [p[0] / sc, p[1] / sc]), s: best.s };
}
