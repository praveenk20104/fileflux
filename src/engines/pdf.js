/* FileFlux PDF engine – pdf.js for reading/rendering, pdf-lib for writing.
   Designed & developed by Praveen Kumar. */
import { baseName, extOf, UserError } from './util.js';
import { decodeImage, encodeCanvas, makeCanvas, hasAlpha } from './image.js';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

const VENDOR = (import.meta.env.BASE_URL || '/') + 'vendor/pdfjs/';
let pdfjsP = null;
export async function pdfjs() {
  if (!pdfjsP) pdfjsP = import('pdfjs-dist').then((m) => { m.GlobalWorkerOptions.workerSrc = workerUrl; return m; });
  return pdfjsP;
}
let pdfLibP = null;
export const pdfLib = () => pdfLibP || (pdfLibP = import('pdf-lib'));

export async function openPdf(file, password) {
  const lib = await pdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  try {
    return await lib.getDocument({ data, password: password || undefined, cMapUrl: VENDOR + 'cmaps/', cMapPacked: true, standardFontDataUrl: VENDOR + 'standard_fonts/', wasmUrl: VENDOR + 'wasm/', iccUrl: VENDOR + 'iccs/', isEvalSupported: false, fontExtraProperties: true }).promise;
  } catch (e) {
    if (e && e.name === 'PasswordException') throw new UserError(password ? 'Wrong password for this PDF.' : 'This PDF is password-protected. Enter its password in the options and try again.');
    throw new UserError('This PDF could not be opened. It may be damaged. (' + (e?.message || e) + ')');
  }
}

export async function closeDoc(doc) { try { if (typeof doc.destroy === 'function') await doc.destroy(); else await doc.loadingTask?.destroy(); } catch { /* ignore */ } }

export async function renderPage(page, scale) {
  const vp = page.getViewport({ scale });
  const c = makeCanvas(Math.floor(vp.width), Math.floor(vp.height));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp, canvas: c, background: 'rgb(255,255,255)' }).promise;
  return c;
}
/** Renders a page at 300 DPI for text recognition */
export async function renderPageForOcr(page) {
  const vp = page.getViewport({ scale: 1 });
  const canvas = await renderPage(page, pageScale(page, 300));
  return { canvas, widthPt: vp.width, heightPt: vp.height };
}
export const pageScale = (page, dpi) => {
  // keep within browser canvas limits
  const vp = page.getViewport({ scale: 1 });
  let s = dpi / 72; const maxSide = 14000;
  if (vp.width * s > maxSide) s = maxSide / vp.width;
  if (vp.height * s > maxSide) s = Math.min(s, maxSide / vp.height);
  return s;
};

/* ---------------- PDF -> images ---------------- */
export async function pdfToImages(file, opts, progress) {
  const doc = await openPdf(file, opts.password);
  const fmt = opts.format || 'jpg'; const dpi = +opts.dpi || 150; const q = (opts.quality ?? 92) / 100;
  const out = [];
  const pages = parsePageRange(opts.pages, doc.numPages);
  for (let k = 0; k < pages.length; k++) {
    const page = await doc.getPage(pages[k]);
    const c = await renderPage(page, pageScale(page, dpi));
    const blob = await encodeCanvas(c, fmt, q);
    out.push({ blob, name: `${baseName(file.name)}-page-${String(pages[k]).padStart(String(doc.numPages).length, '0')}.${fmt}`, note: `${c.width} × ${c.height}px` });
    page.cleanup(); c.width = c.height = 0;
    progress((k + 1) / pages.length, `Page ${k + 1} of ${pages.length}`);
  }
  await closeDoc(doc);
  return out.length === 1 ? out[0] : out;
}
export function parsePageRange(str, n) {
  if (!str || !String(str).trim()) return Array.from({ length: n }, (_, i) => i + 1);
  const set = new Set();
  for (const part of String(str).split(',')) {
    const m = part.trim().match(/^(\d+)\s*(?:-\s*(\d+))?$/); if (!m) continue;
    let a = +m[1], b = m[2] ? +m[2] : a; if (a > b) [a, b] = [b, a];
    for (let i = Math.max(1, a); i <= Math.min(n, b); i++) set.add(i);
  }
  const r = [...set].sort((x, y) => x - y);
  if (!r.length) throw new UserError(`No valid pages in "${str}". This PDF has ${n} pages.`);
  return r;
}

/* ---------------- text extraction with layout ---------------- */
// true when the text is not upright as the page is shown (page /Rotate is taken into account)
function isRotated(m, t) {
  const a = m[0] * t[0] + m[2] * t[1], b = m[1] * t[0] + m[3] * t[1];
  return Math.abs(b) > 0.01 * Math.max(Math.abs(a), 1e-6) || a < 0;
}
export async function pageLines(page, withFonts = false) {
  const tc = await page.getTextContent({ includeMarkedContent: false });
  let fonts = null;
  if (withFonts) {
    try { await page.getOperatorList(); fonts = page.commonObjs; } catch { fonts = null; }
  }
  const vp = page.getViewport({ scale: 1 });
  const items = [];
  for (const it of tc.items) {
    if (!('str' in it)) continue;
    if (!it.str && !it.hasEOL) continue;
    const [a, b, , d, e, f] = it.transform;
    const size = Math.hypot(c0(b), c0(d)) || Math.hypot(a, b) || 10;
    // convert to top-left origin using viewport
    const [x, y] = vp.convertToViewportPoint(e, f);
    let bold = false, italic = false, family = '';
    if (fonts) {
      try {
        const fo = fonts.get(it.fontName);
        const nm = (fo && fo.name) || '';
        bold = !!(fo && (fo.bold || fo.black)) || /bold|black|heavy|semibold|demi/i.test(nm);
        italic = !!(fo && fo.italic) || /italic|oblique/i.test(nm);
        family = /^g_d\d/.test(nm) ? '' : nm.replace(/^[A-Z]{6}\+/, '').replace(/[-,](Bold|Italic|Regular|Oblique|BoldItalic|MT|PS).*$/i, '').replace(/MT$|PSMT$/, '');
      } catch { /* font not resolved */ }
    }
    // eslint-disable-next-line no-control-regex
    const str = it.str.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
    items.push({ str, x, y, w: it.width, size, bold, italic, family, eol: it.hasEOL, rot: isRotated(vp.transform, it.transform), font: it.fontName, broken: /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFD]/.test(it.str), bad: (it.str.match(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFD]/g) || []).length });
  }
  // group into lines by baseline
  items.sort((p, q) => (Math.abs(p.y - q.y) < Math.min(p.size, q.size) * 0.45 ? p.x - q.x : p.y - q.y));
  const lines = [];
  for (const it of items) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - it.y) < Math.min(last.size, it.size) * 0.45) last.items.push(it);
    else lines.push({ y: it.y, size: it.size, items: [it] });
  }
  for (const l of lines) {
    l.items.sort((p, q) => p.x - q.x);
    // merge items into text with spaces where gaps exist
    let txt = ''; let prev = null; const runs = []; const cells = []; let cell = null;
    for (const it of l.items) {
      if (!it.str) continue;
      if (!it.str.trim()) { // whitespace items can span a whole column gap – keep text, ignore for layout
        if (prev && !/\s$/.test(txt)) { txt += ' '; runs.push({ text: ' ' }); }
        continue;
      }
      let s = it.str;
      const gap = prev ? it.x - (prev.x + prev.w) : Infinity;
      // a wide horizontal gap starts a new "cell" (used for table detection)
      if (!cell || (gap > it.size * 1.4 && it.str.trim())) { cell = { x: it.x, right: it.x + it.w, text: '', runs: [] }; cells.push(cell); }
      else if (gap > it.size * 0.18 && !/\s$/.test(cell.text) && !/^\s/.test(s)) cell.text += ' ', cell.runs.push({ text: ' ' });
      if (prev) {
        if (gap > it.size * 0.18 && !/\s$/.test(txt) && !/^\s/.test(s)) s = (gap > it.size * 2.5 ? '\t' : ' ') + s;
      }
      txt += s; runs.push({ text: s, bold: it.bold, italic: it.italic, size: it.size, family: it.family });
      cell.text += it.str; cell.runs.push({ text: it.str, bold: it.bold, italic: it.italic, size: it.size, family: it.family }); cell.right = it.x + it.w;
      prev = it;
    }
    l.text = txt; l.runs = runs; l.cells = cells.filter((c) => c.text.trim());
    l.x = l.items[0] ? l.items[0].x : 0;
    const lastIt = l.items[l.items.length - 1];
    l.right = lastIt ? lastIt.x + lastIt.w : 0;
    l.size = Math.max(...l.items.map((i) => i.size));
  }
  return { lines: lines.filter((l) => l.text.trim()), width: vp.width, height: vp.height };
}
function c0(v) { return v || 0; }

export async function pdfToText(file, opts, progress) {
  const doc = await openPdf(file, opts.password);
  const parts = [];
  let chars = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const { lines } = await pageLines(page);
    let prevY = null, prevSize = 12; const out = [];
    for (const l of lines) {
      if (prevY !== null && l.y - prevY > prevSize * 1.9) out.push('');
      out.push(l.text.replace(/\t/g, '    ')); prevY = l.y; prevSize = l.size;
    }
    const t = out.join('\n'); chars += t.trim().length;
    parts.push(t);
    page.cleanup();
    progress(p / doc.numPages, `Page ${p} of ${doc.numPages}`);
  }
  await closeDoc(doc);
  if (chars === 0) {
    if (opts.ocr === false) throw new UserError('No selectable text found – this PDF looks like a scanned image. Turn on "Read scanned pages (OCR)".');
    const { ocrFile } = await import('./ocr.js');
    const r = await ocrFile(file, { ...opts, output: 'txt' }, progress);
    return { ...r, note: 'Scanned PDF – text recognised with OCR · ' + r.note };
  }
  const text = parts.join('\n\n\f\n\n').replace(/\f/g, '');
  return { blob: new Blob(['﻿' + text.replace(/\r?\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' }), name: baseName(file.name) + '.txt', note: `${doc.numPages} pages` };
}


/* images placed on a page (for PDF -> Word) */
async function pageImages(page, vp) {
  const lib = await pdfjs(); const OPS = lib.OPS;
  let ol; try { ol = await page.getOperatorList(); } catch { return []; }
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  const stack = []; let ctm = [1, 0, 0, 1, 0, 0]; const found = [];
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], args = ol.argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.transform) ctm = mul(ctm, args);
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => vp.convertToViewportPoint(ctm[0] * u + ctm[2] * v + ctm[4], ctm[1] * u + ctm[3] * v + ctm[5]));
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
      if (box.w < 24 || box.h < 24) continue;
      found.push({ ...box, ref: fn === OPS.paintInlineImageXObject ? args[0] : args[0] });
    }
  }
  const out = [];
  for (const f of found.slice(0, 40)) {
    try {
      let obj = f.ref;
      if (typeof obj === 'string') {
        const store = obj.startsWith('g_') ? page.commonObjs : page.objs;
        obj = await new Promise((res) => { try { const v = store.get(obj, res); if (v) res(v); } catch { try { res(store.get(obj)); } catch { res(null); } } });
      }
      if (!obj) continue;
      const w = obj.width, h = obj.height; if (!w || !h) continue;
      const c = makeCanvas(w, h); const ctx = c.getContext('2d');
      if (obj.bitmap) ctx.drawImage(obj.bitmap, 0, 0);
      else if (obj.data) {
        const d = obj.data; const rgba = new Uint8ClampedArray(w * h * 4);
        if (obj.kind === 3) rgba.set(d.subarray(0, rgba.length));
        else if (obj.kind === 2) { for (let k = 0, j = 0; k < w * h; k++) { rgba[j++] = d[k * 3]; rgba[j++] = d[k * 3 + 1]; rgba[j++] = d[k * 3 + 2]; rgba[j++] = 255; } }
        else if (obj.kind === 1) { const rowB = (w + 7) >> 3; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const bit = (d[y * rowB + (x >> 3)] >> (7 - (x & 7))) & 1; const v = bit ? 255 : 0; const j = (y * w + x) * 4; rgba[j] = rgba[j + 1] = rgba[j + 2] = v; rgba[j + 3] = 255; } }
        else continue;
        ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
      } else continue;
      const alpha = hasAlpha(c);
      const blob = await encodeCanvas(c, alpha ? 'png' : 'jpg', 0.9);
      out.push({ y: f.y, x: f.x, w: f.w, h: f.h, type: alpha ? 'png' : 'jpg', data: new Uint8Array(await blob.arrayBuffer()) });
      c.width = c.height = 0;
    } catch { /* skip image */ }
  }
  return out;
}



/* Drawn lines on a page (table borders), in viewport coordinates */
export async function pageRules(page, vp) {
  const lib = await pdfjs(); const OPS = lib.OPS;
  let ol; try { ol = await page.getOperatorList(); } catch { return { h: [], v: [] }; }
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  const stack = []; let ctm = [1, 0, 0, 1, 0, 0]; const h = [], v = [];
  const PAINT = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].filter((x) => x !== undefined));
  const P = (x, y) => vp.convertToViewportPoint(ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]);
  const seg = (a, b) => {
    const [x1, y1] = P(a[0], a[1]), [x2, y2] = P(b[0], b[1]);
    if (Math.abs(y1 - y2) < 1 && Math.abs(x1 - x2) > 6) h.push({ y: (y1 + y2) / 2, x1: Math.min(x1, x2), x2: Math.max(x1, x2) });
    else if (Math.abs(x1 - x2) < 1 && Math.abs(y1 - y2) > 6) v.push({ x: (x1 + x2) / 2, y1: Math.min(y1, y2), y2: Math.max(y1, y2) });
  };
  for (let i = 0; i < ol.fnArray.length && h.length + v.length < 6000; i++) {
    const fn = ol.fnArray[i], args = ol.argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.transform) ctm = mul(ctm, args);
    else if (fn === OPS.constructPath) {
      // only painted paths count – clipping paths (endPath) and page-sized backgrounds are ignored
      if (!PAINT.has(args[0])) continue;
      const mm = args[2];
      if (mm) { const [a0, b0] = P(mm[0], mm[1]), [a1, b1] = P(mm[2], mm[3]); if (Math.abs(a1 - a0) > vp.width * 0.9 && Math.abs(b1 - b0) > vp.height * 0.9) continue; }
      const data = args[1] && args[1][0]; if (!data) continue;
      let k = 0, cur = null, start = null;
      while (k < data.length) {
        const op = data[k++];
        if (op === 0) { cur = [data[k], data[k + 1]]; start = cur; k += 2; }
        else if (op === 1) { const nx = [data[k], data[k + 1]]; if (cur) seg(cur, nx); cur = nx; k += 2; }
        else if (op === 2) { cur = [data[k + 4], data[k + 5]]; k += 6; }
        else if (op === 3) { cur = [data[k + 2], data[k + 3]]; k += 4; }
        else if (op === 4) { if (cur && start) seg(cur, start); cur = start; }
        else break;
      }
    }
  }
  return { h, v };
}

/* Tables from ruled grids: rows between horizontal rules, columns between vertical rules */
function gridTables(lines, rules) {
  const tables = []; const used = new Set();
  if (!rules || rules.h.length < 2 || rules.v.length < 2) return { tables, used };
  const cluster = (vals, tol) => { const out = []; for (const x of vals.sort((a, b) => a - b)) { const c = out[out.length - 1]; if (c !== undefined && Math.abs(x - c) <= tol) continue; out.push(x); } return out; };
  // connected groups of horizontals & verticals that touch each other
  const H = rules.h, V = rules.v; const groups = [];
  const touches = (a, b) => b.x >= a.x1 - 3 && b.x <= a.x2 + 3 && a.y >= b.y1 - 3 && a.y <= b.y2 + 3;
  const seenH = new Set(), seenV = new Set();
  for (let i = 0; i < H.length; i++) {
    if (seenH.has(i)) continue;
    const gH = [i], gV = []; seenH.add(i); const qH = [i], qV = [];
    while (qH.length || qV.length) {
      if (qH.length) { const a = H[qH.pop()]; V.forEach((b, j) => { if (!seenV.has(j) && touches(a, b)) { seenV.add(j); gV.push(j); qV.push(j); } }); }
      if (qV.length) { const b = V[qV.pop()]; H.forEach((a, j) => { if (!seenH.has(j) && touches(a, b)) { seenH.add(j); gH.push(j); qH.push(j); } }); }
    }
    if (gV.length >= 2) groups.push({ hs: gH.map((k) => H[k]), vs: gV.map((k) => V[k]) });
  }
  for (const g of groups) {
    const ys = cluster(g.hs.map((l) => l.y), 2.5), xs = cluster(g.vs.map((l) => l.x), 2.5);
    if (ys.length < 2 || xs.length < 2) continue;
    const top = ys[0], bottom = ys[ys.length - 1], left = xs[0], right = xs[xs.length - 1];
    if (right - left < 40 || bottom - top < 10) continue;
    const nR = ys.length - 1, nC = xs.length - 1;
    const grid = Array.from({ length: nR }, () => Array.from({ length: nC }, () => ({ runs: [], last: null })));
    const rowOf = (y) => { for (let r = 0; r < nR; r++) if (y >= ys[r] - 1 && y <= ys[r + 1] + 1) return r; return -1; };
    const colOf = (x) => { for (let c = 0; c < nC; c++) if (x >= xs[c] - 1 && x <= xs[c + 1] + 1) return c; return -1; };
    let hits = 0;
    lines.forEach((l, li) => {
      const midY = l.y - l.size * 0.3;
      if (midY < top - 1 || midY > bottom + 1 || l.x > right || l.right < left) return;
      const r = rowOf(midY); if (r < 0) return;
      for (const it of l.items) {
        if (!it.str || !it.str.trim()) continue; // spacing is rebuilt from the gaps
        const c = colOf(it.x + Math.min(it.w, it.size) / 2); if (c < 0) continue;
        const cell = grid[r][c];
        if (cell.last) { const sameLine = cell.last.li === li; const gap = it.x - cell.last.end; if (!sameLine || (gap > it.size * 0.18 && !/\s$/.test(cell.last.str) && !/^\s/.test(it.str))) cell.runs.push({ text: ' ' }); }
        cell.runs.push({ text: it.str, bold: it.bold, italic: it.italic, size: it.size, family: it.family });
        if (!cell.lines) cell.lines = new Map();
        const ln = cell.lines.get(li) || { x0: it.x, x1: it.x + it.w }; ln.x0 = Math.min(ln.x0, it.x); ln.x1 = Math.max(ln.x1, it.x + it.w); cell.lines.set(li, ln);
        cell.last = { li, end: it.x + it.w, str: it.str }; hits++;
      }
      used.add(li);
    });
    if (!hits) continue;
    // a real table has short cells – reject grids that swallowed whole paragraphs
    const longest = Math.max(...grid.flat().map((c) => c.runs.reduce((a, r) => a + r.text.length, 0)));
    if (longest > 600 || nR * nC > 2000) { for (const li of [...used]) used.delete(li); continue; }
    // merged cells: an interior vertical line missing across a row band => the cells are joined
    const vAt = (x, y1, y2) => g.vs.some((v) => Math.abs(v.x - x) <= 2.5 && v.y1 <= y1 + 2 && v.y2 >= y2 - 2);
    const rows = grid.map((cells, r) => {
      const out = []; let c = 0;
      while (c < nC) {
        let span = 1;
        while (c + span < nC && !vAt(xs[c + span], ys[r], ys[r + 1])) span++;
        const runs = []; for (let k = c; k < c + span; k++) { if (runs.length && cells[k].runs.length) runs.push({ text: ' ' }); runs.push(...cells[k].runs); }
        const clean = runs.map((x) => ({ ...x, text: x.text.replace(/\s+/g, ' ') }));
        while (clean.length && !clean[0].text.trim()) clean.shift();
        while (clean.length && !clean[clean.length - 1].text.trim()) clean.pop();
        if (clean.length) { clean[0].text = clean[0].text.replace(/^\s+/, ''); clean[clean.length - 1].text = clean[clean.length - 1].text.replace(/\s+$/, ''); }
        // alignment from where the text sits inside the cell (right-aligned numbers, centred headings)
        let align = 'left'; const cl = cells[c];
        if (span === 1 && cl.lines && cl.lines.size) {
          const ls = [...cl.lines.values()]; const lg = Math.min(...ls.map((q) => q.x0 - xs[c])), rg = Math.min(...ls.map((q) => xs[c + 1] - q.x1));
          if (lg > 8 && Math.abs(lg - rg) <= Math.max(3, 0.12 * (lg + rg))) align = 'center';
          else if (lg > 8 && rg < lg * 0.5) align = 'right';
        }
        out.push({ runs: clean, span, align });
        c += span;
      }
      return { cells: out, header: r === 0 && cells.some((cl) => cl.runs.some((x) => x.bold)) };
    });
    tables.push({ top, anchors: xs.slice(0, -1), right, rows, grid: true, colEdges: xs });
  }
  return { tables, used };
}

/* Finds tables: 2+ consecutive lines whose cells line up in the same columns */
export function detectTables(lines) {
  const tables = []; const used = new Set();
  const aligned = (a, b, tol) => {
    if (a.cells.length < 2 || b.cells.length < 2) return false;
    const num = (c) => /^[\s\d.,%()₹$€£+-]+$/.test(c.text);
    let hits = 0;
    for (const c of b.cells) if (a.cells.some((d) => Math.abs(d.x - c.x) < tol || (num(c) && num(d) && Math.abs(d.right - c.right) < tol))) hits++;
    // a long prose line is never a table row
    const prose = (l) => l.cells.length === 2 && l.cells[0].text.length > 45;
    if (prose(a) || prose(b)) return false;
    return hits >= Math.min(a.cells.length, b.cells.length) && hits >= 2;
  };
  for (let i = 0; i < lines.length; i++) {
    if (used.has(i) || lines[i].cells.length < 2) continue;
    const group = [i]; const tol = lines[i].size * 0.9;
    for (let j = i + 1; j < lines.length; j++) {
      const prevL = lines[group[group.length - 1]], cur = lines[j];
      if (cur.y - prevL.y > prevL.size * 3.2) break; // too far – table ended
      if (aligned(lines[i], cur, tol) || aligned(prevL, cur, tol)) group.push(j);
      else if (cur.cells.length === 1 && group.length && cur.cells[0].x > lines[i].cells[1].x - tol) {
        // wrapped text inside a later column – attach to previous row
        group.push(j); cur.continuation = true;
      } else break;
    }
    const realRows = group.filter((k) => !lines[k].continuation);
    if (realRows.length < 2) continue;
    // column anchors: cluster all cell x positions
    const xs = realRows.flatMap((k) => lines[k].cells.map((c) => c.x)).sort((a, b) => a - b);
    const cols = [];
    for (const x of xs) { const c = cols.find((v) => Math.abs(v.x - x) < tol); if (c) { c.n++; c.x = (c.x * (c.n - 1) + x) / c.n; } else cols.push({ x, n: 1 }); }
    const anchors = cols.filter((c) => c.n >= Math.max(1, realRows.length * 0.34)).map((c) => c.x).sort((a, b) => a - b);
    if (anchors.length < 2) continue;
    const colOf = (x) => { let best = 0; for (let k = 0; k < anchors.length; k++) if (x >= anchors[k] - tol) best = k; return best; };
    const rows = [];
    for (const k of group) {
      const l = lines[k];
      if (l.continuation && rows.length) { const c = colOf(l.cells[0].x); const cell = rows[rows.length - 1].cells[c]; cell.runs.push({ text: ' ' }, ...l.cells[0].runs); continue; }
      const cellsOut = anchors.map(() => ({ runs: [] }));
      for (const c of l.cells) { const ci = colOf(c.x); if (cellsOut[ci].runs.length) cellsOut[ci].runs.push({ text: ' ' }); cellsOut[ci].runs.push(...c.runs); }
      rows.push({ cells: cellsOut, header: rows.length === 0 && l.runs.some((r) => r.bold) });
    }
    group.forEach((k) => used.add(k));
    const right = Math.max(...group.map((k) => lines[k].right));
    tables.push({ top: lines[group[0]].y - lines[group[0]].size, anchors, right, rows, lineIdx: group });
  }
  return { tables, used };
}


/* ===================== PDF -> Word: EXACT LAYOUT ===================== */
/* Renders the page graphics WITHOUT text and records where every visible glyph was drawn (with its colour). */
async function renderWithoutText(page, scale, keepFonts = new Set()) {
  const vp = page.getViewport({ scale });
  const canvas = makeCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  const real = canvas.getContext('2d');
  real.fillStyle = '#ffffff'; real.fillRect(0, 0, canvas.width, canvas.height);
  const marks = []; const bound = new Map();
  const keepRe = keepFonts.size ? new RegExp('(^|[\\s"\',])(' + [...keepFonts].map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(?=["\',\\s]|$)') : null;
  const capture = (t, kind) => (str, x, y, ...rest) => {
    const m = t.getTransform();
    // rotated / vertical text stays in the picture (Word frames cannot rotate text)
    if (Math.abs(m.b) > 1e-3 || Math.abs(m.c) > 1e-3) return t[kind](str, x, y, ...rest);
    // fonts whose text map is broken stay as an exact picture
    if (keepRe && keepRe.test(t.font)) return t[kind](str, x, y, ...rest);
    const style = kind === 'fillText' ? t.fillStyle : t.strokeStyle;
    marks.push({ x: (m.a * x + m.c * y + m.e) / scale, y: (m.b * x + m.d * y + m.f) / scale, color: typeof style === 'string' ? style : '#000000' });
  };
  const proxy = new Proxy(real, {
    get(t, prop) {
      if (prop === 'fillText' || prop === 'strokeText') return capture(t, prop);
      const v = t[prop];
      if (typeof v === 'function') { if (!bound.has(prop)) bound.set(prop, v.bind(t)); return bound.get(prop); }
      return v;
    },
    set(t, prop, val) { t[prop] = val; return true; },
  });
  // pdf.js v6 asks the canvas for its context, so hand it the recording proxy
  const own = Object.getOwnPropertyDescriptor(canvas, 'getContext');
  canvas.getContext = () => proxy;
  try { await page.render({ canvas, canvasContext: proxy, viewport: vp, background: 'rgb(255,255,255)' }).promise; }
  finally { if (own) Object.defineProperty(canvas, 'getContext', own); else delete canvas.getContext; }
  return { canvas, marks };
}
const hex = (c) => {
  if (!c) return '000000';
  if (c[0] === '#') return (c.length === 4 ? c.slice(1).split('').map((x) => x + x).join('') : c.slice(1, 7)).toUpperCase();
  const m = c.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/); if (!m) return '000000';
  return [m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, '0')).join('').toUpperCase();
};
/* PDF font names -> the font Word will use (same metrics) */
const FONT_MAP = [
  [/^(arial|helvetica|liberationsans|arimo|nimbussans|freesans)/i, 'Arial'],
  [/^(timesnewroman|times|liberationserif|tinos|nimbusroman|freeserif)/i, 'Times New Roman'],
  [/^(couriernew|courier|liberationmono|cousine|nimbusmono|freemono)/i, 'Courier New'],
  [/^carlito/i, 'Calibri'], [/^caladea/i, 'Cambria'], [/^symbol/i, 'Symbol'], [/^zapfdingbats/i, 'Wingdings'],
];
export function wordFont(name) {
  if (!name) return 'Calibri';
  let n = name.replace(/^[A-Z]{6}\+/, '').replace(/[,-](Bold|Italic|Oblique|Regular|Roman|Book|Medium|Light|Semibold|SemiBold|Black|BoldItalic|BoldOblique|It|Bd|Md)+.*$/i, '').replace(/(PSMT|PS|MT)$/, '');
  for (const [re, f] of FONT_MAP) if (re.test(n.replace(/[\s_-]/g, ''))) return f;
  return n.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').trim() || 'Calibri';
}

/** One page in exact layout: background picture (graphics only) + every text line in a frame at its exact spot */
async function exactPage(page, D, opts) {
  const vp = page.getViewport({ scale: 1 });
  const scale = Math.min(opts.dpi ? opts.dpi / 72 : 2.5, 14000 / Math.max(vp.width, vp.height));
  const { lines } = await pageLines(page, true);
  const keepFonts = new Set();
  for (const l of lines) for (const it of l.items) if (it.broken && it.font) keepFonts.add(it.font);
  const { canvas, marks } = await renderWithoutText(page, scale, keepFonts);
  // is there anything besides white on the page?
  const ctx = canvas.getContext('2d'); const W = canvas.width, H = canvas.height;
  const sample = ctx.getImageData(0, 0, W, H).data; let ink = 0; const colors = new Set();
  const step = Math.max(4, Math.floor((W * H) / 60000)) * 4;
  for (let i = 0; i < sample.length; i += step) { if (sample[i] < 250 || sample[i + 1] < 250 || sample[i + 2] < 250) { ink++; if (colors.size < 3000) colors.add((sample[i] >> 3) << 10 | (sample[i + 1] >> 3) << 5 | (sample[i + 2] >> 3)); } }
  let background = null;
  if (ink > 3) {
    const photo = colors.size > 600;
    const blob = await encodeCanvas(canvas, photo ? 'jpg' : 'png', 0.9);
    background = { data: new Uint8Array(await blob.arrayBuffer()), type: photo ? 'jpg' : 'png' };
  }
  canvas.width = canvas.height = 0;
  // index glyph marks by baseline for colour + visibility lookup
  const frames = [];
  for (const l of lines) {
    let cur = null; let prev = null;
    for (const it of l.items) {
      if (!it.str || it.rot) continue;
      if (keepFonts.has(it.font)) { cur = null; prev = null; continue; } // drawn in the picture instead
      if (!it.str.trim()) continue; // whitespace items can span whole column gaps – spacing comes from real positions
      const hits = marks.filter((m) => Math.abs(m.y - it.y) < it.size * 0.45 && m.x >= it.x - it.size * 0.3 && m.x <= it.x + Math.max(it.w, it.size * 0.3) + 0.5);
      if (!hits.length) { if (it.str.trim()) prev = null; continue; } // invisible text (e.g. OCR layer) – the picture already shows it
      const counts = new Map(); for (const h of hits) counts.set(h.color, (counts.get(h.color) || 0) + 1);
      const color = hex([...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]);
      const gap = prev ? it.x - (prev.x + prev.w) : Infinity;
      if (!cur || gap > it.size * 1.2 || gap < -it.size * 0.5) { cur = { x: it.x, baseline: it.y, size: it.size, right: it.x + it.w, runs: [] }; frames.push(cur); }
      else if (gap > it.size * 0.15 && !/\s$/.test(cur.runs[cur.runs.length - 1]?.text || '') && !/^\s/.test(it.str)) cur.runs.push({ text: ' ', size: it.size, family: it.family, color });
      cur.runs.push({ text: it.str, bold: it.bold, italic: it.italic, size: it.size, family: it.family, color });
      cur.right = Math.max(cur.right, it.x + it.w); cur.size = Math.max(cur.size, it.size);
      prev = it;
    }
  }
  const tw = (pt) => Math.round(pt * 20);
  const emu = (pt) => Math.round(pt * 12700);
  const children = [];
  // anchor paragraph that carries the background picture
  children.push(new D.Paragraph({
    spacing: { before: 0, after: 0, line: 20, lineRule: 'exact' },
    children: background ? [new D.ImageRun({ type: background.type, data: background.data, transformation: { width: Math.round(vp.width * 96 / 72), height: Math.round(vp.height * 96 / 72) },
      floating: { horizontalPosition: { relative: D.HorizontalPositionRelativeFrom.PAGE, offset: 0 }, verticalPosition: { relative: D.VerticalPositionRelativeFrom.PAGE, offset: 0 }, behindDocument: true, allowOverlap: true, lockAnchor: true, wrap: { type: D.TextWrappingType.NONE } } })] : [],
  }));
  void emu;
  for (const f of frames.sort((a, b) => a.baseline - b.baseline || a.x - b.x)) {
    const runs = mergeRuns(f.runs).filter((r) => r.text);
    if (!runs.length || !runs.some((r) => r.text.trim())) continue;
    const size = f.size; const lineH = size * LINE_FACTOR;
    const top = f.baseline - size * ASCENT; // frame top so that Word's baseline lands on the PDF baseline
    const width = Math.max(Math.min(vp.width - f.x, (f.right - f.x) * 1.3 + size * 2), (f.right - f.x) + size);
    children.push(new D.Paragraph({
      frame: { type: 'absolute', position: { x: tw(f.x), y: tw(top) }, width: tw(Math.max(width, size)), anchor: { horizontal: D.FrameAnchorType.PAGE, vertical: D.FrameAnchorType.PAGE }, wrap: D.FrameWrap.NONE },
      spacing: { before: 0, after: 0, line: tw(lineH), lineRule: 'exact' },
      children: runs.map((r) => new D.TextRun({ text: r.text, bold: r.bold || undefined, italics: r.italic || undefined, size: Math.max(2, Math.round((r.size || size) * 2)), font: wordFont(r.family), color: r.color && r.color !== '000000' ? r.color : undefined })),
    }));
  }
  // the section break must sit in a normal (non-frame) paragraph, or Word/LibreOffice push the frames to another page
  children.push(new D.Paragraph({ spacing: { before: 0, after: 0, line: 20, lineRule: 'exact' }, children: [] }));
  return {
    properties: { page: { size: vp.width > vp.height ? { width: tw(vp.height), height: tw(vp.width), orientation: D.PageOrientation.LANDSCAPE } : { width: tw(vp.width), height: tw(vp.height) } /* docx swaps width/height for landscape */, margin: { top: 0, right: 0, bottom: 0, left: 0, header: 0, footer: 0, gutter: 0 } } },
    children,
    textCount: frames.length,
  };
}
// Word places the baseline of an "exact" line at about 80% of the line height
const LINE_FACTOR = 1.2, ASCENT = 0.97;

async function pdfToDocxExact(file, opts, progress) {
  const D = await import('docx');
  const doc = await openPdf(file, opts.password);
  const sections = []; let text = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const sec = await exactPage(page, D, opts);
    text += sec.textCount; delete sec.textCount;
    sections.push(sec);
    page.cleanup();
    progress(0.95 * p / doc.numPages, `Page ${p} of ${doc.numPages}`);
  }
  await closeDoc(doc);
  if (!text && opts.ocr !== false) {
    // scanned PDF: no real text – recognise it with OCR instead
    return pdfToDocx(file, { ...opts, layout: 'text' }, progress);
  }
  const out = new D.Document({ creator: 'FileFlux by Praveen Kumar', title: baseName(file.name), sections, styles: { default: { document: { run: { font: 'Calibri' }, paragraph: { spacing: { before: 0, after: 0 } } } } } });
  const blob = await D.Packer.toBlob(out);
  progress(1);
  return { blob, name: baseName(file.name) + '.docx', note: `${sections.length} page${sections.length === 1 ? '' : 's'} · exact layout – same look, editable text` };
}

/* ---------------- PDF -> DOCX ---------------- */
export async function pdfToDocx(file, opts, progress) {
  if ((opts.layout || 'exact') === 'exact') return pdfToDocxExact(file, opts, progress);
  const D = await import('docx');
  const doc = await openPdf(file, opts.password);
  const mode = opts.layout || 'text';
  const children = [];
  let sectionProps = null; let textChars = 0;
  const pagesOut = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    if (!sectionProps) sectionProps = { width: vp.width, height: vp.height };
    if (mode === 'image') {
      const c = await renderPage(page, pageScale(page, 200));
      const blob = await encodeCanvas(c, 'jpg', 0.9);
      pagesOut.push({ img: new Uint8Array(await blob.arrayBuffer()), w: vp.width, h: vp.height });
      c.width = c.height = 0;
    } else {
      const { lines, width } = await pageLines(page, true);
      textChars += lines.reduce((a, l) => a + l.text.trim().length, 0);
      const images = await pageImages(page, vp);
      const rules = await pageRules(page, vp);
      pagesOut.push({ lines, width, w: vp.width, h: vp.height, images, rules });
    }
    page.cleanup();
    progress(0.9 * p / doc.numPages, `Reading page ${p} of ${doc.numPages}`);
  }
  // scanned PDF => recognise text with OCR (editable), or fall back to exact-look mode
  let usedMode = mode;
  if (mode === 'text' && textChars === 0 && opts.ocr !== false) {
    await closeDoc(doc);
    const { ocrFile } = await import('./ocr.js');
    try {
      const r = await ocrFile(file, { ...opts, output: 'docx' }, progress);
      return { ...r, note: 'Scanned PDF – text recognised with OCR · ' + r.note };
    } catch (e) {
      if (!(e instanceof UserError) || !/No readable text/.test(e.message)) throw e;
      return pdfToDocx(file, { ...opts, layout: 'image' }, progress); // pictures only – keep exact look
    }
  }
  if (mode === 'text' && textChars === 0) {
    usedMode = 'image'; pagesOut.length = 0;
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p); const vp = page.getViewport({ scale: 1 });
      const c = await renderPage(page, pageScale(page, 200)); const blob = await encodeCanvas(c, 'jpg', 0.9);
      pagesOut.push({ img: new Uint8Array(await blob.arrayBuffer()), w: vp.width, h: vp.height }); c.width = c.height = 0; page.cleanup();
    }
  }
  await closeDoc(doc);
  const pt2tw = (pt) => Math.round(pt * 20);
  const W = sectionProps ? sectionProps.width : 595, H = sectionProps ? sectionProps.height : 842;
  const sections = [];
  if (usedMode === 'image') {
    for (let i = 0; i < pagesOut.length; i++) {
      const pg = pagesOut[i];
      sections.push({
        properties: { page: { size: { width: pt2tw(pg.w), height: pt2tw(pg.h) }, margin: { top: 0, right: 0, bottom: 0, left: 0, header: 0, footer: 0 } } },
        children: [new D.Paragraph({ children: [new D.ImageRun({ type: 'jpg', data: pg.img, transformation: { width: Math.round(pg.w * 96 / 72) - 2, height: Math.round(pg.h * 96 / 72) - 4 } })] })],
      });
    }
  } else {
    const allSizes = pagesOut.flatMap((pg) => pg.lines.map((l) => Math.round(l.size)));
    const body = mode_(allSizes) || 11;
    for (let i = 0; i < pagesOut.length; i++) {
      const pg = pagesOut[i]; const paras = [];
      const minX = Math.min(...pg.lines.map((l) => l.x), pg.w);
      const ruled = gridTables(pg.lines, pg.rules);
      const rest = pg.lines.map((l, k) => (ruled.used.has(k) ? null : l));
      const aligned = detectTables(rest.filter(Boolean));
      const restIdx = rest.map((l, k) => (l ? k : -1)).filter((k) => k >= 0);
      const used = new Set([...ruled.used, ...[...aligned.used].map((k) => restIdx[k])]);
      const tables = [...ruled.tables, ...aligned.tables];
      const flowLines = pg.lines.filter((_, k) => !used.has(k));
      let cur = null;
      const flush = () => { if (cur) paras.push(cur); cur = null; };
      for (const l of flowLines) {
        const isHeading = l.size >= body * 1.25 && l.text.length < 140;
        const centered = Math.abs((l.x + l.right) / 2 - pg.w / 2) < pg.w * 0.04 && (l.right - l.x) < pg.w * 0.7 && l.x - minX > 20;
        const bullet = /^\s*([•●▪◦‣\-–*]|\d{1,3}[.)])\s+/.test(l.text);
        const gap = cur ? l.y - cur.lastY : 0;
        const sameStyle = cur && Math.abs(cur.size - l.size) < 0.6 && cur.heading === isHeading && !bullet && !centered && !cur.centered;
        const continues = cur && sameStyle && gap > 0 && gap < l.size * 1.75 && !/[.:!?]\s*$/.test(cur.lastText) ;
        const continuesSoft = cur && sameStyle && gap > 0 && gap < l.size * 1.45;
        if (continues || continuesSoft) { cur.runs.push({ text: ' ' }); cur.runs.push(...l.runs); cur.lastY = l.y; cur.lastText = l.text; }
        else {
          flush();
          cur = { runs: [...l.runs], size: l.size, heading: isHeading, centered, indent: Math.max(0, l.x - minX), lastY: l.y, lastText: l.text, gapBefore: gap, top: l.y };
        }
      }
      flush();
      const flow = [...paras.map((pa) => ({ y: pa.top, pa })), ...(pg.images || []).map((im) => ({ y: im.y, im })), ...tables.map((tb) => ({ y: tb.top, tb }))].sort((a, b) => a.y - b.y);
      const contentW = pg.w - 108;
      const makeTable = (tb) => {
        const edges = tb.colEdges || [...tb.anchors, Math.max(tb.right, tb.anchors[tb.anchors.length - 1] + 40)];
        const span = edges[edges.length - 1] - edges[0] || 1;
        const widths = tb.anchors.map((x, k) => Math.max(400, Math.round(((edges[k + 1] - x) / span) * Math.min(contentW, span) * 20)));
        const border = { style: D.BorderStyle.SINGLE, size: 4, color: '888888' };
        return new D.Table({
          width: { size: widths.reduce((a, b) => a + b, 0), type: D.WidthType.DXA },
          columnWidths: widths,
          borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
          rows: tb.rows.map((r) => new D.TableRow({
            tableHeader: r.header || undefined,
            children: r.cells.map((c, k, arr) => { const startCol = arr.slice(0, k).reduce((a, x) => a + (x.span || 1), 0); const span = c.span || 1; return new D.TableCell({
              columnSpan: span > 1 ? span : undefined,
              width: { size: widths.slice(startCol, startCol + span).reduce((a, b) => a + b, 0), type: D.WidthType.DXA },
              margins: { top: 40, bottom: 40, left: 80, right: 80 },
              children: [new D.Paragraph({ alignment: c.align === 'right' ? D.AlignmentType.RIGHT : c.align === 'center' ? D.AlignmentType.CENTER : undefined, children: mergeRuns(c.runs).map((ru) => new D.TextRun({ text: ru.text, bold: ru.bold || r.header || undefined, italics: ru.italic || undefined, size: Math.max(12, Math.round((ru.size || body) * 2)), font: ru.family || undefined })) })],
            }); }),
          })),
        });
      };
      const maxWpx = (pg.w - 108) * 96 / 72;
      const children_ = flow.map(({ pa, im, tb }, idx) => tb ? makeTable(tb) : im ? new D.Paragraph({
        alignment: Math.abs(im.x + im.w / 2 - pg.w / 2) < pg.w * 0.08 ? D.AlignmentType.CENTER : D.AlignmentType.LEFT,
        spacing: { before: 120, after: 120 },
        children: [new D.ImageRun({ type: im.type, data: im.data, transformation: (() => { let w = im.w * 96 / 72, h = im.h * 96 / 72; if (w > maxWpx) { h *= maxWpx / w; w = maxWpx; } return { width: Math.round(w), height: Math.round(h) }; })() })],
      }) : new D.Paragraph({
        alignment: pa.centered ? D.AlignmentType.CENTER : D.AlignmentType.LEFT,
        heading: pa.heading ? (pa.size >= body * 1.7 ? D.HeadingLevel.HEADING_1 : D.HeadingLevel.HEADING_2) : undefined,
        indent: pa.indent > 6 && !pa.centered ? { left: pt2tw(Math.min(pa.indent, 200)) } : undefined,
        spacing: { before: idx === 0 ? 0 : Math.min(480, Math.max(0, pt2tw(Math.max(0, pa.gapBefore - pa.size * 1.2)))), after: 0, line: 276 },
        children: mergeRuns(pa.runs).flatMap((r) => {
          const parts = r.text.split('\t');
          return parts.flatMap((t, k) => {
            const run = new D.TextRun({ text: t, bold: r.bold || undefined, italics: r.italic || undefined, size: Math.max(12, Math.round((r.size || body) * 2)), font: r.family || undefined, color: pa.heading ? '1F2937' : undefined });
            return k ? [new D.TextRun({ children: [new D.Tab()] }), run] : [run];
          });
        }),
      }));
      if (!children_.length || children_[children_.length - 1] instanceof D.Table) children_.push(new D.Paragraph(''));
      sections.push({
        properties: { page: { size: { width: pt2tw(pg.w), height: pt2tw(pg.h) }, margin: { top: pt2tw(54), right: pt2tw(54), bottom: pt2tw(54), left: pt2tw(54) } } },
        children: children_,
      });
    }
  }
  void children; void W; void H;
  const out = new D.Document({ creator: 'FileFlux by Praveen Kumar', title: baseName(file.name), sections, styles: { default: { document: { run: { font: 'Calibri' } } } } });
  const blob = await D.Packer.toBlob(out);
  progress(1);
  const note = usedMode === 'image'
    ? (mode === 'text' ? 'Scanned PDF detected – pages placed as high-resolution images (no selectable text in the original).' : 'Exact look: each page is a high-resolution image.')
    : `${pagesOut.length} page${pagesOut.length === 1 ? '' : 's'} of editable text`;
  return { blob, name: baseName(file.name) + '.docx', note };
}
function mode_(arr) { const m = new Map(); let best = null, bc = 0; for (const v of arr) { const c = (m.get(v) || 0) + 1; m.set(v, c); if (c > bc) { bc = c; best = v; } } return best; }
function mergeRuns(runs) {
  const out = [];
  for (const r of runs) {
    const l = out[out.length - 1];
    if (l && l.bold === r.bold && l.italic === r.italic && Math.abs((l.size || 0) - (r.size || 0)) < 0.5 && l.family === r.family) l.text += r.text;
    else if (l && r.bold === undefined) l.text += r.text;
    else out.push({ ...r });
  }
  return out.filter((r) => r.text.length);
}

/* ---------------- images -> PDF ---------------- */
const PAGE = { a4: [595.28, 841.89], letter: [612, 792], legal: [612, 1008] };
function jpegOrientation(u8) {
  if (u8[0] !== 0xff || u8[1] !== 0xd8) return 1;
  let i = 2;
  while (i < u8.length - 9) {
    if (u8[i] !== 0xff) return 1;
    const marker = u8[i + 1]; const len = (u8[i + 2] << 8) | u8[i + 3];
    if (marker === 0xe1 && u8[i + 4] === 0x45 && u8[i + 5] === 0x78 && u8[i + 6] === 0x69 && u8[i + 7] === 0x66) {
      const t = i + 10; const le = u8[t] === 0x49;
      const r16 = (o) => (le ? u8[t + o] | (u8[t + o + 1] << 8) : (u8[t + o] << 8) | u8[t + o + 1]);
      const r32 = (o) => (le ? (u8[t + o] | (u8[t + o + 1] << 8) | (u8[t + o + 2] << 16) | (u8[t + o + 3] << 24)) : ((u8[t + o] << 24) | (u8[t + o + 1] << 16) | (u8[t + o + 2] << 8) | u8[t + o + 3])) >>> 0;
      const ifd = r32(4); const n = r16(ifd);
      for (let k = 0; k < n; k++) { const e = ifd + 2 + k * 12; if (r16(e) === 0x0112) return r16(e + 8); }
      return 1;
    }
    if (marker === 0xda) return 1;
    i += 2 + len;
  }
  return 1;
}

export async function imagesToPdf(inputFiles, opts, progress) {
  const { PDFDocument, degrees } = await pdfLib();
  const files = [...inputFiles];
  const pdf = await PDFDocument.create();
  pdf.setProducer('FileFlux by Praveen Kumar'); pdf.setCreator('FileFlux');
  const margin = +opts.margin || 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i]; const ext = extOf(f.name);
    let img, orient = 1, w, h;
    const u8 = f._canvas ? new Uint8Array(0) : new Uint8Array(await f.arrayBuffer());
    if ((ext === 'jpg' || ext === 'jpeg' || ext === 'jfif' || f.type === 'image/jpeg') && u8[0] === 0xff && u8[1] === 0xd8) {
      orient = jpegOrientation(u8);
      if ([2, 4, 5, 7].includes(orient)) { // mirrored – rare, re-encode at very high quality
        const [c] = await decodeImage(f); img = await pdf.embedJpg(new Uint8Array(await (await encodeCanvas(c, 'jpg', 0.95)).arrayBuffer())); orient = 1;
      } else {
        try { img = await pdf.embedJpg(u8); } catch { const [c] = await decodeImage(f); img = await pdf.embedJpg(new Uint8Array(await (await encodeCanvas(c, 'jpg', 0.95)).arrayBuffer())); orient = 1; }
      }
    } else if ((ext === 'png' || f.type === 'image/png') && u8[0] === 0x89 && u8[1] === 0x50) {
      try { img = await pdf.embedPng(u8); } catch { const [c] = await decodeImage(f); img = await pdf.embedPng(new Uint8Array(await (await encodeCanvas(c, 'png')).arrayBuffer())); }
    } else {
      let c = f._canvas;
      if (!c) {
        const frames = await decodeImage(f, { allFrames: true });
        c = frames[0];
        for (let k = 1; k < frames.length; k++) files.splice(i + k, 0, { name: f.name, _canvas: frames[k] });
      }
      const alpha = hasAlpha(c);
      const enc = await encodeCanvas(c, alpha ? 'png' : 'jpg', 0.95);
      const b = new Uint8Array(await enc.arrayBuffer());
      img = alpha ? await pdf.embedPng(b) : await pdf.embedJpg(b);
    }
    w = img.width; h = img.height;
    const rot = orient === 6 ? -90 : orient === 8 ? 90 : orient === 3 ? 180 : 0;
    const dispW = rot === 90 || rot === -90 ? h : w, dispH = rot === 90 || rot === -90 ? w : h;
    let pw, ph;
    const size = opts.pageSize || 'a4';
    if (size === 'fit') { pw = dispW * 0.75 + margin * 2; ph = dispH * 0.75 + margin * 2; }
    else {
      [pw, ph] = PAGE[size] || PAGE.a4;
      const o = opts.orientation || 'auto';
      if ((o === 'auto' && dispW > dispH) || o === 'landscape') [pw, ph] = [ph, pw];
    }
    const page = pdf.addPage([pw, ph]);
    const s = Math.min((pw - margin * 2) / dispW, (ph - margin * 2) / dispH);
    const bw = dispW * s, bh = dispH * s; // displayed box
    const X = (pw - bw) / 2, Y = (ph - bh) / 2;
    const dw = w * s, dh = h * s; // drawn (raw) size
    if (rot === 0) page.drawImage(img, { x: X, y: Y, width: dw, height: dh });
    else if (rot === -90) page.drawImage(img, { x: X, y: Y + dw, width: dw, height: dh, rotate: degrees(-90) });
    else if (rot === 90) page.drawImage(img, { x: X + dh, y: Y, width: dw, height: dh, rotate: degrees(90) });
    else page.drawImage(img, { x: X + dw, y: Y + dh, width: dw, height: dh, rotate: degrees(180) });
    progress((i + 1) / files.length, `Image ${i + 1} of ${files.length}`);
  }
  const bytes = await pdf.save({ useObjectStreams: true });
  const name = inputFiles.length === 1 ? baseName(inputFiles[0].name) + '.pdf' : 'images-combined.pdf';
  return { blob: new Blob([bytes], { type: 'application/pdf' }), name, note: `${pdf.getPageCount()} pages` };
}

/* ---------------- compress PDF (keeps text sharp) ---------------- */
function pngUnfilter(data, w, h, bpp, bpcBytesPerRow) {
  // PNG predictors (DecodeParms /Predictor >= 10): every row starts with a filter-type byte
  const stride = bpcBytesPerRow; const out = new Uint8Array(stride * h);
  let ip = 0;
  for (let y = 0; y < h; y++) {
    const ft = data[ip++]; const row = y * stride; const prev = row - stride;
    for (let x = 0; x < stride; x++) {
      const raw = data[ip++];
      const a = x >= bpp ? out[row + x - bpp] : 0, b = y ? out[prev + x] : 0, c = y && x >= bpp ? out[prev + x - bpp] : 0;
      let v;
      switch (ft) {
        case 0: v = raw; break;
        case 1: v = raw + a; break;
        case 2: v = raw + b; break;
        case 3: v = raw + ((a + b) >> 1); break;
        case 4: { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v = raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); break; }
        default: throw new Error('bad PNG filter');
      }
      out[row + x] = v & 255;
    }
  }
  return out;
}

export async function compressPdf(file, opts, progress) {
  const { PDFDocument, PDFName, PDFRawStream, PDFNumber, PDFArray, PDFDict, PDFRef, PDFString, PDFHexString } = await pdfLib();
  const level = opts.level || 'recommended';
  if (level === 'scan') return rasterCompress(file, opts, progress);
  const cfg = { light: { maxSide: 2600, q: 0.85 }, recommended: { maxSide: 1800, q: 0.72 }, strong: { maxSide: 1200, q: 0.55 } }[level] || { maxSide: 1800, q: 0.72 };
  const gray = !!opts.grayscale;
  const src = new Uint8Array(await file.arrayBuffer());
  let pdf;
  try { pdf = await PDFDocument.load(src, { ignoreEncryption: false, updateMetadata: false }); }
  catch (e) { throw new UserError(/encrypt/i.test(e.message) ? 'This PDF is password-protected. Use the Unlock PDF tool first, then compress it.' : 'This PDF could not be read: ' + e.message); }
  const pako = (await import('pako')).default;
  const ctx = pdf.context; const N = (n) => PDFName.of(n);
  const lk = (x) => (x instanceof PDFRef ? ctx.lookup(x) : x);
  const num = (x) => { x = lk(x); return x instanceof PDFNumber ? x.asNumber() : null; };
  const streamBytes = (st) => {
    const f = lk(st.dict.get(N('Filter')));
    const fn = f instanceof PDFArray ? (f.size() === 1 ? lk(f.get(0)) : null) : f;
    if (!fn) return st.contents;
    if (fn === N('FlateDecode')) return pako.inflate(st.contents);
    throw new Error('unsupported filter');
  };
  /* colour space -> { comps, kind: rgb|gray|indexed, palette } or null (keep untouched) */
  const resolveCS = (csObj) => {
    const cs = lk(csObj);
    if (cs === N('DeviceRGB')) return { comps: 3, kind: 'rgb' };
    if (cs === N('DeviceGray')) return { comps: 1, kind: 'gray' };
    if (cs instanceof PDFArray && cs.size() >= 2) {
      const fam = lk(cs.get(0));
      if (fam === N('CalRGB')) return { comps: 3, kind: 'rgb' };
      if (fam === N('CalGray')) return { comps: 1, kind: 'gray' };
      if (fam === N('ICCBased')) { const st = lk(cs.get(1)); const n = st && st.dict ? num(st.dict.get(N('N'))) : null; return n === 3 ? { comps: 3, kind: 'rgb' } : n === 1 ? { comps: 1, kind: 'gray' } : null; }
      if (fam === N('Indexed') && cs.size() === 4) {
        const base = resolveCS(cs.get(1)); const hival = num(cs.get(2)); const lut = lk(cs.get(3));
        if (!base || base.kind === 'indexed' || hival == null) return null;
        let bytes = null;
        if (lut instanceof PDFString || lut instanceof PDFHexString) bytes = lut.asBytes();
        else if (lut && lut.contents) bytes = streamBytes(lut);
        if (!bytes || bytes.length < (hival + 1) * base.comps) return null;
        return { comps: 1, kind: 'indexed', base, palette: bytes };
      }
    }
    return null;
  };
  const objs = ctx.enumerateIndirectObjects();
  const images = objs.filter(([, o]) => o instanceof PDFRawStream && lk(o.dict.get(N('Subtype'))) === N('Image'));
  // soft masks / masks of other images stay lossless (transparency edges must not get JPEG artefacts)
  const maskRefs = new Set();
  for (const [, o] of images) for (const k of ['SMask', 'Mask']) { const m = o.dict.get(N(k)); if (m instanceof PDFRef) maskRefs.add(m.toString()); }
  let done = 0, replaced = 0;
  for (const [ref, stream] of images) {
    done++;
    if (done % 3 === 0) progress(0.85 * done / images.length, `Optimising image ${done} of ${images.length}`);
    if (maskRefs.has(ref.toString())) continue;
    try {
      const d = stream.dict;
      const filter = lk(d.get(N('Filter')));
      const fname = filter instanceof PDFArray ? (filter.size() === 1 ? lk(filter.get(0)) : null) : filter;
      const w = num(d.get(N('Width'))), h = num(d.get(N('Height'))), bpc = num(d.get(N('BitsPerComponent')));
      if (!w || !h || w * h < 40000) continue; // tiny images – not worth it
      if (d.get(N('ImageMask')) || lk(d.get(N('Mask'))) instanceof PDFArray || d.get(N('Decode'))) continue;
      const cs = resolveCS(d.get(N('ColorSpace')));
      if (!cs) continue; // CMYK, Lab, DeviceN… kept untouched for exact colour
      let canvas = null; let isPhoto = true;
      if (fname === N('DCTDecode')) {
        if (cs.kind === 'indexed') continue;
        const bmp = await createImageBitmap(new Blob([stream.contents], { type: 'image/jpeg' }));
        canvas = makeCanvas(bmp.width, bmp.height); canvas.getContext('2d').drawImage(bmp, 0, 0); bmp.close?.();
      } else if (fname === N('FlateDecode')) {
        let raw = pako.inflate(stream.contents);
        const dp = lk(d.get(N('DecodeParms'))); const pred = dp instanceof PDFDict ? num(dp.get(N('Predictor'))) || 1 : 1;
        const bitsPerPx = cs.comps * bpc; const rowBytes = Math.ceil((w * bitsPerPx) / 8);
        if (pred >= 10) raw = pngUnfilter(raw, w, h, Math.max(1, bitsPerPx >> 3), rowBytes);
        else if (pred === 2) { if (bpc !== 8) continue; for (let y = 0; y < h; y++) for (let x = cs.comps; x < rowBytes; x++) raw[y * rowBytes + x] = (raw[y * rowBytes + x] + raw[y * rowBytes + x - cs.comps]) & 255; }
        else if (pred !== 1) continue;
        if (raw.length < rowBytes * h) continue;
        if (cs.kind !== 'indexed' && bpc !== 8) continue;
        if (cs.kind === 'indexed' && ![1, 2, 4, 8].includes(bpc)) continue;
        const rgba = new Uint8ClampedArray(w * h * 4);
        const pal = cs.palette, bc = cs.kind === 'indexed' ? cs.base.comps : 0;
        for (let y = 0; y < h; y++) {
          const ro = y * rowBytes;
          for (let x = 0; x < w; x++) {
            const j = (y * w + x) * 4;
            if (cs.kind === 'rgb') { const i = ro + x * 3; rgba[j] = raw[i]; rgba[j + 1] = raw[i + 1]; rgba[j + 2] = raw[i + 2]; }
            else if (cs.kind === 'gray') { const v = raw[ro + x]; rgba[j] = rgba[j + 1] = rgba[j + 2] = v; }
            else {
              let idx;
              if (bpc === 8) idx = raw[ro + x]; else { const bit = x * bpc; idx = (raw[ro + (bit >> 3)] >> (8 - bpc - (bit & 7))) & ((1 << bpc) - 1); }
              const p = idx * bc;
              if (bc === 3) { rgba[j] = pal[p]; rgba[j + 1] = pal[p + 1]; rgba[j + 2] = pal[p + 2]; } else { rgba[j] = rgba[j + 1] = rgba[j + 2] = pal[p]; }
            }
            rgba[j + 3] = 255;
          }
        }
        // graphics (logos, charts, screenshots of text) stay lossless – only photos become JPEG
        const seen = new Set(); const step = Math.max(1, Math.floor((w * h) / 20000));
        for (let k = 0; k < w * h && seen.size <= 1500; k += step) seen.add((rgba[k * 4] << 16) | (rgba[k * 4 + 1] << 8) | rgba[k * 4 + 2]);
        isPhoto = seen.size > 1500;
        if (!isPhoto) continue;
        canvas = makeCanvas(w, h); canvas.getContext('2d').putImageData(new ImageData(rgba, w, h), 0, 0);
      } else continue;
      let cw = canvas.width, chh = canvas.height;
      const s = Math.min(1, cfg.maxSide / Math.max(cw, chh));
      let target = canvas;
      if (s < 1) { cw = Math.round(cw * s); chh = Math.round(chh * s); target = makeCanvas(cw, chh); const c2 = target.getContext('2d'); c2.imageSmoothingQuality = 'high'; c2.drawImage(canvas, 0, 0, cw, chh); }
      const toGray = gray || cs.kind === 'gray' || (cs.kind === 'indexed' && cs.base.kind === 'gray');
      if (toGray) {
        const c2 = target.getContext('2d'); const id = c2.getImageData(0, 0, cw, chh); const px = id.data;
        for (let i = 0; i < px.length; i += 4) { const v = Math.round(px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114); px[i] = px[i + 1] = px[i + 2] = v; } c2.putImageData(id, 0, 0);
      }
      const jpg = new Uint8Array(await (await encodeCanvas(target, 'jpg', cfg.q)).arrayBuffer());
      if (jpg.length >= stream.contents.length * 0.92 && !gray) continue; // no meaningful gain
      const nd = PDFDict.withContext(ctx);
      for (const [k, v] of d.entries()) {
        const key = k.asString();
        if (['/Filter', '/DecodeParms', '/Length', '/Width', '/Height', '/BitsPerComponent', '/ColorSpace', '/Intent'].includes(key)) continue;
        nd.set(k, v);
      }
      nd.set(N('Type'), N('XObject')); nd.set(N('Subtype'), N('Image'));
      nd.set(N('Width'), PDFNumber.of(cw)); nd.set(N('Height'), PDFNumber.of(chh));
      nd.set(N('BitsPerComponent'), PDFNumber.of(8));
      nd.set(N('ColorSpace'), N(toGray ? 'DeviceGray' : 'DeviceRGB'));
      nd.set(N('Filter'), N('DCTDecode'));
      nd.set(N('Length'), PDFNumber.of(jpg.length));
      // a grayscale JPEG from a canvas is still 3-channel: re-encode as true 1-channel is not possible in browsers, so keep RGB colourspace
      if (toGray) nd.set(N('ColorSpace'), N('DeviceRGB'));
      ctx.assign(ref, PDFRawStream.of(nd, jpg));
      replaced++;
      canvas.width = canvas.height = 0;
    } catch { /* leave image as is */ }
  }
  progress(0.92, 'Rebuilding PDF');
  const bytes = await pdf.save({ useObjectStreams: true, addDefaultPage: false });
  progress(1);
  if (bytes.length >= src.length) {
    return { blob: file, name: file.name, note: 'This PDF is already well optimised – the original is smaller, so it was kept unchanged.' };
  }
  return { blob: new Blob([bytes], { type: 'application/pdf' }), name: baseName(file.name) + '-compressed.pdf', note: `${replaced} image${replaced === 1 ? '' : 's'} optimised${gray ? ' · black & white' : ''} · text & vectors untouched` };
}

/* "Extreme" mode for scanned documents: every page becomes one optimised image */
async function rasterCompress(file, opts, progress) {
  const { PDFDocument } = await pdfLib();
  const doc = await openPdf(file, opts.password);
  const out = await PDFDocument.create(); out.setProducer('FileFlux by Praveen Kumar');
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p); const vp = page.getViewport({ scale: 1 });
    const c = await renderPage(page, pageScale(page, 150));
    if (opts.grayscale) { const g = c.getContext('2d'); const id = g.getImageData(0, 0, c.width, c.height); const px = id.data; for (let i = 0; i < px.length; i += 4) { const v = Math.round(px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114); px[i] = px[i + 1] = px[i + 2] = v; } g.putImageData(id, 0, 0); }
    const jpg = await out.embedJpg(new Uint8Array(await (await encodeCanvas(c, 'jpg', 0.7)).arrayBuffer()));
    const pg = out.addPage([vp.width, vp.height]); pg.drawImage(jpg, { x: 0, y: 0, width: vp.width, height: vp.height });
    c.width = c.height = 0; page.cleanup();
    progress(p / doc.numPages, `Page ${p} of ${doc.numPages}`);
  }
  await closeDoc(doc);
  const bytes = await out.save({ useObjectStreams: true });
  if (bytes.length >= file.size) return { blob: file, name: file.name, note: 'The original is already smaller – kept unchanged.' };
  return { blob: new Blob([bytes], { type: 'application/pdf' }), name: baseName(file.name) + '-compressed.pdf', note: 'Scan mode: pages stored as optimised images (text is no longer selectable)' };
}
