// Minimal PDF writer: one JPEG per page, optional invisible text layer (searchable / selectable) from OCR.
// The text layer uses Tesseract's glyphless font with Identity-H encoding and an identity ToUnicode map,
// so any language (English, Hindi …) is searchable.
let fontBytes = null;
async function glyphlessFont() {
  if (!fontBytes) fontBytes = new Uint8Array(await (await fetch('fonts/pdf.ttf')).arrayBuffer());
  return fontBytes;
}

const SIZES = { a4: [595.28, 841.89], letter: [612, 792] };
export const QUALITY = { high: { q: 0.92, max: 4000 }, medium: { q: 0.8, max: 2200 }, small: { q: 0.62, max: 1500 } };

function loadBlobImage(blob) {
  return new Promise((res, rej) => { const u = URL.createObjectURL(blob), im = new Image(); im.onload = () => { URL.revokeObjectURL(u); res(im); }; im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('img')); }; im.src = u; });
}
// re-encode a page JPEG for the chosen quality
export async function encodePage(pg, quality) {
  const Q = QUALITY[quality] || QUALITY.high;
  if (quality === 'high' && Math.max(pg.w, pg.h) <= Q.max) return { bytes: new Uint8Array(await pg.blob.arrayBuffer()), w: pg.w, h: pg.h };
  const im = await loadBlobImage(pg.blob), k = Math.min(1, Q.max / Math.max(pg.w, pg.h));
  const c = document.createElement('canvas'); c.width = Math.round(pg.w * k); c.height = Math.round(pg.h * k);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  const b = await new Promise(r => c.toBlob(r, 'image/jpeg', Q.q));
  return { bytes: new Uint8Array(await b.arrayBuffer()), w: c.width, h: c.height };
}

const hex16 = s => { let o = ''; for (let i = 0; i < s.length; i++) o += s.charCodeAt(i).toString(16).padStart(4, '0'); return o; };
const f2 = v => (+v).toFixed(2);

// pages: [{ blob, w, h, ocr?: {w,h,words} }]
export async function makePdf(pages, { size = 'fit', quality = 'high', onPage } = {}) {
  const enc = new TextEncoder(), parts = [], off = [];
  let pos = 0;
  const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); pos += b.length; };
  const obj = (n, fn) => { off[n] = pos; put(n + ' 0 obj\n'); fn(); put('\nendobj\n'); };
  const N = pages.length, hasText = pages.some(p => p.ocr && p.ocr.words.length);
  // objects: 1 catalog, 2 pages, 3..7 font (if text), then 3 per page
  const FONT = 3, first = hasText ? 8 : 3;
  put('%PDF-1.5\n%âãÏÓ\n');
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => put(`<< /Type /Pages /Kids [${pages.map((_, i) => (first + i * 3) + ' 0 R').join(' ')}] /Count ${N} >>`));
  if (hasText) {
    const ttf = await glyphlessFont();
    obj(FONT, () => put(`<< /Type /Font /Subtype /Type0 /BaseFont /GlyphLessFont /Encoding /Identity-H /DescendantFonts [${FONT + 1} 0 R] /ToUnicode ${FONT + 4} 0 R >>`));
    obj(FONT + 1, () => put(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /GlyphLessFont /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${FONT + 2} 0 R /CIDToGIDMap /Identity /DW 500 >>`));
    obj(FONT + 2, () => put(`<< /Type /FontDescriptor /FontName /GlyphLessFont /Flags 5 /FontBBox [0 0 500 1000] /ItalicAngle 0 /Ascent 1000 /Descent 0 /CapHeight 1000 /StemV 80 /FontFile2 ${FONT + 3} 0 R >>`));
    obj(FONT + 3, () => { put(`<< /Length ${ttf.length} /Length1 ${ttf.length} >>\nstream\n`); put(ttf); put('\nendstream'); });
    const cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n1 beginbfrange\n<0000> <FFFF> <0000>\nendbfrange\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend';
    obj(FONT + 4, () => put(`<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`));
  }
  for (let i = 0; i < N; i++) {
    if (onPage) onPage(i, N);
    const pg = pages[i], im = await encodePage(pg, quality), land = im.w > im.h;
    let pw, ph, dw, dh, dx, dy;
    if (size === 'fit') { if (land) { pw = 842; ph = 842 * im.h / im.w; } else { ph = 842; pw = 842 * im.w / im.h; } dw = pw; dh = ph; dx = 0; dy = 0; }
    else { const d = SIZES[size] || SIZES.a4; [pw, ph] = land ? [d[1], d[0]] : d; const m = 18, s = Math.min((pw - 2 * m) / im.w, (ph - 2 * m) / im.h); dw = im.w * s; dh = im.h * s; dx = (pw - dw) / 2; dy = (ph - dh) / 2; }
    let cs = `q ${f2(dw)} 0 0 ${f2(dh)} ${f2(dx)} ${f2(dy)} cm /Im0 Do Q\n`;
    if (pg.ocr && pg.ocr.words.length) {
      const sx = dw / pg.ocr.w, sy = dh / pg.ocr.h;
      cs += 'BT\n3 Tr\n';
      for (const wd of pg.ocr.words) {
        const fs = Math.max(1, (wd.y1 - wd.y0) * sy), wpt = (wd.x1 - wd.x0) * sx, units = wd.t.length * 0.5 * fs;
        const tz = Math.max(1, 100 * wpt / Math.max(0.01, units));
        cs += `/F1 ${f2(fs)} Tf ${f2(tz)} Tz 1 0 0 1 ${f2(dx + wd.x0 * sx)} ${f2(dy + dh - wd.y1 * sy + fs * 0.1)} Tm <${hex16(wd.t + ' ')}> Tj\n`;
      }
      cs += 'ET\n';
    }
    const n = first + i * 3, csb = enc.encode(cs);
    const res = `/XObject << /Im0 ${n + 2} 0 R >>` + (pg.ocr && pg.ocr.words.length ? ` /Font << /F1 ${FONT} 0 R >>` : '');
    obj(n, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f2(pw)} ${f2(ph)}] /Resources << ${res} >> /Contents ${n + 1} 0 R >>`));
    obj(n + 1, () => { put(`<< /Length ${csb.length} >>\nstream\n`); put(csb); put('endstream'); });
    obj(n + 2, () => { put(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`); put(im.bytes); put('\nendstream'); });
  }
  const cnt = first - 1 + N * 3, xr = pos;
  let s = `xref\n0 ${cnt + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= cnt; i++) s += String(off[i] || 0).padStart(10, '0') + (off[i] ? ' 00000 n \n' : ' 65535 f \n');
  put(s + `trailer\n<< /Size ${cnt + 1} /Root 1 0 R >>\nstartxref\n${xr}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}
