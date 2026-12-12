// Live camera: shows the detected page outline on the preview and, when auto-capture is on,
// takes the photo once the outline has stayed steady for about a second.
import { detectQuick } from './detect.js';

export const cameraSupported = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.isSecureContext);

export function createCamera(el, { onCapture, onClose, getAuto, setAuto, toast }) {
  const video = el.querySelector('video'), ov = el.querySelector('canvas.ov'), ox = ov.getContext('2d');
  const shutter = el.querySelector('.shutter'), autoBtn = el.querySelector('.auto'), torchBtn = el.querySelector('.torch'), closeBtn = el.querySelector('.close'), status = el.querySelector('.status');
  const frame = document.createElement('canvas'), fx = frame.getContext('2d', { willReadFrequently: true });
  let stream = null, timer = 0, last = null, stable = 0, busy = false, running = false, torch = false, quad = null;
  // after a capture, auto-capture waits until the page changes (or leaves the view) so the same page isn't taken twice
  let prevShot = null, armed = true, misses = 0;
  const NEED = 7;

  function rect() {
    const vw = video.videoWidth, vh = video.videoHeight, r = ov.getBoundingClientRect();
    const k = Math.min(r.width / vw, r.height / vh); // object-fit: contain
    return { k, ox: (r.width - vw * k) / 2, oy: (r.height - vh * k) / 2, r };
  }
  function draw() {
    const dpr = devicePixelRatio || 1, r = ov.getBoundingClientRect();
    if (ov.width !== Math.round(r.width * dpr)) { ov.width = Math.round(r.width * dpr); ov.height = Math.round(r.height * dpr); }
    ox.setTransform(dpr, 0, 0, dpr, 0, 0); ox.clearRect(0, 0, r.width, r.height);
    if (!quad || !video.videoWidth) return;
    const R = rect(), p = quad.map(q => [q[0] * R.k + R.ox, q[1] * R.k + R.oy]);
    ox.beginPath(); p.forEach((q, i) => i ? ox.lineTo(q[0], q[1]) : ox.moveTo(q[0], q[1])); ox.closePath();
    const prog = Math.min(1, stable / NEED);
    ox.fillStyle = `rgba(141,150,255,${0.12 + 0.25 * prog})`; ox.fill();
    ox.lineWidth = 3; ox.strokeStyle = prog >= 1 ? '#7dffb0' : '#8d96ff'; ox.stroke();
  }
  async function tick() {
    if (!running) return;
    if (video.readyState >= 2 && !busy) {
      const vw = video.videoWidth, vh = video.videoHeight, k = Math.min(1, 360 / Math.max(vw, vh));
      frame.width = Math.round(vw * k); frame.height = Math.round(vh * k);
      fx.drawImage(video, 0, 0, frame.width, frame.height);
      const r = detectQuick(frame);
      if (r) {
        misses = 0;
        const q = r.quad.map(p => [p[0] / k, p[1] / k]);
        const diag = Math.hypot(vw, vh);
        const moved = last ? Math.max(...q.map((p, i) => Math.hypot(p[0] - last[i][0], p[1] - last[i][1]))) / diag : 1;
        stable = moved < 0.022 ? stable + 1 : 0;
        if (!armed && prevShot) { const d = Math.max(...q.map((p, i) => Math.hypot(p[0] - prevShot[i][0], p[1] - prevShot[i][1]))) / diag; if (d > 0.08) armed = true; }
        quad = last ? q.map((p, i) => [(p[0] + last[i][0]) / 2, (p[1] + last[i][1]) / 2]) : q; last = q;
        status.textContent = !getAuto() ? 'Page found — tap the shutter' : !armed ? 'Turn to the next page' : stable >= NEED ? 'Hold still…' : 'Page found — hold steady';
      } else { quad = null; last = null; stable = 0; if (++misses >= 4) armed = true; status.textContent = 'Point the camera at a page'; }
      draw();
      if (getAuto() && armed && stable >= NEED) { capture(); return; }
    }
    timer = setTimeout(tick, 110);
  }
  async function capture() {
    if (busy) return; busy = true; clearTimeout(timer);
    el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 250);
    let blob = null;
    try {
      const track = stream && stream.getVideoTracks()[0];
      if (window.ImageCapture && track) { const ic = new ImageCapture(track); blob = await Promise.race([ic.takePhoto(), new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 4000))]); }
    } catch (e) { blob = null; }
    if (!blob) {
      const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
      c.getContext('2d').drawImage(video, 0, 0);
      blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.95));
    }
    prevShot = quad || last; armed = !prevShot;
    stable = 0; last = null; quad = null; busy = false;
    stop();
    onCapture(blob);
  }
  async function start(fresh = true) {
    if (fresh) { prevShot = null; armed = true; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
    } catch (e) {
      toast('Camera not available here. Use “Take photo” instead.'); onClose(); return false;
    }
    video.srcObject = stream; video.muted = true; video.setAttribute('playsinline', '');
    try { await video.play(); } catch (e) {}
    const track = stream.getVideoTracks()[0], caps = track.getCapabilities ? track.getCapabilities() : {};
    torchBtn.hidden = !caps.torch;
    try { if (caps.focusMode && caps.focusMode.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (e) {}
    running = true; stable = 0; last = null; quad = null; syncAuto(); tick();
    return true;
  }
  function stop() {
    running = false; clearTimeout(timer);
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    video.srcObject = null; torch = false; torchBtn.setAttribute('aria-pressed', 'false');
  }
  function syncAuto() { autoBtn.setAttribute('aria-pressed', String(getAuto())); autoBtn.textContent = getAuto() ? 'Auto: on' : 'Auto: off'; }
  shutter.addEventListener('click', () => capture());
  autoBtn.addEventListener('click', () => { setAuto(!getAuto()); stable = 0; syncAuto(); });
  torchBtn.addEventListener('click', async () => {
    try { torch = !torch; await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch }] }); torchBtn.setAttribute('aria-pressed', String(torch)); } catch (e) { toast('Flash not available'); }
  });
  closeBtn.addEventListener('click', () => { stop(); onClose(); });
  return { start, stop };
}
