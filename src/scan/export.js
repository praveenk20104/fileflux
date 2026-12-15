/* FileFlux Scan Files – exports a translation as Word (.docx), PDF or text, in any of the 70 languages.
   PDF pages are laid out with the browser's own text engine, so every script (Devanagari conjuncts, Tamil, Urdu
   Nastaliq, Ol Chiki, Meitei Mayek …) is shaped correctly. Designed & developed by Praveen Kumar. */
import { scriptOf, RTL_SCRIPTS, findLang } from './languages.js';
import { makeCanvas } from '../engines/image.js';

/* ---------- fonts per script (bundled Noto fonts, loaded only when needed) ---------- */
const FONT = {
  Deva: ['Noto Sans Devanagari Variable', null], Beng: ['Noto Sans Bengali', () => import('@fontsource/noto-sans-bengali/400.css')],
  Guru: ['Noto Sans Gurmukhi', () => import('@fontsource/noto-sans-gurmukhi/400.css')], Gujr: ['Noto Sans Gujarati', () => import('@fontsource/noto-sans-gujarati/400.css')],
  Orya: ['Noto Sans Oriya', () => import('@fontsource/noto-sans-oriya/400.css')], Taml: ['Noto Sans Tamil', () => import('@fontsource/noto-sans-tamil/400.css')],
  Telu: ['Noto Sans Telugu', () => import('@fontsource/noto-sans-telugu/400.css')], Knda: ['Noto Sans Kannada', () => import('@fontsource/noto-sans-kannada/400.css')],
  Mlym: ['Noto Sans Malayalam', () => import('@fontsource/noto-sans-malayalam/400.css')], Olck: ['Noto Sans Ol Chiki', () => import('@fontsource/noto-sans-ol-chiki/400.css')],
  Mtei: ['Noto Sans Meetei Mayek', () => import('@fontsource/noto-sans-meetei-mayek/400.css')], Cakm: ['Noto Sans Chakma', () => import('@fontsource/noto-sans-chakma/400.css')],
  Lepc: ['Noto Sans Lepcha', () => import('@fontsource/noto-sans-lepcha/400.css')], Limb: ['Noto Sans Limbu', () => import('@fontsource/noto-sans-limbu/400.css')],
  Arab: ['Noto Sans Arabic', () => import('@fontsource/noto-sans-arabic/400.css')], Urdu: ['Noto Nastaliq Urdu', () => import('@fontsource/noto-nastaliq-urdu/400.css')],
  Tibt: ['Noto Serif Tibetan', () => import('@fontsource/noto-serif-tibetan/400.css')], Cyrl: ['Noto Sans', () => import('@fontsource/noto-sans/400.css')],
  Latn: ['Figtree Variable', null], Hans: ['Noto Sans SC', null], Jpan: ['Noto Sans JP', null], Kore: ['Noto Sans KR', null],
};
const SYS = { Hans: '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC","Source Han Sans SC"', Jpan: '"Hiragino Sans","Yu Gothic","Meiryo","Noto Sans CJK JP"', Kore: '"Apple SD Gothic Neo","Malgun Gothic","Noto Sans CJK KR"' };
// Word: fonts that ship with Windows / Office for each script (Word shapes the text itself)
const WORD_FONT = { Deva: 'Nirmala UI', Beng: 'Nirmala UI', Guru: 'Nirmala UI', Gujr: 'Nirmala UI', Orya: 'Nirmala UI', Taml: 'Nirmala UI', Telu: 'Nirmala UI', Knda: 'Nirmala UI', Mlym: 'Nirmala UI', Olck: 'Nirmala UI', Mtei: 'Nirmala UI', Cakm: 'Noto Sans Chakma', Lepc: 'Noto Sans Lepcha', Limb: 'Noto Sans Limbu', Arab: 'Segoe UI', Urdu: 'Urdu Typesetting', Tibt: 'Microsoft Himalaya', Cyrl: 'Calibri', Latn: 'Calibri', Hans: 'Microsoft YaHei', Jpan: 'Yu Gothic', Kore: 'Malgun Gothic' };

export function scriptFor(text, langCode) {
  const l = findLang(langCode);
  let s = text ? scriptOf(text) : l?.script || 'Latn';
  if (s === 'Arab' && l && l.code === 'ur') s = 'Urdu';
  return s;
}
export function cssFont(script) {
  const f = FONT[script] || FONT.Latn;
  return `"${f[0]}",${SYS[script] ? SYS[script] + ',' : ''}"Noto Sans Devanagari Variable","Figtree Variable",system-ui,sans-serif`;
}
export async function loadFont(script, sample = '') {
  const f = FONT[script]; if (!f) return;
  if (f[1]) { try { await f[1](); } catch { /* use system font */ } }
  try { await document.fonts.load(`24px "${f[0]}"`, sample.slice(0, 200) || 'a'); } catch { /* system font */ }
}

/* ---------- Markdown → blocks (headings, paragraphs, lists, tables) ---------- */
const plainRuns = (tokens, bold = false, italic = false) => {
  const out = [];
  for (const t of tokens || []) {
    if (t.type === 'strong') out.push(...plainRuns(t.tokens, true, italic));
    else if (t.type === 'em') out.push(...plainRuns(t.tokens, bold, true));
    else if (t.type === 'br') out.push({ text: '\n', bold, italic });
    else if (t.tokens) out.push(...plainRuns(t.tokens, bold, italic));
    else out.push({ text: decode(t.text ?? t.raw ?? ''), bold, italic });
  }
  return out;
};
const decode = (s) => String(s).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
export async function mdBlocks(md) {
  const { Lexer } = await import('marked');
  const toks = Lexer.lex(String(md || ''), { gfm: true });
  const out = [];
  const walk = (list) => {
    for (const t of list) {
      if (t.type === 'heading') out.push({ type: 'h', level: t.depth, runs: plainRuns(t.tokens) });
      else if (t.type === 'paragraph' || t.type === 'text') out.push({ type: 'p', runs: plainRuns(t.tokens || [{ text: t.text }]) });
      else if (t.type === 'list') t.items.forEach((it, i) => out.push({ type: 'li', ordered: t.ordered, n: (t.start || 1) + i, runs: plainRuns(it.tokens?.flatMap((x) => (x.type === 'text' || x.type === 'paragraph' ? x.tokens || [{ text: x.text }] : [{ text: ' ' + (x.raw || '') }]))) }));
      else if (t.type === 'table') out.push({ type: 'table', header: t.header.map((c) => plainRuns(c.tokens).map((r) => r.text).join('')), rows: t.rows.map((r) => r.map((c) => plainRuns(c.tokens).map((x) => x.text).join(''))) });
      else if (t.type === 'blockquote') walk(t.tokens || []);
      else if (t.type === 'code') out.push({ type: 'p', runs: [{ text: t.text }] });
      else if (t.type === 'hr') out.push({ type: 'hr' });
      else if (t.type === 'html') out.push({ type: 'p', runs: [{ text: t.text.replace(/<[^>]+>/g, '') }] });
    }
  };
  walk(toks);
  return out.filter((b) => b.type === 'hr' || b.type === 'table' || b.runs.some((r) => r.text.trim()));
}
const blockText = (b) => b.runs.map((r) => r.text).join('');

/* ---------- plain text ---------- */
export async function toText(pages) {
  const parts = [];
  for (const md of pages) {
    const bs = await mdBlocks(md); const lines = [];
    for (const b of bs) {
      if (b.type === 'table') { lines.push([b.header, ...b.rows].map((r) => r.join('\t')).join('\n'), ''); continue; }
      if (b.type === 'hr') { lines.push('—', ''); continue; }
      lines.push((b.type === 'li' ? (b.ordered ? b.n + '. ' : '• ') : '') + blockText(b));
      if (b.type !== 'li') lines.push('');
    }
    parts.push(lines.join('\n').trim());
  }
  return new Blob(['﻿' + parts.join('\n\n\f\n\n').replace(/\f/g, '').replace(/\r?\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' });
}

/* ---------- Word ---------- */
export async function toDocx(doc, { bilingual = false, originals = [], srcLang = null } = {}) {
  const D = await import('docx');
  const pages = doc.pages; const lang = doc.lang;
  const mk = (b, l) => {
    const sc = scriptFor(b.type === 'table' ? b.header.join(' ') : blockText(b), l);
    const rtl = RTL_SCRIPTS.has(sc === 'Urdu' ? 'Arab' : sc);
    const font = WORD_FONT[sc] || 'Calibri';
    const run = (r, extra = {}) => new D.TextRun({ text: r.text, bold: r.bold || extra.bold, italics: r.italic, rightToLeft: rtl, font: { ascii: font, hAnsi: font, cs: font, eastAsia: font }, size: extra.size, color: extra.color });
    if (b.type === 'table') {
      const cell = (t, head) => new D.TableCell({ children: [new D.Paragraph({ bidirectional: rtl, children: [run({ text: t }, { bold: head, size: 20 })] })], shading: head ? { fill: 'E8EEF7' } : undefined, margins: { top: 60, bottom: 60, left: 90, right: 90 } });
      return [new D.Table({ width: { size: 100, type: D.WidthType.PERCENTAGE }, visuallyRightToLeft: rtl, rows: [new D.TableRow({ tableHeader: true, children: b.header.map((h) => cell(h, true)) }), ...b.rows.map((r) => new D.TableRow({ children: b.header.map((_, i) => cell(r[i] || '', false)) }))] }), new D.Paragraph('')];
    }
    if (b.type === 'hr') return [new D.Paragraph({ border: { bottom: { color: 'B4BCC8', space: 1, style: 'single', size: 6 } } })];
    const heading = b.type === 'h' ? [D.HeadingLevel.HEADING_1, D.HeadingLevel.HEADING_2, D.HeadingLevel.HEADING_3, D.HeadingLevel.HEADING_4][Math.min(3, b.level - 1)] : undefined;
    return [new D.Paragraph({ heading, bidirectional: rtl, alignment: rtl ? D.AlignmentType.RIGHT : undefined, bullet: b.type === 'li' && !b.ordered ? { level: 0 } : undefined, spacing: { after: 120, line: sc === 'Latn' || sc === 'Cyrl' ? 276 : 320 },
      children: [...(b.type === 'li' && b.ordered ? [run({ text: b.n + '. ' })] : []), ...b.runs.map((r) => run(r))] })];
  };
  const sections = [];
  for (let i = 0; i < pages.length; i++) {
    const tb = await mdBlocks(pages[i]);
    let children;
    if (bilingual) {
      const ob = await mdBlocks(originals[i] || '');
      const colCell = (blocks, l) => new D.TableCell({ width: { size: 50, type: D.WidthType.PERCENTAGE }, margins: { top: 80, bottom: 80, left: 110, right: 110 }, children: blocks.flatMap((b) => mk(b, l)).length ? blocks.flatMap((b) => mk(b, l)) : [new D.Paragraph('')] });
      children = [new D.Table({ width: { size: 100, type: D.WidthType.PERCENTAGE }, rows: [
        new D.TableRow({ tableHeader: true, children: [findLang(srcLang)?.name || 'Original', findLang(lang)?.name || 'Translation'].map((t) => new D.TableCell({ shading: { fill: 'E8EEF7' }, children: [new D.Paragraph({ children: [new D.TextRun({ text: t, bold: true })] })] })) }),
        new D.TableRow({ children: [colCell(ob, srcLang), colCell(tb, lang)] })] })];
    } else children = tb.flatMap((b) => mk(b, lang));
    sections.push({ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } }, children: children.length ? children : [new D.Paragraph('')] });
  }
  const d = new D.Document({ creator: 'FileFlux by Praveen Kumar', title: doc.title || 'Translation', description: 'Translated with FileFlux Scan Files', sections,
    numbering: { config: [] }, styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } } });
  return D.Packer.toBlob(d);
}

/* ---------- PDF (A4, 200 dpi pages) ---------- */
export async function toPdf(doc, onProgress) {
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.create(); pdf.setTitle(doc.title || 'Translation'); pdf.setCreator('FileFlux by Praveen Kumar'); pdf.setProducer('FileFlux');
  const DPI = 200, W = Math.round(8.27 * DPI), H = Math.round(11.69 * DPI), M = Math.round(0.8 * DPI);
  const all = (await Promise.all(doc.pages.map((p) => mdBlocks(p))));
  const sample = all.flat().map((b) => (b.type === 'table' ? b.header.join(' ') + b.rows.flat().join(' ') : b.type === 'hr' ? '' : blockText(b))).join(' ');
  const script = scriptFor(sample, doc.lang); await loadFont(script, sample);
  const rtl = RTL_SCRIPTS.has(script === 'Urdu' ? 'Arab' : script);
  const fam = cssFont(script); const base = Math.round(11 * DPI / 72); // 11 pt
  const lineH = (px) => Math.round(px * (script === 'Urdu' ? 2.1 : /Latn|Cyrl|Hans|Jpan|Kore/.test(script) ? 1.45 : 1.7));
  const noSpaces = /Hans|Jpan/.test(script);
  let canvas, ctx, y, pageNo = 0;
  const pagesOut = [];
  const newPage = () => { if (canvas) pagesOut.push(canvas); canvas = makeCanvas(W, H); ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.textBaseline = 'alphabetic'; ctx.direction = rtl ? 'rtl' : 'ltr'; y = M; pageNo++; };
  const setFont = (px, bold) => { ctx.font = `${bold ? '700 ' : ''}${px}px ${fam}`; };
  const wrap = (text, maxW) => {
    const out = [];
    for (const para of String(text).split('\n')) {
      const words = noSpaces ? [...para] : para.split(/(\s+)/).filter((w) => w.length);
      let line = '';
      for (const w of words) {
        const test = line + w;
        if (ctx.measureText(test).width <= maxW || !line.trim()) {
          if (ctx.measureText(test).width > maxW && !line) { // one very long word: break by characters
            let part = ''; for (const ch of w) { if (ctx.measureText(part + ch).width > maxW && part) { out.push(part); part = ch; } else part += ch; } line = part;
          } else line = test;
        } else { out.push(line.trimEnd()); line = /^\s+$/.test(w) ? '' : w; }
      }
      out.push(line.trimEnd());
    }
    return out;
  };
  const drawLines = (lines, px, bold, x0, maxW, color = '#101624') => {
    setFont(px, bold); ctx.fillStyle = color; const lh = lineH(px);
    for (const ln of lines) { if (y + lh > H - M) newPage(), setFont(px, bold), ctx.fillStyle = color; y += lh; ctx.textAlign = rtl ? 'right' : 'left'; ctx.fillText(ln, rtl ? x0 + maxW : x0, y - lh * 0.28); }
  };
  newPage();
  for (let pi = 0; pi < all.length; pi++) {
    if (pi > 0) newPage();
    for (const b of all[pi]) {
      if (b.type === 'hr') { y += base * 0.6; ctx.fillStyle = '#b4bcc8'; ctx.fillRect(M, y, W - 2 * M, 2); y += base * 0.6; continue; }
      if (b.type === 'table') {
        const cols = b.header.length; const maxW = W - 2 * M; const pad = Math.round(base * 0.45); const px = Math.round(base * 0.92);
        setFont(px, false);
        const lens = b.header.map((h, i) => Math.max(ctx.measureText(h).width, ...b.rows.map((r) => ctx.measureText(r[i] || '').width), px * 2));
        const total = lens.reduce((a, v) => a + v, 0); let widths = lens.map((v) => Math.max(px * 3, (v / total) * maxW)); const sc = maxW / widths.reduce((a, v) => a + v, 0); widths = widths.map((v) => v * sc);
        const rows = [b.header, ...b.rows];
        y += base * 0.4;
        rows.forEach((r, ri) => {
          setFont(px, ri === 0);
          const cellLines = b.header.map((_, i) => wrap(r[i] || '', widths[i] - pad * 2));
          const rh = Math.max(...cellLines.map((l) => l.length)) * lineH(px) + pad * 2;
          if (y + rh > H - M) { newPage(); }
          let x = rtl ? W - M : M;
          if (ri === 0) { ctx.fillStyle = '#e8eef7'; ctx.fillRect(M, y, maxW, rh); }
          ctx.strokeStyle = '#9aa6ba'; ctx.lineWidth = 2;
          cellLines.forEach((ls, i) => {
            const cw = widths[i]; const cx = rtl ? x - cw : x;
            ctx.strokeRect(cx, y, cw, rh);
            setFont(px, ri === 0); ctx.fillStyle = '#101624'; ctx.textAlign = rtl ? 'right' : 'left';
            ls.forEach((ln, k) => ctx.fillText(ln, rtl ? cx + cw - pad : cx + pad, y + pad + (k + 1) * lineH(px) - lineH(px) * 0.28));
            x = rtl ? x - cw : x + cw;
          });
          y += rh;
        });
        y += base * 0.6; continue;
      }
      const isH = b.type === 'h'; const px = isH ? Math.round(base * [1.8, 1.45, 1.2, 1.08][Math.min(3, b.level - 1)]) : base;
      const indent = b.type === 'li' ? Math.round(base * 1.6) : 0;
      const text = blockText(b); const bold = isH || b.runs.every((r) => r.bold);
      setFont(px, bold);
      const lines = wrap(text, W - 2 * M - indent);
      if (isH) y += px * 0.5;
      if (b.type === 'li') {
        if (y + lineH(px) > H - M) newPage();
        setFont(px, false); ctx.fillStyle = '#101624'; ctx.textAlign = rtl ? 'right' : 'left';
        const bullet = b.ordered ? `${b.n}.` : '•';
        ctx.fillText(bullet, rtl ? W - M : M + indent * 0.25, y + lineH(px) - lineH(px) * 0.28);
      }
      drawLines(lines, px, bold, rtl ? M : M + indent, W - 2 * M - indent);
      y += isH ? px * 0.35 : px * 0.55;
    }
    onProgress?.((pi + 1) / all.length);
  }
  pagesOut.push(canvas);
  for (const c of pagesOut) {
    const blob = await new Promise((r) => (c.toBlob ? c.toBlob(r, 'image/jpeg', 0.9) : c.convertToBlob({ type: 'image/jpeg', quality: 0.9 }).then(r)));
    const img = await pdf.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    const pg = pdf.addPage([595.28, 841.89]); pg.drawImage(img, { x: 0, y: 0, width: 595.28, height: 841.89 });
  }
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}
