/* FileFlux PDF toolkit – merge, split, rotate, watermark, page numbers, protect, unlock.
   pdf-lib for page operations (lossless – pages are copied, never re-rendered),
   qpdf (WebAssembly) for real AES-256 encryption / decryption.
   Designed & developed by Praveen Kumar. */
import { baseName, UserError } from './util.js';
import { parsePageRange } from './pdf.js';
import { makeCanvas } from './image.js';

const lib = () => import('pdf-lib');
async function load(file, PDFDocument) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try { return await PDFDocument.load(bytes, { updateMetadata: false }); }
  catch (e) {
    if (/encrypt/i.test(e.message)) throw new UserError(`"${file.name}" is password-protected. Use the Unlock PDF tool first.`);
    throw new UserError(`"${file.name}" could not be read as a PDF (${e.message}).`);
  }
}
const pdfBlob = (bytes) => new Blob([bytes], { type: 'application/pdf' });
const save = (doc) => doc.save({ useObjectStreams: true });

export async function mergePdfs(files, opts, progress) {
  if (files.length < 2) throw new UserError('Add at least two PDF files to merge.');
  const { PDFDocument } = await lib();
  const out = await PDFDocument.create(); out.setProducer('FileFlux by Praveen Kumar');
  for (let i = 0; i < files.length; i++) {
    const src = await load(files[i], PDFDocument);
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p) => out.addPage(p));
    progress((i + 1) / files.length, `Adding ${files[i].name}`);
  }
  return { blob: pdfBlob(await save(out)), name: 'merged.pdf', note: `${files.length} files · ${out.getPageCount()} pages` };
}

export async function splitPdf(file, opts, progress) {
  const { PDFDocument } = await lib();
  const src = await load(file, PDFDocument);
  const n = src.getPageCount();
  let groups;
  if (opts.mode === 'extract') groups = [parsePageRange(opts.pages, n)];
  else if (opts.mode === 'ranges') {
    if (!String(opts.pages || '').trim()) throw new UserError('Enter page ranges, for example 1-3, 4-6, 7');
    groups = String(opts.pages).split(',').map((part) => parsePageRange(part, n));
  } else if (opts.mode === 'every') {
    const k = Math.max(1, +opts.every || 1); groups = [];
    for (let i = 1; i <= n; i += k) groups.push(Array.from({ length: Math.min(k, n - i + 1) }, (_, j) => i + j));
  } else groups = Array.from({ length: n }, (_, i) => [i + 1]);
  const out = [];
  for (let g = 0; g < groups.length; g++) {
    const pages = groups[g];
    const doc = await PDFDocument.create(); doc.setProducer('FileFlux by Praveen Kumar');
    (await doc.copyPages(src, pages.map((p) => p - 1))).forEach((p) => doc.addPage(p));
    const label = pages.length === 1 ? `page-${pages[0]}` : `pages-${pages[0]}-${pages[pages.length - 1]}`;
    out.push({ blob: pdfBlob(await save(doc)), name: `${baseName(file.name)}-${opts.mode === 'extract' ? 'extracted' : label}.pdf`, note: `${pages.length} page${pages.length > 1 ? 's' : ''}` });
    progress((g + 1) / groups.length);
  }
  return out.length === 1 ? out[0] : out;
}

export async function rotatePdf(file, opts, progress) {
  const { PDFDocument, degrees } = await lib();
  const doc = await load(file, PDFDocument);
  const pages = parsePageRange(opts.pages, doc.getPageCount());
  const add = +opts.angle || 90;
  for (const p of pages) { const pg = doc.getPage(p - 1); pg.setRotation(degrees((pg.getRotation().angle + add) % 360)); }
  progress(1);
  return { blob: pdfBlob(await save(doc)), name: baseName(file.name) + '-rotated.pdf', note: `${pages.length} page${pages.length > 1 ? 's' : ''} rotated ${add}°` };
}

/** Renders watermark text (any language) to a transparent PNG */
function textImage(text, color, px) {
  const c = makeCanvas(10, 10); let ctx = c.getContext('2d');
  const font = `700 ${px}px "Noto Sans","Noto Sans Devanagari","Segoe UI",Arial,sans-serif`;
  ctx.font = font; const m = ctx.measureText(text);
  c.width = Math.ceil(m.width + px * 0.4); c.height = Math.ceil(px * 1.5);
  ctx = c.getContext('2d'); ctx.font = font; ctx.fillStyle = color; ctx.textBaseline = 'middle'; ctx.fillText(text, px * 0.2, c.height / 2);
  return c;
}
export async function watermarkPdf(file, opts, progress) {
  const text = String(opts.text || '').trim();
  if (!text) throw new UserError('Type the watermark text.');
  const { PDFDocument, degrees } = await lib();
  const doc = await load(file, PDFDocument);
  const canvas = textImage(text, opts.color || '#ff5a36', 160);
  const png = await doc.embedPng(await new Promise((r) => canvas.toBlob((b) => b.arrayBuffer().then((x) => r(new Uint8Array(x))), 'image/png')));
  const opacity = Math.min(1, Math.max(0.05, (+opts.opacity || 25) / 100));
  const pages = doc.getPages();
  pages.forEach((pg, i) => {
    const { width: W, height: H } = pg.getSize();
    const rot = pg.getRotation().angle;
    const diag = opts.position !== 'center';
    const targetW = Math.min(W, H) * ((+opts.size || 60) / 100) * (diag ? 1.25 : 1);
    const w = targetW, h = targetW * (png.height / png.width);
    const ang = (diag ? 45 : 0) - rot; const rad = (ang * Math.PI) / 180;
    // centre the rotated image on the page
    const cx = W / 2, cy = H / 2;
    const x = cx - (w / 2) * Math.cos(rad) + (h / 2) * Math.sin(rad);
    const y = cy - (w / 2) * Math.sin(rad) - (h / 2) * Math.cos(rad);
    pg.drawImage(png, { x, y, width: w, height: h, rotate: degrees(ang), opacity });
    progress((i + 1) / pages.length);
  });
  return { blob: pdfBlob(await save(doc)), name: baseName(file.name) + '-watermarked.pdf', note: `${pages.length} page${pages.length === 1 ? '' : 's'}` };
}

export async function pageNumbers(file, opts, progress) {
  const { PDFDocument, StandardFonts, rgb } = await lib();
  const doc = await load(file, PDFDocument);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages(); const n = pages.length; const start = Math.max(1, +opts.start || 1);
  const size = +opts.fontSize || 11;
  pages.forEach((pg, i) => {
    if (opts.skipFirst && i === 0) return;
    const num = i + start - (opts.skipFirst ? 1 : 0);
    const label = opts.format === 'of' ? `Page ${num} of ${n + start - 1 - (opts.skipFirst ? 1 : 0)}` : opts.format === 'dash' ? `- ${num} -` : String(num);
    const { width: W } = pg.getSize(); const tw = font.widthOfTextAtSize(label, size);
    const pos = opts.position || 'bottom-center';
    const x = pos.endsWith('right') ? W - 36 - tw : pos.endsWith('left') ? 36 : (W - tw) / 2;
    const y = pos.startsWith('top') ? pg.getSize().height - 30 : 22;
    pg.drawText(label, { x, y, size, font, color: rgb(0.15, 0.15, 0.15) });
    progress((i + 1) / n);
  });
  return { blob: pdfBlob(await save(doc)), name: baseName(file.name) + '-numbered.pdf', note: `${n} pages numbered` };
}

/* ---------- qpdf (encryption) ---------- */
async function qpdfRun(file, args) {
  const create = (await import('@neslinesli93/qpdf-wasm')).default;
  const errs = [];
  const oe = console.error, ow = console.warn, ol = console.log;
  console.error = console.warn = console.log = (...a) => errs.push(a.join(' '));
  let q;
  try { q = await create({ locateFile: () => new URL((import.meta.env.BASE_URL || '/') + 'vendor/qpdf/qpdf.wasm', location.href).href, noInitialRun: true, print: () => {}, printErr: (t) => errs.push(t) }); } finally { console.error = oe; console.warn = ow; console.log = ol; }
  q.FS.writeFile('/in.pdf', new Uint8Array(await file.arrayBuffer()));
  let code;
  // qpdf writes its messages to the console – capture them for a clear error
  console.error = console.warn = console.log = (...a) => errs.push(a.join(' '));
  try { code = q.callMain([...args.slice(0, -2), '/in.pdf', '/out.pdf']); } catch (e) { code = e && typeof e.status === 'number' ? e.status : 2; }
  finally { console.error = oe; console.warn = ow; console.log = ol; }
  // qpdf exit codes: 0 ok, 3 ok with warnings
  if (code !== 0 && code !== 3) {
    const msg = errs.join(' ');
    if (/invalid password/i.test(msg)) throw new UserError('Wrong password for this PDF.');
    throw new UserError('The PDF could not be processed. ' + msg.slice(0, 200));
  }
  return q.FS.readFile('/out.pdf');
}
export async function protectPdf(file, opts, progress) {
  const pw = String(opts.password || '');
  if (pw.length < 4) throw new UserError('Choose a password with at least 4 characters.');
  if (opts.confirm !== undefined && opts.confirm !== pw) throw new UserError('The two passwords do not match.');
  progress(0.3, 'Encrypting with AES-256');
  const owner = pw + '-owner-' + Math.random().toString(36).slice(2, 10);
  const restrict = opts.restrict ? ['--print=none', '--modify=none', '--extract=n'] : [];
  const out = await qpdfRun(file, ['--encrypt', pw, owner, '256', ...restrict, '--', 'in', 'out']);
  progress(1);
  return { blob: pdfBlob(out), name: baseName(file.name) + '-protected.pdf', note: 'AES-256 encrypted – keep your password safe' };
}
export async function unlockPdf(file, opts, progress) {
  progress(0.3, 'Removing protection');
  const out = await qpdfRun(file, [...(opts.password ? ['--password=' + opts.password] : []), '--decrypt', 'in', 'out']);
  progress(1);
  return { blob: pdfBlob(out), name: baseName(file.name) + '-unlocked.pdf', note: 'Password and restrictions removed' };
}
