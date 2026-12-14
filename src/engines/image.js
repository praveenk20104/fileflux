/* FileFlux image engine – decode anything, encode at the best quality, resize with Lanczos.
   Designed & developed by Praveen Kumar. */
import { extOf, baseName, UserError } from './util.js';

/* ---------- canvas helpers ---------- */
export function makeCanvas(w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}
// Largest canvas area this browser can handle (iOS Safari ~16.7M px)
let maxArea = null;
function canvasLimit() {
  if (maxArea) return maxArea;
  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  maxArea = isIOS ? 16_777_216 : 268_435_456;
  return maxArea;
}
export function fitToLimit(w, h) {
  const lim = canvasLimit(); const side = 32767;
  let s = 1;
  if (w * h > lim) s = Math.sqrt(lim / (w * h));
  if (w * s > side) s = Math.min(s, side / w);
  if (h * s > side) s = Math.min(s, side / h);
  return { w: Math.max(1, Math.floor(w * s)), h: Math.max(1, Math.floor(h * s)), scaled: s < 1 };
}
function canvasFromSource(src, w, h) {
  const fit = fitToLimit(w, h);
  const c = makeCanvas(fit.w, fit.h);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, fit.w, fit.h);
  c._scaledDown = fit.scaled;
  return c;
}
export function hasAlpha(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { width: w, height: h } = canvas;
  // sample (fast) – check every Nth pixel
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 250000)));
  const rows = Math.ceil(h / step);
  for (let r = 0; r < rows; r++) {
    const y = r * step; const d = ctx.getImageData(0, y, w, 1).data;
    for (let i = 3; i < d.length; i += 4 * step) if (d[i] < 255) return true;
  }
  return false;
}

/* ---------- decoding ---------- */
const HEIC = /^(heic|heif|hif)$/;
async function loadUtif() { const m = await import('utif'); return m.default || m; }

let heifLib = null;
async function heicLibheif(file, allFrames) {
  if (!heifLib) heifLib = (async () => { const f = (await import('libheif-js/libheif-wasm/libheif-bundle.mjs')).default; return f(); })();
  const lib = await heifLib;
  const decoder = new lib.HeifDecoder();
  const images = decoder.decode(new Uint8Array(await file.arrayBuffer()));
  if (!images || !images.length) throw new UserError('No photo found inside this HEIC file – it may be damaged.');
  const out = [];
  for (const img of allFrames ? images : images.slice(0, 1)) {
    const w = img.get_width(), h = img.get_height();
    const full = makeCanvas(w, h); const ctx = full.getContext('2d');
    const id = ctx.createImageData(w, h);
    await new Promise((res, rej) => img.display(id, (r) => (r ? res() : rej(new Error('HEIC decode failed')))));
    ctx.putImageData(id, 0, 0);
    out.push(fitToLimit(w, h).scaled ? canvasFromSource(full, w, h) : full);
    try { img.free?.(); } catch { /* ignore */ }
  }
  return out;
}

/** Decodes a file into one or more canvases (multi-page TIFF => several). */
export async function decodeImage(file, { allFrames = false } = {}) {
  const ext = extOf(file.name);
  const type = (file.type || '').toLowerCase();
  if (HEIC.test(ext) || type.includes('heic') || type.includes('heif')) {
    // Safari 17+ decodes HEIC natively – try that first (keeps full quality, fastest)
    try { const bmp = await createImageBitmap(file); const c = canvasFromSource(bmp, bmp.width, bmp.height); bmp.close?.(); return [c]; } catch { /* fall through */ }
    // libheif (WebAssembly, current release) – handles 8/10-bit, HDR and grid images from new iPhones
    try { return await heicLibheif(file, allFrames); }
    catch (e) { if (e instanceof UserError) throw e; throw new UserError('Could not read this HEIC photo – it may be damaged or use an unusual HEIC variant. (' + (e?.message || e) + ')'); }
  }
  if (ext === 'tif' || ext === 'tiff' || type === 'image/tiff') {
    const UTIF = await loadUtif();
    const buf = await file.arrayBuffer();
    let ifds;
    try { ifds = UTIF.decode(buf); } catch (e) { throw new UserError('This TIFF file could not be read: ' + e.message); }
    const pages = ifds.filter((i) => i.t256 && i.t257 && !(i.t254 && i.t254[0] & 1)); // skip thumbnails
    const list = allFrames ? pages : pages.slice(0, 1);
    if (!list.length) throw new UserError('No image found inside this TIFF file.');
    const res = [];
    for (const ifd of list) {
      UTIF.decodeImage(buf, ifd, ifds);
      const rgba = UTIF.toRGBA8(ifd);
      const w = ifd.width, h = ifd.height;
      const src = makeCanvas(w, h);
      src.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, w * h * 4), w, h), 0, 0);
      res.push(fitToLimit(w, h).scaled ? canvasFromSource(src, w, h) : src);
    }
    return res;
  }
  if (ext === 'svg' || type === 'image/svg+xml') {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.decoding = 'async'; img.src = url; await img.decode();
      let w = img.naturalWidth || 1024, h = img.naturalHeight || 1024;
      const s = Math.max(1, 2048 / Math.max(w, h)); // render small SVGs crisp
      return [canvasFromSource(img, Math.round(w * s), Math.round(h * s))];
    } finally { URL.revokeObjectURL(url); }
  }
  // JPG / PNG / WebP / GIF / BMP / AVIF / ICO – EXIF orientation is applied automatically
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    // fallback through <img> (older Safari)
    const url = URL.createObjectURL(file);
    try { const img = new Image(); img.src = url; await img.decode(); return [canvasFromSource(img, img.naturalWidth, img.naturalHeight)]; }
    catch { throw new UserError(`"${file.name}" is not an image this browser can open, or the file is damaged.`); }
    finally { URL.revokeObjectURL(url); }
  }
  const c = canvasFromSource(bmp, bmp.width, bmp.height); bmp.close?.();
  return [c];
}

/* ---------- encoding ---------- */
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const toBlob = (c, type, q) => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Encoding failed (image too large for this browser).'))), type, q));

function flatten(canvas, bg = '#ffffff') {
  const c = makeCanvas(canvas.width, canvas.height); const ctx = c.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(canvas, 0, 0); return c;
}

let webpEnc = null;
async function webpFallback(canvas, quality, lossless) {
  if (!webpEnc) webpEnc = (await import('@jsquash/webp/encode.js')).default;
  const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  const buf = await webpEnc(data, lossless ? { lossless: 1, quality: 100 } : { quality: Math.round(quality * 100) });
  return new Blob([buf], { type: 'image/webp' });
}

let upng = null;
async function pngQuantized(canvas, colors) {
  if (!upng) { const m = await import('upng-js'); upng = m.default || m; }
  const { width: w, height: h } = canvas;
  const d = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const buf = upng.encode([d.buffer.slice(0)], w, h, colors);
  return new Blob([buf], { type: 'image/png' });
}

/**
 * Encodes canvas. fmt: jpg|png|webp ; quality 0..1 ; opts: {background, lossless, pngColors}
 */
export async function encodeCanvas(canvas, fmt, quality = 0.92, opts = {}) {
  fmt = fmt === 'jpeg' ? 'jpg' : fmt;
  if (fmt === 'jpg') return toBlob(flatten(canvas, opts.background || '#ffffff'), 'image/jpeg', quality);
  if (fmt === 'png') {
    if (opts.pngColors) return pngQuantized(canvas, opts.pngColors);
    return toBlob(canvas, 'image/png');
  }
  if (fmt === 'webp') {
    if (!opts.lossless) {
      const b = await toBlob(canvas, 'image/webp', quality).catch(() => null);
      if (b && b.type === 'image/webp') return b;
    }
    return webpFallback(canvas, quality, opts.lossless);
  }
  throw new Error('Unsupported output format: ' + fmt);
}

/* ---------- high quality resize (Lanczos via pica) ---------- */
let picaInst = null;
async function pica() {
  if (!picaInst) { const P = (await import('pica')).default; picaInst = P({ features: ['js', 'wasm', 'ww'] }); }
  return picaInst;
}
export async function resizeCanvas(src, w, h) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  if (w === src.width && h === src.height) return src;
  const fit = fitToLimit(w, h);
  const dst = makeCanvas(fit.w, fit.h);
  try {
    const p = await pica();
    await p.resize(src, dst, { filter: 'lanczos3', unsharpAmount: w < src.width ? 60 : 0, unsharpRadius: 0.6, unsharpThreshold: 2 });
  } catch {
    const ctx = dst.getContext('2d'); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(src, 0, 0, fit.w, fit.h);
  }
  return dst;
}

/* ---------- vector tracing (raster -> SVG) ---------- */
export async function traceToSvg(canvas, detail = 'logo') {
  // limit size for speed; tracing is resolution-independent anyway
  const maxSide = detail === 'detailed' ? 1600 : 1000;
  let c = canvas;
  if (Math.max(c.width, c.height) > maxSide) { const s = maxSide / Math.max(c.width, c.height); c = await resizeCanvas(canvas, c.width * s, c.height * s); }
  const data = c.getContext('2d').getImageData(0, 0, c.width, c.height);
  const presets = {
    logo: { numberofcolors: 8, colorquantcycles: 3, ltres: 1, qtres: 1, pathomit: 8, blurradius: 0, strokewidth: 0, roundcoords: 2, linefilter: true },
    detailed: { numberofcolors: 32, colorquantcycles: 3, ltres: 0.5, qtres: 0.5, pathomit: 4, strokewidth: 0, roundcoords: 2 },
    bw: { numberofcolors: 2, colorsampling: 0, ltres: 1, qtres: 1, pathomit: 8, strokewidth: 0, roundcoords: 2, pal: [{ r: 0, g: 0, b: 0, a: 255 }, { r: 255, g: 255, b: 255, a: 255 }] },
  };
  const w = new Worker(new URL('../workers/trace.worker.js', import.meta.url), { type: 'module' });
  try {
    const svg = await new Promise((res, rej) => {
      w.onmessage = (e) => (e.data.error ? rej(new Error(e.data.error)) : res(e.data.svg));
      w.onerror = (e) => rej(new Error(e.message || 'Tracing failed'));
      w.postMessage({ data, options: presets[detail] || presets.logo }, [data.data.buffer]);
    });
    // make it responsive: add viewBox
    const out = svg.replace(/<svg ([^>]*)width="(\d+(?:\.\d+)?)" height="(\d+(?:\.\d+)?)"/, (m, pre, W, H) => `<svg ${pre}width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"`);
    return new Blob([out], { type: 'image/svg+xml' });
  } finally { w.terminate(); }
}

/* ---------- high level tools ---------- */
export async function convertImage(file, to, opts = {}, progress) {
  const frames = await decodeImage(file, { allFrames: opts.allPages !== false });
  progress?.(0.5);
  const q = (opts.quality ?? 92) / 100;
  const out = [];
  for (let i = 0; i < frames.length; i++) {
    const c = frames[i];
    let blob;
    if (to === 'svg') blob = await traceToSvg(c, opts.detail || 'logo');
    else blob = await encodeCanvas(c, to, q, { background: opts.background, lossless: opts.lossless });
    const suffix = frames.length > 1 ? `-page-${i + 1}` : '';
    out.push({ blob, name: `${baseName(file.name)}${suffix}.${to}`, note: `${c.width} × ${c.height}px${c._scaledDown ? ' (reduced to fit browser limit)' : ''}` });
    progress?.(0.5 + 0.5 * ((i + 1) / frames.length));
  }
  return out.length === 1 ? out[0] : out;
}

function outFormatFor(file, wanted) {
  if (wanted && wanted !== 'same') return wanted;
  const e = extOf(file.name);
  if (e === 'jpg' || e === 'jpeg' || e === 'jfif') return 'jpg';
  if (e === 'png') return 'png';
  if (e === 'webp') return 'webp';
  return 'jpg'; // heic/tiff/bmp/gif/avif => jpg is the universal choice
}

/** Compress image: quality mode or target-size mode (binary search) */
export async function compressImage(file, opts, progress) {
  const [src] = await decodeImage(file);
  progress?.(0.2);
  let c = src;
  const maxW = +opts.maxWidth || 0;
  if (maxW && c.width > maxW) c = await resizeCanvas(c, maxW, Math.round(c.height * (maxW / c.width)));
  const fmt = outFormatFor(file, opts.format);
  const alpha = fmt === 'jpg' ? false : fmt === 'png' ? true : hasAlpha(c);
  let blob;
  if (opts.mode === 'target') {
    const target = Math.max(5, +opts.targetKB || 200) * 1024;
    if (fmt === 'png') {
      // reduce palette until it fits
      for (const colors of [0, 256, 128, 64, 32, 16]) {
        blob = colors === 0 ? await encodeCanvas(c, 'png', 1) : await encodeCanvas(c, 'png', 1, { pngColors: colors });
        if (blob.size <= target) break;
      }
      if (blob.size > target) {
        // still too big – scale down progressively
        let scale = Math.sqrt(target / blob.size) * 0.95;
        for (let k = 0; k < 6 && blob.size > target; k++) {
          const r = await resizeCanvas(c, c.width * scale, c.height * scale);
          blob = await encodeCanvas(r, 'png', 1, { pngColors: 256 }); scale *= 0.85;
        }
      }
    } else {
      let lo = 0.05, hi = 0.95, best = null;
      for (let i = 0; i < 9; i++) {
        const mid = (lo + hi) / 2;
        const b = await encodeCanvas(c, fmt, mid);
        if (b.size <= target) { best = b; lo = mid; } else hi = mid;
        progress?.(0.2 + 0.07 * (i + 1));
        if (best && hi - lo < 0.02) break;
      }
      if (!best) {
        // quality alone cannot reach the target -> downscale as well
        let scale = 0.9, r = c;
        for (let k = 0; k < 12 && !best; k++) {
          r = await resizeCanvas(c, c.width * scale, c.height * scale);
          const b = await encodeCanvas(r, fmt, 0.7);
          if (b.size <= target) best = b; scale *= 0.85;
        }
        if (best) c = r;
      }
      blob = best || (await encodeCanvas(c, fmt, 0.05));
    }
  } else {
    const q = (opts.quality ?? 80) / 100;
    if (fmt === 'png') {
      blob = opts.pngMode === 'lossless' ? await encodeCanvas(c, 'png', 1) : await encodeCanvas(c, 'png', 1, { pngColors: 256 });
    } else blob = await encodeCanvas(c, fmt, q);
  }
  void alpha;
  progress?.(1);
  const sameFormat = outFormatFor(file, 'same') === fmt && (opts.mode !== 'target');
  if (sameFormat && blob.size >= file.size && !maxW) {
    return { blob: file, name: file.name, note: 'Already optimised – the original is smaller, so we kept it unchanged.' };
  }
  return { blob, name: `${baseName(file.name)}-compressed.${fmt}`, note: `${c.width} × ${c.height}px` };
}

export const RESIZE_PRESETS = [
  { id: 'ig-post', label: 'Instagram post 1080×1080', w: 1080, h: 1080 },
  { id: 'ig-portrait', label: 'Instagram portrait 1080×1350', w: 1080, h: 1350 },
  { id: 'story', label: 'Story / Reel 1080×1920', w: 1080, h: 1920 },
  { id: 'yt-thumb', label: 'YouTube thumbnail 1280×720', w: 1280, h: 720 },
  { id: 'fb-cover', label: 'Facebook cover 820×312', w: 820, h: 312 },
  { id: 'li-banner', label: 'LinkedIn banner 1584×396', w: 1584, h: 396 },
  { id: 'passport', label: 'Passport photo 35×45 mm (413×531)', w: 413, h: 531 },
  { id: 'hd', label: 'Full HD 1920×1080', w: 1920, h: 1080 },
  { id: '4k', label: '4K 3840×2160', w: 3840, h: 2160 },
];

/** Resize image with Lanczos3; fit: contain | cover | stretch */
export async function resizeImage(file, opts, progress) {
  const [src] = await decodeImage(file);
  progress?.(0.3);
  let W = 0, H = 0;
  const sw = src.width, sh = src.height;
  if (opts.by === 'percent') {
    const p = Math.max(1, +opts.percent || 50) / 100; W = sw * p; H = sh * p;
  } else {
    let tw = +opts.width || 0, th = +opts.height || 0;
    if (opts.by === 'preset') { const pr = RESIZE_PRESETS.find((x) => x.id === opts.preset) || RESIZE_PRESETS[0]; tw = pr.w; th = pr.h; }
    if (!tw && !th) throw new UserError('Enter a width or a height.');
    if (opts.by !== 'preset' && opts.keepRatio !== false) {
      if (tw && !th) th = sh * (tw / sw); else if (th && !tw) tw = sw * (th / sh);
      else { const s = Math.min(tw / sw, th / sh); tw = sw * s; th = sh * s; }
      W = tw; H = th;
    } else {
      W = tw || sw * (th / sh); H = th || sh * (tw / sw);
    }
  }
  const fit = opts.by === 'preset' ? (opts.fit || 'cover') : opts.keepRatio === false ? 'stretch' : 'contain';
  let out;
  if (fit === 'cover' && opts.by === 'preset') {
    // scale to cover then centre-crop – the professional way to hit exact sizes
    const s = Math.max(W / sw, H / sh);
    const scaled = await resizeCanvas(src, sw * s, sh * s);
    out = makeCanvas(Math.round(W), Math.round(H));
    out.getContext('2d').drawImage(scaled, Math.round((scaled.width - W) / 2), Math.round((scaled.height - H) / 2), Math.round(W), Math.round(H), 0, 0, Math.round(W), Math.round(H));
  } else if (fit === 'contain' && opts.by === 'preset') {
    const s = Math.min(W / sw, H / sh);
    const scaled = await resizeCanvas(src, sw * s, sh * s);
    out = makeCanvas(Math.round(W), Math.round(H)); const ctx = out.getContext('2d');
    ctx.fillStyle = opts.padColor || '#ffffff'; ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(scaled, Math.round((W - scaled.width) / 2), Math.round((H - scaled.height) / 2));
  } else out = await resizeCanvas(src, W, H);
  progress?.(0.8);
  const fmt = outFormatFor(file, opts.format);
  const q = (opts.quality ?? 92) / 100;
  const blob = await encodeCanvas(out, fmt, q);
  progress?.(1);
  return { blob, name: `${baseName(file.name)}-${out.width}x${out.height}.${fmt}`, note: `${sw} × ${sh}px → ${out.width} × ${out.height}px` };
}

export { MIME };
