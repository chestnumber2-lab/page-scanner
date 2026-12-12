// Page Scanner v2 — UI and pipeline.
// photo → page outline (detect / drag) → outline flatten (perspective + curved edges)
//       → optional dewarp (text lines | AI) → look (clean/grey/B&W) → rotate → page
import { EDGES, mids, full, warpPage } from './geom.js';
import { detect } from './detect.js';
import { applyLook } from './filters.js';
import { textLineDewarp } from './dewarp.js';
import { aiAvailable, aiDewarp } from './ai.js';
import { recognize } from './ocr.js';
import { makePdf } from './pdf.js';
import { loadPages, savePages, settings } from './store.js';
import { cameraSupported, createCamera } from './camera.js';
import { loadCv, cvReady } from './cvload.js';

const $ = id => document.getElementById(id);
const AB = window.AndroidBridge || null;
let dl = null;
try { if (window.claude && window.claude.use) window.claude.use('downloads').then(d => { dl = d; }).catch(() => {}); } catch (e) {}

const defOpts = () => ({ look: settings.get('look', 'clean'), shape: 'auto', rot: 0, flat: settings.get('flat', 'outline') });
// debug handle for tests
const S = { pages: [], queue: [], src: null, sd: null, h: null, origBlob: null, base: null, flat: null, cache: {}, opts: defOpts(), out: null, editId: null, fromCam: false, note: '' };

/* ---------- small helpers ---------- */
let tt;
function toast(m, ms = 2800) { const t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, ms); }
function busy(on, m) { $('busy').hidden = !on; if (m) $('busyT').textContent = m; }
const tick = () => new Promise(r => setTimeout(r, 30));
const jpg = (c, q = 0.92) => new Promise(r => c.toBlob(r, 'image/jpeg', q));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function stamp() { const d = new Date(), p = n => String(n).padStart(2, '0'); return `scan-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; }
function loadImg(blob) { return new Promise((res, rej) => { const u = URL.createObjectURL(blob), im = new Image(); im.onload = () => { URL.revokeObjectURL(u); res(im); }; im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('decode')); }; im.src = u; }); }
const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
function toCanvas(img) { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d').putImageData(img, 0, 0); return c; }

async function save(blob, name) {
  if (AB) {
    try { const r = AB.save(name, blob.type, await b64(blob)); toast(String(r).startsWith('ERR') ? 'Could not save the file' : r); } catch (e) { toast('Could not save the file'); }
    return;
  }
  if (dl) {
    try { await dl.save({ filename: name, data: blob }); toast('Saved ' + name); return; }
    catch (e) { const c = e && e.code; if (c === 'declined') { toast('Save cancelled'); return; } if (c === 'rate_limited') { toast('Please wait a moment and try again'); return; } if (c === 'host_unavailable') { toast('This app cannot save files. Open the page in a browser to save.'); return; } }
  }
  try {
    if (navigator.canShare && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
      const f = new File([blob], name, { type: blob.type });
      if (navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: name }); return; }
    }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
}
async function share(blob, name) {
  if (!AB) return save(blob, name);
  busy(true, 'Preparing…'); try { AB.share(name, blob.type, await b64(blob)); } catch (e) { toast('Could not share'); } busy(false);
}

/* ---------- views ---------- */
function show(v) {
  for (const id of ['home', 'edit', 'result']) $(id).hidden = id !== v;
  $('dock').hidden = v !== 'home'; $('backBtn').hidden = v === 'home';
  $('ttl').textContent = v === 'home' ? 'Page scanner' : v === 'edit' ? 'Find the page' : (S.editId ? 'Edit page' : 'Flattened page');
  if (v === 'edit') requestAnimationFrame(drawEdit);
  if (v === 'result') { syncSeg(); requestAnimationFrame(showPv); }
  if (v === 'home') renderGrid();
}

/* ---------- document grid ---------- */
function renderGrid() {
  const g = $('grid'), n = S.pages.length;
  $('empty').hidden = n > 0; $('count').textContent = n ? `${n} page${n > 1 ? 's' : ''}` : 'No pages yet';
  $('pdfAll').disabled = !n; $('clearBtn').disabled = !n;
  $('dockInfo').textContent = n ? 'Tap a page to edit it' : '';
  g.innerHTML = S.pages.map((p, i) => `<div class="pg"><button class="im" data-a="ed" data-i="${i}" aria-label="Edit page ${i + 1}"><img alt="" src="${p.thumb}"><span class="n">${i + 1}</span><span class="ed">Edit</span></button><div class="ops"><button data-a="up" data-i="${i}" aria-label="Move earlier" ${i ? '' : 'disabled'}>↑</button><button data-a="dn" data-i="${i}" aria-label="Move later" ${i < n - 1 ? '' : 'disabled'}>↓</button><button data-a="sv" data-i="${i}" aria-label="Save as JPG">⤓</button><button data-a="rm" data-i="${i}" aria-label="Delete page">✕</button></div></div>`).join('');
}
let lastDel = null;
$('grid').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const i = +b.dataset.i, P = S.pages;
  const a = b.dataset.a;
  if (a === 'ed') { reEdit(i); return; }
  if (a === 'sv') { save(P[i].blob, `page-${i + 1}.jpg`); return; }
  if (a === 'up') [P[i - 1], P[i]] = [P[i], P[i - 1]];
  else if (a === 'dn') [P[i + 1], P[i]] = [P[i], P[i + 1]];
  else if (a === 'rm') { lastDel = { p: P[i], i }; P.splice(i, 1); showUndo(); }
  renderGrid(); savePages(P);
});
function showUndo() {
  const t = $('toast'); t.innerHTML = ''; t.append('Page deleted ');
  const u = document.createElement('button'); u.textContent = 'Undo'; u.style.cssText = 'min-height:32px;margin-left:8px;background:transparent;color:inherit;border-color:currentColor';
  u.onclick = () => { if (lastDel) { S.pages.splice(lastDel.i, 0, lastDel.p); lastDel = null; renderGrid(); savePages(S.pages); } t.hidden = true; };
  t.append(u); t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, 5000);
}
let clearArm = 0;
$('clearBtn').addEventListener('click', () => {
  if (Date.now() - clearArm > 3000) { clearArm = Date.now(); $('clearBtn').textContent = 'Tap again to clear'; setTimeout(() => { $('clearBtn').textContent = 'Clear all'; }, 3000); return; }
  S.pages = []; renderGrid(); savePages(S.pages); $('clearBtn').textContent = 'Clear all';
});

/* ---------- loading a photo ---------- */
async function waitCv(ms) { if (cvReady()) return; await Promise.race([loadCv(), new Promise(r => setTimeout(r, ms))]); }
async function loadSource(blob, hn) {
  const im = await loadImg(blob), MAX = 2800, k = Math.min(1, MAX / Math.max(im.naturalWidth, im.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, c.width, c.height);
  S.src = c; S.sd = x.getImageData(0, 0, c.width, c.height);
  S.origBlob = (k < 1 || blob.type !== 'image/jpeg') ? await jpg(c, 0.92) : blob;
  if (hn) { S.h = hn.map(p => [p[0] * c.width, p[1] * c.height]); $('etip').textContent = 'Drag corners · drag middle dots to follow curved edges'; }
  else {
    await waitCv(8000);
    const r = detect(c); S.h = r.handles;
    $('etip').textContent = r.found ? 'Drag corners · drag middle dots to follow curved edges' : 'Couldn’t see the page edges — drag the corners onto them';
  }
}
async function onFiles(list) {
  const fs = [...list].filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|bmp)$/i.test(f.name));
  if (!fs.length) return; S.queue = fs; S.fromCam = false; await next();
}
async function next() {
  const f = S.queue.shift(); if (!f) { show('home'); return; }
  S.editId = null; S.opts = defOpts();
  busy(true, 'Finding the page…'); await tick();
  try { await loadSource(f); busy(false); show('edit'); }
  catch (e) { busy(false); toast('That image could not be opened'); next(); }
}
for (const id of ['cam', 'pick']) $(id).addEventListener('change', e => { onFiles(e.target.files); e.target.value = ''; });
for (const l of document.querySelectorAll('.cta label')) l.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); l.querySelector('input').click(); } });
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files.length) onFiles(e.dataTransfer.files); });

async function reEdit(i) {
  const p = S.pages[i]; if (!p) return;
  S.editId = p.id; S.queue = []; S.fromCam = false; S.opts = { ...defOpts(), ...(p.opts || {}) };
  busy(true, 'Opening page…'); await tick();
  try {
    const hn = p.hn || [[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];
    await loadSource(p.orig || p.blob, hn); busy(false); show('edit');
  } catch (e) { busy(false); toast('Could not open that page'); }
}

/* ---------- live camera ---------- */
const cam = createCamera($('camera'), {
  getAuto: () => settings.get('auto', true), setAuto: v => settings.set('auto', v), toast,
  onClose: () => { $('camera').hidden = true; S.fromCam = false; show('home'); },
  onCapture: async blob => {
    $('camera').hidden = true; S.fromCam = true; S.editId = null; S.queue = []; S.opts = defOpts();
    busy(true, 'Finding the page…'); await tick();
    try { await loadSource(blob); busy(false); show('edit'); } catch (e) { busy(false); toast('Capture failed'); show('home'); }
  },
});
async function openCamera(fresh = true) {
  $('camCount').textContent = S.pages.length ? `${S.pages.length} page${S.pages.length > 1 ? 's' : ''}` : '';
  $('camera').hidden = false; loadCv();
  await cam.start(fresh);
}
if (cameraSupported()) { $('liveBtn').hidden = false; $('camLbl').classList.remove('pri'); }
else $('camLbl').classList.add('pri');
$('liveBtn').addEventListener('click', () => openCamera(true));

/* ---------- editor ---------- */
const ec = $('ec'), ex = ec.getContext('2d'), lp = $('loupe'), lx = lp.getContext('2d');
let V = { k: 1, ox: 0, oy: 0 }, drag = -1, dragPt = null;
const toC = p => [p[0] * V.k + V.ox, p[1] * V.k + V.oy];
const ctrl = (A, M, B) => [2 * M[0] - (A[0] + B[0]) / 2, 2 * M[1] - (A[1] + B[1]) / 2];
function pathQ(x, h) {
  const c = h.map(toC); x.beginPath(); x.moveTo(...c[0]);
  for (const [a, b, m] of [[0, 1, 4], [1, 2, 5], [2, 3, 6], [3, 0, 7]]) { const C = ctrl(c[a], c[m], c[b]); x.quadraticCurveTo(C[0], C[1], c[b][0], c[b][1]); }
  x.closePath();
}
function drawEdit() {
  if (!S.src || $('edit').hidden) return;
  const r = ec.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  ec.width = Math.round(r.width * dpr); ec.height = Math.round(r.height * dpr); ex.setTransform(dpr, 0, 0, dpr, 0, 0);
  const pad = 26, k = Math.min((r.width - pad * 2) / S.src.width, (r.height - pad * 2) / S.src.height);
  V = { k, ox: (r.width - S.src.width * k) / 2, oy: (r.height - S.src.height * k) / 2 };
  ex.clearRect(0, 0, r.width, r.height); ex.drawImage(S.src, V.ox, V.oy, S.src.width * k, S.src.height * k);
  ex.save(); ex.beginPath(); ex.rect(0, 0, r.width, r.height); pathQ(ex, S.h); ex.fillStyle = 'rgba(5,6,12,.55)'; ex.fill('evenodd'); ex.restore();
  pathQ(ex, S.h); ex.lineWidth = 2.5; ex.strokeStyle = '#8d96ff'; ex.stroke();
  S.h.forEach((p, i) => { const [x, y] = toC(p); ex.beginPath(); ex.arc(x, y, i < 4 ? 11 : 8, 0, 7); ex.fillStyle = i < 4 ? '#fff' : '#8d96ff'; ex.fill(); ex.lineWidth = 3; ex.strokeStyle = '#1d2bd8'; ex.stroke(); });
}
const evPt = e => { const r = ec.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
ec.addEventListener('pointerdown', e => {
  const p = evPt(e); let bi = -1, bd = 34;
  S.h.forEach((h, i) => { const c = toC(h), d = Math.hypot(c[0] - p[0], c[1] - p[1]) - (i < 4 ? 2 : 0); if (d < bd) { bd = d; bi = i; } });
  if (bi < 0) return; drag = bi; dragPt = p; ec.setPointerCapture(e.pointerId); loupe(p);
});
ec.addEventListener('pointermove', e => {
  if (drag < 0) return; const p = evPt(e), dx = (p[0] - dragPt[0]) / V.k, dy = (p[1] - dragPt[1]) / V.k; dragPt = p;
  const W = S.src.width, H = S.src.height, mv = (i, fx, fy) => { S.h[i] = [Math.max(0, Math.min(W, S.h[i][0] + fx)), Math.max(0, Math.min(H, S.h[i][1] + fy))]; };
  mv(drag, dx, dy);
  if (drag < 4) for (const [a, b, m] of EDGES) if (a === drag || b === drag) mv(m, dx / 2, dy / 2);
  drawEdit(); loupe(p);
});
const endDrag = () => { drag = -1; lp.hidden = true; };
ec.addEventListener('pointerup', endDrag); ec.addEventListener('pointercancel', endDrag);
function loupe(p) {
  const h = S.h[drag]; if (!h) return; lp.hidden = false;
  const r = ec.getBoundingClientRect(); lp.style.left = p[0] < r.width / 2 ? (r.width - 132) + 'px' : '12px';
  const sz = 40 / V.k, L = 240;
  lx.fillStyle = '#000'; lx.fillRect(0, 0, L, L); lx.drawImage(S.src, h[0] - sz / 2, h[1] - sz / 2, sz, sz, 0, 0, L, L);
  lx.strokeStyle = '#8d96ff'; lx.lineWidth = 3; lx.beginPath(); lx.moveTo(L / 2, L / 2 - 24); lx.lineTo(L / 2, L / 2 + 24); lx.moveTo(L / 2 - 24, L / 2); lx.lineTo(L / 2 + 24, L / 2); lx.stroke();
}
$('autoBtn').addEventListener('click', async () => { busy(true, 'Finding the page…'); await tick(); await waitCv(8000); const r = detect(S.src); S.h = r.handles; busy(false); if (!r.found) toast('Couldn’t see the page edges — drag the corners'); drawEdit(); });
$('fullBtn').addEventListener('click', () => { S.h = full(S.src.width, S.src.height); drawEdit(); });
$('flatBtn').addEventListener('click', async () => { show('result'); await computeBase(); });

/* ---------- processing ---------- */
function setNote(t) { S.note = t; $('flatNote').textContent = t; $('flatNote').hidden = !t; }
async function computeBase() {
  busy(true, 'Flattening…'); await tick();
  try { S.base = warpPage(S.sd, S.h, S.opts.shape); } catch (e) { busy(false); toast('Flattening failed'); return; }
  await applyFlat();
}
async function applyFlat() {
  const mode = S.opts.flat; S.flat = S.base; setNote('');
  if (mode === 'lines') {
    busy(true, 'Straightening text lines…'); await tick();
    await loadCv(); const cv = cvReady();
    if (!cv) setNote('Text-line straightening needs the image engine, which failed to load.');
    else {
      try { const r = textLineDewarp(cv, S.base); if (r) { S.flat = r.img; setNote(`Straightened using ${r.lines} text lines.`); } else setNote('Not enough lines of text found to straighten — showing the outline flatten.'); }
      catch (e) { console.error(e); setNote('Text-line straightening failed on this page.'); }
    }
  } else if (mode === 'ai') {
    if (!(await aiAvailable())) setNote('The AI flattening model is not installed in this version.');
    else {
      busy(true, 'AI flattening… this takes a few seconds'); await tick();
      try { S.flat = await aiDewarp(S.base); setNote('Flattened by the AI model.'); } catch (e) { console.error(e); setNote('AI flattening failed on this device.'); }
    }
  }
  S.cache = {}; compose(); busy(false);
}
function compose() {
  const im = applyLook(S.flat, S.opts.look, S.cache), t = toCanvas(im);
  // trim a thin border so slivers of the table along wavy page edges don't show
  const m = Math.round(Math.min(im.width, im.height) * 0.01), iw = im.width - 2 * m, ih = im.height - 2 * m;
  const r = ((S.opts.rot % 4) + 4) % 4, c = document.createElement('canvas');
  c.width = r % 2 ? ih : iw; c.height = r % 2 ? iw : ih;
  const x = c.getContext('2d'); x.translate(c.width / 2, c.height / 2); x.rotate(r * Math.PI / 2); x.drawImage(t, m, m, iw, ih, -iw / 2, -ih / 2, iw, ih);
  S.out = c; showPv();
}
function showPv() {
  if (!S.out || $('result').hidden) return; const pv = $('pv'), st = $('rstage'), k = Math.min(1, 1400 / Math.max(S.out.width, S.out.height));
  pv.width = Math.round(S.out.width * k); pv.height = Math.round(S.out.height * k); pv.getContext('2d').drawImage(S.out, 0, 0, pv.width, pv.height);
  const aw = st.clientWidth - 28, ah = st.clientHeight - 28, s = Math.min(aw / pv.width, ah / pv.height);
  pv.style.width = pv.width * s + 'px'; pv.style.height = pv.height * s + 'px';
}
new ResizeObserver(() => { drawEdit(); showPv(); }).observe(document.body);

/* ---------- result controls ---------- */
function syncSeg() {
  for (const [id, key] of [['fseg', 'look'], ['sseg', 'shape'], ['dseg', 'flat']]) for (const b of $(id).children) b.setAttribute('aria-pressed', String(b.dataset.v === S.opts[key]));
  const n = S.queue.length;
  $('addBtn').textContent = S.editId ? 'Save changes' : n ? `Add & next (${n} left)` : S.fromCam ? 'Add & scan next' : 'Add to document';
  $('ttl').textContent = S.editId ? 'Edit page' : 'Flattened page';
}
$('fseg').addEventListener('click', async e => { const b = e.target.closest('button'); if (!b) return; S.opts.look = b.dataset.v; settings.set('look', b.dataset.v); syncSeg(); busy(true, 'Applying…'); await tick(); compose(); busy(false); });
$('sseg').addEventListener('click', async e => { const b = e.target.closest('button'); if (!b) return; S.opts.shape = b.dataset.v; syncSeg(); await computeBase(); });
$('dseg').addEventListener('click', async e => { const b = e.target.closest('button'); if (!b) return; S.opts.flat = b.dataset.v; settings.set('flat', b.dataset.v); syncSeg(); await applyFlat(); });
$('rotL').addEventListener('click', () => { S.opts.rot--; compose(); });
$('rotR').addEventListener('click', () => { S.opts.rot++; compose(); });
$('adjBtn').addEventListener('click', () => show('edit'));
$('jpgBtn').addEventListener('click', async () => save(await jpg(S.out, 0.92), stamp() + '.jpg'));
$('pdfBtn').addEventListener('click', () => openSheet('current'));
if (AB) { $('shareBtn').hidden = false; $('xshare').hidden = false; }
$('shareBtn').addEventListener('click', async () => share(await jpg(S.out, 0.92), stamp() + '.jpg'));
$('addBtn').addEventListener('click', async () => {
  busy(true, 'Saving page…'); await tick();
  const blob = await jpg(S.out, 0.92), t = document.createElement('canvas'), k = 300 / Math.max(S.out.width, S.out.height);
  t.width = Math.round(S.out.width * k); t.height = Math.round(S.out.height * k); t.getContext('2d').drawImage(S.out, 0, 0, t.width, t.height);
  const W = S.src.width, H = S.src.height;
  const rec = { id: S.editId || uid(), blob, w: S.out.width, h: S.out.height, thumb: t.toDataURL('image/jpeg', 0.7), orig: S.origBlob, hn: S.h.map(p => [p[0] / W, p[1] / H]), opts: { ...S.opts }, ocr: null };
  if (S.editId) { const i = S.pages.findIndex(p => p.id === S.editId); if (i >= 0) S.pages[i] = rec; else S.pages.push(rec); }
  else S.pages.push(rec);
  await savePages(S.pages); busy(false);
  const was = S.editId; S.editId = null;
  toast(was ? 'Page updated' : `Added as page ${S.pages.length}`);
  if (S.queue.length) next(); else if (S.fromCam) openCamera(false); else show('home');
});
$('backBtn').addEventListener('click', () => {
  if (!$('result').hidden) show('edit');
  else { S.queue = []; S.fromCam = false; S.editId = null; show('home'); }
});

/* ---------- export sheet ---------- */
let sheetScope = 'all';
const X = { size: settings.get('xsize', 'fit'), qual: settings.get('xqual', 'high'), ocr: settings.get('xocr', false), lang: settings.get('xlang', 'eng') };
function syncSheet() {
  for (const [id, key] of [['xsize', 'size'], ['xqual', 'qual'], ['xlang', 'lang']]) for (const b of $(id).children) b.setAttribute('aria-pressed', String(b.dataset.v === X[key]));
  $('xocr').checked = X.ocr; $('xlangRow').hidden = !X.ocr; $('xhint').hidden = !X.ocr;
}
for (const [id, key] of [['xsize', 'size'], ['xqual', 'qual'], ['xlang', 'lang']]) $(id).addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; X[key] = b.dataset.v; settings.set('x' + key, b.dataset.v); syncSheet(); });
$('xocr').addEventListener('change', e => { X.ocr = e.target.checked; settings.set('xocr', X.ocr); syncSheet(); });
function openSheet(scope) { sheetScope = scope; $('shT').textContent = scope === 'all' ? `Export PDF · ${S.pages.length} page${S.pages.length > 1 ? 's' : ''}` : 'Save this page as PDF'; syncSheet(); $('sheet').hidden = false; }
const closeSheet = () => { $('sheet').hidden = true; };
$('xcancel').addEventListener('click', closeSheet);
$('sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
$('pdfAll').addEventListener('click', () => openSheet('all'));
$('xsave').addEventListener('click', () => exportPdf('save'));
$('xshare').addEventListener('click', () => exportPdf('share'));

async function ocrPage(p, i, n) {
  const key = `${X.lang}|${p.w}x${p.h}|${p.blob.size}`;
  if (p.ocr && p.ocr.key === key) return p.ocr;
  const im = await loadImg(p.blob), k = Math.min(1, 2400 / Math.max(p.w, p.h));
  const c = document.createElement('canvas'); c.width = Math.round(p.w * k); c.height = Math.round(p.h * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  const pre = n > 1 ? `Reading text — page ${i + 1} of ${n}` : 'Reading text';
  busy(true, pre + '…');
  const r = await recognize(c, X.lang, m => {
    if (m.status === 'recognizing text') busy(true, `${pre} · ${Math.round(m.progress * 100)}%`);
    else if (/load|initiali/.test(m.status)) busy(true, 'Loading text reader…');
  });
  return { key, w: r.w, h: r.h, words: r.words };
}
async function exportPdf(how) {
  closeSheet();
  let list;
  if (sheetScope === 'all') list = S.pages;
  else list = [{ blob: await jpg(S.out, 0.92), w: S.out.width, h: S.out.height, ocr: null }];
  if (!list.length) return;
  try {
    if (X.ocr) {
      for (let i = 0; i < list.length; i++) list[i].ocr = await ocrPage(list[i], i, list.length);
      if (sheetScope === 'all') savePages(S.pages);
    }
    busy(true, 'Building PDF…'); await tick();
    const pdf = await makePdf(list.map(p => ({ blob: p.blob, w: p.w, h: p.h, ocr: X.ocr ? p.ocr : null })), { size: X.size, quality: X.qual, onPage: (i, n) => busy(true, `Building PDF · page ${i + 1} of ${n}`) });
    busy(false);
    const words = X.ocr ? list.reduce((s, p) => s + (p.ocr ? p.ocr.words.length : 0), 0) : -1;
    if (how === 'share') await share(pdf, stamp() + '.pdf'); else await save(pdf, stamp() + '.pdf');
    if (words === 0) setTimeout(() => toast('No text was recognised, so the PDF isn’t searchable'), 3000);
  } catch (e) { console.error(e); busy(false); toast('Could not build the PDF'); }
}

/* ---------- back button (Android) ---------- */
window.appBack = () => {
  if (!$('busy').hidden) return true;
  if (!$('camera').hidden) { $('camera').querySelector('.close').click(); return true; }
  if (!$('sheet').hidden) { closeSheet(); return true; }
  if (!$('home').hidden) return false;
  $('backBtn').click(); return true;
};

/* ---------- start ---------- */
(async () => {
  S.pages = await loadPages(); renderGrid();
  setTimeout(() => loadCv(), 400);
  aiAvailable().then(ok => { const b = $('dseg').querySelector('[data-v=ai]'); if (!ok) b.title = 'AI model not installed'; });
})();
window.__ps = S;
