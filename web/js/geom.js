// Geometry: handles, homography, curved-edge (Coons) page warp, small raster helpers.
// Handle order: TL, TR, BR, BL, midTop(TL-TR), midRight(TR-BR), midBottom(BL-BR), midLeft(TL-BL)
export const EDGES = [[0, 1, 4], [1, 2, 5], [3, 2, 6], [0, 3, 7]];

export function mids(c) {
  return [...c, ...[[0, 1], [1, 2], [3, 2], [0, 3]].map(([a, b]) => [(c[a][0] + c[b][0]) / 2, (c[a][1] + c[b][1]) / 2])];
}
export function inset(W, H, m = 0.06) {
  return mids([[W * m, H * m], [W * (1 - m), H * m], [W * (1 - m), H * (1 - m)], [W * m, H * (1 - m)]]);
}
export function full(W, H) { return mids([[0, 0], [W, 0], [W, H], [0, H]]); }

// Order 4 points as TL, TR, BR, BL
export function orderQuad(q) {
  const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
  const s = [...q].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let ti = 0; s.forEach((p, i) => { if (p[0] + p[1] < s[ti][0] + s[ti][1]) ti = i; });
  return [0, 1, 2, 3].map(k => s[(ti + k) % 4]);
}

export function sq2quad(p0, p1, p2, p3) {
  const [x0, y0] = p0, [x1, y1] = p1, [x2, y2] = p2, [x3, y3] = p3;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1 || 1e-9;
  const g = (dx3 * dy2 - dx2 * dy3) / den, h = (dx1 * dy3 - dy1 * dx3) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}
export function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C || 1e-12;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}
export const ap = (m, x, y) => { const w = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w]; };

// Bilinear sample of RGBA ImageData data into out at index k
function sample(sd, sw, sh, X, Y, o, k) {
  if (X < 0) X = 0; else if (X > sw - 1.001) X = sw - 1.001;
  if (Y < 0) Y = 0; else if (Y > sh - 1.001) Y = sh - 1.001;
  const x0 = X | 0, y0 = Y | 0, fx = X - x0, fy = Y - y0, p = (y0 * sw + x0) * 4, p2 = p + sw * 4;
  const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
  o[k] = sd[p] * w00 + sd[p + 4] * w10 + sd[p2] * w01 + sd[p2 + 4] * w11;
  o[k + 1] = sd[p + 1] * w00 + sd[p + 5] * w10 + sd[p2 + 1] * w01 + sd[p2 + 5] * w11;
  o[k + 2] = sd[p + 2] * w00 + sd[p + 6] * w10 + sd[p2 + 2] * w01 + sd[p2 + 6] * w11;
  o[k + 3] = 255;
}

// Flatten the page outlined by 8 handles into a rectangle.
// Perspective is removed with a homography; curved edges with a Coons patch in the normalised space.
export function warpPage(img, P, shape = 'auto', maxSide = 2600) {
  const M = sq2quad(P[0], P[1], P[2], P[3]), Mi = inv3(M);
  const dt = ap(Mi, ...P[4])[1], dr = ap(Mi, ...P[5])[0] - 1, db = ap(Mi, ...P[6])[1] - 1, dl = ap(Mi, ...P[7])[0];
  const map = (s, t) => { const qs = 4 * s * (1 - s), qt = 4 * t * (1 - t); return ap(M, s + (1 - s) * qt * dl + s * qt * dr, t + (1 - t) * qs * dt + t * qs * db); };
  const len = f => { let L = 0, p = f(0); for (let i = 1; i <= 32; i++) { const q = f(i / 32); L += Math.hypot(q[0] - p[0], q[1] - p[1]); p = q; } return L; };
  let W = (len(s => map(s, 0)) + len(s => map(s, 1))) / 2, H = (len(t => map(0, t)) + len(t => map(1, t))) / 2;
  const ratio = { a4: Math.SQRT2, letter: 11 / 8.5, square: 1 }[shape];
  if (ratio) { const A = W * H; if (W > H) { W = Math.sqrt(A * ratio); H = A / W; } else { H = Math.sqrt(A * ratio); W = A / H; } }
  const mx = Math.max(W, H); if (mx > maxSide) { W *= maxSide / mx; H *= maxSide / mx; }
  W = Math.max(16, Math.round(W)); H = Math.max(16, Math.round(H));
  const sd = img.data, sw = img.width, sh = img.height, out = new ImageData(W, H), o = out.data;
  const [a, b, c, d, e, f, g, h] = M, FT = new Float32Array(W), FB = new Float32Array(W);
  for (let i = 0; i < W; i++) { const s = (i + .5) / W, q = 4 * s * (1 - s); FT[i] = q * dt; FB[i] = q * db; }
  let k = 0;
  for (let j = 0; j < H; j++) {
    const t = (j + .5) / H, qt = 4 * t * (1 - t), Lj = qt * dl, Rj = qt * dr;
    for (let i = 0; i < W; i++, k += 4) {
      const s = (i + .5) / W, x = s + (1 - s) * Lj + s * Rj, y = t + (1 - t) * FT[i] + t * FB[i], wz = g * x + h * y + 1;
      sample(sd, sw, sh, (a * x + b * y + c) / wz - .5, (d * x + e * y + f) / wz - .5, o, k);
    }
  }
  return out;
}

// Apply a coarse displacement grid: for output (x,y), source = (x+dx, y+dy). Grid has gw x gh nodes spanning the image.
export function remapGrid(img, gw, gh, gx, gy) {
  const W = img.width, H = img.height, sd = img.data, out = new ImageData(W, H), o = out.data;
  let k = 0;
  for (let y = 0; y < H; y++) {
    const fy = y / (H - 1) * (gh - 1); let y0 = Math.min(gh - 2, fy | 0); if (y0 < 0) y0 = 0; const ty = fy - y0;
    for (let x = 0; x < W; x++, k += 4) {
      const fx = x / (W - 1) * (gw - 1); let x0 = Math.min(gw - 2, fx | 0); if (x0 < 0) x0 = 0; const tx = fx - x0;
      const i00 = y0 * gw + x0, i10 = i00 + 1, i01 = i00 + gw, i11 = i01 + 1;
      const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
      const X = gx[i00] * w00 + gx[i10] * w10 + gx[i01] * w01 + gx[i11] * w11;
      const Y = gy[i00] * w00 + gy[i10] * w10 + gy[i01] * w01 + gy[i11] * w11;
      sample(sd, W, H, X, Y, o, k);
    }
  }
  return out;
}

export function blur(a, w, h, r) {
  const t = new Float32Array(w * h), o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const R = y * w; let s = 0, c = 0;
    for (let x = 0; x <= r && x < w; x++) { s += a[R + x]; c++; }
    for (let x = 0; x < w; x++) { t[R + x] = s / c; const ad = x + r + 1, rm = x - r; if (ad < w) { s += a[R + ad]; c++; } if (rm >= 0) { s -= a[R + rm]; c--; } }
  }
  for (let x = 0; x < w; x++) {
    let s = 0, c = 0;
    for (let y = 0; y <= r && y < h; y++) { s += t[y * w + x]; c++; }
    for (let y = 0; y < h; y++) { o[y * w + x] = s / c; const ad = y + r + 1, rm = y - r; if (ad < h) { s += t[ad * w + x]; c++; } if (rm >= 0) { s -= t[rm * w + x]; c--; } }
  }
  return o;
}

export function hull(P) {
  P = [...P].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const p of P) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  lo.pop(); up.pop(); return lo.concat(up);
}
// Largest-area quadrilateral with corners on a convex hull
export function maxQuad(h) {
  if (h.length > 140) { const k = h.length / 140; h = Array.from({ length: 140 }, (_, i) => h[Math.floor(i * k)]); }
  const n = h.length; if (n < 4) return null;
  const ta = (a, b, c) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  let best = -1, q = null;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    let b1 = -1, k1 = -1, b2 = -1, l1 = -1;
    for (let k = i + 1; k < j; k++) { const a = ta(h[i], h[k], h[j]); if (a > b1) { b1 = a; k1 = k; } }
    for (let l = j + 1; l < n + i; l++) { const L = l % n, a = ta(h[j], h[L], h[i]); if (a > b2) { b2 = a; l1 = L; } }
    if (k1 >= 0 && l1 >= 0 && b1 + b2 > best) { best = b1 + b2; q = [h[i], h[k1], h[j], h[l1]]; }
  }
  return q;
}
export function quadArea(q) { let s = 0; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; }
