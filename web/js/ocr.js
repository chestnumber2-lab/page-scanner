// On-device text recognition (Tesseract.js, bundled engine + English/Hindi data). Used for searchable PDFs.
let worker = null, wLangs = null, loading = null;

function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
}
const abs = p => new URL(p, location.href).href;

let progressCb = null;
async function getWorker(langs) {
  if (worker && wLangs === langs) return worker;
  if (loading) await loading.catch(() => {});
  if (worker && wLangs === langs) return worker;
  loading = (async () => {
    if (!window.Tesseract) await loadScript('vendor/tesseract/tesseract.min.js');
    if (worker) { try { await worker.terminate(); } catch (e) {} worker = null; }
    worker = await window.Tesseract.createWorker(langs, 1, {
      workerPath: abs('vendor/tesseract/worker.min.js'),
      corePath: abs('vendor/tesseract-core/'),
      langPath: abs('tessdata'),
      gzip: true,
      workerBlobURL: false,
      cacheMethod: 'none',
      logger: m => progressCb && progressCb(m),
    });
    wLangs = langs;
  })();
  await loading; loading = null;
  return worker;
}

// canvas -> { w, h, words: [{t, x0, y0, x1, y1}] } in canvas pixels
export async function recognize(canvas, langs = 'eng', onProgress) {
  progressCb = onProgress || null;
  const wk = await getWorker(langs);
  const { data } = await wk.recognize(canvas, {}, { text: true, blocks: true });
  const words = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) for (const wd of l.words || []) {
    const t = (wd.text || '').trim();
    if (t && wd.confidence > 20) words.push({ t, x0: wd.bbox.x0, y0: wd.bbox.y0, x1: wd.bbox.x1, y1: wd.bbox.y1 });
  }
  progressCb = null;
  return { w: canvas.width, h: canvas.height, words, text: data.text || '' };
}
