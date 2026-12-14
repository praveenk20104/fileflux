/* FileFlux Office engine – Word / PowerPoint / HTML / Markdown -> PDF, DOCX -> TXT.
   Browser mode renders each page in an isolated frame and paginates without cutting lines.
   Server mode (optional) uses LibreOffice for pixel-perfect, selectable-text PDFs.
   Designed & developed by Praveen Kumar. */
import { baseName, extOf, UserError } from './util.js';

const cfg = () => (typeof window !== 'undefined' && window.FILEFLUX_CONFIG) || {};
export const hasServer = () => !!(cfg().officeServer || '').trim();

/* ---------- optional LibreOffice server ---------- */
export async function serverConvert(file, to = 'pdf', progress) {
  const url = cfg().officeServer.replace(/\/+$/, '') + '/convert?to=' + encodeURIComponent(to);
  progress?.(0.1, 'Uploading to secure converter');
  const res = await new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', url); x.responseType = 'blob';
    x.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    x.upload.onprogress = (e) => e.lengthComputable && progress?.(0.1 + 0.4 * (e.loaded / e.total), 'Uploading');
    x.onprogress = (e) => e.lengthComputable && progress?.(0.6 + 0.4 * (e.loaded / e.total), 'Downloading result');
    x.onload = () => resolve(x);
    x.onerror = () => reject(new UserError('Could not reach the conversion server. Check your internet connection.'));
    x.timeout = 180000; x.ontimeout = () => reject(new UserError('The conversion server took too long. Please try again.'));
    x.send(file);
    progress?.(0.5, 'Converting with LibreOffice');
  });
  if (res.status !== 200) {
    let msg = 'Server conversion failed (' + res.status + ')';
    try { msg = JSON.parse(await res.response.text()).error || msg; } catch { /* ignore */ }
    throw new UserError(msg);
  }
  return res.response;
}

/* ---------- isolated render frame ---------- */
function makeFrame(widthPx, { scripts = false } = {}) {
  const f = document.createElement('iframe');
  f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
  if (!scripts) f.setAttribute('sandbox', 'allow-same-origin');
  f.style.cssText = `position:fixed;left:-30000px;top:0;width:${widthPx}px;height:1200px;border:0;visibility:visible;pointer-events:none;`;
  document.body.appendChild(f);
  return f;
}
async function frameReady(f, html) {
  await new Promise((res) => { f.onload = () => res(); f.srcdoc = html; });
  const doc = f.contentDocument;
  try { await doc.fonts?.ready; } catch { /* ignore */ }
  const imgs = [...doc.images].filter((i) => !i.complete);
  await Promise.race([Promise.all(imgs.map((i) => new Promise((r) => { i.onload = i.onerror = r; }))), new Promise((r) => setTimeout(r, 4000))]);
  return doc;
}
let h2cP = null; const h2c = () => h2cP || (h2cP = import('html2canvas-pro').then((m) => m.default || m));
let jspdfP = null; const jspdf = () => jspdfP || (jspdfP = import('jspdf').then((m) => m.jsPDF || m.default));

/** Collect y-intervals that must not be cut (text lines, images, short table rows) */
function noCutIntervals(root, originTop) {
  const doc = root.ownerDocument; const iv = [];
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  let n = 0;
  while (walker.nextNode() && n < 200000) {
    const t = walker.currentNode; if (!t.nodeValue.trim()) continue;
    range.selectNodeContents(t);
    for (const r of range.getClientRects()) { if (r.height > 0) { iv.push([r.top - originTop, r.bottom - originTop]); n++; } }
  }
  for (const el of root.querySelectorAll('img,svg,canvas,video,hr,tr,figure,pre code,li')) {
    const r = el.getBoundingClientRect(); if (r.height > 0) iv.push([r.top - originTop, r.bottom - originTop, el.tagName]);
  }
  return iv;
}
function pickBreak(iv, start, pageH) {
  const limit = start + pageH; const minY = start + pageH * 0.35;
  let y = limit;
  // move break up while it falls inside an atomic interval
  for (let guard = 0; guard < 400; guard++) {
    let moved = false;
    for (const [a, b, tag] of iv) {
      if (a < y - 0.5 && b > y + 0.5) {
        const big = b - a > pageH * 0.8; if (big && tag) continue; // huge image/row – allow cut
        if (a - 1 >= minY) { y = a - 1; moved = true; }
      }
    }
    if (!moved) break;
  }
  return Math.max(minY, Math.min(limit, y));
}

/** Renders an element (inside a frame) to a paginated PDF.
 *  Content between startY..endY is split into pages of (pageH - marginTop - marginBottom). */
async function elementToPdf(el, { pageWpx, pageHpx, marginTop = 0, marginBottom = 0, startY = 0, endY = null, scale = 2, quality = 0.86, pdf = null, progress, pFrom = 0, pTo = 1 }) {
  const html2canvas = await h2c();
  const JsPDF = await jspdf();
  const doc = el.ownerDocument; const win = doc.defaultView;
  const rect = el.getBoundingClientRect();
  let totalH = endY ?? Math.max(el.scrollHeight, rect.height);
  const contentH = pageHpx - marginTop - marginBottom;
  const iv = noCutIntervals(el, rect.top);
  // ignore empty space after the last visible content (avoids blank trailing pages)
  let contentBottom = 0; for (const [, b2] of iv) if (b2 > contentBottom) contentBottom = b2;
  if (contentBottom > startY && contentBottom + 4 < totalH) totalH = contentBottom + 4;
  const slices = []; let y = startY;
  while (y < totalH - 2) { const end = totalH - y <= contentH ? totalH : pickBreak(iv, y, contentH); slices.push([y, Math.max(1, end - y)]); y = end; }
  if (!slices.length) slices.push([startY, Math.max(1, totalH - startY)]);
  const ptW = pageWpx * 0.75, ptH = pageHpx * 0.75;
  const orient = ptW > ptH ? 'landscape' : 'portrait';
  for (let i = 0; i < slices.length; i++) {
    const [sy, sh] = slices[i];
    if (!pdf) pdf = new JsPDF({ unit: 'pt', format: [ptW, ptH], orientation: orient, compress: true });
    else pdf.addPage([ptW, ptH], orient);
    const canvas = await html2canvas(el, { x: 0, y: sy, width: Math.ceil(rect.width), height: Math.ceil(sh), scale, backgroundColor: '#ffffff', useCORS: true, logging: false, windowWidth: doc.documentElement.scrollWidth, windowHeight: Math.max(doc.documentElement.scrollHeight, 1200), scrollX: 0, scrollY: 0 });
    const img = canvas.toDataURL('image/jpeg', quality);
    const wPt = rect.width * 0.75, hPt = sh * 0.75;
    const s = Math.min(1, ptW / wPt);
    pdf.addImage(img, 'JPEG', (ptW - wPt * s) / 2, marginTop * 0.75, wPt * s, hPt * s, undefined, 'FAST');
    canvas.width = canvas.height = 0;
    progress?.(pFrom + (pTo - pFrom) * ((i + 1) / slices.length), `Page ${i + 1} of ${slices.length}`);
  }
  return pdf;
}

/* ---------- DOCX -> PDF ---------- */
export async function wordToPdf(file, opts, progress) {
  const ext = extOf(file.name);
  if (hasServer()) {
    const blob = await serverConvert(file, 'pdf', progress);
    return { blob, name: baseName(file.name) + '.pdf', note: 'Converted with LibreOffice – exact layout, selectable text' };
  }
  if (ext === 'doc' || ext === 'rtf' || ext === 'odt') throw new UserError(`Old .${ext} files need the FileFlux conversion server (LibreOffice). Open the file in Word / Google Docs, choose "Save as .docx", then convert here – or ask the site owner to enable server mode.`);
  const { renderAsync } = await import('docx-preview');
  progress(0.05, 'Reading document');
  const frame = makeFrame(1000, { scripts: true });
  try {
    const doc = await frameReady(frame, '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#fff}.docx-wrapper{background:#fff!important;padding:0!important;display:block!important}.docx-wrapper>section.docx{box-shadow:none!important;margin:0 0 40px 0!important}</style></head><body><div id="s"></div><div id="b"></div></body></html>');
    const body = doc.getElementById('b'); const styles = doc.getElementById('s');
    try {
      await renderAsync(await file.arrayBuffer(), body, styles, { className: 'docx', inWrapper: true, breakPages: true, ignoreLastRenderedPageBreak: false, renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true, useBase64URL: true, experimental: true, ignoreWidth: false, ignoreHeight: false });
    } catch (e) { throw new UserError('This Word file could not be read. Is it a valid .docx? (' + (e?.message || e) + ')'); }
    try { await doc.fonts?.ready; } catch { /* ignore */ }
    const sections = [...doc.querySelectorAll('section.docx')];
    if (!sections.length) throw new UserError('The document appears to be empty.');
    // widen frame to largest page
    const maxW = Math.max(...sections.map((s) => s.getBoundingClientRect().width));
    frame.style.width = Math.ceil(maxW + 20) + 'px';
    let pdf = null; const scale = opts.quality === 'high' ? 3 : 2;
    for (let i = 0; i < sections.length; i++) {
      const s = sections[i];
      const st = doc.defaultView.getComputedStyle(s);
      const w = s.getBoundingClientRect().width;
      const h = parseFloat(st.minHeight) || parseFloat(s.style.minHeight) || w * 1.414;
      // pages: let docx-preview's own height be the page height; tall sections get paginated smartly
      const padTop = parseFloat(st.paddingTop) || 0, padBottom = parseFloat(st.paddingBottom) || 0;
      const pf = 0.1 + 0.85 * i / sections.length, pt = 0.1 + 0.85 * (i + 1) / sections.length;
      if (s.scrollHeight <= h + 2) {
        pdf = await elementToPdf(s, { pageWpx: w, pageHpx: h, scale, pdf, progress, pFrom: pf, pTo: pt });
      } else {
        // long section without explicit page breaks: paginate its content, keeping page margins
        pdf = await elementToPdf(s, { pageWpx: w, pageHpx: h, marginTop: padTop, marginBottom: padBottom, startY: padTop, endY: s.scrollHeight - padBottom, scale, pdf, progress, pFrom: pf, pTo: pt });
      }
    }
    const blob = pdf.output('blob');
    return { blob, name: baseName(file.name) + '.pdf', note: `${pdf.getNumberOfPages()} pages · rendered in your browser` };
  } finally { frame.remove(); }
}

/* ---------- PPTX -> PDF ---------- */
export async function pptToPdf(file, opts, progress) {
  const ext = extOf(file.name);
  if (hasServer()) {
    const blob = await serverConvert(file, 'pdf', progress);
    return { blob, name: baseName(file.name) + '.pdf', note: 'Converted with LibreOffice – exact layout, selectable text' };
  }
  if (ext === 'ppt' || ext === 'odp') throw new UserError(`Old .${ext} presentations need the FileFlux conversion server (LibreOffice). Open it in PowerPoint / Google Slides, "Save as .pptx", then convert here – or ask the site owner to enable server mode.`);
  const { init } = await import('pptx-preview');
  const SW = 1280, SH = 720;
  const frame = makeFrame(SW + 40, { scripts: true });
  try {
    const doc = await frameReady(frame, '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#fff}</style></head><body><div id="root"></div></body></html>');
    const root = doc.getElementById('root');
    progress(0.05, 'Reading presentation');
    const prev = init(root, { width: SW, height: SH, mode: 'list' });
    try { await prev.preview(await file.arrayBuffer()); } catch (e) { throw new UserError('This PowerPoint file could not be read. Is it a valid .pptx? (' + (e?.message || e) + ')'); }
    await new Promise((r) => setTimeout(r, 300));
    try { await doc.fonts?.ready; } catch { /* ignore */ }
    let slides = [...root.querySelectorAll('.pptx-preview-slide-wrapper')];
    if (!slides.length) slides = [...root.querySelectorAll('[class*="slide-wrapper"],[class*="slide"]')].filter((el) => Math.abs(el.getBoundingClientRect().width - SW) < 40 && el.getBoundingClientRect().height > 100);
    if (!slides.length) throw new UserError('No slides found in this presentation.');
    const html2canvas = await h2c(); const JsPDF = await jspdf();
    const r0 = slides[0].getBoundingClientRect();
    const ratio = r0.height / r0.width || SH / SW;
    const ptW = 960 * 0.75, ptH = ptW * ratio;
    const pdf = new JsPDF({ unit: 'pt', format: [ptW, ptH], orientation: 'landscape', compress: true });
    const scale = opts.quality === 'high' ? 2.5 : 1.6;
    for (let i = 0; i < slides.length; i++) {
      const el = slides[i];
      const c = await html2canvas(el, { scale, backgroundColor: '#ffffff', useCORS: true, logging: false, windowWidth: SW + 40 });
      if (i > 0) pdf.addPage([ptW, ptH], 'landscape');
      pdf.addImage(c.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, ptW, ptH, undefined, 'FAST');
      c.width = c.height = 0;
      progress(0.1 + 0.88 * (i + 1) / slides.length, `Slide ${i + 1} of ${slides.length}`);
    }
    prev.destroy?.();
    return { blob: pdf.output('blob'), name: baseName(file.name) + '.pdf', note: `${slides.length} slides · rendered in your browser` };
  } finally { frame.remove(); }
}

/* ---------- HTML / Markdown -> PDF ---------- */
const DOC_CSS = `
*{box-sizing:border-box}html{background:#fff}body{margin:0;padding:0;font:15px/1.6 -apple-system,"Segoe UI",Roboto,"Noto Sans","Noto Sans Devanagari",Arial,sans-serif;color:#1f2328;word-wrap:break-word}
.md{padding:0}.md h1,.md h2{border-bottom:1px solid #d8dee4;padding-bottom:.3em}.md h1{font-size:2em}.md h2{font-size:1.5em}.md h3{font-size:1.25em}
.md h1,.md h2,.md h3,.md h4{margin:1.2em 0 .6em;line-height:1.25;font-weight:600}.md p,.md ul,.md ol,.md table,.md pre,.md blockquote{margin:0 0 1em}
.md a{color:#0969da;text-decoration:none}.md code{font:85% ui-monospace,SFMono-Regular,Consolas,monospace;background:#f2f4f7;border-radius:6px;padding:.2em .4em}
.md pre{background:#f6f8fa;border-radius:8px;padding:14px;overflow:hidden;white-space:pre-wrap;word-break:break-word}.md pre code{background:none;padding:0;font-size:85%}
.md blockquote{border-left:4px solid #d0d7de;color:#57606a;padding:0 1em}.md table{border-collapse:collapse;width:100%}
.md th,.md td{border:1px solid #d0d7de;padding:6px 12px;text-align:left}.md th{background:#f6f8fa}.md tr:nth-child(2n) td{background:#fbfcfd}.md img{max-width:100%}.md hr{border:0;border-top:1px solid #d8dee4;margin:1.5em 0}
`;
export async function htmlToPdf(file, opts, progress) {
  const ext = extOf(file.name);
  const raw = await file.text();
  const size = opts.pageSize === 'letter' ? [816, 1056] : [794, 1123];
  let [W, H] = size; if (opts.orientation === 'landscape') [W, H] = [H, W];
  const margin = 48;
  let html;
  if (ext === 'md' || ext === 'markdown' || ext === 'mdown') {
    const { marked } = await import('marked');
    marked.setOptions({ gfm: true, breaks: false });
    const body = marked.parse(raw.replace(/^﻿/, ''));
    html = `<!doctype html><html><head><meta charset="utf-8"><style>${DOC_CSS}</style></head><body><article class="md" id="root" style="width:${W - margin * 2}px">${body}</article></body></html>`;
  } else {
    // user HTML is rendered in a sandbox with scripts disabled (safe)
    const cleaned = raw.replace(/<script\b[\s\S]*?<\/script>/gi, '');
    const hasHtml = /<html[\s>]/i.test(cleaned);
    const inject = `<style>html,body{background:#fff}body{margin:0!important}#ffroot{width:${W - margin * 2}px}</style>`;
    html = hasHtml
      ? cleaned.replace(/<body([^>]*)>/i, `<body$1><div id="ffroot">`).replace(/<\/body>/i, '</div></body>').replace(/<head([^>]*)>/i, `<head$1><meta charset="utf-8">${inject}`)
      : `<!doctype html><html><head><meta charset="utf-8">${inject}</head><body><div id="ffroot">${cleaned}</div></body></html>`;
    if (hasHtml && !/<head[\s>]/i.test(cleaned)) html = html.replace(/<html([^>]*)>/i, `<html$1><head><meta charset="utf-8">${inject}</head>`);
  }
  const frame = makeFrame(W - margin * 2 + 2);
  try {
    progress(0.1, 'Laying out pages');
    const doc = await frameReady(frame, html);
    const el = doc.getElementById('root') || doc.getElementById('ffroot') || doc.body;
    frame.style.height = Math.min(30000, el.scrollHeight + 50) + 'px';
    const pdf = await elementToPdf(el, { pageWpx: W, pageHpx: H, marginTop: margin, marginBottom: margin, scale: opts.quality === 'high' ? 3 : 2, progress, pFrom: 0.15, pTo: 0.98 });
    return { blob: pdf.output('blob'), name: baseName(file.name) + '.pdf', note: `${pdf.getNumberOfPages()} pages` };
  } finally { frame.remove(); }
}

/* ---------- DOCX -> TXT ---------- */
export async function docxToText(file, opts, progress) {
  const ext = extOf(file.name);
  if (ext === 'pdf') {
    if (hasServer() && !opts.password) {
      try {
        const blob = await serverConvert(file, 'txt', progress);
        const text = (await blob.text()).replace(/\f/g, '\n').trim();
        if (text.length > 20) return { blob: new Blob(['\uFEFF' + text.replace(/\r?\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' }), name: baseName(file.name) + '.txt', note: 'Extracted on the secure server (Poppler) – best Unicode accuracy' };
      } catch { /* fall back to the browser engine */ }
    }
    const { pdfToText } = await import('./pdf.js'); return pdfToText(file, opts, progress);
  }
  if (ext === 'doc' && hasServer()) {
    const blob = await serverConvert(file, 'txt', progress);
    return { blob, name: baseName(file.name) + '.txt' };
  }
  if (ext !== 'docx' && ext !== 'docm' && ext !== 'dotx') throw new UserError('Please choose a .docx Word file or a PDF.');
  const mammoth = await import('mammoth');
  const m = mammoth.default || mammoth;
  const r = await m.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  const text = r.value.replace(/\n{3,}/g, '\n\n').trim();
  progress(1);
  return { blob: new Blob(['﻿' + text.replace(/\r?\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' }), name: baseName(file.name) + '.txt', note: `${text.length.toLocaleString()} characters` };
}

/* ---------- Excel -> PDF (server only, bonus) ---------- */
export async function excelToPdf(file, opts, progress) {
  if (!hasServer()) throw new UserError('Excel → PDF needs the FileFlux conversion server.');
  const blob = await serverConvert(file, 'pdf', progress);
  return { blob, name: baseName(file.name) + '.pdf' };
}
