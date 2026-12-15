/* FileFlux – Scan Files: upload a photo or PDF → the text is read (PDF text layer exactly; scans with AI vision
   or on-device OCR) → its language is detected → it is translated into the language you choose (70 languages) →
   download as Word, PDF or text, and find every scan again in your dashboard (stored only in this browser).
   Designed & developed by Praveen Kumar. */
import { LANGUAGES, findLang } from './languages.js';
import { baseName, downloadBlob, formatBytes, UserError } from '../engines/util.js';
import { makeCanvas } from '../engines/image.js';
import * as Local from './local.js';

const API = () => (window.FILEFLUX_CONFIG || {}).scanApi || '/api/scan';
const CODE_KEY = 'ff-scan-code', TARGET_KEY = 'ff-scan-target', OPT_KEY = 'ff-scan-opts';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const ls = { get: (k, d = null) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } } };
class ServiceError extends UserError {}

/* ---------------- on-device storage (IndexedDB) ---------------- */
const DB = (() => {
  let p = null;
  const open = () => p || (p = new Promise((res, rej) => { const r = indexedDB.open('fileflux-scans', 1); r.onupgradeneeded = () => r.result.createObjectStore('scans', { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  const tx = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction('scans', mode); const s = t.objectStore('scans'); const out = fn(s); t.oncomplete = () => res(out && 'result' in out ? out.result : out); t.onerror = () => rej(t.error); }); };
  return { all: () => tx('readonly', (s) => s.getAll()), put: (rec) => tx('readwrite', (s) => s.put(rec)), del: (id) => tx('readwrite', (s) => s.delete(id)), clear: () => tx('readwrite', (s) => s.clear()) };
})();

/* ---------------- service calls ---------------- */
async function api(body, retry = true) {
  let r;
  try { r = await fetch(API(), { method: 'POST', headers: { 'Content-Type': 'application/json', ...(ls.get(CODE_KEY) ? { 'X-Access-Code': ls.get(CODE_KEY) } : {}) }, body: JSON.stringify(body) }); }
  catch { throw new ServiceError('Could not reach the translation service. Check your internet connection.'); }
  if (r.status === 404 || r.status === 405) throw new ServiceError('The translation service is not set up on this website yet.');
  const d = await r.json().catch(() => ({ error: 'Unexpected answer from the service (HTTP ' + r.status + ').' }));
  if (r.status === 401 && retry) { const c = prompt('This website needs an access code for scanning & translation:'); if (c) { ls.set(CODE_KEY, c.trim()); return api(body, false); } }
  if (!r.ok) throw new ServiceError(d.error || 'Service error ' + r.status);
  return d;
}
const b64 = async (blob) => { const u = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
async function canvasJpeg(c, q = 0.86) { return c.toBlob ? new Promise((r) => c.toBlob(r, 'image/jpeg', q)) : c.convertToBlob({ type: 'image/jpeg', quality: q }); }
function fit(c, longSide) {
  const s = Math.min(1, longSide / Math.max(c.width, c.height)); if (s === 1) return c;
  const o = makeCanvas(Math.round(c.width * s), Math.round(c.height * s)); const x = o.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, o.width, o.height); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, o.width, o.height); return o;
}

/* ---------------- PDF text layer → Markdown (exact source text, tables kept) ---------------- */
function blocksToMd(blocks) {
  const sizes = blocks.filter((b) => b.type === 'text').map((b) => b.size).sort((a, b) => a - b);
  const body = sizes[sizes.length >> 1] || 11; const out = []; let para = null; let prev = null;
  const flush = () => { if (para) { out.push(para.h ? '#'.repeat(para.h) + ' ' + para.t : para.t); para = null; } };
  const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
  for (const b of blocks) {
    if (b.type === 'table') {
      flush(); const t = b.table; const rows = t.rows.map((r) => r.map((c) => (c ? c.text : '')));
      const n = t.ncols; const head = rows[0]; const rest = rows.slice(1);
      out.push(['| ' + head.map(cell).join(' | ') + ' |', '|' + ' --- |'.repeat(n), ...rest.map((r) => '| ' + Array.from({ length: n }, (_, i) => cell(r[i])).join(' | ') + ' |')].join('\n'));
      prev = null; continue;
    }
    const text = b.cells.map((c) => c.text).join('   ').trim(); if (!text) continue;
    const h = b.size >= body * 1.6 ? 1 : b.size >= body * 1.25 && text.length < 140 ? 2 : (b.cells.every((c) => c.bold) && text.length < 90 && b.size >= body) ? 3 : 0;
    const gap = prev ? b.y - (prev.y + prev.size) : 0;
    const newPara = !para || h || para.h || gap > body * 0.75 || Math.abs(b.size - prev.size) > 1 || /[.:।?!]$/.test(para.t) && gap > body * 0.2;
    if (newPara) { flush(); para = { t: text, h }; } else para.t += (/-$/.test(para.t) ? '' : ' ') + text;
    prev = b;
  }
  flush();
  return out.join('\n\n');
}

export function mount(host, ctx) {
  const { tr, toast, esc, setBusy, dropTarget, getLang } = ctx;
  const opts = { target: ls.get(TARGET_KEY) || (getLang() === 'hi' ? 'hi' : 'en'), source: 'auto', engine: 'ai', review: true, ...(() => { try { return JSON.parse(ls.get(OPT_KEY) || '{}'); } catch { return {}; } })() };
  let files = []; let svc = null; let busy = false;
  const langOptions = (sel, withAuto) => `${withAuto ? `<option value="auto"${sel === 'auto' ? ' selected' : ''}>${esc(tr('Detect automatically'))}</option>` : ''}
    <optgroup label="${esc(tr('Indian languages'))}">${LANGUAGES.filter((l) => l.group === 'in').map((l) => `<option value="${l.code}"${l.code === sel ? ' selected' : ''}>${esc(l.native === l.name ? l.name : `${l.native} — ${l.name}`)}</option>`).join('')}</optgroup>
    <optgroup label="${esc(tr('Other countries'))}">${LANGUAGES.filter((l) => l.group === 'world').map((l) => `<option value="${l.code}"${l.code === sel ? ' selected' : ''}>${esc(l.native === l.name ? l.name : `${l.native} — ${l.name}`)}</option>`).join('')}</optgroup>`;

  host.innerHTML = `
  <section class="tool-hero k-scan">
    <div class="wrap">
      <nav class="crumb" aria-label="Breadcrumb"><a href="/" data-link>${tr('Home')}</a><span aria-hidden="true">/</span><span>${tr('Scan Files')}</span></nav>
      <div class="th-row"><span class="fmt"><span class="pill c-scan">SCAN</span><svg class="arrow" width="22" height="16" viewBox="0 0 22 16" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 8h17M13 2l6 6-6 6"/></svg><span class="pill c-scan2">70 ${tr('languages')}</span></span>
      <div><h1>${tr('Scan Files')}</h1><p>${tr('Upload a photo or PDF in any language. FileFlux reads it, detects the language and translates it into the language you choose – then download it as Word, PDF or text.')}</p></div></div>
    </div>
  </section>
  <div class="wrap scan">
    <div class="scan-grid">
      <div class="panel scan-new">
        <h2>${tr('New scan')}</h2>
        <div class="tool-drop" id="scDrop" tabindex="0" role="button" aria-label="${esc(tr('Add photos or PDFs'))}">
          <span class="drop-ic" aria-hidden="true"><svg width="44" height="44" viewBox="0 0 48 48" fill="none"><path d="M6 15V9a3 3 0 013-3h6M33 6h6a3 3 0 013 3v6M42 33v6a3 3 0 01-3 3h-6M15 42H9a3 3 0 01-3-3v-6" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M14 18h20M14 24h20M14 30h12" stroke="var(--accent-ink)" stroke-width="2.6" stroke-linecap="round"/></svg></span>
          <p class="big">${tr('Drop photos or PDFs here')}</p>
          <p class="sub">${tr('Letters, notices, certificates, forms, books, screenshots – JPG, PNG, HEIC, TIFF or PDF, many at once.')}</p>
          <div class="row-btns"><button type="button" class="btn btn-ink" id="scPick">${tr('Choose files')}</button></div>
          <input type="file" id="scFile" class="sr" multiple accept="image/*,.heic,.heif,.tif,.tiff,.pdf,application/pdf">
        </div>
        <ul class="files" id="scFiles" aria-live="polite"></ul>
        <form class="opts scan-opts" id="scOpts">
          <div class="opt"><label for="scTarget">${tr('Translate into')}</label><select id="scTarget" name="target">${langOptions(opts.target, false)}</select></div>
          <div class="opt"><label for="scSource">${tr('Language of the document')}</label><select id="scSource" name="source">${langOptions(opts.source, true)}</select><p class="help">${tr('Leave on “Detect automatically” – set it only for very short or mixed texts.')}</p></div>
          <div class="opt"><label for="scEngine">${tr('How scanned pages are read')}</label><select id="scEngine" name="engine"><option value="ai"${opts.engine === 'ai' ? ' selected' : ''}>${esc(tr('AI reading – most accurate, every script (page images go to the secure service)'))}</option><option value="device"${opts.engine === 'device' ? ' selected' : ''}>${esc(tr('On this device – English & Hindi scans only (only text leaves the device)'))}</option></select><p class="help">${tr('PDFs with selectable text are always read exactly on your device.')}</p></div>
          <div class="opt"><label class="tgl"><input type="checkbox" name="review" ${opts.review ? 'checked' : ''}> ${tr('Maximum accuracy: a second expert pass checks every translated page (slower)')}</label></div>
          <div class="opt" id="scPwBox" hidden><label for="scPw">${tr('PDF password')}</label><input type="password" id="scPw" autocomplete="off"></div>
        </form>
        <div class="go"><button type="button" class="btn btn-primary btn-big" id="scGo" disabled>${tr('Scan & translate')}</button></div>
        <p class="notice" id="scSvc">${tr('Checking the translation service…')}</p>
      </div>
      <div class="panel scan-dash">
        <div class="scan-dash-h"><h2>${tr('My scans')}</h2><label class="search scan-q"><span class="sr">${tr('Search scans')}</span><input type="search" id="scQ" placeholder="${esc(tr('Search'))}" autocomplete="off"></label></div>
        <div class="scan-list" id="scList"><p class="help">${tr('Loading…')}</p></div>
        <div class="scan-dash-f"><p class="help">${tr('Your scans are saved only in this browser, on this device.')}</p><button type="button" class="btn btn-ghost" id="scClear" hidden>${tr('Delete all')}</button></div>
      </div>
    </div>
  </div>
  <dialog class="sc-view" id="scView" aria-labelledby="scVT"></dialog>`;

  const $ = (s) => host.querySelector(s);
  const fi = $('#scFile'), list = $('#scFiles'), goBtn = $('#scGo'), dash = $('#scList'), view = $('#scView');
  // options
  $('#scOpts').addEventListener('change', (e) => {
    const el = e.target; opts[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    if (el.name === 'target') ls.set(TARGET_KEY, el.value);
    ls.set(OPT_KEY, JSON.stringify({ source: opts.source, engine: opts.engine, review: opts.review }));
  });
  $('#scOpts').addEventListener('submit', (e) => e.preventDefault());
  // files
  const ACCEPT = /\.(jpe?g|jfif|png|webp|gif|bmp|tiff?|heic|heif|avif|pdf)$/i;
  const add = (fs) => { const arr = [...fs]; const good = arr.filter((f) => ACCEPT.test(f.name) || /^image\//.test(f.type)); if (good.length < arr.length) toast(tr('Some files were skipped – use photos or PDFs.')); files.push(...good); drawFiles(); };
  $('#scPick').addEventListener('click', (e) => { e.stopPropagation(); fi.click(); });
  $('#scDrop').addEventListener('click', (e) => { if (!e.target.closest('button')) fi.click(); });
  $('#scDrop').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); } });
  fi.addEventListener('change', () => { add(fi.files); fi.value = ''; });
  dropTarget($('#scDrop'), add);
  const onPaste = (e) => { if (!host.isConnected) { document.removeEventListener('paste', onPaste); return; } const fs = [...(e.clipboardData?.files || [])]; if (fs.length) add(fs); };
  document.addEventListener('paste', onPaste);
  function drawFiles() {
    list.innerHTML = files.map((f, i) => `<li class="file" data-i="${i}"><div class="thumb">${esc((f.name.split('.').pop() || '').toUpperCase().slice(0, 4))}</div><div><div class="fname">${esc(f.name)}</div><div class="fmeta" data-st>${formatBytes(f.size)}</div><div class="bar" hidden><i></i></div></div><div class="fbtns"><button type="button" class="ib" data-rm aria-label="${esc(tr('Remove'))} ${esc(f.name)}">✕</button></div></li>`).join('');
    goBtn.disabled = !files.length || busy;
    $('#scPwBox').hidden = !files.some((f) => /\.pdf$/i.test(f.name));
  }
  list.addEventListener('click', (e) => { if (busy) return; const b = e.target.closest('[data-rm]'); if (!b) return; files.splice(+b.closest('li').dataset.i, 1); drawFiles(); });
  const setRow = (i, p, msg, cls) => { const r = list.querySelector(`li[data-i="${i}"]`); if (!r) return; const bar = r.querySelector('.bar'); if (p != null) { bar.hidden = false; bar.querySelector('i').style.width = Math.round(Math.max(0, Math.min(1, p)) * 100) + '%'; } if (msg != null) { const st = r.querySelector('[data-st]'); st.textContent = msg; st.className = 'fmeta' + (cls ? ' ' + cls : ''); } };

  // service status
  (async () => {
    const el = $('#scSvc');
    try { svc = await api({ action: 'config' }); }
    catch (e) { svc = { ok: false, error: e.message }; }
    if (!host.isConnected) return;
    if (svc.ok && svc.ready) el.innerHTML = `${tr('Pages are read and translated by a secure AI service. Nothing is stored there; your scans stay in this browser.')}${svc.engine === 'mock' ? ' <b>(test mode)</b>' : ''}`;
    else if (Local.hasBrowserTranslator()) {
      el.classList.add('warn');
      el.textContent = `${tr('Translating on this device with your browser’s built-in translator (free, private):')} ${LOCAL_LIST()}. ${tr('The other languages and AI reading of scans need the AI translation service, which the site owner has not switched on yet.')}`;
      host.querySelectorAll('#scTarget option').forEach((o) => { if (!Local.browserCode(o.value)) o.textContent += ' · ' + tr('AI service needed'); });
    } else { el.classList.add('warn'); el.textContent = noLocalMsg(null, null); }
  })();

  /* ---------------- reading ---------------- */
  async function readPage(canvas, i, n, onP) {
    if (opts.engine === 'ai' && svc?.ok && svc?.ready) {
      let c = fit(canvas, 2000); let blob = await canvasJpeg(c, 0.86);
      if (blob.size > 6e6) { c = fit(canvas, 1600); blob = await canvasJpeg(c, 0.8); }
      onP?.(`${tr('Reading page')} ${i + 1}/${n} (AI)`);
      const r = await api({ action: 'read', image: await b64(blob), mediaType: 'image/jpeg', hint: opts.source });
      return { md: r.markdown, from: 'ai', lang: r.language, conf: r.confidence };
    }
    const { ocrCanvas } = await import('../engines/ocr.js');
    const r = await ocrCanvas(canvas, ['eng', 'hin'], (x, m) => onP?.(`${m} – ${tr('page')} ${i + 1}/${n}`));
    return { md: r.paragraphs.map((p) => p.text).join('\n\n') || r.text, from: 'ocr', conf: (r.conf || 0) / 100 };
  }
  async function readFile(file, onP) {
    const pages = []; let thumb = null;
    const mkThumb = async (c) => { if (!thumb) thumb = URL.createObjectURL(await canvasJpeg(fit(c, 360), 0.8)); };
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
      const P = await import('../engines/pdf.js'); const T = await import('../engines/pdftable.js'); const { extractPage } = await import('../engines/tablecore.js');
      const doc = await P.openPdf(file, $('#scPw').value);
      const n = doc.numPages; if (n > 200) throw new UserError(tr('This PDF has more than 200 pages – split it first.'));
      for (let p = 1; p <= n; p++) {
        const page = await doc.getPage(p); const vp = page.getViewport({ scale: 1 });
        onP?.(`${tr('Reading page')} ${p}/${n}`, (p - 1) / n * 0.4);
        const { lines: pl, width } = await P.pageLines(page, true);
        const lines = T.linesFromPdf(pl); await T.flagLostGlyphs(lines);
        const chars = lines.reduce((a, l) => a + l.frags.reduce((b, f) => b + f.text.replace(/\s/g, '').length, 0), 0);
        const broken = lines.some((l) => l.frags.some((f) => f.broken && f.bad >= 2));
        if (!thumb || chars < 25 || broken) {
          const c = await P.renderPage(page, Math.min(P.pageScale(page, 200), 2400 / Math.max(vp.width, vp.height)));
          await mkThumb(c);
          if (chars < 25 || broken) { pages.push(await readPage(c, p - 1, n, (m) => onP?.(m, (p - 0.5) / n * 0.4))); c.width = c.height = 0; page.cleanup(); continue; }
          c.width = c.height = 0;
        }
        const rules = await P.pageRules(page, vp);
        pages.push({ md: blocksToMd(extractPage(lines, rules, width)), from: 'text' });
        page.cleanup();
      }
      await P.closeDoc(doc);
    } else {
      const { decodeImage } = await import('../engines/image.js');
      const frames = await decodeImage(file, { allFrames: true });
      for (let i = 0; i < frames.length; i++) { await mkThumb(frames[i]); pages.push(await readPage(frames[i], i, frames.length, (m) => onP?.(m, (i + 0.5) / frames.length * 0.4))); }
    }
    return { pages, thumb };
  }

  /* ---------------- detecting & translating ---------------- */
  async function detect(pages) {
    if (opts.source !== 'auto') return { code: opts.source, conf: 1, how: 'chosen' };
    const votes = new Map();
    for (const p of pages) if (p.lang) votes.set(p.lang, (votes.get(p.lang) || 0) + p.md.length * (p.conf || 0.5));
    if (votes.size) { const [code] = [...votes].sort((a, b) => b[1] - a[1])[0]; const conf = pages.filter((p) => p.lang === code).reduce((a, p) => Math.max(a, p.conf || 0), 0); return { code, conf, how: 'ai' }; }
    const text = pages.map((p) => p.md).join('\n\n').slice(0, 3000);
    if (!text.trim()) return { code: null, conf: 0 };
    if (svcReady()) { try { const r = await api({ action: 'detect', text }); return { code: r.language, conf: r.confidence, how: 'ai' }; } catch (e) { if (!(e instanceof ServiceError)) throw e; } }
    return Local.localDetect(text); // no AI service: detect on this device
  }
  const svcReady = () => !!(svc && svc.ok && svc.ready);
  const LOCAL_LIST = () => Local.browserLanguages().filter((c) => c !== 'en-IN').map((c) => findLang(c).name).join(', ');
  function noLocalMsg(src, tgt) {
    if (!Local.hasBrowserTranslator()) return tr('Translation is not switched on for this website, and this browser has no built-in translator. Open this page in Google Chrome or Microsoft Edge on a computer (or Chrome on Android) to translate on your device – or the site owner can switch on the AI translation service.');
    const bad = [src, tgt].map(findLang).filter((l) => l && !Local.browserCode(l.code)).map((l) => l.name);
    return `${tr('Your browser can translate on this device between')} ${LOCAL_LIST()}. ${bad.join(' / ')} ${tr('needs the AI translation service, which the site owner has not switched on yet.')}`;
  }
  /* AI service when it is set up; otherwise (or if it fails) the browser's own on-device translator */
  async function translatePages(orig, src, tgt, onP) {
    if (svcReady()) {
      try { return await serverPages(orig, src, tgt, onP); }
      catch (e) { if (!(e instanceof ServiceError) || !src || (await Local.localRoute(src, tgt)) === 'no') throw e; onP?.(tr('AI service unavailable – translating on this device…'), 0.45); }
    }
    if (!src) throw new ServiceError(tr('The language of this document could not be detected – choose it under “Language of the document” and try again.'));
    const route = await Local.localRoute(src, tgt);
    if (route === 'no') throw new ServiceError(noLocalMsg(src, tgt));
    const out = [];
    for (let i = 0; i < orig.length; i++) {
      try { out.push(await Local.localTranslateMd(orig[i], src, tgt, (m) => onP?.(m))); }
      catch (e) { const err = new ServiceError(e instanceof Local.NeedsClick ? e.message : tr('The browser translator stopped: ') + (e.message || e)); err.needsClick = e instanceof Local.NeedsClick; throw err; }
      onP?.(`${tr('Translating on this device')} – ${i + 1}/${orig.length} ${tr(orig.length === 1 ? 'page' : 'pages')}`, 0.45 + 0.55 * (i + 1) / orig.length);
    }
    return { pages: out, engine: route === 'pivot' ? 'on-device translator (via English)' : 'on-device translator', corrections: 0, local: true };
  }
  const sameLang = (a, b) => { const x = findLang(a), y = findLang(b); return !!x && !!y && (x.code === y.code || (x.google && x.google === y.google && x.google === 'en')); };
  async function serverPages(orig, src, tgt, onP) {
    const out = new Array(orig.length); let done = 0, corrections = 0, engine = '';
    // long pages are split at paragraph boundaries so nothing is cut off
    const chunks = (md) => { const parts = md.split(/\n{2,}/); const out2 = []; let cur = ''; for (const p of parts) { if (cur && (cur + '\n\n' + p).length > 6000) { out2.push(cur); cur = p; } else cur = cur ? cur + '\n\n' + p : p; } if (cur) out2.push(cur); return out2; };
    let next = 0;
    const worker = async () => {
      while (next < orig.length) {
        const i = next++; const md = orig[i];
        if (!md.trim()) { out[i] = ''; done++; continue; }
        const parts = [];
        for (const c of chunks(md)) {
          const r = await api({ action: 'translate', text: c, source: src || 'auto', target: tgt, review: false });
          let text = r.translation; engine = r.engine || engine;
          if (opts.review && text.trim()) { // expert review pass: original + draft → corrected translation
            const rv = await api({ action: 'review', text: c, draft: text, source: src || r.source || 'auto', target: tgt });
            text = rv.translation || text; corrections += rv.corrections || 0; engine = engine + ' + review';
          }
          parts.push(text);
        }
        out[i] = parts.join('\n\n'); done++;
        onP?.(`${tr('Translating')} – ${done}/${orig.length} ${tr(orig.length === 1 ? 'page' : 'pages')}${opts.review ? ' + ' + tr('review') : ''}`, 0.45 + 0.55 * done / orig.length);
      }
    };
    onP?.(`${tr('Translating')}…`, 0.45);
    await Promise.all([worker(), worker()]);
    return { pages: out, engine, corrections };
  }

  goBtn.addEventListener('click', async () => {
    if (!files.length || busy) return;
    if (!svcReady()) { if (opts.source !== 'auto') Local.warmUp(opts.source, opts.target); else if (Local.browserCode(opts.target) !== 'en') Local.warmUp('en', opts.target); }
    busy = true; setBusy(true); goBtn.disabled = true; goBtn.textContent = tr('Working…');
    $('#scOpts').querySelectorAll('select,input').forEach((x) => (x.disabled = true));
    const tgt = opts.target; let lastId = null, okCount = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i]; const onP = (m, p) => setRow(i, p ?? null, m);
      try {
        setRow(i, 0.02, tr('Starting…'));
        const { pages, thumb } = await readFile(f, onP);
        if (!pages.some((p) => p.md.trim())) throw new UserError(tr('No text was found in this file.'));
        onP(tr('Detecting the language…'), 0.42);
        let src = { code: null, conf: 0 };
        try { src = await detect(pages); } catch (e) { if (!(e instanceof ServiceError)) throw e; }
        const rec = { id: uid(), name: f.name, size: f.size, created: Date.now(), thumb: thumb ? await blobUrlToData(thumb) : null, orig: pages.map((p) => p.md), from: pages.map((p) => p.from),
          source: { code: src.code, conf: src.conf, how: src.how || 'none' }, translations: {}, current: tgt, review: opts.review };
        if (src.code && sameLang(src.code, tgt)) rec.translations[tgt] = { pages: rec.orig.slice(), engine: 'same language', created: Date.now(), same: true };
        else {
          try { const t = await translatePages(rec.orig, src.code, tgt, onP); rec.translations[tgt] = { ...t, created: Date.now() }; }
          catch (e) { if (!(e instanceof ServiceError)) throw e; rec.error = e.message; rec.needsClick = !!e.needsClick; rec.wanted = tgt; rec.current = null; }
        }
        await DB.put(rec); lastId = rec.id; okCount++;
        const l = findLang(src.code);
        setRow(i, 1, rec.error ? `${tr('Read, but not translated')}: ${rec.error}` : `${tr('Done')} – ${l ? l.name : tr('language unknown')} → ${findLang(tgt).name}`, rec.error ? 'err' : 'ok');
      } catch (e) { console.error(e); setRow(i, 0, e.message || String(e), 'err'); }
    }
    busy = false; setBusy(false); goBtn.textContent = tr('Scan & translate');
    $('#scOpts').querySelectorAll('select,input').forEach((x) => (x.disabled = false));
    files = files.filter((_, i) => list.querySelector(`li[data-i="${i}"] .err`)); // keep failed files for another try
    setTimeout(drawFiles, okCount ? 2500 : 0);
    await drawDash();
    if (okCount === 1 && lastId) openView(lastId);
    window.__ffScanDone = (window.__ffScanDone || 0) + 1;
  });
  const blobUrlToData = async (u) => { const b = await (await fetch(u)).blob(); URL.revokeObjectURL(u); return new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); }); };

  /* ---------------- dashboard ---------------- */
  let recs = [];
  async function drawDash() {
    try { recs = (await DB.all()).sort((a, b) => b.created - a.created); } catch { dash.innerHTML = `<p class="help">${tr('Your browser does not allow saving scans (private mode?).')}</p>`; return; }
    const q = $('#scQ').value.trim().toLowerCase();
    const shown = recs.filter((r) => !q || (r.name + ' ' + (findLang(r.source.code)?.name || '') + ' ' + Object.keys(r.translations).map((c) => findLang(c)?.name).join(' ')).toLowerCase().includes(q));
    $('#scClear').hidden = !recs.length;
    dash.innerHTML = shown.length ? shown.map((r) => {
      const s = findLang(r.source.code); const t = r.current ? findLang(r.current) : null;
      return `<button type="button" class="sc-card" data-id="${r.id}"><span class="sc-th">${r.thumb ? `<img src="${r.thumb}" alt="">` : 'DOC'}</span><span class="sc-meta"><b>${esc(r.name)}</b><span>${esc(s ? s.name : tr('Unknown language'))} → ${esc(t ? t.name : tr('not translated'))}</span><small>${new Date(r.created).toLocaleString()} · ${r.orig.length} ${tr(r.orig.length === 1 ? 'page' : 'pages')}${Object.keys(r.translations).length > 1 ? ` · ${Object.keys(r.translations).length} ${tr('languages')}` : ''}</small></span></button>`;
    }).join('') : `<p class="help sc-empty">${recs.length ? tr('No scan matches your search.') : tr('No scans yet. Your translated files will appear here.')}</p>`;
  }
  $('#scQ').addEventListener('input', drawDash);
  dash.addEventListener('click', (e) => { const c = e.target.closest('.sc-card'); if (c) openView(c.dataset.id); });
  $('#scClear').addEventListener('click', async () => { if (!confirm(tr('Delete all saved scans from this device?'))) return; await DB.clear(); drawDash(); });
  drawDash();

  /* ---------------- viewer ---------------- */
  let mdr = null;
  const md2html = async (md) => {
    if (!mdr) { const { Marked } = await import('marked'); mdr = new Marked({ gfm: true, breaks: false, renderer: { html(t) { return esc(t.text || ''); }, link(t) { return this.parser.parseInline(t.tokens); }, image(t) { return esc(t.text || ''); } } }); }
    return mdr.parse(String(md || ''));
  };
  async function openView(id, page = 0, mode = 'both') {
    const r = (await DB.all()).find((x) => x.id === id); if (!r) return;
    const { scriptFor, cssFont, loadFont } = await import('./export.js');
    const tcode = r.current && r.translations[r.current] ? r.current : null; const tr0 = tcode ? r.translations[tcode] : null;
    const s = findLang(r.source.code), t = tcode ? findLang(tcode) : null;
    const n = r.orig.length; page = Math.max(0, Math.min(n - 1, page));
    const so = scriptFor(r.orig.join(' ').slice(0, 2000), r.source.code), st = tr0 ? scriptFor(tr0.pages.join(' ').slice(0, 2000), tcode) : 'Latn';
    await Promise.all([loadFont(so, r.orig[page]), tr0 ? loadFont(st, tr0.pages[page]) : null]);
    const conf = r.source.conf && r.source.how !== 'chosen' ? ` · ${Math.round(r.source.conf * 100)}%` : '';
    const how = r.source.how === 'chosen' ? tr('chosen') : tr('detected');
    const wanted = r.wanted || ls.get(TARGET_KEY) || 'hi';
    const nm = (l) => (l.native === l.name ? esc(l.name) : `${esc(l.name)} – <bdi>${esc(l.native)}</bdi>`);
    view.innerHTML = `<div class="sc-v">
      <div class="sc-vh"><div><h2 id="scVT">${esc(r.name)}</h2><p class="muted">${s ? nm(s) : esc(tr("Unknown language"))} <small>(${how}${conf})</small> → <b>${t ? nm(t) : esc(tr("not translated"))}</b> · ${n} ${tr(n === 1 ? 'page' : 'pages')}${tr0 && tr0.engine ? ` · ${esc(tr0.same ? tr('already in this language') : tr0.engine)}` : ''}${tr0 && tr0.corrections ? ` · ${tr0.corrections} ${tr('review fixes')}` : ''}</p></div><button type="button" class="ib" data-x aria-label="${esc(tr('Close'))}">✕</button></div>
      <div class="sc-vbar">
        <div class="sc-mode" role="tablist">${[['both', tr('Side by side')], ['trans', tr('Translation')], ['orig', tr('Original')]].map(([m, l]) => `<button type="button" role="tab" data-mode="${m}" aria-selected="${m === mode}">${l}</button>`).join('')}</div>
        ${n > 1 ? `<div class="sc-pg"><button type="button" class="ib" data-pg="-1" ${page === 0 ? 'disabled' : ''} aria-label="${esc(tr('Previous page'))}">‹</button><span>${tr('Page')} ${page + 1} / ${n}</span><button type="button" class="ib" data-pg="1" ${page === n - 1 ? 'disabled' : ''} aria-label="${esc(tr('Next page'))}">›</button></div>` : ''}
      </div>
      <div class="sc-body mode-${mode}">
        <article class="sc-col sc-o" lang="${esc(s?.code || '')}" dir="${s?.dir || 'auto'}" style="font-family:${esc(cssFont(so))}"><h3>${tr('Original')}${r.from[page] ? ` <small>· ${esc({ text: tr('exact PDF text'), ai: tr('read by AI'), ocr: tr('read on device') }[r.from[page]] || '')}</small>` : ''}</h3><div class="sc-md">${await md2html(r.orig[page])}</div></article>
        ${tr0 ? `<article class="sc-col sc-t" lang="${esc(t.code)}" dir="${t.dir}" style="font-family:${esc(cssFont(st))}"><h3>${esc(t.name)}</h3><div class="sc-md">${await md2html(tr0.pages[page])}</div></article>`
    : `<article class="sc-col sc-t sc-none"><h3>${tr('Translation')}</h3><div class="sc-nomsg"><p><b>${tr('Not translated yet.')}</b></p>${r.error ? `<p>${esc(r.error)}</p>` : ''}<button type="button" class="btn btn-primary" data-now>${tr('Translate into')} ${esc(findLang(wanted)?.name || '')}</button></div></article>`}
      </div>
      <div class="sc-vf">
        <div class="sc-dl">${tr0 ? `<b>${tr('Download')}</b>
          <button type="button" class="btn btn-primary" data-dl="docx">Word</button><button type="button" class="btn btn-ghost" data-dl="pdf">PDF</button><button type="button" class="btn btn-ghost" data-dl="txt">${tr('Text')}</button><button type="button" class="btn btn-ghost" data-dl="bi">${tr('Both languages (Word)')}</button><button type="button" class="chip" data-copy>${tr('Copy translation')}</button>` : ''}
          <button type="button" class="chip" data-dl="orig">${tr('Original text')}</button></div>
        <div class="sc-more"><label for="scAgain">${tr('Translate into another language')}</label><select id="scAgain">${langOptions(tr0 ? (tcode !== 'en' ? 'en' : 'hi') : wanted, false)}</select><button type="button" class="btn btn-ink" data-again>${tr('Translate')}</button>
          ${Object.keys(r.translations).length > 1 ? `<span class="sc-have">${tr('Ready')}: ${Object.keys(r.translations).map((c) => `<button type="button" class="chip${c === tcode ? ' on' : ''}" data-use="${c}">${esc(findLang(c)?.name || c)}</button>`).join('')}</span>` : ''}
          <button type="button" class="btn btn-ghost sc-del" data-del>${tr('Delete')}</button></div>
      </div></div>`;
    if (!view.open) view.showModal();
    view.querySelector('[data-x]').addEventListener('click', () => view.close());
    view.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => openView(id, page, b.dataset.mode)));
    view.querySelectorAll('[data-pg]').forEach((b) => b.addEventListener('click', () => openView(id, page + +b.dataset.pg, mode)));
    view.querySelectorAll('[data-use]').forEach((b) => b.addEventListener('click', async () => { r.current = b.dataset.use; await DB.put(r); drawDash(); openView(id, page, mode); }));
    view.querySelector('[data-copy]')?.addEventListener('click', async () => { const { toText } = await import('./export.js'); try { await navigator.clipboard.writeText((await (await toText(tr0.pages)).text()).replace(/^﻿/, '')); toast(tr('Copied.')); } catch { toast(tr('Copy is blocked by your browser.')); } });
    view.querySelector('[data-del]').addEventListener('click', async () => { if (!confirm(tr('Delete this scan from this device?'))) return; await DB.del(id); view.close(); drawDash(); });
    view.querySelectorAll('[data-dl]').forEach((b) => b.addEventListener('click', async () => {
      const E = await import('./export.js'); const kind = b.dataset.dl; const base = baseName(r.name);
      b.disabled = true; const old = b.textContent; b.textContent = tr('Preparing…');
      try {
        let blob, name;
        if (kind === 'docx') { blob = await E.toDocx({ pages: tr0.pages, lang: tcode, title: base }); name = `${base}-${tcode}.docx`; }
        else if (kind === 'bi') { blob = await E.toDocx({ pages: tr0.pages, lang: tcode, title: base }, { bilingual: true, originals: r.orig, srcLang: r.source.code }); name = `${base}-${r.source.code || 'orig'}-${tcode}.docx`; }
        else if (kind === 'pdf') { blob = await E.toPdf({ pages: tr0.pages, lang: tcode, title: base }); name = `${base}-${tcode}.pdf`; }
        else if (kind === 'txt') { blob = await E.toText(tr0.pages); name = `${base}-${tcode}.txt`; }
        else { blob = await E.toText(r.orig); name = `${base}-original.txt`; }
        window.__ffResults = [{ blob, name }];
        downloadBlob(blob, name);
      } catch (e) { console.error(e); toast(e.message || String(e)); }
      finally { b.disabled = false; b.textContent = old; }
    }));
    view.querySelector('[data-now]')?.addEventListener('click', () => { view.querySelector('#scAgain').value = wanted; view.querySelector('[data-again]').click(); });
    view.querySelector('[data-again]').addEventListener('click', async (e) => {
      const code = view.querySelector('#scAgain').value; const btn = e.currentTarget;
      if (!svcReady() && r.source.code) Local.warmUp(r.source.code, code, (m) => { btn.textContent = m; }); // language packs download only right after a click
      if (r.translations[code]) { r.current = code; await DB.put(r); drawDash(); openView(id, page, mode); return; }
      btn.disabled = true; setBusy(true);
      try {
        if (r.source.code && sameLang(r.source.code, code)) r.translations[code] = { pages: r.orig.slice(), engine: 'same language', created: Date.now(), same: true };
        else { const t2 = await translatePages(r.orig, r.source.code, code, (m) => { btn.textContent = m; }); r.translations[code] = { ...t2, created: Date.now() }; }
        r.current = code; delete r.error; await DB.put(r); drawDash(); openView(id, page, mode);
      } catch (err) {
        r.error = err.message || String(err); r.wanted = code; await DB.put(r);
        if (!r.current) openView(id, page, mode); else { toast(r.error); btn.disabled = false; btn.textContent = tr('Translate'); }
      }
      finally { setBusy(false); }
    });
  }
  if (ctx.files && ctx.files.length) add(ctx.files);
  window.__ffScan = { open: openView, all: () => DB.all() };
}
