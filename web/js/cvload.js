// Loads the bundled OpenCV.js once, in the background. Resolves to true/false; get the object with cvReady().
// Note: the Emscripten module is itself "thenable", so it must never be returned from a promise directly
// (that would loop forever); we pass it around wrapped in an object.
let p = null, ready = null;
export function loadCv() {
  if (p) return p;
  p = new Promise(res => {
    const done = c => { if (c && c.Mat) { ready = c; res({ cv: c }); } else res({ cv: null }); };
    const s = document.createElement('script');
    s.src = 'vendor/opencv.js';
    s.async = true;
    s.onerror = () => res({ cv: null });
    s.onload = () => {
      try {
        const c = window.cv;
        if (!c) return res({ cv: null });
        if (c.Mat) return done(c);
        const t = setTimeout(() => res({ cv: null }), 60000);
        if (typeof c.then === 'function') c.then(m => { clearTimeout(t); done(m); });
        else c.onRuntimeInitialized = () => { clearTimeout(t); done(c); };
      } catch (e) { res({ cv: null }); }
    };
    document.head.appendChild(s);
  });
  return p.then(r => !!r.cv);
}
export const cvReady = () => ready;
