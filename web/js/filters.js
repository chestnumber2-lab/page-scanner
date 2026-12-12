// Looks: original, clean (lighting flattened: paper -> white, crease shadows removed), grey, black & white.
import { blur } from './geom.js';

export function cleanImg(src) {
  const W = src.width, H = src.height, s = src.data, B = 16, bw = Math.ceil(W / B), bh = Math.ceil(H / B), nb = bw * bh;
  const bg = [new Float32Array(nb), new Float32Array(nb), new Float32Array(nb)];
  for (let y = 0; y < H; y++) {
    const by = ((y / B) | 0) * bw;
    for (let x = 0; x < W; x++) {
      const bi = by + ((x / B) | 0), p = (y * W + x) * 4;
      for (let ch = 0; ch < 3; ch++) if (s[p + ch] > bg[ch][bi]) bg[ch][bi] = s[p + ch];
    }
  }
  for (let ch = 0; ch < 3; ch++) {
    const a = bg[ch], m = new Float32Array(nb);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      let v = 0;
      for (let dy = -2; dy <= 2; dy++) { const yy = y + dy; if (yy < 0 || yy >= bh) continue; for (let dx = -2; dx <= 2; dx++) { const xx = x + dx; if (xx < 0 || xx >= bw) continue; const u = a[yy * bw + xx]; if (u > v) v = u; } }
      m[y * bw + x] = v;
    }
    bg[ch] = blur(blur(m, bw, bh, 2), bw, bh, 2);
  }
  const lut = new Uint8ClampedArray(1301);
  for (let i = 0; i <= 1300; i++) { const r = i / 1000, t = Math.max(0, Math.min(1, (r - 0.1) / 0.8)); lut[i] = 255 * Math.pow(t, 1.25); }
  const out = new ImageData(W, H), o = out.data;
  for (let y = 0; y < H; y++) {
    let fy = (y + .5) / B - .5; if (fy < 0) fy = 0; let y0 = fy | 0; if (y0 > bh - 2) y0 = Math.max(0, bh - 2);
    const ty = Math.min(1, fy - y0), y1 = Math.min(bh - 1, y0 + 1);
    for (let x = 0; x < W; x++) {
      let fx = (x + .5) / B - .5; if (fx < 0) fx = 0; let x0 = fx | 0; if (x0 > bw - 2) x0 = Math.max(0, bw - 2);
      const tx = Math.min(1, fx - x0), x1 = Math.min(bw - 1, x0 + 1), p = (y * W + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const a = bg[ch], v = (a[y0 * bw + x0] * (1 - tx) + a[y0 * bw + x1] * tx) * (1 - ty) + (a[y1 * bw + x0] * (1 - tx) + a[y1 * bw + x1] * tx) * ty;
        o[p + ch] = lut[Math.min(1300, ((s[p + ch] / Math.max(24, v)) * 1000) | 0)];
      }
      o[p + 3] = 255;
    }
  }
  return out;
}

export function applyLook(base, look, cache = {}) {
  if (look === 'orig') return base;
  const c = cache.clean || (cache.clean = cleanImg(base));
  if (look === 'clean') return c;
  const r = new ImageData(c.width, c.height), a = c.data, o = r.data;
  for (let i = 0; i < a.length; i += 4) {
    let g = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
    if (look === 'bw') g = g < 150 ? 0 : g > 200 ? 255 : (g - 150) * 5.1;
    o[i] = o[i + 1] = o[i + 2] = g; o[i + 3] = 255;
  }
  return r;
}
