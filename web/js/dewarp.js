// Text-line dewarping: finds the text lines on the flattened page, measures how each one bends,
// and shifts every column up/down so the lines become straight. Fixes curl and most crumple waves.
import { remapGrid } from './geom.js';

function smooth(a, r) {
  const o = new Array(a.length);
  for (let i = 0; i < a.length; i++) { let s = 0, c = 0; for (let k = -r; k <= r; k++) { const j = i + k; if (j >= 0 && j < a.length) { s += a[j]; c++; } } o[i] = s / c; }
  return o;
}
function median(a) { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] || 0; }

export function findLines(cv, img) {
  const W = img.width, H = img.height, f = Math.min(1, 1100 / W), w = Math.round(W * f), h = Math.round(H * f);
  const big = document.createElement('canvas'); big.width = W; big.height = H; big.getContext('2d').putImageData(img, 0, 0);
  const sm = document.createElement('canvas'); sm.width = w; sm.height = h; sm.getContext('2d').drawImage(big, 0, 0, w, h);
  const src = cv.imread(sm), gray = new cv.Mat(), bin = new cv.Mat(), lab = new cv.Mat(), st = new cv.Mat(), ce = new cv.Mat(), sm2 = new cv.Mat(), lab2 = new cv.Mat(), st2 = new cv.Mat(), ce2 = new cv.Mat();
  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    cv.adaptiveThreshold(gray, bin, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY_INV, 31, 12);
    const n = cv.connectedComponentsWithStats(bin, lab, st, ce, 8, cv.CV_32S);
    const S = st.data32S, keep = new Uint8Array(n), hs = [];
    for (let i = 1; i < n; i++) {
      const bw = S[i * 5 + 2], bh = S[i * 5 + 3], ar = S[i * 5 + 4];
      if (bh >= 4 && bh < h * 0.06 && bw < w * 0.4 && ar >= 8) { keep[i] = 1; hs.push(bh); }
    }
    if (hs.length < 20) return null;
    const xh = Math.max(4, median(hs)), L = lab.data32S, txt = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) if (keep[L[i]]) txt[i] = 1;
    // smear words into line blobs
    const tm = cv.matFromArray(h, w, cv.CV_8U, txt.map(v => v * 255));
    const kw = Math.max(9, Math.round(xh * 2.2));
    const k = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(kw, 1));
    cv.morphologyEx(tm, sm2, cv.MORPH_CLOSE, k);
    tm.delete(); k.delete();
    const n2 = cv.connectedComponentsWithStats(sm2, lab2, st2, ce2, 8, cv.CV_32S);
    const S2 = st2.data32S, L2 = lab2.data32S, lines = [];
    const step = Math.max(3, Math.round(xh * 0.8));
    for (let i = 1; i < n2; i++) {
      const x0 = S2[i * 5], y0 = S2[i * 5 + 1], bw = S2[i * 5 + 2], bh = S2[i * 5 + 3];
      if (bw < w * 0.18 || bh > xh * 4 || bw / bh < 4) continue;
      const xs = [], ys = [];
      for (let x = x0; x < x0 + bw; x += step) {
        let sy = 0, c = 0;
        for (let xx = x; xx < Math.min(x + step, x0 + bw); xx++) for (let y = y0; y < y0 + bh; y++) { const p = y * w + xx; if (L2[p] === i && txt[p]) { sy += y; c++; } }
        if (c >= 2) { xs.push(x + step / 2); ys.push(sy / c); }
      }
      if (xs.length < 6) continue;
      const ysm = smooth(smooth(ys, 2), 2);
      let jump = 0; for (let j = 1; j < ysm.length; j++) jump = Math.max(jump, Math.abs(ysm[j] - ysm[j - 1]));
      if (jump > xh * 0.9) continue;
      const ybar = ysm.reduce((a, b) => a + b, 0) / ysm.length;
      lines.push({ xs, ys: ysm, ybar, x0: xs[0], x1: xs[xs.length - 1] });
    }
    return { lines, w, h, f, xh };
  } finally { [src, gray, bin, lab, st, ce, sm2, lab2, st2, ce2].forEach(m => m.delete()); }
}

function lineD(Ln, x, w) {
  // displacement of this line at column x (curve y minus straight y), faded to 0 at the page sides
  const { xs, ys, ybar, x0, x1 } = Ln;
  if (x <= x0) return (ys[0] - ybar) * (x0 > 0 ? Math.max(0, x / x0) : 1);
  if (x >= x1) return (ys[ys.length - 1] - ybar) * (w - x1 > 0 ? Math.max(0, (w - x) / (w - x1)) : 1);
  let lo = 0, hi = xs.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  const t = (x - xs[lo]) / (xs[hi] - xs[lo] || 1);
  return ys[lo] + (ys[hi] - ys[lo]) * t - ybar;
}

// Returns the straightened ImageData, or null when there aren't enough text lines to measure.
export function textLineDewarp(cv, img) {
  const r = findLines(cv, img);
  if (!r || r.lines.length < 3) return null;
  const { lines, w, h, f } = r;
  lines.sort((a, b) => a.ybar - b.ybar);
  const W = img.width, H = img.height, gw = 56, gh = 80, GX = new Float32Array(gw * gh), GY = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) {
    const Y = j / (gh - 1) * (H - 1), y = Y * f;
    let a = -1; while (a + 1 < lines.length && lines[a + 1].ybar <= y) a++;
    for (let i = 0; i < gw; i++) {
      const X = i / (gw - 1) * (W - 1), x = X * f;
      let d;
      if (a < 0) { const L0 = lines[0]; d = lineD(L0, x, w) * Math.max(0, y / L0.ybar); }
      else if (a === lines.length - 1) { const L1 = lines[a]; d = lineD(L1, x, w) * Math.max(0, (h - y) / Math.max(1, h - L1.ybar)); }
      else { const A = lines[a], B = lines[a + 1], t = (y - A.ybar) / Math.max(1e-3, B.ybar - A.ybar); d = lineD(A, x, w) * (1 - t) + lineD(B, x, w) * t; }
      GX[j * gw + i] = X; GY[j * gw + i] = Y + d / f;
    }
  }
  return { img: remapGrid(img, gw, gh, GX, GY), lines: lines.length };
}
