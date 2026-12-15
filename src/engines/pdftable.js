/* FileFlux – PDF (or scanned page / photo) → Excel / CSV.
   Text PDFs: exact text from the PDF itself (no guessing) + drawn grid lines → tables.
   Scanned pages & photos: OCR word boxes + grid lines found in the image.
   Text whose font has no readable character map (common in Indian government PDFs) is re-read with OCR.
   Designed & developed by Praveen Kumar. */
import { baseName, extOf, UserError } from './util.js';
import { extractPage, typeTable, csvValue } from './tablecore.js';
import { buildXlsx, csvText } from './xlsxwrite.js';
import { makeCanvas } from './image.js';

/* ---------- PDF text layer → lines of fragments ---------- */
function splitSpaced(it) {
  // monospace reports hide column gaps as runs of spaces inside one text item
  const s = it.str;
  if (!it.w || !/\S {2,}\S/.test(s)) return [it];
  const cw = it.w / s.length; const out = []; const re = /\S+(?: \S+)*/g; let m;
  while ((m = re.exec(s))) out.push({ ...it, str: m[0], x: it.x + m.index * cw, w: m[0].length * cw });
  return out;
}
export function linesFromPdf(plines) {
  const out = [];
  for (const l of plines) {
    const items = l.items.filter((it) => !it.rot).flatMap(splitSpaced).sort((a, b) => a.x - b.x);
    const frags = []; let cur = null; let sp = false;
    for (const it of items) {
      if (!it.str && !it.bad) continue; // undecodable glyphs arrive as empty items: keep their place so OCR can read them
      if (it.str && !it.str.trim()) { sp = true; continue; }
      const gap = cur ? it.x - cur.x1 : Infinity;
      if (cur && gap < Math.min(cur.size, it.size) * 0.22 && gap > -Math.min(cur.size, it.size)) {
        // a real space always leaves a gap; zero-width space items between glyph runs are ignored
        const space = gap > it.size * 0.12 && !/\s$/.test(cur.text) && !/^\s/.test(it.str);
        cur.text += (space ? ' ' : '') + it.str; cur.x1 = Math.max(cur.x1, it.x + it.w); cur.bold = cur.bold && it.bold; cur.broken = cur.broken || it.broken; cur.bad += it.bad || 0;
      } else { cur = { x0: it.x, x1: it.x + it.w, y: it.y, size: it.size, text: it.str, bold: it.bold, broken: it.broken, bad: it.bad || 0 }; frags.push(cur); }
      sp = false;
    }
    for (const f of frags) f.text = f.text.replace(/\s+/g, ' ').trim();
    const fs = frags.filter((f) => f.text || f.broken);
    if (fs.length) out.push({ y: l.y, size: Math.max(...fs.map((f) => f.size)), frags: fs });
  }
  return out;
}

/* ---------- OCR words → lines of fragments (points) ---------- */
// specks and stray marks that OCR reads as tiny "words"
const junk = (w) => { const t = w.text; if (/^[\p{M}\p{P}\p{S}]+$/u.test(t) && !/^[₹$€£%#&@*+=-]$/.test(t)) return true; if (t.length <= 2 && w.conf < 60 && !/^[\p{L}\p{N}]+$/u.test(t)) return true; if (/^[\d.,%()₹$-]+$/.test(t)) return w.conf < 15; return w.conf < 40 && t.length <= 2; };
export function linesFromWords(words, k) {
  const ws = words.filter((w) => !junk(w)).map((w) => ({ ...w, size: Math.max(4, (w.lineH || (w.y1 - w.y0)) / 0.85) * k, x0: w.x0 * k, x1: w.x1 * k, y: w.base * k })).sort((a, b) => a.y - b.y);
  const lines = [];
  for (const w of ws) {
    const l = lines.find((x) => Math.abs(x.y - w.y) < Math.min(x.size, w.size) * 0.45);
    if (l) { l.w.push(w); l.y = (l.y * (l.w.length - 1) + w.y) / l.w.length; l.size = Math.max(l.size, w.size); } else lines.push({ y: w.y, size: w.size, w: [w] });
  }
  return lines.sort((a, b) => a.y - b.y).map((l) => {
    const sorted = l.w.sort((a, b) => a.x0 - b.x0); const frags = []; let cur = null;
    for (const w of sorted) {
      if (cur && w.x0 - cur.x1 < w.size * 0.6) { cur.text += ' ' + w.text; cur.x1 = w.x1; cur.bold = cur.bold && w.bold; }
      else { cur = { x0: w.x0, x1: w.x1, y: l.y, size: w.size, text: w.text, bold: w.bold }; frags.push(cur); }
    }
    return { y: l.y, size: l.size, frags };
  });
}

/* ---------- straighten a tilted scan (projection profile: rows of text/lines are sharpest when level) ---------- */
export function deskew(canvas) {
  const W = canvas.width, H = canvas.height; const sc = Math.min(1, 900 / W);
  const w = Math.max(1, Math.round(W * sc)), h = Math.max(1, Math.round(H * sc));
  const small = makeCanvas(w, h); const sctx = small.getContext('2d', { willReadFrequently: true });
  sctx.fillStyle = '#fff'; sctx.fillRect(0, 0, w, h); sctx.drawImage(canvas, 0, 0, w, h);
  const d = sctx.getImageData(0, 0, w, h).data; const xs = [], ys = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const j = (y * w + x) * 4; if (d[j] * 0.3 + d[j + 1] * 0.59 + d[j + 2] * 0.11 < 160) { xs.push(x - w / 2); ys.push(y); } }
  if (xs.length < 200) return { canvas, angle: 0 };
  const score = (deg) => { const t = Math.tan((deg * Math.PI) / 180); const bins = new Float64Array(h * 2 + 10); for (let i = 0; i < xs.length; i++) { const b = Math.round(ys[i] - xs[i] * t) + h; if (b >= 0 && b < bins.length) bins[b]++; } let s2 = 0; for (const v of bins) s2 += v * v; return s2; };
  let best = 0, bs = score(0);
  for (let a = -4; a <= 4.001; a += 0.2) { const v = score(a); if (v > bs) { bs = v; best = a; } }
  for (let a = best - 0.2; a <= best + 0.2001; a += 0.02) { const v = score(a); if (v > bs) { bs = v; best = a; } }
  if (Math.abs(best) < 0.04) return { canvas, angle: 0 };
  const out = makeCanvas(W, H); const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.translate(W / 2, H / 2); ctx.rotate((-best * Math.PI) / 180); ctx.drawImage(canvas, -W / 2, -H / 2); ctx.setTransform(1, 0, 0, 1, 0, 0);
  return { canvas: out, angle: best };
}

/* ---------- ruling lines in a scanned image (table borders) ---------- */
export function imageRules(canvas, k, erase = false) {
  const W = canvas.width, H = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const d = ctx.getImageData(0, 0, W, H).data;
  const dark = new Uint8Array(W * H);
  // thin grey grid lines get lighter when scanned – anything clearly darker than paper counts
  for (let i = 0, j = 0; i < dark.length; i++, j += 4) dark[i] = (d[j] * 0.3 + d[j + 1] * 0.59 + d[j + 2] * 0.11) < 200 ? 1 : 0;
  const minH = Math.max(40, W * 0.05), minV = Math.max(30, H * 0.012);
  const runsH = [], runsV = [];
  for (let y = 0; y < H; y++) { let x = 0; const o = y * W; while (x < W) { if (!dark[o + x]) { x++; continue; } let e = x; let miss = 0; while (e + 1 < W && (dark[o + e + 1] || (miss < 2 && ++miss))) { if (dark[o + e + 1]) miss = 0; e++; } if (e - x >= 24) runsH.push({ y, x0: x, x1: e }); x = e + 1; } }
  for (let x = 0; x < W; x++) { let y = 0; while (y < H) { if (!dark[y * W + x]) { y++; continue; } let e = y; let miss = 0; while (e + 1 < H && (dark[(e + 1) * W + x] || (miss < 2 && ++miss))) { if (dark[(e + 1) * W + x]) miss = 0; e++; } if (e - y >= 18) runsV.push({ x, y0: y, y1: e }); y = e + 1; } }
  // join runs of neighbouring rows/columns (line thickness, slight skew)
  const join = (runs, pos, a, b, minLen) => {
    runs.sort((p, q) => p[pos] - q[pos] || p[a] - q[a]);
    const segs = [];
    for (const r of runs) {
      const s = segs.find((g) => r[pos] - g.last <= 3 && r[a] <= g[b] + 6 && r[b] >= g[a] - 6);
      if (s) { s[a] = Math.min(s[a], r[a]); s[b] = Math.max(s[b], r[b]); s.sum += r[pos]; s.n++; s.last = r[pos]; s.th = r[pos] - s.first + 1; }
      else segs.push({ [a]: r[a], [b]: r[b], sum: r[pos], n: 1, last: r[pos], first: r[pos], th: 1 });
    }
    return segs.filter((s) => s[b] - s[a] >= minLen && s.th <= 16);
  };
  const hs = join(runsH, 'y', 'x0', 'x1', minH), vs = join(runsV, 'x', 'y0', 'y1', minV);
  if (erase) {
    // paint the lines white so the text reader does not see them as | l I _ characters
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#fff';
    for (const s of hs) ctx.fillRect(s.x0 - 1, s.first - 2, s.x1 - s.x0 + 3, s.th + 4);
    for (const s of vs) ctx.fillRect(s.first - 2, s.y0 - 1, s.th + 4, s.y1 - s.y0 + 3);
    ctx.restore();
  }
  const h = hs.map((s) => ({ y: (s.sum / s.n) * k, x1: s.x0 * k, x2: s.x1 * k }));
  const v = vs.map((s) => ({ x: (s.sum / s.n) * k, y1: s.y0 * k, y2: s.y1 * k }));
  return { h, v, scan: true };
}

/* ---------- Indic text whose glyphs were silently dropped by the PDF's character map ----------
   The PDF says how wide the text is; if the decoded letters need clearly less room, letters are missing. */
const INDIC = /[\u0900-\u0DFF\u1C50-\u1C7F\uABC0-\uABFF]/;
export async function flagLostGlyphs(lines) {
  const frs = lines.flatMap((l) => l.frags.filter((f) => !f.broken && INDIC.test(f.text) && f.x1 - f.x0 > f.size * 2));
  if (!frs.length) return;
  try { await document.fonts.load('16px "Noto Sans Devanagari Variable"', 'क'); } catch { /* system font */ }
  const ctx = makeCanvas(8, 8).getContext('2d');
  for (const f of frs) {
    ctx.font = `${f.size}px "Noto Sans Devanagari Variable","Nirmala UI","Mangal",sans-serif`;
    const need = ctx.measureText(f.text).width, has = f.x1 - f.x0;
    if (need < has * 0.8) { f.broken = true; f.bad = Math.max(2, Math.round((has - need) / (f.size * 0.5))); }
  }
}

/* ---------- re-read text whose font has no character map ---------- */
/** OCR text is accepted only when it keeps (almost) every readable character of the PDF text, in order,
    and adds no more than the characters that were lost – so OCR can fill gaps but never rewrite good text. */
function agrees(pdfText, ocrText, lost) {
  const a = [...pdfText.replace(/\s+/g, '')], b = [...ocrText.replace(/\s+/g, '')];
  if (!a.length) return b.length > 0 && b.length <= lost * 3 + 4;
  if (b.length > a.length + lost * 2 + 1) return false;
  let prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) { const cur = [0]; for (let j = 1; j <= b.length; j++) cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]); prev = cur; }
  return prev[b.length] >= a.length * 0.85;
}
export async function repairBroken(lines, page, langs) {
  // only text that really lost characters (not a lone invisible control code next to readable letters)
  const bad = lines.flatMap((l) => l.frags.filter((f) => f.broken && (f.bad >= 2 || !/[\p{L}\p{N}]/u.test(f.text))));
  if (!bad.length) { for (const l of lines) for (const f of l.frags) f.text = f.text.replace(/\uFFFD/g, ''); return 0; }
  const { renderPageForOcr } = await import('./pdf.js');
  const { ocrLine } = await import('./ocr.js');
  const { canvas, widthPt } = await renderPageForOcr(page);
  const s = canvas.width / widthPt; let fixed = 0;
  for (const f of bad.slice(0, 400)) {
    const x = Math.max(0, Math.floor((f.x0 - f.size * 0.3) * s)), y = Math.max(0, Math.floor((f.y - f.size * 1.05) * s));
    const w = Math.min(canvas.width - x, Math.ceil((f.x1 - f.x0 + f.size * 0.6) * s)), h = Math.min(canvas.height - y, Math.ceil(f.size * 1.45 * s));
    if (w < 4 || h < 4) continue;
    const pad = Math.round(h * 0.4);
    const c = makeCanvas(w + pad * 2, h + pad * 2); const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(canvas, x, y, w, h, pad, pad, w, h);
    try {
      const r = await ocrLine(c, langs);
      if (r.text && r.conf > 45 && agrees(f.text.replace(/\uFFFD/g, ''), r.text, f.bad)) { f.text = r.text; f.broken = false; fixed++; }
    } catch { /* keep the PDF text */ }
  }
  canvas.width = canvas.height = 0;
  for (const f of bad) if (f.broken) f.text = f.text.replace(/�/g, '').trim();
  return fixed;
}

/* ---------- sheet building ---------- */
function tableToRows(t, opts) {
  const typed = typeTable(t, opts);
  return typed.map((row, ri) => row.map((c) => {
    if (!c) return { v: '', border: true };
    const head = ri < t.header;
    const long = typeof c.v === 'string' && c.v.length > 60;
    return { ...c, head, bold: head || c.bold, border: true, wrap: long || undefined, valign: long ? 'top' : undefined };
  }));
}
function textRow(b) { return b.cells.map((c) => ({ v: c.text, bold: c.bold || undefined })); }

/** Joins a table that continues on the next page (same columns; a repeated header row is removed) */
function sameCols(a, b) {
  if (a.ncols !== b.ncols) return false;
  if (a.colX && b.colX && a.colX.length === b.colX.length) { let off = 0; for (let i = 0; i < a.colX.length; i++) off = Math.max(off, Math.abs(a.colX[i] - b.colX[i])); if (off <= 12) return true; }
  const ha = a.header ? a.rows[0].map((c) => (c ? c.text : '')).join('|') : null, hb = b.header ? b.rows[0].map((c) => (c ? c.text : '')).join('|') : null;
  return !!ha && ha === hb;
}
function joinTables(a, b) {
  const headA = a.rows.slice(0, a.header).map((r) => r.map((c) => (c ? c.text : '')).join('|')).join('\n');
  const headB = b.rows.slice(0, b.header).map((r) => r.map((c) => (c ? c.text : '')).join('|')).join('\n');
  const skip = b.header && headA === headB ? b.header : 0;
  const off = a.rows.length - skip;
  return { ...a, rows: [...a.rows, ...b.rows.slice(skip)], merges: [...(a.merges || []), ...(b.merges || []).filter((m) => m.r >= skip).map((m) => ({ ...m, r: m.r + off }))], bottom: b.bottom, pages: (a.pages || 1) + 1 };
}

export async function pdfToExcel(file, opts, progress) {
  const ext = extOf(file.name);
  const langs = ['eng', 'hin'];
  const pages = [];
  let ocrPages = 0, repaired = 0;
  if (ext === 'pdf') {
    const { openPdf, pageLines, pageRules, renderPageForOcr, closeDoc } = await import('./pdf.js');
    const doc = await openPdf(file, opts.password);
    const n = doc.numPages;
    for (let p = 1; p <= n; p++) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const step = (x, m) => progress((p - 1 + x) / n * 0.95, `${m} – page ${p} of ${n}`);
      step(0.05, 'Reading');
      const { lines: pl, width } = await pageLines(page, true);
      let lines = linesFromPdf(pl);
      let rules = await pageRules(page, vp);
      if (opts.ocr !== false) await flagLostGlyphs(lines);
      if (opts.ocr !== false && lines.some((l) => l.frags.some((f) => f.broken))) { step(0.4, 'Fixing unreadable text'); repaired += await repairBroken(lines, page, langs); }
      const chars = lines.reduce((a, l) => a + l.frags.reduce((b, f) => b + f.text.length, 0), 0);
      if (chars < 3 && opts.ocr !== false) {
        const { ocrWords } = await import('./ocr.js');
        const rendered = await renderPageForOcr(page);
        const { canvas } = deskew(rendered.canvas);
        const k = rendered.widthPt / canvas.width;
        rules = imageRules(canvas, k, true);
        const r = await ocrWords(canvas, langs, (x, m) => step(0.1 + x * 0.85, m));
        lines = linesFromWords(r.words, k);
        canvas.width = canvas.height = 0; rendered.canvas.width = rendered.canvas.height = 0; if (lines.length) ocrPages++;
      }
      pages.push({ p, blocks: extractPage(lines, rules, width, !!rules.scan) });
      page.cleanup();
    }
    await closeDoc(doc);
  } else {
    // photo / scan of a table
    if (opts.ocr === false) throw new UserError('Photos need text recognition – turn on “Read scanned pages (OCR)”.');
    const { decodeImage } = await import('./image.js');
    const { ocrWords } = await import('./ocr.js');
    const frames = await decodeImage(file, { allFrames: true });
    for (let i = 0; i < frames.length; i++) {
      const { canvas: c } = deskew(frames[i]); const k = 72 / 150;
      const rules = imageRules(c, k, true);
      const r = await ocrWords(c, langs, (x, m) => progress((i + x) / frames.length * 0.95, frames.length > 1 ? `${m} – page ${i + 1}` : m));
      const lines = linesFromWords(r.words, k);
      pages.push({ p: i + 1, blocks: extractPage(lines, rules, c.width * k, true) });
      if (lines.length) ocrPages++;
    }
  }
  progress(0.96, 'Building the spreadsheet');
  const hasAny = pages.some((p) => p.blocks.length);
  if (!hasAny) throw new UserError(opts.ocr === false ? 'No text found – this looks like a scanned PDF. Turn on “Read scanned pages (OCR)”.' : 'No text or tables were found in this file.');

  let mode = opts.layout || 'tables';
  let tables = [];
  for (const pg of pages) for (const b of pg.blocks) if (b.type === 'table') tables.push({ ...b.table, page: pg.p });
  // tables that continue on the next page become one table
  if (mode === 'tables' && opts.join !== false) {
    const joined = [];
    for (const t of tables) { const last = joined[joined.length - 1]; if (last && t.page === (last.lastPage || last.page) + 1 && sameCols(last, t) && isFirstTable(pages, t) && isLastTable(pages, last)) { const j = joinTables(last, t); j.lastPage = t.page; joined[joined.length - 1] = j; } else joined.push(t); }
    tables = joined;
  }
  if (mode === 'tables' && !tables.length) mode = 'page'; // no table anywhere – keep every line, one row each
  const sheets = [];
  if (mode === 'tables') {
    tables.forEach((t, i) => {
      const rows = tableToRows(t, opts);
      const single = t.header === 1 && !(t.merges || []).some((m) => m.r === 0);
      sheets.push({ name: tables.length === 1 ? baseName(file.name).slice(0, 31) : `Table ${i + 1} (p${t.page}${t.lastPage && t.lastPage !== t.page ? '-' + t.lastPage : ''})`, rows, merges: t.merges, freeze: t.header || 0, filter: single && rows.length > 1 ? { r0: 0, c0: 0, r1: rows.length - 1, c1: t.ncols - 1 } : null, table: t });
    });
  } else {
    const perPage = mode === 'page';
    let cur = null;
    for (const pg of pages) {
      if (!cur || perPage) { cur = { name: perPage ? `Page ${pg.p}` : baseName(file.name).slice(0, 31), rows: [], merges: [] }; sheets.push(cur); }
      else if (cur.rows.length) cur.rows.push([]);
      let prevY = null;
      for (const b of pg.blocks) {
        if (prevY !== null && (b.type === 'table' || b.y - prevY > (b.size || 12) * 2.6)) cur.rows.push([]);
        if (b.type === 'table') {
          const off = cur.rows.length;
          cur.rows.push(...tableToRows(b.table, opts));
          cur.merges.push(...(b.table.merges || []).map((m) => ({ ...m, r: m.r + off })));
          cur.rows.push([]); prevY = null;
        } else { cur.rows.push(textRow(b)); prevY = b.y + (b.size || 12); }
      }
      while (cur.rows.length && !cur.rows[cur.rows.length - 1].length) cur.rows.pop();
    }
  }
  const nTables = mode === 'tables' ? tables.length : pages.reduce((a, p) => a + p.blocks.filter((b) => b.type === 'table').length, 0);
  const rowsOut = sheets.reduce((a, s) => a + s.rows.filter((r) => r.length).length, 0);
  const note = [mode === 'tables' ? `${nTables} table${nTables === 1 ? '' : 's'}` : `${nTables} table${nTables === 1 ? '' : 's'} + text`, `${rowsOut.toLocaleString()} rows`, `${pages.length} page${pages.length === 1 ? '' : 's'}`, ocrPages ? `${ocrPages} scanned page${ocrPages === 1 ? '' : 's'} read with OCR` : '', repaired ? `${repaired} unreadable text piece${repaired === 1 ? '' : 's'} fixed with OCR` : ''].filter(Boolean).join(' · ');
  progress(1);
  if (opts.format === 'csv') {
    const typed = opts.values !== 'text';
    const delim = opts.delimiter || ',';
    const files = sheets.map((s) => {
      // merged cells: the value goes in the first cell, like Excel's own CSV export
      const txt = csvText(s.rows.map((r) => r.map((c) => (c ? csvValue(c, typed) : ''))), delim);
      return new Blob([(opts.bom !== false ? '﻿' : '') + txt], { type: 'text/csv;charset=utf-8' });
    });
    const base = baseName(file.name);
    const outs = files.map((blob, i) => ({ blob, name: files.length === 1 ? `${base}.csv` : `${base}-${sheets[i].name.replace(/[^\w.-]+/g, '-').replace(/-+$/, '').toLowerCase()}.csv`, note: i === 0 ? note : `${sheets[i].rows.length} rows` }));
    return outs.length === 1 ? outs[0] : outs;
  }
  const blob = buildXlsx(sheets, { title: baseName(file.name) });
  return { blob, name: baseName(file.name) + '.xlsx', note };
}
function isFirstTable(pages, t) { const pg = pages.find((p) => p.p === t.page); const bs = pg.blocks.filter((b) => b.type === 'table'); return bs[0] && bs[0].table.top === t.top; }
function isLastTable(pages, t) { const pg = pages.find((p) => p.p === (t.lastPage || t.page)); const bs = pg.blocks.filter((b) => b.type === 'table'); const last = bs[bs.length - 1]; return last && (last.table.bottom === t.bottom); }
