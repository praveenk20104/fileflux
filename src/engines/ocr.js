/* FileFlux OCR – Tesseract (LSTM "best" models, English + Hindi) running fully in the browser.
   Designed & developed by Praveen Kumar. */
import { baseName, extOf, UserError } from './util.js';
import { decodeImage, makeCanvas } from './image.js';

const V = (import.meta.env.BASE_URL || '/') + 'vendor/tesseract/';
const abs = (u) => new URL(u, location.href).href.replace(/\/$/, '');
const workers = new Map();
let logger = null;

async function getWorker(langs) {
  const key = langs.join('+');
  if (!workers.has(key)) {
    workers.set(key, (async () => {
      const T = await import('tesseract.js');
      const createWorker = T.createWorker || T.default.createWorker;
      return createWorker(langs, 1, {
        workerPath: abs(V + 'worker.min.js'), corePath: abs(V + 'core'), langPath: abs(V + 'lang'),
        workerBlobURL: false, gzip: true, cacheMethod: 'write',
        logger: (m) => logger && logger(m),
      });
    })().catch((e) => { workers.delete(key); throw new UserError('The text-recognition engine could not start: ' + (e?.message || e)); }));
  }
  return workers.get(key);
}
export const langList = (v) => (v === 'eng' ? ['eng'] : v === 'hin' ? ['hin'] : ['eng', 'hin']);

/** Improves recognition: upscale small scans so letters are ~30 px tall, flatten transparency */
function prepare(canvas) {
  const longSide = Math.max(canvas.width, canvas.height);
  const s = longSide < 1400 ? Math.min(3, 2000 / longSide) : 1;
  const c = makeCanvas(Math.round(canvas.width * s), Math.round(canvas.height * s));
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high'; ctx.drawImage(canvas, 0, 0, c.width, c.height);
  return { c, s };
}

/** OCR a canvas. Returns { text, paragraphs:[{text, top, left, width, lineH, conf}], conf } in source-pixel units */
export async function ocrCanvas(canvas, langs, onProgress) {
  const { c, s } = prepare(canvas);
  const w = await getWorker(langs);
  logger = (m) => { if (m.status === 'recognizing text') onProgress?.(m.progress, 'Reading text'); else if (/load/.test(m.status)) onProgress?.(0, 'Loading language data'); };
  const { data } = await w.recognize(c, {}, { text: true, blocks: true });
  logger = null;
  const paragraphs = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) {
    const lines = (p.lines || []).filter((l) => l.text.trim() && (l.confidence ?? 100) > 20);
    if (!lines.length) continue;
    const text = lines.map((l) => l.text.replace(/\s+$/, '')).join(' ').replace(/\s+/g, ' ').trim();
    const hs = lines.map((l) => l.bbox.y1 - l.bbox.y0).sort((a, b2) => a - b2);
    paragraphs.push({ text, top: p.bbox.y0 / s, left: p.bbox.x0 / s, width: (p.bbox.x1 - p.bbox.x0) / s, lineH: hs[hs.length >> 1] / s, conf: p.confidence });
  }
  return { text: (data.text || '').replace(/\n{3,}/g, '\n\n').trim(), paragraphs, conf: data.confidence };
}

/** Word-level OCR (used for scanned tables). Returns words with boxes & baselines in source pixels. */
export async function ocrWords(canvas, langs, onProgress, psm = '6') {
  const { c, s } = prepare(canvas);
  const w = await getWorker(langs);
  logger = (m) => { if (m.status === 'recognizing text') onProgress?.(m.progress, 'Reading text'); else if (/load/.test(m.status)) onProgress?.(0, 'Loading language data'); };
  await w.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: '1' });
  let data;
  try { ({ data } = await w.recognize(c, {}, { blocks: true })); }
  finally { logger = null; await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '0' }); }
  const words = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    const bl = l.baseline || { x0: l.bbox.x0, y0: l.bbox.y1, x1: l.bbox.x1, y1: l.bbox.y1 };
    const lineH = l.bbox.y1 - l.bbox.y0;
    for (const wd of l.words || []) {
      const text = (wd.text || '').trim();
      if (!text || (wd.confidence ?? 100) < 25) continue;
      const cx = (wd.bbox.x0 + wd.bbox.x1) / 2;
      const base = bl.y0 + (bl.y1 - bl.y0) * ((cx - bl.x0) / ((bl.x1 - bl.x0) || 1));
      words.push({ text, x0: wd.bbox.x0 / s, x1: wd.bbox.x1 / s, y0: wd.bbox.y0 / s, y1: wd.bbox.y1 / s, base: base / s, lineH: lineH / s, conf: wd.confidence, bold: !!wd.is_bold });
    }
  }
  return { words, conf: data.confidence };
}
/** OCR one short line of text (e.g. a table cell whose PDF text cannot be decoded) */
export async function ocrLine(canvas, langs) {
  const w = await getWorker(langs);
  await w.setParameters({ tessedit_pageseg_mode: '7' });
  try { const { data } = await w.recognize(canvas); return { text: (data.text || '').replace(/\s+/g, ' ').trim(), conf: data.confidence }; }
  finally { await w.setParameters({ tessedit_pageseg_mode: '6' }); }
}

/* ---------------- OCR tool ---------------- */
export async function ocrFile(file, opts, progress) {
  const langs = langList(opts.lang);
  const pages = [];
  if (extOf(file.name) === 'pdf') {
    const { openPdf, renderPageForOcr } = await import('./pdf.js');
    const doc = await openPdf(file, opts.password);
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const { canvas, widthPt, heightPt } = await renderPageForOcr(page);
      const r = await ocrCanvas(canvas, langs, (x, m) => progress((p - 1 + x * 0.98) / doc.numPages, `${m} – page ${p} of ${doc.numPages}`));
      pages.push({ ...r, pxToPt: widthPt / canvas.width, widthPt, heightPt, canvas: opts.output === 'docx' ? canvas : null });
      if (opts.output !== 'docx') canvas.width = canvas.height = 0;
      page.cleanup();
    }
    try { await doc.destroy?.(); } catch { /* ignore */ }
  } else {
    const frames = await decodeImage(file, { allFrames: true });
    for (let i = 0; i < frames.length; i++) {
      const c = frames[i];
      const r = await ocrCanvas(c, langs, (x, m) => progress((i + x * 0.98) / frames.length, frames.length > 1 ? `${m} – page ${i + 1}` : m));
      pages.push({ ...r, pxToPt: 72 / 150, widthPt: c.width * 72 / 150, heightPt: c.height * 72 / 150 });
    }
  }
  const words = pages.reduce((a, p) => a + (p.text.match(/\S+/g) || []).length, 0);
  const conf = Math.round(pages.reduce((a, p) => a + (p.conf || 0), 0) / pages.length);
  // pictures without real text give a few low-confidence "words" – treat as no text
  if (!words || (conf < 55 && words < 15 * pages.length)) throw new UserError('No readable text was found. Try a sharper, straighter photo with good lighting.');
  const note = `${words.toLocaleString()} words · ${pages.length} page${pages.length > 1 ? 's' : ''} · ${conf}% confidence`;
  if (opts.output === 'docx') {
    const blob = await paragraphsToDocx(pages, baseName(file.name));
    progress(1);
    return { blob, name: baseName(file.name) + '.docx', note };
  }
  const text = pages.map((p) => p.text).join('\n\n');
  progress(1);
  return { blob: new Blob(['﻿' + text.replace(/\r?\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' }), name: baseName(file.name) + '.txt', note };
}

/** Builds an editable DOCX from OCR pages (used by OCR tool and PDF→Word for scanned PDFs) */
export async function paragraphsToDocx(pages, title) {
  const D = await import('docx');
  const tw = (pt) => Math.round(pt * 20);
  const sections = pages.map((pg) => {
    const sizes = pg.paragraphs.map((p) => p.lineH * pg.pxToPt / 1.25).sort((a, b) => a - b);
    const body = sizes[sizes.length >> 1] || 11;
    const children = pg.paragraphs.map((p, i) => {
      const sz = Math.max(8, Math.min(40, p.lineH * pg.pxToPt / 1.25));
      const heading = sz > body * 1.3 && p.text.length < 120;
      const gap = i ? Math.max(0, (p.top - pg.paragraphs[i - 1].top) * pg.pxToPt) : 0;
      void gap;
      return new D.Paragraph({
        heading: heading ? D.HeadingLevel.HEADING_2 : undefined,
        spacing: { after: 160 },
        indent: p.left * pg.pxToPt > 100 && p.width * pg.pxToPt < pg.widthPt * 0.6 ? { left: tw(Math.min(200, p.left * pg.pxToPt - 54)) } : undefined,
        children: [new D.TextRun({ text: p.text, size: Math.round((heading ? sz : body) * 2), bold: heading || undefined })],
      });
    });
    return {
      properties: { page: { size: { width: tw(pg.widthPt), height: tw(pg.heightPt) }, margin: { top: tw(54), bottom: tw(54), left: tw(54), right: tw(54) } } },
      children: children.length ? children : [new D.Paragraph('')],
    };
  });
  const doc = new D.Document({ creator: 'FileFlux by Praveen Kumar', title, sections, styles: { default: { document: { run: { font: 'Calibri' } } } } });
  return D.Packer.toBlob(doc);
}
