/* FileFlux 1-click recipes – multi-step workflows built from the same tested engines.
   Designed & developed by Praveen Kumar. */
import { baseName, UserError } from './util.js';

const asFile = (blob, name) => (blob instanceof File && blob.name === name ? blob : new File([blob], name, { type: blob.type }));
const step = (progress, from, to) => (p, m) => progress(from + (to - from) * Math.min(1, Math.max(0, p || 0)), m);

/** Any photos -> JPG under a size limit (online forms, exam/job applications) */
export async function photoForForm(files, opts, progress) {
  const { compressImage } = await import('./image.js');
  const out = [];
  for (let i = 0; i < files.length; i++) {
    const r = await compressImage(files[i], { mode: 'target', targetKB: +opts.targetKB || 50, format: 'jpg', maxWidth: +opts.maxWidth || '' }, step(progress, i / files.length, (i + 1) / files.length));
    out.push({ ...r, name: `${baseName(files[i].name)}-form.jpg` });
  }
  return out.length === 1 ? out[0] : out;
}

/** HEIC (iPhone) photos -> JPG -> one ZIP */
export async function iphoneToZip(files, opts, progress) {
  const { convertImage } = await import('./image.js');
  const { buildZip } = await import('./archive.js');
  const entries = []; const used = new Set();
  for (let i = 0; i < files.length; i++) {
    const r = await convertImage(files[i], 'jpg', { quality: +opts.quality || 92, allPages: false }, step(progress, 0.9 * i / files.length, 0.9 * (i + 1) / files.length));
    let n = r.name; let k = 2; while (used.has(n)) n = r.name.replace(/\.jpg$/, ` (${k++}).jpg`); used.add(n);
    entries.push({ path: n, file: asFile(r.blob, n) });
  }
  progress(0.92, 'Packing ZIP');
  const blob = await buildZip(entries, { level: 'store' });
  return { blob, name: (opts.name || 'photos').replace(/\.zip$/i, '') + '.zip', note: `${entries.length} photos converted to JPG` };
}

/** Scans / photos -> one A4 PDF -> compressed */
export async function scansToPdf(files, opts, progress) {
  const { imagesToPdf, compressPdf } = await import('./pdf.js');
  const r = await imagesToPdf(files, { pageSize: 'a4', orientation: 'auto', margin: '20' }, step(progress, 0, 0.6));
  const c = await compressPdf(asFile(r.blob, r.name), { level: opts.level || 'recommended', grayscale: !!opts.grayscale }, step(progress, 0.6, 1));
  const pages = (r.note || '').match(/\d+/)?.[0];
  return { blob: c.blob, name: 'scanned-document.pdf', note: `${pages} pages · ${c.blob === r.blob ? 'already compact' : 'compressed'}` };
}

/** Several PDFs -> merged -> page numbers -> compressed */
export async function pdfBundle(files, opts, progress) {
  if (files.length < 2) throw new UserError('Add at least two PDF files.');
  const { mergePdfs, pageNumbers } = await import('./pdftools.js');
  const { compressPdf } = await import('./pdf.js');
  const m = await mergePdfs(files, {}, step(progress, 0, 0.4));
  let cur = asFile(m.blob, 'merged.pdf');
  if (opts.numbers !== false) { const n = await pageNumbers(cur, { format: 'of', position: 'bottom-center' }, step(progress, 0.4, 0.6)); cur = asFile(n.blob, 'merged.pdf'); }
  const c = await compressPdf(cur, { level: 'recommended' }, step(progress, 0.6, 1));
  return { blob: c.blob, name: (opts.name || 'document-bundle').replace(/\.pdf$/i, '') + '.pdf', note: `${m.note}${opts.numbers !== false ? ' · numbered' : ''} · optimised` };
}

/** Any video -> WhatsApp-ready MP4 under the size limit */
export async function videoForWhatsApp(file, opts, progress) {
  const { compressVideo } = await import('./media.js');
  const r = await compressVideo(file, { mode: 'target', targetMB: +opts.targetMB || 16, resolution: opts.resolution || '720' }, progress);
  return { ...r, name: baseName(file.name) + '-whatsapp.mp4' };
}
