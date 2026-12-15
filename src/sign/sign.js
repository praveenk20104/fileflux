/* FileFlux – Sign PDF: draw, type or upload signatures (photo backgrounds removed automatically),
   place them anywhere, as many times as needed, on any page. The PDF itself is not re-rendered:
   signatures are added on top as transparent images at the exact spot shown on screen, so the page's
   own background, text and quality stay untouched. Designed & developed by Praveen Kumar. */
import '@fontsource/dancing-script/400.css';
import '@fontsource/great-vibes/400.css';
import '@fontsource/sacramento/400.css';
import '@fontsource/caveat/500.css';
import { baseName, downloadBlob, formatBytes, UserError } from '../engines/util.js';
import { makeCanvas } from '../engines/image.js';

const FONTS = [['Great Vibes', 'Great Vibes'], ['Dancing Script', 'Dancing Script'], ['Sacramento', 'Sacramento'], ['Caveat', 'Caveat']];
const INKS = [['#101624', 'Black'], ['#1a3a9c', 'Blue'], ['#0b5d3b', 'Green'], ['#a11d2a', 'Red']];
const STORE = 'ff-signatures-v1';
const uid = () => Math.random().toString(36).slice(2, 10);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const todayText = () => { const d = new Date(); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };

/** trims transparent borders */
function trim(canvas, pad = 6) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true }); const { width: w, height: h } = canvas;
  const d = ctx.getImageData(0, 0, w, h).data; let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const out = makeCanvas(x1 - x0 + 1, y1 - y0 + 1); out.getContext('2d').drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}
async function toDataUrl(c) {
  if (c.toDataURL) return c.toDataURL('image/png');
  const b = await c.convertToBlob({ type: 'image/png' }); return new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
}
const dataUrlBytes = (u) => Uint8Array.from(atob(u.split(',')[1]), (c) => c.charCodeAt(0));

/** Renders text (typed signature, date, free text) as a transparent high-resolution PNG */
async function textPng(text, font, color, px = 150) {
  try { await document.fonts.load(`${px}px "${font}"`, text); } catch { /* fall back */ }
  const fam = `"${font}","Noto Sans Devanagari Variable",system-ui,sans-serif`;
  const m = makeCanvas(10, 10).getContext('2d'); m.font = `${px}px ${fam}`;
  const tw = Math.ceil(m.measureText(text).width);
  const c = makeCanvas(tw + px * 1.2, Math.ceil(px * 2)); const ctx = c.getContext('2d');
  ctx.font = `${px}px ${fam}`; ctx.fillStyle = color; ctx.textBaseline = 'middle'; ctx.fillText(text, px * 0.6, c.height / 2);
  const t = trim(c, Math.round(px * 0.06)); if (!t) throw new UserError('Type something first.');
  return { url: await toDataUrl(t), w: t.width, h: t.height };
}

export function mount(root, ctx) {
  const { tr, toast, esc, setBusy } = ctx;
  const S = { file: null, bytes: null, password: '', doc: null, vps: [], sigs: [], items: [], armed: null, sel: null };
  try { if (localStorage.getItem(STORE + '-on') === '1') S.sigs = JSON.parse(localStorage.getItem(STORE) || '[]'); } catch { /* ignore */ }
  const remember = () => { try { if (localStorage.getItem(STORE + '-on') === '1') localStorage.setItem(STORE, JSON.stringify(S.sigs.filter((s) => s.kind !== 'date' && s.kind !== 'text'))); } catch { toast('Could not save on this device – storage is full.'); } };

  root.innerHTML = `
  <div class="wrap sg k-pdf">
    <div class="panel sg-start" id="sgStart">
      <div class="tool-drop" id="sgDrop" tabindex="0" role="button" aria-label="${esc(tr('Choose a PDF'))}">
        <span class="drop-ic" aria-hidden="true"><svg width="44" height="44" viewBox="0 0 48 48" fill="none"><path d="M12 5h17l9 9v27a2 2 0 01-2 2H12a2 2 0 01-2-2V7a2 2 0 012-2z" fill="var(--surface)" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/><path d="M15 33c3-6 5-6 6-2s3 4 5-1 4-3 5 1 3 2 5-1" stroke="var(--accent-ink)" stroke-width="2.6" stroke-linecap="round" fill="none"/></svg></span>
        <p class="big">${tr('Drop a PDF here')}</p>
        <p class="sub">${tr('Then add your signature, initials, date or text – as many as you need, on any page.')}</p>
        <div class="row-btns"><button type="button" class="btn btn-ink" id="sgPick">${tr('Choose PDF')}</button></div>
        <input type="file" id="sgFile" class="sr" accept=".pdf,application/pdf">
      </div>
      <div class="opt sg-pw" id="sgPwBox" hidden><label for="sgPw">${tr('This PDF is password-protected. Enter its password:')}</label><div class="sg-pwrow"><input type="password" id="sgPw" autocomplete="off"><button type="button" class="btn btn-ink" id="sgPwGo">${tr('Open')}</button></div></div>
    </div>
    <div class="sg-work" id="sgWork" hidden>
      <aside class="sg-side">
        <div class="panel">
          <h2>${tr('Your signatures')}</h2>
          <p class="help sg-tip" id="sgTip">${tr('Add a signature, then tap it and tap the page where it should go.')}</p>
          <div class="sg-list" id="sgList"></div>
          <div class="sg-adds">
            <button type="button" class="btn btn-ink" data-new="sig">+ ${tr('Signature')}</button>
            <button type="button" class="btn btn-ghost" data-new="initials">+ ${tr('Initials')}</button>
            <button type="button" class="chip" data-new="date">+ ${tr('Date')}</button>
            <button type="button" class="chip" data-new="text">+ ${tr('Text')}</button>
          </div>
          <label class="tgl sg-rem"><input type="checkbox" id="sgRemember"> ${tr('Remember my signatures on this device')}</label>
        </div>
        <div class="panel sg-selp" id="sgSel" hidden>
          <h2>${tr('Selected item')}</h2>
          <div class="sg-selbtns">
            <button type="button" class="btn btn-ghost" id="sgAll">${tr('Same spot on every page')}</button>
            <button type="button" class="btn btn-ghost" id="sgDup">${tr('Duplicate')}</button>
            <button type="button" class="btn btn-ghost sg-danger" id="sgDel">${tr('Remove')}</button>
          </div>
          <p class="help">${tr('Drag to move · drag the corner to resize · arrow keys nudge · Delete removes')}</p>
        </div>
        <div class="panel">
          <p class="sg-count" id="sgCount"></p>
          <button type="button" class="btn btn-primary btn-big" id="sgGo" disabled>${tr('Sign & download PDF')}</button>
          <p class="hint"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/></svg><span>${tr('Signed on your device. The PDF is never uploaded, and its pages are not re-saved as images.')}</span></p>
          <div class="sg-res" id="sgRes" hidden></div>
          <button type="button" class="btn btn-ghost sg-other" id="sgOther">${tr('Use another PDF')}</button>
        </div>
      </aside>
      <div class="sg-doc" id="sgDoc" aria-label="${esc(tr('PDF pages'))}"></div>
    </div>
  </div>
  <dialog class="sg-dlg" id="sgDlg" aria-labelledby="sgDlgT">
    <form method="dialog" class="sg-dlg-in">
      <div class="sg-dlg-h"><h2 id="sgDlgT">${tr('Create your signature')}</h2><button type="button" class="ib" id="sgDlgX" aria-label="Close">✕</button></div>
      <div class="sg-tabs" role="tablist">
        <button type="button" role="tab" data-tab="draw" aria-selected="true">${tr('Draw')}</button>
        <button type="button" role="tab" data-tab="type" aria-selected="false">${tr('Type')}</button>
        <button type="button" role="tab" data-tab="upload" aria-selected="false">${tr('Upload photo')}</button>
      </div>
      <div class="sg-pane" data-pane="draw">
        <div class="sg-pad"><canvas id="sgPad" aria-label="${esc(tr('Draw your signature here'))}"></canvas><span class="sg-line" aria-hidden="true"></span><span class="sg-ph" id="sgPadPh">${tr('Sign here with your mouse, finger or pen')}</span></div>
        <div class="sg-row"><div class="sg-inks" data-for="draw"></div><label class="sg-w">${tr('Pen')} <input type="range" id="sgPen" min="1" max="8" step="0.5" value="3"></label><button type="button" class="chip" id="sgUndo">${tr('Undo')}</button><button type="button" class="chip" id="sgClear">${tr('Clear')}</button></div>
      </div>
      <div class="sg-pane" data-pane="type" hidden>
        <input type="text" id="sgName" class="sg-name" placeholder="${esc(tr('Type your name'))}" maxlength="60" autocomplete="name">
        <div class="sg-fonts" id="sgFonts"></div>
        <div class="sg-row"><div class="sg-inks" data-for="type"></div></div>
      </div>
      <div class="sg-pane" data-pane="upload" hidden>
        <div class="tool-drop sg-updrop" id="sgUpDrop" tabindex="0" role="button"><p class="big">${tr('Photo or scan of your signature')}</p><p class="sub">${tr('Sign on white paper and take a photo. Shadows, paper colour, lines and specks are removed automatically.')}</p><input type="file" id="sgUp" class="sr" accept="image/*,.heic,.heif"></div>
        <div class="sg-upres" id="sgUpRes" hidden>
          <div class="sg-prev"><div class="sg-chk"><img id="sgUpImg" alt="${esc(tr('Cleaned signature'))}"></div><div class="sg-paper"><img id="sgUpImg2" alt=""></div></div>
          <div class="sg-row"><label class="sg-w">${tr('Clean-up')} <input type="range" id="sgStr" min="0" max="100" step="5" value="50"></label>
            <select id="sgInk"><option value="original">${tr('Keep ink colour')}</option><option value="blue">${tr('Blue ink')}</option><option value="black">${tr('Black ink')}</option></select>
            <button type="button" class="chip" id="sgUpAgain">${tr('Another photo')}</button></div>
        </div>
      </div>
      <div class="sg-dlg-f"><button type="button" class="btn btn-ghost" id="sgCancel">${tr('Cancel')}</button><button type="button" class="btn btn-primary" id="sgSave">${tr('Use this signature')}</button></div>
    </form>
  </dialog>`;

  const $ = (s) => root.querySelector(s);
  const listEl = $('#sgList'), docEl = $('#sgDoc'), dlg = $('#sgDlg');
  $('#sgRemember').checked = (() => { try { return localStorage.getItem(STORE + '-on') === '1'; } catch { return false; } })();
  $('#sgRemember').addEventListener('change', (e) => { try { if (e.target.checked) { localStorage.setItem(STORE + '-on', '1'); remember(); } else { localStorage.removeItem(STORE + '-on'); localStorage.removeItem(STORE); } } catch { /* ignore */ } });

  /* ---------------- open PDF ---------------- */
  const fi = $('#sgFile');
  $('#sgPick').addEventListener('click', (e) => { e.stopPropagation(); fi.click(); });
  $('#sgDrop').addEventListener('click', (e) => { if (!e.target.closest('button')) fi.click(); });
  $('#sgDrop').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); } });
  fi.addEventListener('change', () => { if (fi.files[0]) openFile(fi.files[0]); fi.value = ''; });
  ctx.dropTarget($('#sgDrop'), (fs) => { const f = [...fs].find((x) => /\.pdf$/i.test(x.name) || x.type === 'application/pdf'); if (f) openFile(f); else toast(tr('Please choose a PDF file.')); });
  $('#sgPwGo').addEventListener('click', () => openFile(S.file, $('#sgPw').value));
  $('#sgPw').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); openFile(S.file, $('#sgPw').value); } });
  $('#sgOther').addEventListener('click', () => { if (S.items.length && !confirm(tr('Remove the placed signatures and choose another PDF?'))) return; reset(); });

  async function openFile(file, password = '') {
    S.file = file; S.password = password;
    const { openPdf } = await import('../engines/pdf.js');
    let doc;
    try { doc = await openPdf(file, password); }
    catch (e) {
      if (/password/i.test(e.message)) { $('#sgPwBox').hidden = false; $('#sgPw').focus(); if (password) toast(tr('Wrong password for this PDF.')); return; }
      toast(e.message); return;
    }
    S.doc = doc; S.bytes = new Uint8Array(await file.arrayBuffer()); S.items = []; S.sel = null;
    S.vps = [];
    for (let p = 1; p <= doc.numPages; p++) { const pg = await doc.getPage(p); S.vps.push(pg.getViewport({ scale: 1 })); }
    $('#sgStart').hidden = true; $('#sgWork').hidden = false; $('#sgRes').hidden = true;
    drawPages(); drawList(); update();
    if (!S.sigs.some((s) => s.kind === 'sig')) openDialog('sig');
  }
  function reset() {
    S.doc = null; S.items = []; S.sel = null; S.armed = null; docEl.innerHTML = '';
    $('#sgStart').hidden = false; $('#sgWork').hidden = true; $('#sgPwBox').hidden = true; $('#sgPw').value = '';
  }

  /* ---------------- pages ---------------- */
  let io = null;
  function drawPages() {
    io?.disconnect();
    docEl.innerHTML = S.vps.map((vp, i) => `<div class="sg-pg" data-p="${i}" style="aspect-ratio:${vp.width}/${vp.height}"><canvas></canvas><div class="sg-layer" data-p="${i}"></div><span class="sg-pno">${i + 1} / ${S.vps.length}</span></div>`).join('');
    io = new IntersectionObserver((ents) => { for (const e of ents) if (e.isIntersecting) { io.unobserve(e.target); renderPage(+e.target.dataset.p, e.target.querySelector('canvas')); } }, { rootMargin: '600px 0px' });
    docEl.querySelectorAll('.sg-pg').forEach((el) => io.observe(el));
    drawItems();
  }
  async function renderPage(i, canvas) {
    const page = await S.doc.getPage(i + 1);
    const cssW = canvas.parentElement.clientWidth || 800;
    const scale = (cssW * Math.min(2, window.devicePixelRatio || 1)) / S.vps[i].width;
    const vp = page.getViewport({ scale });
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
    const c2 = canvas.getContext('2d'); c2.fillStyle = '#fff'; c2.fillRect(0, 0, canvas.width, canvas.height);
    try { await page.render({ canvasContext: c2, viewport: vp, canvas }).promise; } catch { /* page drawn partly */ }
    page.cleanup();
  }

  /* ---------------- placed items ---------------- */
  const sigOf = (id) => S.sigs.find((s) => s.id === id);
  function itemHtml(it) {
    const s = sigOf(it.sig); if (!s) return '';
    return `<div class="sg-it${S.sel === it.id ? ' sel' : ''}" data-id="${it.id}" tabindex="0" role="img" aria-label="${esc(s.label || s.kind)}" style="left:${it.x * 100}%;top:${it.y * 100}%;width:${it.w * 100}%;height:${it.h * 100}%"><img src="${s.url}" alt="" draggable="false"><button type="button" class="sg-x" aria-label="${esc(tr('Remove'))}">✕</button><span class="sg-rs" aria-hidden="true"></span></div>`;
  }
  function drawItems() {
    docEl.querySelectorAll('.sg-layer').forEach((layer) => { const p = +layer.dataset.p; layer.innerHTML = S.items.filter((it) => it.page === p).map(itemHtml).join(''); layer.classList.toggle('armed', !!S.armed); });
    update();
  }
  function update() {
    $('#sgGo').disabled = !S.items.length;
    const pages = new Set(S.items.map((i) => i.page)).size;
    $('#sgCount').textContent = S.items.length ? `${S.items.length} ${tr(S.items.length === 1 ? 'item' : 'items')} ${tr('on')} ${pages} ${tr(pages === 1 ? 'page' : 'pages')}` : tr('Nothing placed yet.');
    $('#sgSel').hidden = !S.sel;
    $('#sgTip').textContent = S.armed ? tr('Now tap the page where it should go. (Esc to cancel)') : tr('Add a signature, then tap it and tap the page where it should go.');
    listEl.querySelectorAll('.sg-card').forEach((c) => c.classList.toggle('armed', c.dataset.id === S.armed));
  }
  function defaultSize(s, page) {
    const vp = S.vps[page];
    let wPt;
    if (s.kind === 'sig') wPt = Math.min(vp.width * 0.3, 170);
    else if (s.kind === 'initials') wPt = Math.min(vp.width * 0.12, 70);
    else wPt = s.w * (11 / s.px) * 1.0; // text & date at about 11 pt
    let w = wPt / vp.width; let h = (w * vp.width * (s.h / s.w)) / vp.height;
    if (h > 0.25) { h = 0.25; w = (h * vp.height * (s.w / s.h)) / vp.width; }
    return { w, h };
  }
  function place(sigId, page, cx, cy, size) {
    const s = sigOf(sigId); const { w, h } = size || defaultSize(s, page);
    const it = { id: uid(), sig: sigId, page, w, h, x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h) };
    S.items.push(it); S.sel = it.id; return it;
  }
  docEl.addEventListener('click', (e) => {
    const layer = e.target.closest('.sg-layer'); if (!layer || e.target.closest('.sg-it')) return;
    if (!S.armed) { if (S.sel) { S.sel = null; drawItems(); } else toast(tr('Pick a signature on the left first.')); return; }
    const r = layer.getBoundingClientRect();
    place(S.armed, +layer.dataset.p, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    S.armed = null; drawItems();
  });
  // drag, resize, delete
  let drag = null;
  docEl.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.sg-it'); if (!el) return;
    const it = S.items.find((x) => x.id === el.dataset.id); if (!it) return;
    if (e.target.closest('.sg-x')) { S.items = S.items.filter((x) => x !== it); S.sel = null; drawItems(); return; }
    e.preventDefault();
    if (S.sel !== it.id) { S.sel = it.id; docEl.querySelectorAll('.sg-it').forEach((x) => x.classList.toggle('sel', x === el)); update(); }
    const r = el.parentElement.getBoundingClientRect();
    drag = { it, el, r, mode: e.target.closest('.sg-rs') ? 'size' : 'move', x0: e.clientX, y0: e.clientY, start: { ...it } };
    el.setPointerCapture(e.pointerId); el.focus({ preventScroll: true });
  });
  docEl.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const { it, el, r, start } = drag; const dx = (e.clientX - drag.x0) / r.width, dy = (e.clientY - drag.y0) / r.height;
    if (drag.mode === 'move') { it.x = clamp(start.x + dx, 0, 1 - it.w); it.y = clamp(start.y + dy, 0, 1 - it.h); }
    else { const aspect = start.h / start.w; let w = clamp(start.w + Math.max(dx, dy / aspect), 0.02, 1 - start.x); let h = w * aspect; if (start.y + h > 1) { h = 1 - start.y; w = h / aspect; } it.w = w; it.h = h; }
    el.style.left = it.x * 100 + '%'; el.style.top = it.y * 100 + '%'; el.style.width = it.w * 100 + '%'; el.style.height = it.h * 100 + '%';
  });
  const endDrag = () => { drag = null; };
  docEl.addEventListener('pointerup', endDrag); docEl.addEventListener('pointercancel', endDrag);
  document.addEventListener('keydown', onKey);
  function onKey(e) {
    if (!root.isConnected) { document.removeEventListener('keydown', onKey); return; }
    if (dlg.open || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
    if (e.key === 'Escape' && S.armed) { S.armed = null; update(); drawItems(); return; }
    const it = S.items.find((x) => x.id === S.sel); if (!it) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); S.items = S.items.filter((x) => x !== it); S.sel = null; drawItems(); return; }
    const step = e.shiftKey ? 0.01 : 0.002; const mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (mv) { e.preventDefault(); it.x = clamp(it.x + mv[0], 0, 1 - it.w); it.y = clamp(it.y + mv[1], 0, 1 - it.h); drawItems(); docEl.querySelector(`.sg-it[data-id="${it.id}"]`)?.focus({ preventScroll: true }); }
  }
  $('#sgDel').addEventListener('click', () => { S.items = S.items.filter((x) => x.id !== S.sel); S.sel = null; drawItems(); });
  $('#sgDup').addEventListener('click', () => { const it = S.items.find((x) => x.id === S.sel); if (!it) return; const c = { ...it, id: uid(), x: clamp(it.x + 0.03, 0, 1 - it.w), y: clamp(it.y + 0.03, 0, 1 - it.h) }; S.items.push(c); S.sel = c.id; drawItems(); });
  $('#sgAll').addEventListener('click', () => {
    const it = S.items.find((x) => x.id === S.sel); if (!it) return;
    let n = 0; const a = S.vps[it.page];
    S.vps.forEach((vp, p) => {
      if (p === it.page || S.items.some((x) => x.page === p && x.sig === it.sig && Math.abs(x.x - it.x) < 0.01 && Math.abs(x.y - it.y) < 0.01)) return;
      // same size in points; same distance from the page's left and bottom/top edge as on the original page
      const w = (it.w * a.width) / vp.width, h = (it.h * a.height) / vp.height;
      S.items.push({ ...it, id: uid(), page: p, w: Math.min(w, 1), h: Math.min(h, 1), x: clamp((it.x * a.width) / vp.width, 0, 1 - w), y: clamp(it.y + it.h > 0.5 ? 1 - ((1 - it.y - it.h) * a.height) / vp.height - h : (it.y * a.height) / vp.height, 0, 1 - h) }); n++;
    });
    drawItems(); toast(n ? `${tr('Added to')} ${n} ${tr(n === 1 ? 'more page' : 'more pages')}` : tr('It is already on every page.'));
  });

  /* ---------------- signature list ---------------- */
  function drawList() {
    listEl.innerHTML = S.sigs.length ? S.sigs.map((s) => `<div class="sg-card${S.armed === s.id ? ' armed' : ''}" data-id="${s.id}"><button type="button" class="sg-use" aria-label="${esc(tr('Place') + ' ' + (s.label || s.kind))}"><img src="${s.url}" alt=""><small>${esc(tr({ sig: 'Signature', initials: 'Initials', date: 'Date', text: 'Text' }[s.kind]))}</small></button><button type="button" class="ib sg-rm" aria-label="${esc(tr('Delete'))}">✕</button></div>`).join('') : `<p class="help">${tr('No signature yet.')}</p>`;
  }
  listEl.addEventListener('click', (e) => {
    const card = e.target.closest('.sg-card'); if (!card) return; const id = card.dataset.id;
    if (e.target.closest('.sg-rm')) { if (S.items.some((i) => i.sig === id) && !confirm(tr('Also remove it from the pages?'))) return; S.sigs = S.sigs.filter((s) => s.id !== id); S.items = S.items.filter((i) => i.sig !== id); if (S.armed === id) S.armed = null; remember(); drawList(); drawItems(); return; }
    S.armed = S.armed === id ? null : id; S.sel = null; drawItems();
    if (S.armed && matchMedia('(max-width: 900px)').matches) docEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  root.querySelectorAll('[data-new]').forEach((b) => b.addEventListener('click', async () => {
    const k = b.dataset.new;
    if (k === 'date' || k === 'text') {
      const txt = k === 'date' ? prompt(tr('Date to add:'), todayText()) : prompt(tr('Text to add (name, place, “Approved” …):'), '');
      if (!txt || !txt.trim()) return;
      const r = await textPng(txt.trim(), 'Figtree Variable', '#101624', 96);
      addSig({ kind: k, url: r.url, w: r.w, h: r.h, px: 96 * 1.0, label: txt.trim() });
    } else openDialog(k);
  }));
  function addSig(s) { s.id = uid(); s.px = s.px || 150; S.sigs.push(s); remember(); S.armed = s.id; S.sel = null; drawList(); drawItems(); if (matchMedia('(max-width: 900px)').matches) docEl.scrollIntoView({ behavior: 'smooth' }); toast(tr('Now tap the page where it should go.')); return s; }

  /* ---------------- create-signature dialog ---------------- */
  let tab = 'draw', kind = 'sig', ink = INKS[0][0], font = FONTS[0][0], strokes = [], upSrc = null, upOut = null;
  const pad = $('#sgPad');
  root.querySelectorAll('.sg-inks').forEach((box) => { box.innerHTML = INKS.map(([c, n]) => `<button type="button" class="sg-ink" data-ink="${c}" style="--c:${c}" aria-label="${esc(tr(n))}" aria-pressed="${c === ink}"></button>`).join(''); });
  root.addEventListener('click', (e) => { const b = e.target.closest('.sg-ink'); if (!b) return; ink = b.dataset.ink; root.querySelectorAll('.sg-ink').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.ink === ink))); redrawPad(); drawFonts(); });
  function openDialog(k) {
    kind = k; $('#sgDlgT').textContent = tr(k === 'initials' ? 'Create your initials' : 'Create your signature');
    strokes = []; upSrc = null; upOut = null; $('#sgUpRes').hidden = true; $('#sgUpDrop').hidden = false;
    $('#sgName').value = k === 'initials' ? '' : ($('#sgName').value || '');
    setTab(tab); dlg.showModal(); sizePad(); drawFonts();
  }
  const closeDlg = () => dlg.close();
  $('#sgDlgX').addEventListener('click', closeDlg); $('#sgCancel').addEventListener('click', closeDlg);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeDlg(); });
  function setTab(t) { tab = t; root.querySelectorAll('.sg-tabs [role=tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t))); root.querySelectorAll('.sg-pane').forEach((p) => { p.hidden = p.dataset.pane !== t; }); if (t === 'draw') sizePad(); if (t === 'type') { drawFonts(); setTimeout(() => $('#sgName').focus(), 30); } }
  root.querySelectorAll('.sg-tabs [role=tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

  // drawing pad – smooth strokes, thinner when the pen moves fast (like real ink)
  function sizePad() { const r = pad.getBoundingClientRect(); if (!r.width) return; const dpr = Math.min(3, window.devicePixelRatio || 1); pad.width = Math.round(r.width * dpr); pad.height = Math.round(r.height * dpr); redrawPad(); }
  function strokePath(c2, pts, scale, base) {
    c2.lineCap = 'round'; c2.lineJoin = 'round';
    if (pts.length === 1) { c2.beginPath(); c2.arc(pts[0].x * scale, pts[0].y * scale, (base * pts[0].w * scale) / 2, 0, Math.PI * 2); c2.fill(); return; }
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], m0 = i > 1 ? { x: (pts[i - 2].x + a.x) / 2, y: (pts[i - 2].y + a.y) / 2 } : a, m1 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      c2.lineWidth = base * ((a.w + b.w) / 2) * scale;
      c2.beginPath(); c2.moveTo(m0.x * scale, m0.y * scale); c2.quadraticCurveTo(a.x * scale, a.y * scale, m1.x * scale, m1.y * scale); c2.stroke();
    }
    const l = pts[pts.length - 1], p = pts[pts.length - 2];
    c2.lineWidth = base * l.w * scale; c2.beginPath(); c2.moveTo(((p.x + l.x) / 2) * scale, ((p.y + l.y) / 2) * scale); c2.lineTo(l.x * scale, l.y * scale); c2.stroke();
  }
  function redrawPad() {
    const c2 = pad.getContext('2d'); c2.clearRect(0, 0, pad.width, pad.height);
    const sc = pad.width / (pad.getBoundingClientRect().width || 1); c2.strokeStyle = c2.fillStyle = ink;
    for (const s of strokes) strokePath(c2, s, sc, +$('#sgPen').value);
    $('#sgPadPh').hidden = strokes.length > 0;
  }
  let cur = null;
  pad.addEventListener('pointerdown', (e) => { e.preventDefault(); pad.setPointerCapture(e.pointerId); const r = pad.getBoundingClientRect(); cur = [{ x: e.clientX - r.left, y: e.clientY - r.top, w: 1, t: e.timeStamp }]; strokes.push(cur); redrawPad(); });
  pad.addEventListener('pointermove', (e) => {
    if (!cur) return; const r = pad.getBoundingClientRect();
    for (const ev of e.getCoalescedEvents ? e.getCoalescedEvents() : [e]) {
      const x = ev.clientX - r.left, y = ev.clientY - r.top, last = cur[cur.length - 1];
      const d = Math.hypot(x - last.x, y - last.y); if (d < 0.8) continue;
      const v = d / Math.max(1, ev.timeStamp - last.t);
      const pres = ev.pointerType === 'pen' && ev.pressure > 0 ? 0.45 + ev.pressure * 1.1 : clamp(1.35 - v * 0.35, 0.55, 1.35);
      cur.push({ x, y, w: last.w * 0.6 + pres * 0.4, t: ev.timeStamp });
    }
    redrawPad();
  });
  const endStroke = () => { cur = null; };
  pad.addEventListener('pointerup', endStroke); pad.addEventListener('pointercancel', endStroke);
  $('#sgPen').addEventListener('input', redrawPad);
  $('#sgUndo').addEventListener('click', () => { strokes.pop(); redrawPad(); });
  $('#sgClear').addEventListener('click', () => { strokes = []; redrawPad(); });
  async function padPng() {
    if (!strokes.length) throw new UserError(tr('Draw your signature first.'));
    const pts = strokes.flat(); const base = +$('#sgPen').value;
    const x0 = Math.min(...pts.map((p) => p.x)) - base * 2, y0 = Math.min(...pts.map((p) => p.y)) - base * 2, x1 = Math.max(...pts.map((p) => p.x)) + base * 2, y1 = Math.max(...pts.map((p) => p.y)) + base * 2;
    const scale = clamp(1400 / Math.max(1, x1 - x0), 2, 8); // high resolution: sharp even when printed
    const c = makeCanvas(Math.ceil((x1 - x0) * scale), Math.ceil((y1 - y0) * scale)); const c2 = c.getContext('2d');
    c2.translate(-x0 * scale, -y0 * scale); c2.strokeStyle = c2.fillStyle = ink;
    for (const s of strokes) strokePath(c2, s, scale, base);
    const t = trim(c, 4); return { url: await toDataUrl(t), w: t.width, h: t.height };
  }

  // typed
  function drawFonts() {
    const name = $('#sgName').value.trim() || tr(kind === 'initials' ? 'A.B.' : 'Your Name');
    $('#sgFonts').innerHTML = FONTS.map(([f, n]) => `<button type="button" class="sg-font" data-font="${esc(f)}" aria-pressed="${f === font}" style="font-family:'${f}',cursive;color:${ink}" aria-label="${esc(n)}">${esc(name)}</button>`).join('');
  }
  $('#sgName').addEventListener('input', drawFonts);
  $('#sgFonts').addEventListener('click', (e) => { const b = e.target.closest('.sg-font'); if (!b) return; font = b.dataset.font; drawFonts(); });

  // uploaded photo
  const up = $('#sgUp');
  $('#sgUpDrop').addEventListener('click', () => up.click());
  $('#sgUpDrop').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); up.click(); } });
  $('#sgUpAgain').addEventListener('click', () => up.click());
  up.addEventListener('change', async () => { const f = up.files[0]; up.value = ''; if (f) loadPhoto(f); });
  ctx.dropTarget($('#sgUpDrop'), (fs) => fs[0] && loadPhoto(fs[0]));
  async function loadPhoto(f) {
    try {
      const { decodeImage } = await import('../engines/image.js');
      const frames = await decodeImage(f); upSrc = Array.isArray(frames) ? frames[0] : frames;
      await processPhoto();
    } catch (e) { toast(e.message || String(e)); }
  }
  async function processPhoto() {
    if (!upSrc) return;
    const { cleanSignature } = await import('./clean.js');
    const r = cleanSignature(upSrc, { strength: +$('#sgStr').value, ink: $('#sgInk').value });
    if (!r.canvas) { toast(tr('No signature found in this photo. Use dark ink on white paper.')); return; }
    const url = await toDataUrl(r.canvas); upOut = { url, w: r.canvas.width, h: r.canvas.height };
    $('#sgUpImg').src = url; $('#sgUpImg2').src = url; $('#sgUpRes').hidden = false; $('#sgUpDrop').hidden = true;
  }
  let reproc = 0;
  $('#sgStr').addEventListener('input', () => { clearTimeout(reproc); reproc = setTimeout(processPhoto, 120); });
  $('#sgInk').addEventListener('change', processPhoto);

  $('#sgSave').addEventListener('click', async () => {
    try {
      let r;
      if (tab === 'draw') r = await padPng();
      else if (tab === 'type') { const n = $('#sgName').value.trim(); if (!n) throw new UserError(tr('Type your name first.')); r = await textPng(n, font, ink); r.label = n; }
      else { if (!upOut) throw new UserError(tr('Choose a photo of your signature first.')); r = upOut; }
      dlg.close();
      addSig({ kind, url: r.url, w: r.w, h: r.h, label: r.label || '' });
    } catch (e) { toast(e.message || String(e)); }
  });

  /* ---------------- sign & save ---------------- */
  async function buildSigned() {
    const { PDFDocument, degrees } = await import('pdf-lib');
    let bytes = S.bytes;
    if (S.password) { const { unlockPdf } = await import('../engines/pdftools.js'); const r = await unlockPdf(new File([bytes], 'in.pdf'), { password: S.password }, () => {}); bytes = new Uint8Array(await r.blob.arrayBuffer()); }
    let pdf;
    try { pdf = await PDFDocument.load(bytes, { updateMetadata: false }); }
    catch (e) { throw new UserError(/encrypt/i.test(e.message) ? tr('This PDF is locked against changes. Use “Unlock PDF” first, then sign it.') : 'The PDF could not be read: ' + e.message); }
    const pages = pdf.getPages(); const embedded = new Map();
    for (const it of S.items) {
      const s = sigOf(it.sig); if (!s) continue;
      let img = embedded.get(s.id); if (!img) { img = await pdf.embedPng(dataUrlBytes(s.url)); embedded.set(s.id, img); }
      const vp = S.vps[it.page];
      // the box as seen on screen → PDF coordinates (handles rotated pages and cropped pages exactly)
      const L = it.x * vp.width, T = it.y * vp.height, W = it.w * vp.width, H = it.h * vp.height;
      const [bx, by] = vp.convertToPdfPoint(L, T + H), [rx, ry] = vp.convertToPdfPoint(L + W, T + H), [tx, ty] = vp.convertToPdfPoint(L, T);
      pages[it.page].drawImage(img, { x: bx, y: by, width: Math.hypot(rx - bx, ry - by), height: Math.hypot(tx - bx, ty - by), rotate: degrees((Math.atan2(ry - by, rx - bx) * 180) / Math.PI) });
    }
    pdf.setModificationDate(new Date());
    return new Blob([await pdf.save({ useObjectStreams: true })], { type: 'application/pdf' });
  }
  $('#sgGo').addEventListener('click', async () => {
    const btn = $('#sgGo'); btn.disabled = true; btn.textContent = tr('Signing…'); setBusy(true);
    try {
      const blob = await buildSigned();
      const name = baseName(S.file.name) + '-signed.pdf';
      window.__ffResults = [{ blob, name }];
      const res = $('#sgRes'); res.hidden = false;
      res.innerHTML = `<div class="res"><div class="thumb">PDF</div><div><div class="fname">${esc(name)}</div><div class="fmeta">${formatBytes(blob.size)} · ${S.items.length} ${tr(S.items.length === 1 ? 'item' : 'items')}</div></div><button type="button" class="btn btn-primary" id="sgDl">${tr('Download')}</button></div>`;
      $('#sgDl').addEventListener('click', () => downloadBlob(blob, name));
      downloadBlob(blob, name);
      toast(tr('Done! Your signed PDF is downloading.'));
    } catch (e) { toast(e.message || String(e)); console.error(e); }
    finally { setBusy(false); btn.disabled = !S.items.length; btn.textContent = tr('Sign & download PDF'); }
  });

  const firstPdf = (ctx.files || []).find((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
  if (firstPdf) openFile(firstPdf);

  // test & automation hook (used by the end-to-end tests)
  window.__ffSign = {
    open: (f) => openFile(f),
    add: (url, w, h, kindOf = 'sig') => addSig({ kind: kindOf, url, w, h }).id,
    place: (sigId, page, x, y, w) => { const s = sigOf(sigId); const vp = S.vps[page]; const h = (w * vp.width * (s.h / s.w)) / vp.height; const it = place(sigId, page, x + w / 2, y + h / 2, { w, h }); drawItems(); return it; },
    items: () => S.items.map((i) => ({ ...i })),
    allPages: () => $('#sgAll').click(),
    build: () => buildSigned(),
  };
}
