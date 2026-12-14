/* FileFlux portrait engine – background removal & passport / visa photos.
   Background removal: ISNet (Apache-2.0) + edge refinement in a worker. Passport photos: MediaPipe person
   segmentation + face-api landmarks. Everything runs in the browser.
   Designed & developed by Praveen Kumar. */
import { baseName, UserError } from './util.js';
import { decodeImage, encodeCanvas, makeCanvas } from './image.js';
import { fetchParts } from './parts.js';

const V = (import.meta.env.BASE_URL || '/') + 'vendor/mediapipe/';
const scripts = new Map();
function loadScript(src) {
  if (!scripts.has(src)) scripts.set(src, new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.async = true; s.onload = res; s.onerror = () => rej(new Error('could not load ' + src)); document.head.appendChild(s); }));
  return scripts.get(src);
}

let segP = null;
async function segmenter() {
  if (!segP) segP = (async () => {
    await loadScript(V + 'selfie/selfie_segmentation.js');
    const ss = new window.SelfieSegmentation({ locateFile: (f) => V + 'selfie/' + f });
    ss.setOptions({ modelSelection: 0, selfieMode: false });
    await ss.initialize();
    return ss;
  })().catch((e) => { segP = null; throw new UserError('The background-removal engine could not start in this browser (WebGL needed). ' + (e?.message || '')); });
  return segP;
}
let faceP = null;
async function faceApi() {
  if (!faceP) faceP = (async () => {
    const faceapi = await import('@vladmandic/face-api');
    try { await faceapi.tf.setBackend('webgl'); } catch { await faceapi.tf.setBackend('cpu'); }
    await faceapi.tf.ready();
    const base = (import.meta.env.BASE_URL || '/') + 'vendor/faceapi';
    await faceapi.nets.ssdMobilenetv1.loadFromUri(base);
    await faceapi.nets.faceLandmark68Net.loadFromUri(base);
    return faceapi;
  })().catch((e) => { faceP = null; throw new UserError('The face-detection engine could not start in this browser. ' + (e?.message || '')); });
  return faceP;
}
/** Largest face with 68 landmarks: chin, eye centres, tilt */
async function findFace(canvas) {
  const faceapi = await faceApi();
  const d = await faceapi.detectSingleFace(canvas, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.4 })).withFaceLandmarks();
  if (!d) return null;
  const p = d.landmarks.positions; const avg = (a, b) => { let x = 0, y = 0; for (let i = a; i <= b; i++) { x += p[i].x; y += p[i].y; } const n = b - a + 1; return { x: x / n, y: y / n }; };
  const le = avg(36, 41), re = avg(42, 47);
  return { chin: { x: p[8].x, y: p[8].y }, le, re, angle: Math.atan2(re.y - le.y, re.x - le.x), box: d.detection.box, score: d.detection.score };
}
function rotateCanvas(src, angle, cx, cy) {
  const c = makeCanvas(src.width, src.height); const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.translate(cx, cy); ctx.rotate(angle); ctx.translate(-cx, -cy); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(src, 0, 0);
  return c;
}
// MediaPipe solutions are single-job: serialise calls
let queue = Promise.resolve();
const run = (solution, image) => {
  const p = queue.then(() => new Promise((res, rej) => { solution.onResults(res); solution.send({ image }).catch(rej); }));
  queue = p.catch(() => {});
  return p;
};

/** Returns a full-resolution alpha mask canvas (white = person) */
async function personMask(canvas) {
  const ss = await segmenter();
  // the model works at 256 px – feed a reasonably sized copy for speed, scale the mask back up
  const r = await run(ss, canvas);
  const m = makeCanvas(canvas.width, canvas.height); const ctx = m.getContext('2d');
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(r.segmentationMask, 0, 0, m.width, m.height);
  // sharpen the soft model output into a clean edge with a short feather
  const id = ctx.getImageData(0, 0, m.width, m.height); const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = d[i + 3] > 0 && d[i] === 0 ? d[i + 3] : d[i]; // mask may be in red or alpha
    const t = Math.min(1, Math.max(0, (v / 255 - 0.45) / 0.25)); d[i + 3] = Math.round(t * t * (3 - 2 * t) * 255); d[i] = d[i + 1] = d[i + 2] = 255;
  }
  // remove stray blobs (bits of background the model was unsure about): keep large connected regions only
  const gw = Math.min(256, m.width), gh = Math.max(1, Math.round(m.height * gw / m.width)); const sx = m.width / gw, sy = m.height / gh;
  const lab = new Int32Array(gw * gh).fill(-1); const sizes = [];
  const on = (x, y) => d[(Math.min(m.height - 1, Math.floor((y + 0.5) * sy)) * m.width + Math.min(m.width - 1, Math.floor((x + 0.5) * sx))) * 4 + 3] > 127;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    if (lab[y * gw + x] !== -1 || !on(x, y)) continue;
    const id2 = sizes.length; let n = 0; const st = [y * gw + x]; lab[y * gw + x] = id2;
    while (st.length) { const k = st.pop(); n++; const kx = k % gw, ky = (k - kx) / gw;
      for (const [nx, ny] of [[kx + 1, ky], [kx - 1, ky], [kx, ky + 1], [kx, ky - 1]]) if (nx >= 0 && ny >= 0 && nx < gw && ny < gh && lab[ny * gw + nx] === -1 && on(nx, ny)) { lab[ny * gw + nx] = id2; st.push(ny * gw + nx); } }
    sizes.push(n);
  }
  const big = Math.max(0, ...sizes); let fg = 0;
  for (let y = 0; y < m.height; y++) for (let x = 0; x < m.width; x++) {
    const i = (y * m.width + x) * 4; if (!d[i + 3]) continue;
    const l = lab[Math.min(gh - 1, Math.floor(y / sy)) * gw + Math.min(gw - 1, Math.floor(x / sx))];
    if (l >= 0 && sizes[l] < big * 0.15) d[i + 3] = 0; else if (l < 0 && d[i + 3] < 128) { /* soft edge pixel – keep */ }
    if (d[i + 3] > 127) fg++;
  }
  ctx.putImageData(id, 0, 0);
  return { mask: m, coverage: fg / (m.width * m.height) };
}

function composite(src, mask, bg) {
  const out = makeCanvas(src.width, src.height); const ctx = out.getContext('2d');
  const person = makeCanvas(src.width, src.height); const pc = person.getContext('2d');
  pc.drawImage(src, 0, 0); pc.globalCompositeOperation = 'destination-in'; pc.drawImage(mask, 0, 0);
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, out.width, out.height); }
  ctx.drawImage(person, 0, 0);
  return out;
}

/* ---------------- background removal (any object, pro-quality edges) ---------------- */
/* Engine manager: tries GPU → multi-threaded CPU → single-threaded CPU, each in a FRESH worker, and keeps
   the first one that starts. A failed attempt is thrown away completely, so it can never break the next one. */
let modelP = null;            // the AI model, downloaded once per page
let engineP = null;           // { worker, ep, mode }
const badModes = new Set();   // modes that failed in this browser (skipped next time)
const failures = [];          // why they failed (shown if nothing works)
let bgSeq = 0;
const baseUrl = () => new URL(import.meta.env.BASE_URL || '/', location.href).href;

function getModel(progress) {
  if (!modelP) {
    const custom = window.FILEFLUX_CONFIG?.bgModelUrl;
    const prog = (p) => progress?.(0.05 + 0.35 * p, `Loading the AI model (first time only) ${Math.round(p * 100)}%`);
    modelP = (custom
      ? fetch(new URL(custom, location.href).href).then((r) => { if (!r.ok) throw new Error('model download failed (HTTP ' + r.status + ')'); return r.arrayBuffer(); }).then((b) => new Uint8Array(b))
      : fetchParts(baseUrl() + 'vendor/bg/isnet-general-use-w8.onnx', prog));
    modelP.catch(() => { modelP = null; });
  }
  return modelP;
}
function newWorker() { return new Worker(new URL('../workers/bgremove.worker.js', import.meta.url), { type: 'module' }); }
function startIn(worker, model, mode) {
  return new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error('timed out')), 120000);
    worker.onmessage = (e) => { const d = e.data; if (d.type === 'ready') { clearTimeout(timer); res(d.ep); } else if (d.type === 'initError') { clearTimeout(timer); rej(new Error(d.error)); } };
    worker.onerror = (e) => { clearTimeout(timer); e.preventDefault?.(); rej(new Error(e.message || 'worker crashed')); };
    worker.postMessage({ type: 'init', base: baseUrl(), model: model.slice(), mode });
  });
}
function engine(progress) {
  if (!engineP) engineP = (async () => {
    const model = await getModel(progress);
    progress?.(0.42, 'Starting the AI engine');
    const wanted = window.FILEFLUX_CONFIG?.bgModes || ['gpu', 'cpu', 'cpu1'];
    const modes = wanted.filter((m) => !badModes.has(m) && (m !== 'gpu' || 'gpu' in navigator));
    for (const mode of modes) {
      const worker = newWorker();
      try { const ep = await startIn(worker, model, mode); return { worker, ep, mode }; }
      catch (e) { failures.push(`${mode}: ${e.message}`); badModes.add(mode); worker.terminate(); }
    }
    throw new UserError('The AI engine could not start in this browser. Please update your browser (Chrome, Edge, Firefox or Safari) and try again. Details: ' + failures.slice(-4).join(' | '));
  })();
  engineP.catch(() => { engineP = null; });
  return engineP;
}
function runIn(eng, msg, transfer, progress) {
  return new Promise((res, rej) => {
    const w = eng.worker;
    w.onmessage = (e) => {
      const d = e.data;
      if (d.type === 'progress') { if (d.stage === 'ai') progress?.(0.48, 'Finding the subject'); else if (d.stage === 'refine') progress?.(0.7 + 0.15 * d.p, 'Refining edges'); return; }
      if (d.id !== msg.id) return;
      d.ok ? res(d) : rej(new Error(d.error));
    };
    w.onerror = (e) => { e.preventDefault?.(); rej(new Error(e.message || 'worker crashed')); };
    w.postMessage(msg, transfer);
  });
}
const BG_WORK_MAX = 2048; // refinement resolution; the result is always full size
export async function cutOut(src, progress) {
  const W = src.width, H = src.height;
  const pix = (c) => c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  const scaled = (w, h) => { const c = makeCanvas(w, h); const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, w, h); return c; };
  const k = Math.min(1, BG_WORK_MAX / Math.max(W, H)); const ww = Math.max(1, Math.round(W * k)), wh = Math.max(1, Math.round(H * k));
  const input = pix(scaled(1024, 1024));
  const work = k === 1 ? null : pix(scaled(ww, wh));
  const full = pix(src);
  let r = null;
  for (let attempt = 0; attempt < 3 && !r; attempt++) {
    const eng = await engine(progress);
    const msg = { id: ++bgSeq, input: input.slice(), work: work || full, ww, wh, full, fw: W, fh: H };
    try { r = await runIn(eng, msg, [msg.input.buffer], progress); }
    catch (e) {
      // the engine started but failed while working (e.g. a GPU driver problem): drop it and use the next one
      console.warn('AI engine', eng.mode, 'failed, trying the next one:', e.message);
      eng.worker.terminate(); badModes.add(eng.mode); failures.push(`${eng.mode}: ${e.message}`); engineP = null;
      if (attempt === 2) throw e;
    }
  }
  console.info('FileFlux AI engine:', r.ep);
  if (r.empty) return null;
  const out = makeCanvas(W, H);
  out.getContext('2d').putImageData(new ImageData(r.rgba, W, H), 0, 0);
  return { canvas: out, coverage: r.coverage, ep: r.ep };
}

export async function removeBackground(file, opts, progress) {
  const [src] = await decodeImage(file);
  progress?.(0.04, 'Loading the AI model');
  const cut = await cutOut(src, progress);
  if (!cut || cut.coverage < 0.001) throw new UserError('No clear subject was found in this photo. Try a photo where the person or object stands out from the background.');
  progress?.(0.9, 'Saving');
  const bg = opts.background === 'transparent' ? null : opts.background === 'custom' ? opts.color || '#ffffff' : opts.background || null;
  let out = cut.canvas;
  if (bg) { out = makeCanvas(src.width, src.height); const ctx = out.getContext('2d'); ctx.fillStyle = bg; ctx.fillRect(0, 0, out.width, out.height); ctx.drawImage(cut.canvas, 0, 0); }
  const fmt = bg ? (opts.format === 'png' ? 'png' : 'jpg') : 'png';
  const blob = await encodeCanvas(out, fmt, 0.95);
  progress?.(1);
  return { blob, name: `${baseName(file.name)}-${bg ? 'new-background' : 'no-background'}.${fmt}`, note: `${src.width} × ${src.height}px${bg ? '' : ' · transparent PNG'} · AI cut-out` };
}

/* ---------------- passport / visa photo ---------------- */
export const PHOTO_SIZES = {
  '35x45': { w: 35, h: 45, head: 0.75, top: 0.09, label: '35 × 45 mm (India passport, UK, EU, Schengen)' },
  '2x2': { w: 50.8, h: 50.8, head: 0.6, top: 0.12, label: '2 × 2 inch (US passport & visa, Indian visa / OCI)' },
  '25x35': { w: 25, h: 35, head: 0.72, top: 0.1, label: '25 × 35 mm (stamp size, PAN / forms)' },
  '33x48': { w: 33, h: 48, head: 0.72, top: 0.1, label: '33 × 48 mm (China visa)' },
};
const mmPx = (mm, dpi = 300) => Math.round((mm / 25.4) * dpi);

export async function passportPhoto(file, opts, progress) {
  let [src] = await decodeImage(file);
  const spec = PHOTO_SIZES[opts.size] || PHOTO_SIZES['35x45'];
  const W = mmPx(spec.w), H = mmPx(spec.h);
  progress?.(0.1, 'Finding the face (first time loads the AI model)');
  let face = await findFace(src);
  if (!face) throw new UserError('No face was found. Use a clear, front-facing photo of one person with the whole head visible.');
  // level a tilted head: rotate so both eyes are on one horizontal line
  if (Math.abs(face.angle) > 0.015 && Math.abs(face.angle) < 0.5) {
    const cx = (face.le.x + face.re.x) / 2, cy = (face.le.y + face.re.y) / 2;
    src = rotateCanvas(src, -face.angle, cx, cy);
    face = (await findFace(src)) || face;
  }
  progress?.(0.45, 'Removing the background');
  const { mask, coverage } = await personMask(src);
  if (coverage < 0.01) throw new UserError('Could not separate the person from the background. Use a photo with a plain, contrasting background.');
  const md = mask.getContext('2d').getImageData(0, 0, mask.width, mask.height).data;
  const faceW = Math.abs(face.re.x - face.le.x) * 2.2; const fcx = (face.le.x + face.re.x) / 2;
  const colFrom = Math.max(0, Math.round(fcx - faceW * 0.3)), colTo = Math.min(src.width, Math.round(fcx + faceW * 0.3));
  let crown = -1;
  for (let y = 0; y < src.height && crown < 0; y++) { let n = 0; for (let x = colFrom; x < colTo; x++) if (md[(y * src.width + x) * 4 + 3] > 140) n++; if (n > (colTo - colFrom) * 0.2) crown = y; }
  const eyeY = (face.le.y + face.re.y) / 2;
  if (crown < 0 || crown > eyeY) crown = eyeY - (face.chin.y - eyeY) * 1.15; // hair not found – typical proportions
  const chinY = face.chin.y;
  const headH = chinY - crown;
  if (headH < 20) throw new UserError('The face is too small in this photo. Use a closer, higher-resolution photo.');
  if (crown <= 1) progress?.(0.5, 'Note: the top of the head touches the photo edge');
  const scale = (spec.head * H) / headH;
  const cropW = W / scale, cropH = H / scale;
  const sx = fcx - cropW / 2, sy = crown - (spec.top * H) / scale;
  const face_ = { crown, chinY };
  void face_;
  const bg = opts.background === 'blue' ? '#c9e1f5' : opts.background === 'grey' ? '#e6e6e6' : '#ffffff';
  progress?.(0.7, 'Framing the photo');
  const cut = composite(src, mask, null);
  const photo = makeCanvas(W, H); const pc = photo.getContext('2d');
  pc.fillStyle = bg; pc.fillRect(0, 0, W, H); pc.imageSmoothingQuality = 'high';
  pc.drawImage(cut, sx, sy, cropW, cropH, 0, 0, W, H);
  const lowRes = cropW < W * 0.5;
  const cutOff = sy + cropH > src.height + 2 || crown <= 1;
  let result = photo; let note = `${spec.w} × ${spec.h} mm · ${W} × ${H}px at 300 DPI`;
  if (opts.output === 'sheet') {
    // 4 × 6 inch print sheet with cut marks – print at any photo shop
    // pick the layout (gap & orientation) that fits the most copies
    let best = null;
    for (const [SW, SH] of [[1800, 1200], [1200, 1800]]) for (const gap of [24, 12, 0]) {
      const cols = Math.floor((SW + gap) / (W + gap)), rows = Math.floor((SH + gap) / (H + gap));
      if (!best || cols * rows > best.cols * best.rows) best = { SW, SH, gap, cols, rows };
    }
    const { SW, SH, gap, cols, rows } = best;
    const sheet = makeCanvas(SW, SH); const sc = sheet.getContext('2d');
    sc.fillStyle = '#fff'; sc.fillRect(0, 0, SW, SH);
    const ox = (SW - cols * W - (cols - 1) * gap) / 2, oy = (SH - rows * H - (rows - 1) * gap) / 2;
    sc.strokeStyle = '#bbb'; sc.lineWidth = 1;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const x = ox + c * (W + gap), y = oy + r * (H + gap); sc.drawImage(photo, x, y); sc.strokeRect(x - 0.5, y - 0.5, W + 1, H + 1); }
    result = sheet; note = `${cols * rows} photos of ${spec.w} × ${spec.h} mm on a ${SW > SH ? '6 × 4' : '4 × 6'} inch sheet (300 DPI)`;
  }
  const blob = await encodeCanvas(result, 'jpg', 0.95);
  progress?.(1);
  return { blob, name: `${baseName(file.name)}-${opts.output === 'sheet' ? 'print-sheet' : 'passport'}-${opts.size || '35x45'}.jpg`, note: note + (lowRes ? ' · ⚠ low-resolution original – use a sharper photo for printing' : '') + (cutOff ? ' · ⚠ the original photo is cropped too tightly – include shoulders and space above the head' : '') };
}
