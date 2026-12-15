/* FileFlux – turns a photo or scan of a handwritten signature into clean ink on a transparent background.
   1. lighting is flattened: the paper brightness is estimated everywhere (max-pool + blur) and divided out,
      so shadows, yellow paper and uneven light disappear;
   2. ink opacity comes from how much darker than the paper each pixel is (soft, anti-aliased edges);
   3. dust, specks and straight ruled lines / paper edges are removed;
   4. the ink gets one even colour (its own, or black / blue) and the image is cropped to the signature.
   The result is transparent, so on the PDF only the ink shows – the page's own background stays untouched.
   Designed & developed by Praveen Kumar. */
import { makeCanvas } from '../engines/image.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { let s = 0, n = 0; for (let x = -r; x < w + r; x++) { if (x + r < w) { s += src[y * w + x + r]; n++; } if (x - r - 1 >= 0) { s -= src[y * w + x - r - 1]; n--; } if (x >= 0 && x < w) tmp[y * w + x] = s / n; } }
  for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let y = -r; y < h + r; y++) { if (y + r < h) { s += tmp[(y + r) * w + x]; n++; } if (y - r - 1 >= 0) { s -= tmp[(y - r - 1) * w + x]; n--; } if (y >= 0 && y < h) out[y * w + x] = s / n; } }
  return out;
}
function otsu(vals) {
  const hist = new Float64Array(256); let n = 0;
  for (const v of vals) { hist[clamp(Math.round(v * 255), 0, 255)]++; n++; }
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sB = 0, wB = 0, best = 0, t = 200;
  for (let i = 0; i < 256; i++) { wB += hist[i]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += i * hist[i]; const mB = sB / wB, mF = (sum - sB) / wF; const between = wB * wF * (mB - mF) ** 2; if (between > best) { best = between; t = i; } }
  return t / 255;
}

/**
 * @param {HTMLCanvasElement|OffscreenCanvas} source  decoded photo
 * @param {{strength?:number, ink?:'original'|'black'|'blue', lines?:boolean}} o
 * @returns {{ canvas, color:[r,g,b], coverage:number }}
 */
export function cleanSignature(source, o = {}) {
  const strength = clamp(o.strength ?? 50, 0, 100) / 100;
  const sc = Math.min(1, 1800 / Math.max(source.width, source.height));
  const w = Math.max(1, Math.round(source.width * sc)), h = Math.max(1, Math.round(source.height * sc));
  const c = makeCanvas(w, h); const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high'; ctx.drawImage(source, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data; const N = w * h;
  // already transparent (e.g. a PNG cut-out)? then its own alpha is the ink
  let transparent = 0; for (let i = 3; i < px.length; i += 4) if (px[i] < 200) transparent++;
  const alpha = new Float32Array(N); const L = new Float32Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) L[i] = (px[j] * 0.299 + px[j + 1] * 0.587 + px[j + 2] * 0.114) / 255;
  let norm = null; let bg = null;
  if (transparent > N * 0.2) {
    for (let i = 0, j = 3; i < N; i++, j += 4) alpha[i] = px[j] / 255 * (1 - L[i] * 0.15);
  } else {
    // paper brightness: max over blocks bigger than a pen stroke, then smoothed
    const B = Math.max(8, Math.round(Math.max(w, h) / 90));
    const bw = Math.ceil(w / B), bh = Math.ceil(h / B); const small = new Float32Array(bw * bh);
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      let m = 0; const ys = by * B, xs = bx * B;
      for (let y = ys; y < Math.min(h, ys + B); y++) for (let x = xs; x < Math.min(w, xs + B); x++) if (L[y * w + x] > m) m = L[y * w + x];
      small[by * bw + bx] = m;
    }
    // a block can be fully covered by thick ink: take the max of neighbours, then blur
    const grown = new Float32Array(bw * bh);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { let m = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < bh && xx >= 0 && xx < bw && small[yy * bw + xx] > m) m = small[yy * bw + xx]; } grown[y * bw + x] = m; }
    const sm = boxBlur(grown, bw, bh, 2);
    bg = new Float32Array(N); norm = new Float32Array(N);
    for (let y = 0; y < h; y++) {
      const fy = clamp((y + 0.5) / B - 0.5, 0, bh - 1), y0 = Math.floor(fy), y1 = Math.min(bh - 1, y0 + 1), ty = fy - y0;
      for (let x = 0; x < w; x++) {
        const fx = clamp((x + 0.5) / B - 0.5, 0, bw - 1), x0 = Math.floor(fx), x1 = Math.min(bw - 1, x0 + 1), tx = fx - x0;
        const v = (sm[y0 * bw + x0] * (1 - tx) + sm[y0 * bw + x1] * tx) * (1 - ty) + (sm[y1 * bw + x0] * (1 - tx) + sm[y1 * bw + x1] * tx) * ty;
        const i = y * w + x; bg[i] = Math.max(0.05, v); norm[i] = Math.min(1, L[i] / bg[i]);
      }
    }
    // ink vs paper split (Otsu), and how noisy the paper itself is
    const sample = []; for (let i = 0; i < N; i += Math.max(1, Math.floor(N / 200000))) sample.push(norm[i]);
    const t = clamp(otsu(sample), 0.3, 0.9);
    const paper = sample.filter((v) => v > t).sort((a, b) => a - b);
    const pm = paper.length ? paper[paper.length >> 1] : 1;
    const mad = paper.length ? paper.map((v) => Math.abs(v - pm)).sort((a, b) => a - b)[paper.length >> 1] * 1.4826 : 0.02;
    const sigma = clamp(mad, 0.006, 0.08);
    // anything clearly darker than the paper's own grain is ink; stronger clean-up asks for a bigger difference
    const hi = clamp(pm - (3 + 6 * strength) * sigma, t + 0.04, 0.985);
    const lo = clamp(Math.min(t, hi - 0.12), 0.02, hi - 0.06);
    for (let i = 0; i < N; i++) { const a = clamp((hi - norm[i]) / (hi - lo), 0, 1); alpha[i] = a * a * (3 - 2 * a); }
  }
  // remove specks and straight lines (connected pieces of ink)
  const lab = new Int32Array(N).fill(-1); const comps = []; const stack = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (lab[s] !== -1 || alpha[s] < 0.3) continue;
    let sp = 0; stack[sp++] = s; lab[s] = comps.length; let area = 0, mass = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
    while (sp) { const i = stack[--sp]; area++; mass += alpha[i]; const x = i % w, y = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const k = yy * w + xx; if (lab[k] === -1 && alpha[k] >= 0.3) { lab[k] = comps.length; stack[sp++] = k; } } }
    comps.push({ area, mass, x0, y0, x1, y1 });
  }
  const totalMass = comps.reduce((a, k) => a + k.mass, 0) || 1;
  // the signature itself = the pieces that carry real ink; dust is small and away from it
  const main = comps.filter((k) => k.mass >= totalMass * 0.02);
  let rx0 = w, ry0 = h, rx1 = 0, ry1 = 0; for (const k of main) { rx0 = Math.min(rx0, k.x0); ry0 = Math.min(ry0, k.y0); rx1 = Math.max(rx1, k.x1); ry1 = Math.max(ry1, k.y1); }
  const mx = (rx1 - rx0) * 0.06 + 6, my = (ry1 - ry0) * 0.12 + 6;
  // pen width from the signature's own strokes: width ≈ 2 × area / outline length
  const edgeN = new Float64Array(comps.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const l = lab[y * w + x]; if (l < 0) continue; if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || lab[y * w + x - 1] !== l || lab[y * w + x + 1] !== l || lab[(y - 1) * w + x] !== l || lab[(y + 1) * w + x] !== l) edgeN[l]++; }
  const mainIdx = comps.map((k, i) => (k.mass >= totalMass * 0.02 ? i : -1)).filter((i) => i >= 0);
  const sw = mainIdx.length ? Math.max(2, mainIdx.reduce((a, i) => a + 2 * comps[i].area, 0) / Math.max(1, mainIdx.reduce((a, i) => a + edgeN[i], 0))) : 4;
  const tiny = Math.max(4, 0.6 * sw * sw * (0.6 + strength * 0.8)); // a dot made by this pen is at least ~0.79 × width²
  const drop = comps.map((k) => {
    const bwid = k.x1 - k.x0 + 1, bhei = k.y1 - k.y0 + 1;
    if (o.lines !== false) {
      const thinH = bhei <= Math.max(6, h * 0.025) && bwid >= w * 0.45 && (k.y0 > ry1 || k.y1 < ry0 || bwid >= w * 0.85); // ruled line / signature line
      const thinV = bwid <= Math.max(6, w * 0.02) && bhei >= h * 0.5;    // fold / paper edge
      const edge = (k.x0 === 0 || k.y0 === 0 || k.x1 === w - 1 || k.y1 === h - 1) && (bwid >= w * 0.9 || bhei >= h * 0.9) && k.area > bwid * bhei * 0.5;
      if (thinH || thinV || edge) return true;
    }
    if (k.mass >= totalMass * 0.02) return false;
    const inside = k.x1 >= rx0 - mx && k.x0 <= rx1 + mx && k.y1 >= ry0 - my && k.y0 <= ry1 + my;
    if (!inside) return k.mass < totalMass * 0.015; // dust around the signature
    // keep dots of i / j and small marks inside it: they are at least about a pen-stroke wide and solid
    return k.area < tiny || (k.mass / k.area < 0.6 && k.area < 2 * sw * sw);
  });
  // grey halo next to a dropped piece goes too; pixels below the threshold join their nearest kept neighbour
  for (let i = 0; i < N; i++) { const l = lab[i]; if (l >= 0 && drop[l]) alpha[i] = 0; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (alpha[i] <= 0 || lab[i] >= 0) continue;
    let near = false; for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const l = lab[yy * w + xx]; if (l >= 0 && !drop[l]) { near = true; break; } }
    if (!near) alpha[i] = 0;
  }
  // ink colour: the typical colour of solid ink pixels, under neutral light
  let color;
  if (o.ink === 'black') color = [20, 22, 28];
  else if (o.ink === 'blue') color = [18, 46, 140];
  else {
    const rs = [], gs = [], bs = [];
    for (let i = 0, j = 0; i < N; i++, j += 4) if (alpha[i] > 0.85) { const k = bg ? 1 / bg[i] : 1; rs.push(Math.min(255, px[j] * k)); gs.push(Math.min(255, px[j + 1] * k)); bs.push(Math.min(255, px[j + 2] * k)); }
    const med = (a) => { if (!a.length) return 30; a.sort((p, q) => p - q); return a[a.length >> 1]; };
    color = [med(rs), med(gs), med(bs)];
    // keep it readable: very light ink is darkened while keeping its hue
    const lum = color[0] * 0.299 + color[1] * 0.587 + color[2] * 0.114;
    if (lum > 110) color = color.map((v) => Math.round(v * 110 / lum));
  }
  // crop to the signature
  let cx0 = w, cy0 = h, cx1 = -1, cy1 = -1, inkPx = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (alpha[y * w + x] > 0.08) { inkPx++; if (x < cx0) cx0 = x; if (x > cx1) cx1 = x; if (y < cy0) cy0 = y; if (y > cy1) cy1 = y; }
  if (cx1 < 0) return { canvas: null, color, coverage: 0, box: null };
  const m = Math.round(Math.max(cx1 - cx0, cy1 - cy0) * 0.03) + 2;
  cx0 = Math.max(0, cx0 - m); cy0 = Math.max(0, cy0 - m); cx1 = Math.min(w - 1, cx1 + m); cy1 = Math.min(h - 1, cy1 + m);
  const ow = cx1 - cx0 + 1, oh = cy1 - cy0 + 1;
  const out = makeCanvas(ow, oh); const octx = out.getContext('2d');
  const img = octx.createImageData(ow, oh); const d = img.data;
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    const a = alpha[(y + cy0) * w + x + cx0]; const j = (y * ow + x) * 4;
    d[j] = color[0]; d[j + 1] = color[1]; d[j + 2] = color[2]; d[j + 3] = Math.round(a * 255);
  }
  octx.putImageData(img, 0, 0);
  return { canvas: out, color, coverage: inkPx / N, box: [cx0 / sc, cy0 / sc, ow / sc, oh / sc] };
}
