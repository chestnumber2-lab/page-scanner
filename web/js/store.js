// Pages are kept in IndexedDB so they survive reloads (and the camera app killing the page on Android).
let db = null;
function open() {
  return new Promise(res => {
    try {
      const r = indexedDB.open('pagescan', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('pages', { keyPath: 'id' });
      r.onsuccess = () => res(r.result); r.onerror = () => res(null);
    } catch (e) { res(null); }
  });
}
export async function loadPages() {
  db = db || await open(); if (!db) return [];
  return new Promise(res => {
    try {
      const r = db.transaction('pages').objectStore('pages').getAll();
      r.onsuccess = () => res((r.result || []).sort((a, b) => a.ord - b.ord)); r.onerror = () => res([]);
    } catch (e) { res([]); }
  });
}
export function savePages(pages) {
  if (!db) return Promise.resolve();
  return new Promise(res => {
    try {
      const t = db.transaction('pages', 'readwrite'), st = t.objectStore('pages');
      st.clear(); pages.forEach((p, i) => st.put({ ...p, ord: i }));
      t.oncomplete = res; t.onerror = res;
    } catch (e) { res(); }
  });
}
export const settings = {
  get(k, d) { try { const v = localStorage.getItem('ps.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('ps.' + k, JSON.stringify(v)); } catch (e) {} },
};
