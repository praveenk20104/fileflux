/* FileFlux – app shell, router and UI.
   Designed & developed by Praveen Kumar · https://praveenjha.netlify.app/ */
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/noto-sans-devanagari';
import './styles.css';
import { TOOLS, CATEGORIES, toolById, inCat, toolsForFile } from './tools.js';
import { formatBytes, formatTime, downloadBlob, extOf, UserError } from './engines/util.js';
import { t as tr, getLang, setLang, toolTitle, toolDesc } from './i18n.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const app = $('#app');
$('#yr').textContent = new Date().getFullYear();

const EMAIL = 'praveenk20104@gmail.com';
const PORTFOLIO = 'https://praveenjha.netlify.app/';

/* ---------- icons ---------- */
const I = {
  shield: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/></svg>',
  bolt: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>',
  user: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>',
  gift: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="8" width="18" height="13" rx="2"/><path d="M12 8v13M3 12h18M12 8c-2-4-6-4-6-1s6 1 6 1 6 2 6-1-4-3-6 1"/></svg>',
  upload: '<span class="drop-ic" aria-hidden="true"><svg width="44" height="44" viewBox="0 0 48 48" fill="none"><path d="M12 5h17l9 9v27a2 2 0 01-2 2H12a2 2 0 01-2-2V7a2 2 0 012-2z" fill="var(--surface)" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/><path d="M29 5v9h9" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/><path d="M24 34V21M18.5 26.5L24 21l5.5 5.5" stroke="var(--accent-ink)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></span>',
  search: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  x: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  up: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 15l6-6 6 6"/></svg>',
  down: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 9l6 6 6-6"/></svg>',
  dl: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  info: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
  mail: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>',
  link: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/></svg>',
  pick: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M17.5 14v7M14 17.5h7"/></svg>',
  drop: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 15V3M7 8l5-5 5 5"/><path d="M4 15v4a2 2 0 002 2h12a2 2 0 002-2v-4"/></svg>',
  get: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 21h16"/></svg>',
};
const PILL = { PDF: 'c-pdf', DOCX: 'c-document', PPTX: 'c-document', TXT: 'c-document', XLSX: 'c-data', CSV: 'c-data', JSON: 'c-data', HTML: 'c-data', MD: 'c-data', JPG: 'c-image', PNG: 'c-image', WEBP: 'c-image', SVG: 'c-image', HEIC: 'c-image', TIFF: 'c-image', IMG: 'c-image', MP4: 'c-video', MOV: 'c-video', GIF: 'c-video', MP3: 'c-audio', WAV: 'c-audio', M4A: 'c-audio', FLAC: 'c-audio', ZIP: 'c-archive', RAR: 'c-archive', FILES: 'c-archive', KB: 'c-size', PX: 'c-size', SCAN: 'c-image', SIGN: 'c-pdf' };
const ARR = '<svg class="arrow" width="22" height="16" viewBox="0 0 22 16" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 8h17M13 2l6 6-6 6"/></svg>';
const pills = (t) => `<span class="fmt"><span class="pill ${PILL[t.from] || 'c-document'}">${t.from}</span>${ARR}<span class="pill ${PILL[t.to] || 'c-document'}">${t.to}</span></span>`;

/* ---------- optional error reporting (no file names or contents are ever sent) ---------- */
// Optional Sentry: only loaded when a DSN is set in config.js. No breadcrumbs, no request data, no file info.
let sentry = null;
const DSN = (window.FILEFLUX_CONFIG || {}).sentryDsn;
if (DSN) import('@sentry/browser').then((S) => {
  S.init({ dsn: DSN, defaultIntegrations: false, integrations: [S.globalHandlersIntegration(), S.dedupeIntegration()], sendDefaultPii: false, maxBreadcrumbs: 0,
    beforeSend(ev) { delete ev.request; delete ev.user; ev.breadcrumbs = []; return ev; } });
  sentry = S;
}).catch(() => {});
function report(err, tool) {
  if (sentry) { try { sentry.captureException(err instanceof Error ? err : new Error(String(err)), { tags: { tool, lang: getLang() } }); } catch { /* ignore */ } }
  const ep = (window.FILEFLUX_CONFIG || {}).errorEndpoint; if (!ep) return;
  try {
    navigator.sendBeacon(ep, new Blob([JSON.stringify({ tool, message: String((err && err.message) || err).slice(0, 500), stack: String((err && err.stack) || '').slice(0, 1500), page: location.pathname, ua: navigator.userAgent, lang: getLang(), time: new Date().toISOString() })], { type: 'application/json' }));
  } catch { /* never break the app */ }
}
addEventListener('error', (e) => report(e.error || e.message, 'global'));
addEventListener('unhandledrejection', (e) => report(e.reason, 'promise'));

/* ---------- toast ---------- */
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 4200); }

/* ---------- router ---------- */
let busy = false;
function go(path, push = true) {
  if (busy && !confirm('A conversion is running. Leave this page?')) return;
  busy = false;
  if (push) history.pushState({}, '', path);
  render();
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank') return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin) return;
  e.preventDefault();
  if (url.pathname === location.pathname && url.hash) { const el = document.getElementById(url.hash.slice(1)); if (el) { el.scrollIntoView({ behavior: 'smooth' }); history.replaceState({}, '', url.pathname + url.hash); return; } }
  go(url.pathname + url.hash);
});
addEventListener('popstate', () => render());
// close any open converter picker when clicking elsewhere
document.addEventListener('click', (e) => { if (!e.target.closest('.pick')) document.querySelectorAll('.pick .pop').forEach((x) => { x.hidden = true; x.previousElementSibling?.setAttribute('aria-expanded', 'false'); }); });
addEventListener('beforeunload', (e) => { if (busy) { e.preventDefault(); e.returnValue = ''; } });

function setMeta(title, desc) {
  document.title = title;
  let m = document.querySelector('meta[name=description]'); if (m) m.setAttribute('content', desc);
}

let pendingFiles = null; // files handed over from the home drop zone

function applyStatic() {
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = tr(el.dataset.i18n); });
  const b = document.getElementById('langbtn');
  if (b) { b.textContent = getLang() === 'hi' ? 'English' : 'हिन्दी'; b.setAttribute('lang', getLang() === 'hi' ? 'en' : 'hi'); }
}
document.getElementById('langbtn')?.addEventListener('click', () => {
  if (busy) { toast(getLang() === 'hi' ? 'Please wait – a conversion is running.' : 'कृपया रुकें – कन्वर्ज़न चल रहा है।'); return; }
  setLang(getLang() === 'hi' ? 'en' : 'hi'); applyStatic(); const y = scrollY; render(); scrollTo(0, y);
});

function render() {
  applyStatic();
  const id = decodeURIComponent(location.pathname.replace(/^\/+|\/+$/g, ''));
  window.scrollTo(0, 0);
  if (id === 'scan-files') renderScan();
  else if (id && toolById[id]) (toolById[id].custom ? renderCustom(toolById[id]) : renderTool(toolById[id]));
  else renderHome();
  if (location.hash) { const el = document.getElementById(location.hash.slice(1)); if (el) setTimeout(() => el.scrollIntoView(), 30); }
}

/* ================= HOME ================= */
// "What file do you have?" → the tools that take it. Order = most common first.
const SOURCES = [
  { id: 'pdf', label: 'PDF', badge: 'PDF', cls: 'c-pdf', exts: ['pdf'] },
  { id: 'word', label: 'Word', badge: 'DOC', cls: 'c-document', exts: ['docx', 'doc', 'odt', 'rtf'] },
  { id: 'excel', label: 'Excel / CSV', badge: 'XLS', cls: 'c-data', exts: ['xlsx', 'xls', 'csv'] },
  { id: 'ppt', label: 'PowerPoint', badge: 'PPT', cls: 'c-document', exts: ['pptx', 'ppt'] },
  { id: 'image', label: 'Photo / image', badge: 'JPG', cls: 'c-image', exts: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'avif'] },
  { id: 'heic', label: 'iPhone photo', badge: 'HEIC', cls: 'c-image', exts: ['heic', 'heif'] },
  { id: 'video', label: 'Video', badge: 'MP4', cls: 'c-video', exts: ['mp4', 'mov', 'mkv', 'avi', 'wmv', 'webm'] },
  { id: 'audio', label: 'Audio / music', badge: 'MP3', cls: 'c-audio', exts: ['mp3', 'wav', 'm4a', 'flac', 'ogg', 'wma', 'aac'] },
  { id: 'archive', label: 'ZIP / RAR / folder', badge: 'ZIP', cls: 'c-archive', exts: ['zip', 'rar', '7z', 'tar', 'gz'] },
  { id: 'data', label: 'JSON / web page', badge: '{ }', cls: 'c-data', exts: ['json', 'html', 'htm', 'md'] },
];
const EDIT_CATS = new Set(['pdf', 'compress', 'recipe', 'archive']);
const NICE = { DOCX: 'Word', XLSX: 'Excel', TXT: 'Text', PPTX: 'PowerPoint' };
const TARGET_NAME = { ocr: 'Text from a scan', 'remove-background': 'No background', 'passport-photo': 'Passport photo', 'image-to-pdf': 'PDF' };
function toolsForSource(src) {
  const set = new Set(); for (const e of src.exts) for (const t of toolsForFile('x.' + e)) set.add(t);
  if (src.id === 'archive') set.add(toolById['create-zip']);
  return TOOLS.filter((t) => set.has(t));
}
const sourceOfExt = (ext) => SOURCES.find((s) => s.exts.includes(String(ext).toLowerCase()));
const sourceOfTool = (t) => (t.accept === '*' ? SOURCES.find((s) => s.id === 'archive') : sourceOfExt(t.accept.split(',')[0].slice(1)));

const POPULAR = ['pdf-to-word', 'pdf-to-excel', 'sign-pdf', 'compress-pdf', 'remove-background', 'heic-to-jpg', 'compress-image', 'word-to-pdf'];
const CAT_BADGE = { recipe: ['1-CLICK', 'c-recipe'], document: ['DOC', 'c-document'], pdf: ['PDF', 'c-pdf'], image: ['JPG', 'c-image'], video: ['MP4', 'c-video'], audio: ['MP3', 'c-audio'], compress: ['KB', 'c-size'], archive: ['ZIP', 'c-archive'], data: ['{ }', 'c-data'] };
const targetLabel = (t) => tr(TARGET_NAME[t.id] || NICE[t.to] || t.to);

function renderHome() {
  setMeta('FileFlux – Free file converter, compressor & resizer (100% private)', `Convert, compress and resize PDF, Word, Excel, images, video, audio and archives in your browser. ${TOOLS.length} free tools, no upload. Designed & developed by Praveen Kumar.`);
  app.innerHTML = `
  <section class="hero">
    <div class="wrap">
      <div class="hero-head">
        <h1>${tr('Convert any file, right in your browser.')}</h1>
        <p class="lead">${tr('Pick the file you have and what you need. Nothing is uploaded – your device does the work.')}</p>
      </div>
      <div class="conv" id="conv">
        <div class="conv-row">
          <span class="conv-w">${tr('Convert')}</span>
          <div class="pick" id="pFrom"></div>
          <span class="conv-w">${tr('to')}</span>
          <div class="pick" id="pTo"></div>
          <button type="button" class="btn btn-primary conv-go" id="go">${I.upload}<span class="go-l">${tr('Choose file')}</span></button>
        </div>
        <p class="conv-hint" id="convHint">${tr('Or drop a file on this box – we detect the type for you.')} <a href="#" id="openTool">${tr('Open the tool without a file')}</a></p>
        <input type="file" id="hzf" class="sr" multiple />
      </div>
      <ul class="trust">
        <li>${I.shield} ${tr('Never uploaded')}</li>
        <li>${I.user} ${tr('No sign-up')}</li>
        <li>${I.gift} ${tr('No watermark')}</li>
        <li>${I.bolt} ${TOOLS.length} ${tr('free tools')}</li>
      </ul>
    </div>
  </section>

  <section class="section pop-sec">
    <div class="wrap">
      <h2>${tr('Most used')}</h2>
      <div class="popular">${POPULAR.map((id) => toolById[id]).filter(Boolean).map((t) => `<a class="pcard k-${t.cat}" href="/${t.id}" data-link>${pills(t)}<b>${esc(toolTitle(t))}</b><span class="pc-d">${esc(toolDesc(t))}</span></a>`).join('')}</div>
    </div>
  </section>

  <section class="section"><div class="wrap">
    <a class="scan-promo" href="/scan-files" data-link style="text-decoration:none">
      <div><h2>${tr('New: Scan Files – read & translate any document')}</h2>
      <p>${tr('Upload a photo or PDF. FileFlux reads it, detects its language and translates it into the language you choose – Hindi, Bengali, Tamil, Urdu, Santali, Bhojpuri and 64 more. Download as Word, PDF or text.')}</p>
      <div class="langs">${['हिन्दी', 'বাংলা', 'தமிழ்', 'తెలుగు', 'मराठी', 'ગુજરાતી', 'ಕನ್ನಡ', 'മലയാളം', 'ਪੰਜਾਬੀ', 'ଓଡ଼ିଆ', 'اردو', 'ᱥᱟᱱᱛᱟᱲᱤ', 'English', '中文', 'Español', 'العربية'].map((x) => `<span>${x}</span>`).join('')}<span>+54</span></div></div>
      <span class="btn btn-primary">${tr('Open Scan Files')}</span>
    </a>
  </div></section>

  <section class="section cats-sec" id="tools">
    <div class="wrap">
      <div class="sec-head">
        <h2>${tr('All tools by category')}</h2>
        <label class="search"><span class="sr">${tr('Search tools')}</span>${I.search}<input id="q" type="search" placeholder="${tr('Search – “pdf to word”, “compress”, “heic”')}" autocomplete="off" /></label>
      </div>
      <div class="cats" role="tablist" aria-label="${esc(tr('Categories'))}">
        <button type="button" role="tab" class="cat all" data-cat="all" aria-selected="true"><span class="cat-badge c-ink">${TOOLS.length}</span><span class="cat-t"><b>${tr('All tools')}</b><small>${tr('Everything in one list')}</small></span></button>
        ${CATEGORIES.filter((c) => c.id !== 'all').map((c) => { const n = TOOLS.filter((t) => inCat(t, c.id)).length; const [bt, bc] = CAT_BADGE[c.id] || ['•', 'c-document']; return `<button type="button" role="tab" class="cat k-${c.id}" data-cat="${c.id}" aria-selected="false"><span class="cat-badge ${bc}">${bt}</span><span class="cat-t"><b>${esc(tr(c.label))}</b><small>${n} ${tr('tools')}</small></span></button>`; }).join('')}
      </div>
      <div class="cards" id="grid" role="tabpanel"></div>
    </div>
  </section>

  <section class="section how" id="how">
    <div class="wrap">
      <h2>${tr('How it works')}</h2>
      <ol class="steps">
        <li><span class="ic">${I.pick}</span><h3>${tr('Choose a tool')}</h3><p>${tr('Pick what you need – or simply drop your file above and we suggest the right tool.')}</p></li>
        <li><span class="ic">${I.drop}</span><h3>${tr('Add your files')}</h3><p>${tr('Drag & drop, browse, or paste. Add many files at once – they are processed one after another.')}</p></li>
        <li><span class="ic">${I.get}</span><h3>${tr('Download')}</h3><p>${tr('Get each file, or all of them as one ZIP. Nothing is uploaded, so it’s instant and private.')}</p></li>
      </ol>
      <div class="why">
        <div><h3>${tr('Best possible quality')}</h3><p>${tr('Lossless where it’s possible: JPGs go into PDFs untouched, H.264 videos are repackaged without re-encoding, images resize with Lanczos.')}</p></div>
        <div><h3>${tr('Built for big files')}</h3><p>${tr('Spreadsheets stream byte-by-byte across all CPU cores; videos are read directly from disk instead of being copied into memory.')}</p></div>
        <div><h3>${tr('Private by design')}</h3><p>${tr('There is no server to upload to. Your contracts, photos and data stay on your computer.')}</p></div>
        <div><h3>${tr('Works for everyone')}</h3><p>${tr('Because your own device does the work, the site stays fast no matter how many people use it at the same time.')}</p></div>
      </div>
    </div>
  </section>
  ${automationBand()}`;

  /* ---------- "Convert [from] to [to]" ---------- */
  let from = SOURCES[0], to = null;
  const pFrom = $('#pFrom'), pTo = $('#pTo'), goBtn = $('#go'), hzf = $('#hzf'), hint = $('#convHint');
  const fromBtn = (x) => `<span class="fb ${x.cls}">${esc(x.badge)}</span><span class="pick-l">${esc(tr(x.label))}</span>`;
  const toBtn = (t) => `<span class="pill ${PILL[t.to] || 'c-document'}">${esc(t.to)}</span><span class="pick-l">${esc(EDIT_CATS.has(t.cat) ? toolTitle(t) : targetLabel(t))}</span>`;
  const picker = (el, label, renderBtn, renderList, onPick) => {
    el.innerHTML = `<button type="button" class="pick-b" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(label)}"></button><div class="pop" role="listbox" hidden></div>`;
    const b = el.querySelector('.pick-b'), pop = el.querySelector('.pop');
    const close = (focus) => { pop.hidden = true; b.setAttribute('aria-expanded', 'false'); if (focus) b.focus(); };
    const open = () => {
      app.querySelectorAll('.pick .pop').forEach((x) => { if (x !== pop) { x.hidden = true; x.previousElementSibling.setAttribute('aria-expanded', 'false'); } });
      pop.innerHTML = renderList(); pop.hidden = false; b.setAttribute('aria-expanded', 'true');
      (pop.querySelector('[aria-selected=true]') || pop.querySelector('[role=option]'))?.focus();
    };
    b.addEventListener('click', () => (pop.hidden ? open() : close(true)));
    b.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); open(); } });
    pop.addEventListener('click', (e) => { const o = e.target.closest('[role=option]'); if (!o) return; onPick(o.dataset.v); close(true); });
    pop.addEventListener('keydown', (e) => {
      const opts = [...pop.querySelectorAll('[role=option]')]; const i = opts.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); close(true); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); opts[Math.min(opts.length - 1, i + 1)]?.focus(); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); opts[Math.max(0, i - 1)]?.focus(); }
      else if (e.key === 'Tab') close(false);
    });
    return { set: (html) => { b.innerHTML = html + '<svg class="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'; }, close };
  };
  const fromP = picker(pFrom, tr('File you have'), fromBtn,
    () => `<p class="pop-h">${tr('What file do you have?')}</p><div class="pop-grid">${SOURCES.map((x) => `<button type="button" role="option" tabindex="-1" data-v="${x.id}" aria-selected="${x === from}">${fromBtn(x)}</button>`).join('')}</div>`,
    (v) => { from = SOURCES.find((x) => x.id === v); pendingFiles = null; to = null; sync(); });
  const toP = picker(pTo, tr('What you want'), toBtn,
    () => { const list = toolsForSource(from); const conv = list.filter((t) => !EDIT_CATS.has(t.cat)), edit = list.filter((t) => EDIT_CATS.has(t.cat));
      const opt = (t) => `<button type="button" role="option" tabindex="-1" data-v="${t.id}" aria-selected="${t === to}">${toBtn(t)}${EDIT_CATS.has(t.cat) ? '' : `<small>${esc(toolTitle(t))}</small>`}</button>`;
      return (conv.length ? `<p class="pop-h">${tr('Convert to')}</p><div class="pop-list">${conv.map(opt).join('')}</div>` : '') + (edit.length ? `<p class="pop-h">${tr('Edit, compress & more')}</p><div class="pop-list">${edit.map(opt).join('')}</div>` : ''); },
    (v) => { to = toolById[v]; sync(); });
  const sync = () => {
    const list = toolsForSource(from);
    if (!to || !list.includes(to)) to = list.find((t) => !EDIT_CATS.has(t.cat)) || list[0];
    fromP.set(fromBtn(from)); toP.set(toBtn(to));
    goBtn.querySelector('.go-l').textContent = pendingFiles ? tr('Start') : tr('Choose file');
    $('#openTool').setAttribute('href', '/' + to.id);
    hzf.setAttribute('accept', to.accept === '*' ? '' : to.accept);
  };
  sync();
  goBtn.addEventListener('click', () => { if (pendingFiles) go('/' + to.id); else hzf.click(); });
  $('#openTool').addEventListener('click', (e) => { e.preventDefault(); pendingFiles = null; go('/' + to.id); });
  const take = (files) => {
    files = [...files]; if (!files.length) return;
    const f = files[0]; const src = sourceOfExt(extOf(f.name));
    if (!src) { hint.innerHTML = `${I.info}<span><b>${esc(f.name)}</b> – ${tr('there is no converter for this file type yet, but you can put it in a ZIP.')}</span> <a class="chip" href="/create-zip" data-link>${esc(toolTitle(toolById['create-zip']))}</a>`; pendingFiles = files; return; }
    const keep = to && to.accept !== '*' && to.accept.split(',').includes('.' + extOf(f.name).toLowerCase());
    if (!keep) { from = src; to = null; }
    pendingFiles = files; sync();
    hint.classList.add('ready');
    hint.innerHTML = `${I.info}<span><b>${esc(files.length > 1 ? `${files.length} ${tr('files')}` : f.name)}</b> <span class="muted">(${formatBytes(files.reduce((a, x) => a + x.size, 0))})</span> – ${tr('choose what you want above, then press Start.')}</span>`;
  };
  hzf.addEventListener('change', () => { const fs = [...hzf.files]; hzf.value = ''; if (!fs.length) return; const src = sourceOfExt(extOf(fs[0].name)); if (src && to && (to.accept === '*' || to.accept.split(',').includes('.' + extOf(fs[0].name).toLowerCase()))) { pendingFiles = fs; go('/' + to.id); } else take(fs); });
  dropTarget($('#conv'), take);

  /* ---------- categories + search ---------- */
  let cat = 'all';
  const grid = $('#grid'), q = $('#q');
  const draw = () => {
    const words = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const match = (t) => words.every((w) => `${t.title} ${toolTitle(t)} ${t.desc} ${t.from} ${t.to} ${t.accept} ${t.id}`.toLowerCase().includes(w.replace(/^\./, '')));
    const list = TOOLS.filter((t) => (words.length ? true : inCat(t, cat)) && match(t));
    grid.innerHTML = list.length ? list.map(cardHtml).join('') : `<p class="empty">${tr('No tool matches')} “${esc(q.value.trim())}”. ${tr('Try a format like “pdf”, “mp4” or “excel”.')}</p>`;
  };
  const setCat = (c) => { cat = c; app.querySelectorAll('.cat').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.cat === c))); draw(); };
  app.querySelectorAll('.cat').forEach((b) => b.addEventListener('click', () => { q.value = ''; setCat(b.dataset.cat); }));
  q.addEventListener('input', () => { if (q.value.trim()) app.querySelectorAll('.cat').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.cat === 'all'))); else setCat(cat); draw(); });
  draw();
}

function cardHtml(t) {
  return `<a class="tcard k-${t.cat}" href="/${t.id}" data-link><span class="tc-top">${pills(t)}${t.tag && t.tag !== 'Recipe' ? `<span class="tag">${esc(t.tag)}</span>` : ''}</span><b>${esc(toolTitle(t))}</b><span class="tc-d">${esc(toolDesc(t))}</span></a>`;
}

function rowHtml(t) {
  return `<li><a class="row" href="/${t.id}" data-link>${pills(t)}<span class="rt"><b>${esc(toolTitle(t))}</b><span>${esc(toolDesc(t))}</span></span>${t.tag && t.tag !== 'Recipe' ? `<span class="tag">${esc(t.tag)}</span>` : ''}</a></li>`;
}

function automationBand() {
  return `
  <section class="auto" id="automation">
    <div class="wrap auto-grid">
      <div>
        <h2>${tr('Doing the same file work every week?')}</h2>
        <p>${tr('Converting hundreds of files every week? I build automation that does the boring work for you – reliably, every single time.')}</p>
        <ul>
          <li>${tr('Bulk file conversion')}</li><li>${tr('Report pipelines')}</li><li>${tr('Excel / Google Sheets automation sheets')}</li><li>${tr('Invoice & email workflows')}</li><li>${tr('API integrations')}</li><li>${tr('AI automation')}</li>
        </ul>
      </div>
      <div class="dev-card">
        <div class="who"><div class="av" aria-hidden="true">PK</div><div><p class="role">${tr('Designed & developed by')}</p><h3>Praveen Kumar</h3><p class="role">${tr('AI & automation developer')}</p></div></div>
        <div class="actions">
          <a class="btn btn-primary btn-big" href="mailto:${EMAIL}?subject=${encodeURIComponent('Automation enquiry from FileFlux')}">${I.mail} ${tr('Email me for automation')}</a>
          <a class="btn btn-ghost" href="${PORTFOLIO}" target="_blank" rel="noopener">${I.link} ${tr('View my portfolio')}</a>
        </div>
        <p class="mail">${I.mail}<a href="mailto:${EMAIL}">${EMAIL}</a></p>
      </div>
    </div>
  </section>`;
}

/* drag & drop with folder support */
async function entriesToFiles(items) {
  const out = [];
  const walk = async (entry, path) => {
    if (entry.isFile) { await new Promise((res) => entry.file((f) => { try { Object.defineProperty(f, '_path', { value: path + f.name }); } catch { /* ignore */ } out.push(f); res(); }, res)); }
    else if (entry.isDirectory) {
      const reader = entry.createReader();
      const read = () => new Promise((res) => reader.readEntries(res, () => res([])));
      let batch; while ((batch = await read()).length) for (const e of batch) await walk(e, path + entry.name + '/');
    }
  };
  for (const it of items) { const e = it.webkitGetAsEntry && it.webkitGetAsEntry(); if (e) await walk(e, ''); }
  return out;
}
function dropTarget(el, onFiles) {
  let depth = 0;
  el.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; el.classList.add('over'); });
  el.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  el.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; el.classList.remove('over'); } });
  el.addEventListener('drop', async (e) => {
    e.preventDefault(); depth = 0; el.classList.remove('over');
    const items = [...(e.dataTransfer.items || [])];
    const hasDir = items.some((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()?.isDirectory);
    onFiles(hasDir ? await entriesToFiles(items) : e.dataTransfer.files);
  });
}

/* ================= TOOL PAGE ================= */
const STORE_KEY = (id) => 'ff-opts-' + id;
function loadOpts(t) {
  const o = {}; for (const op of t.options) o[op.id] = op.default;
  try { Object.assign(o, JSON.parse(localStorage.getItem(STORE_KEY(t.id)) || '{}')); } catch { /* ignore */ }
  delete o.password; delete o.confirm;
  return o;
}
function saveOpts(t, o) { try { const c = { ...o }; delete c.password; delete c.confirm; localStorage.setItem(STORE_KEY(t.id), JSON.stringify(c)); } catch { /* ignore */ } }

function renderTool(t) {
  setMeta(`${toolTitle(t)} – free, private & fast | FileFlux`, `${toolTitle(t)}: ${toolDesc(t)} Runs in your browser – no upload. FileFlux by Praveen Kumar.`);
  const opts = loadOpts(t);
  let files = []; let results = []; let thumbs = new Map();
  const acceptList = t.accept === '*' ? null : t.accept.split(',');
  const accepts = (f) => !acceptList || acceptList.includes('.' + extOf(f.name));
  const src = sourceOfTool(t);
  const more = src ? toolsForSource(src).filter((x) => x.id !== t.id).slice(0, 10) : [];
  const related = TOOLS.filter((x) => x.id !== t.id && !more.includes(x) && (x.cat === t.cat || (x.also || []).includes(t.cat))).slice(0, 6);
  const cat = CATEGORIES.find((c) => c.id === t.cat);

  app.innerHTML = `
  <section class="tool-hero k-${t.cat}">
    <div class="wrap">
      <nav class="crumb" aria-label="Breadcrumb"><a href="/" data-link>${tr('Home')}</a><span aria-hidden="true">/</span><a href="/#tools" data-link>${esc(tr(cat?.label || ''))}</a></nav>
      <div class="th-row">
        ${pills(t)}
        <div><h1>${esc(toolTitle(t))}</h1><p>${esc(toolDesc(t))}</p></div>
      </div>
    </div>
  </section>
  <div class="wrap work k-${t.cat}">
    <div class="work-main">
      <div class="panel">
        <div class="tool-drop" id="td" tabindex="0" role="button" aria-label="Add files">
          ${I.upload}
          <p class="big">${tr(t.multiple ? 'Drop files here' : 'Drop a file here')}</p>
          <p class="sub">${t.accept === '*' ? tr('Any file type') : esc(acceptList.map((a) => a.slice(1).toUpperCase()).join(', '))}${t.reorder ? ' · ' + tr('reorder pages after adding') : ''}</p>
          <div class="row-btns">
            <button type="button" class="btn btn-ink" id="pick">${tr(t.multiple ? 'Choose files' : 'Choose file')}</button>
            ${t.folder ? `<button type="button" class="btn btn-ghost" id="pickdir">${tr('Choose folder')}</button>` : ''}
          </div>
          <input type="file" id="fi" class="sr" ${t.multiple ? 'multiple' : ''} ${t.accept === '*' ? '' : `accept="${esc(t.accept)}"`} />
          ${t.folder ? '<input type="file" id="fd" class="sr" webkitdirectory multiple />' : ''}
        </div>
        <ul class="files" id="list" aria-live="polite"></ul>
      </div>
      <div class="panel results" id="results" hidden></div>
    </div>
    <aside class="work-side">
      <div class="panel run-panel">
        <h2>${tr('Options')}</h2>
        <form class="opts" id="opts"></form>
        <div class="go">
          <button type="button" class="btn btn-primary btn-big" id="run" disabled>${esc(actionLabel(t))}</button>
        </div>
        <p class="hint">${I.shield}<span>${tr('Processed on your device. Nothing is uploaded')}${t.id.match(/word-to-pdf|ppt-to-pdf/) && window.FILEFLUX_CONFIG?.officeServer ? ' (Office files use the secure LibreOffice converter)' : ''}.</span></p>
        ${toolNotice(t)}
      </div>
      ${more.length ? `<div class="panel more"><h2>${tr('More for')} ${esc(tr(src.label))} ${tr('files')}</h2><ul>${more.map((x) => `<li><a href="/${x.id}" data-link><span class="pill ${PILL[x.to] || 'c-document'}">${esc(x.to)}</span>${esc(toolTitle(x))}</a></li>`).join('')}</ul></div>` : ''}
      <div class="side-auto">
        <b>${tr('Doing this every day?')}</b>
        <p>${tr('Get it fully automated – bulk conversions, Excel automation sheets and workflows built by Praveen Kumar.')}</p>
        <a href="mailto:${EMAIL}?subject=${encodeURIComponent('Automation for ' + t.title)}">${I.mail}${EMAIL}</a>
      </div>
    </aside>
  </div>
  ${related.length ? `<section class="wrap related"><h2>${tr('Related tools')}</h2><ul class="rel">${related.map(rowHtml).join('')}</ul></section>` : ''}
  ${automationBand()}`;

  const form = $('#opts'), list = $('#list'), runBtn = $('#run'), resBox = $('#results');
  form.addEventListener('submit', (e) => e.preventDefault());

  /* options */
  const drawOpts = () => {
    const vis = t.options.filter((op) => !op.show || op.show(opts));
    form.innerHTML = vis.length ? vis.map((op) => optHtml(op, opts[op.id])).join('') : `<p class="notice" style="margin:0">${tr('No settings needed – best quality is used automatically.')}</p>`;
  };
  form.addEventListener('input', (e) => {
    const el = e.target; const id = el.name; if (!id) return;
    const op = t.options.find((o) => o.id === id);
    opts[id] = el.type === 'checkbox' ? el.checked : op.type === 'number' ? (el.value === '' ? '' : +el.value) : op.type === 'range' ? +el.value : el.value;
    if (op.type === 'range') { const rv = form.querySelector(`[data-rv="${id}"]`); if (rv) rv.textContent = el.value + (op.unit || ''); }
    saveOpts(t, opts);
    if (e.type === 'input' && (el.tagName === 'SELECT' || el.type === 'checkbox')) { const f = document.activeElement?.name; drawOpts(); const back = f && form.querySelector(`[name="${f}"]`); back?.focus(); }
  });
  drawOpts();

  /* files */
  const addFiles = (incoming) => {
    const arr = [...incoming]; if (!arr.length) return;
    const bad = arr.filter((f) => !accepts(f));
    const good = arr.filter(accepts);
    if (bad.length) toast(`${bad.length} file${bad.length > 1 ? 's' : ''} skipped – this tool accepts ${acceptList.map((a) => a.slice(1).toUpperCase()).slice(0, 6).join(', ')}${acceptList.length > 6 ? '…' : ''}`);
    if (!t.multiple) files = good.slice(0, 1); else files.push(...good);
    results = []; resBox.hidden = true;
    drawFiles();
  };
  const drawFiles = () => {
    list.innerHTML = files.map((f, i) => {
      const isImg = /^image\/(jpeg|png|webp|gif|bmp|svg\+xml|avif)$/.test(f.type) && f.size < 30e6;
      if (isImg && !thumbs.has(f)) thumbs.set(f, URL.createObjectURL(f));
      return `<li class="file" data-i="${i}">
        <div class="thumb">${isImg ? `<img src="${thumbs.get(f)}" alt="" loading="lazy">` : esc(extOf(f.name).toUpperCase().slice(0, 4) || 'FILE')}</div>
        <div><div class="fname" title="${esc(f._path || f.webkitRelativePath || f.name)}">${esc(f._path || f.webkitRelativePath || f.name)}</div><div class="fmeta" data-st>${formatBytes(f.size)}</div><div class="bar" hidden><i></i></div></div>
        <div class="fbtns">${t.reorder ? `<button type="button" class="ib" data-up aria-label="Move up" ${i === 0 ? 'disabled' : ''}>${I.up}</button><button type="button" class="ib" data-down aria-label="Move down" ${i === files.length - 1 ? 'disabled' : ''}>${I.down}</button>` : ''}<button type="button" class="ib" data-rm aria-label="Remove ${esc(f.name)}">${I.x}</button></div>
      </li>`;
    }).join('') + (files.length > 1 ? `<li style="display:flex;justify-content:space-between;align-items:center;font-size:14px;color:var(--muted);padding:2px 4px"><span>${files.length} ${tr('files')} · ${formatBytes(files.reduce((a, f) => a + f.size, 0))}</span><button type="button" class="btn btn-ghost" id="clear" style="min-height:36px;padding:6px 12px">${tr('Clear all')}</button></li>` : '');
    runBtn.disabled = !files.length;
  };
  list.addEventListener('click', (e) => {
    if (busy) return;
    if (e.target.closest('#clear')) { files = []; drawFiles(); return; }
    const li = e.target.closest('li.file'); if (!li) return; const i = +li.dataset.i;
    if (e.target.closest('[data-rm]')) files.splice(i, 1);
    else if (e.target.closest('[data-up]') && i > 0) [files[i - 1], files[i]] = [files[i], files[i - 1]];
    else if (e.target.closest('[data-down]') && i < files.length - 1) [files[i + 1], files[i]] = [files[i], files[i + 1]];
    else return;
    drawFiles();
  });
  const td = $('#td'), fi = $('#fi');
  $('#pick').addEventListener('click', (e) => { e.stopPropagation(); fi.click(); });
  td.addEventListener('click', (e) => { if (!e.target.closest('button')) fi.click(); });
  td.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === td) { e.preventDefault(); fi.click(); } });
  fi.addEventListener('change', () => { addFiles(fi.files); fi.value = ''; });
  if (t.folder) { const fd = $('#fd'); $('#pickdir').addEventListener('click', (e) => { e.stopPropagation(); fd.click(); }); fd.addEventListener('change', () => { addFiles(fd.files); fd.value = ''; }); }
  dropTarget(td, addFiles);
  document.onpaste = (e) => { if (!document.body.contains(td)) return; const fs = [...(e.clipboardData?.files || [])]; if (fs.length) addFiles(fs); };
  if (pendingFiles) { addFiles(pendingFiles); pendingFiles = null; }

  /* run */
  runBtn.addEventListener('click', async () => {
    if (!files.length || busy) return;
    busy = true; runBtn.disabled = true; runBtn.textContent = tr('Working…');
    // very large jobs: stream the result straight to disk (Chrome / Edge) instead of holding it in memory
    const o = { ...opts };
    const totalIn = files.reduce((a, f) => a + f.size, 0);
    const threshold = ((window.FILEFLUX_CONFIG || {}).diskThresholdMB || 1500) * 1048576;
    if (t.diskStream && (t.merge || files.length === 1) && totalIn > threshold) {
      if ('showSaveFilePicker' in window) {
        try {
          const handle = await window.showSaveFilePicker({ suggestedName: (t.id === 'create-zip' ? (o.name || (files[0].webkitRelativePath || '').split('/')[0] || 'files') : files[0].name.replace(/\.[^.]+$/, '')).replace(/\.zip$/i, '') + '.zip', types: [{ description: 'ZIP archive', accept: { 'application/zip': ['.zip'] } }] });
          const w = await handle.createWritable();
          o.__sink = (u8) => w.write(u8); o.__closeSink = () => w.close(); o.__savedName = handle.name;
        } catch (e) {
          if (e && e.name === 'AbortError') { busy = false; runBtn.disabled = false; runBtn.textContent = actionLabel(t); return; }
        }
      } else toast(getLang() === 'hi' ? 'बहुत बड़ी फ़ाइलें – सबसे अच्छा नतीजा Chrome या Edge में मिलेगा।' : 'Very large job – for files this big, Chrome or Edge can save straight to disk.');
    }
    form.querySelectorAll('input,select').forEach((el) => (el.disabled = true));
    results = [];
    const t0 = performance.now();
    const rows = [...list.querySelectorAll('li.file')];
    const setRow = (i, p, msg, cls) => {
      const r = rows[i]; if (!r) return;
      const bar = r.querySelector('.bar'); const st = r.querySelector('[data-st]');
      if (p !== null) { bar.hidden = false; bar.querySelector('i').style.width = Math.round(Math.max(0, Math.min(1, p)) * 100) + '%'; }
      if (msg !== undefined) { st.textContent = msg; st.className = 'fmeta' + (cls ? ' ' + cls : ''); }
    };
    const errors = [];
    const push = (r, src) => { for (const x of Array.isArray(r) ? r : [r]) results.push({ ...x, srcSize: src ? src.size : files.reduce((a, f) => a + f.size, 0) }); };
    try {
      if (t.merge) {
        const prog = (p, msg) => rows.forEach((_, i) => setRow(i, p, msg || tr('Working…')));
        try {
          const ts = performance.now();
          push(await t.run(files, o, prog), null);
          rows.forEach((_, i) => setRow(i, 1, `${tr('Done in')} ${formatTime((performance.now() - ts) / 1000)}`, 'ok'));
        } catch (err) { errors.push(err); rows.forEach((_, i) => setRow(i, 0, niceError(err), 'err')); if (!(err instanceof UserError)) report(err, t.id); }
      } else {
        for (let i = 0; i < files.length; i++) {
          const f = files[i]; const ts = performance.now();
          setRow(i, 0.01, tr('Starting…'));
          try {
            const r = await t.run(f, o, (p, msg) => setRow(i, p, msg ? `${msg}…` : `${Math.round(p * 100)}%`));
            push(r, f);
            setRow(i, 1, `${tr('Done in')} ${formatTime((performance.now() - ts) / 1000)}`, 'ok');
          } catch (err) { console.error(err); errors.push(err); setRow(i, 0, niceError(err), 'err'); if (!(err instanceof UserError)) report(err, t.id); }
        }
      }
    } finally {
      busy = false; runBtn.disabled = false; runBtn.textContent = actionLabel(t);
      form.querySelectorAll('input,select').forEach((el) => (el.disabled = false));
    }
    drawResults((performance.now() - t0) / 1000, errors.length);
  });

  const drawResults = (secs, nErr) => {
    window.__ffResults = results; window.__ffSecs = secs;
    if (!results.length) { resBox.hidden = true; if (nErr) toast(tr('Conversion failed – see the message under the file.')); return; }
    resBox.hidden = false;
    const showSave = t.cat === 'compress' || /compress/.test(t.id);
    // tools that can take these results as input (for one-click chaining)
    const exts = results.some((r) => r.saved) ? [] : [...new Set(results.map((r) => '.' + extOf(r.name)))];
    const nextTools = exts.length === 1 ? TOOLS.filter((x) => x.id !== t.id && x.accept !== '*' && x.accept.split(',').includes(exts[0]) && (x.multiple || results.length === 1)).slice(0, 8) : [];
    resBox.innerHTML = `<h2><span>${results.length} ${tr(results.length > 1 ? 'files' : 'file')} ${tr('ready')} · ${formatTime(secs)}</span>${results.filter((r) => !r.saved).length > 1 ? `<button type="button" class="btn btn-ink" id="dlall">${I.dl} ${tr('Download all (ZIP)')}</button>` : ''}</h2>
      ${results.map((r, i) => {
        const size = r.saved ? r.size : r.blob.size;
        const pct = r.srcSize ? Math.round((1 - size / r.srcSize) * 100) : 0;
        const saveTag = showSave && r.srcSize ? (pct > 0 ? `<span class="save">−${pct}%</span>` : `<span class="save up">${pct === 0 ? tr('same size') : '+' + (-pct) + '%'}</span>`) : '';
        const isImg = !r.saved && /^image\/(jpeg|png|webp|gif|svg\+xml)$/.test(r.blob.type);
        if (isImg) r.url = r.url || URL.createObjectURL(r.blob);
        return `<div class="res"><div class="thumb">${isImg ? `<img src="${r.url}" alt="">` : esc(extOf(r.name).toUpperCase())}</div>
        <div><div class="fname" title="${esc(r.name)}">${esc(r.name)}</div><div class="fmeta">${formatBytes(size)}${saveTag}${r.note ? ' · ' + esc(r.note) : ''}</div></div>
        ${r.saved ? `<span class="btn btn-ghost" aria-label="Saved">✓ ${getLang() === 'hi' ? 'सेव हो गया' : 'Saved'}</span>` : `<button type="button" class="btn btn-primary" data-dl="${i}">${I.dl}<span>${tr('Download')}</span></button>`}</div>`;
      }).join('')}
      <div class="done-bar"><button type="button" class="btn btn-ghost" id="again">${tr('Convert more files')}</button></div>
      ${nextTools.length ? `<div class="chain"><b>${tr('Continue with')}</b>${nextTools.map((x) => `<button type="button" class="chip" data-next="${x.id}">${esc(toolTitle(x))}</button>`).join('')}</div>` : ''}`;
    resBox.querySelectorAll('[data-next]').forEach((b) => b.addEventListener('click', () => {
      pendingFiles = results.map((r) => (r.blob instanceof File && r.blob.name === r.name ? r.blob : new File([r.blob], r.name, { type: r.blob.type })));
      go('/' + b.dataset.next);
    }));
    resBox.querySelectorAll('[data-dl]').forEach((b) => b.addEventListener('click', () => { const r = results[+b.dataset.dl]; downloadBlob(r.blob, r.name); }));
    $('#again').addEventListener('click', () => { files = []; results = []; resBox.hidden = true; drawFiles(); td.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
    const all = $('#dlall');
    if (all) all.addEventListener('click', async () => {
      all.disabled = true; all.textContent = tr('Packing…');
      const { buildZip } = await import('./engines/archive.js');
      const used = new Map();
      const entries = results.map((r) => { let n = r.name; if (used.has(n)) { const k = used.get(n) + 1; used.set(n, k); n = n.replace(/(\.[^.]+)?$/, ` (${k})$1`); } else used.set(n, 1); return { path: n, file: r.blob }; });
      const zip = await buildZip(entries, { level: 'smart' });
      downloadBlob(zip, `fileflux-${t.id}.zip`);
      all.disabled = false; all.innerHTML = `${I.dl} ${tr('Download all (ZIP)')}`;
    });
    if (results.length === 1 && !nErr) toast(tr('Done! Your file is ready to download.'));
    resBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
}

/* ================= CUSTOM TOOL PAGES (interactive editors) ================= */
function toolHero(t) {
  const cat = CATEGORIES.find((c) => c.id === t.cat);
  return `<section class="tool-hero k-${t.cat}">
    <div class="wrap">
      <nav class="crumb" aria-label="Breadcrumb"><a href="/" data-link>${tr('Home')}</a><span aria-hidden="true">/</span><a href="/#tools" data-link>${esc(tr(cat?.label || ''))}</a></nav>
      <div class="th-row">${pills(t)}<div><h1>${esc(toolTitle(t))}</h1><p>${esc(toolDesc(t))}</p></div></div>
    </div>
  </section>`;
}
function renderCustom(t) {
  setMeta(`${toolTitle(t)} – free, private & fast | FileFlux`, `${toolTitle(t)}: ${toolDesc(t)} Runs in your browser – no upload. FileFlux by Praveen Kumar.`);
  const related = TOOLS.filter((x) => x.id !== t.id && (x.cat === t.cat || (x.also || []).includes(t.cat))).slice(0, 6);
  app.innerHTML = `${toolHero(t)}<div id="custom"><p class="boot">${tr('Loading…')}</p></div>
  ${related.length ? `<section class="wrap related"><h2>${tr('Related tools')}</h2><ul class="rel">${related.map(rowHtml).join('')}</ul></section>` : ''}
  ${automationBand()}`;
  const host = $('#custom');
  const handed = pendingFiles; pendingFiles = null; // files from the home picker or "Continue with"
  const load = { sign: () => import('./sign/sign.js') }[t.custom];
  load().then((m) => { if (host.isConnected) m.mount(host, { t, tr, toast, esc, dropTarget, files: handed ? [...handed] : [], setBusy: (v) => { busy = v; } }); })
    .catch((e) => { host.innerHTML = `<p class="boot">${esc(niceError(e))}</p>`; report(e, t.id); });
}

/* ================= SCAN FILES (scan → detect language → translate, with dashboard) ================= */
function renderScan() {
  setMeta(tr('Scan Files – read & translate any document into 70 languages | FileFlux'), 'Upload a photo or PDF: FileFlux reads it, detects the language and translates it into Hindi, English, Tamil, Bengali and 60+ more languages. Download as Word, PDF or text and keep every scan in your dashboard.');
  app.innerHTML = `<div id="custom"><p class="boot">${tr('Loading…')}</p></div>${automationBand()}`;
  const host = $('#custom');
  const handed = pendingFiles; pendingFiles = null;
  import('./scan/scan.js').then((m) => { if (host.isConnected) m.mount(host, { tr, toast, esc, dropTarget, files: handed ? [...handed] : [], setBusy: (v) => { busy = v; }, getLang }); })
    .catch((e) => { host.innerHTML = `<p class="boot">${esc(niceError(e))}</p>`; report(e, 'scan-files'); });
}

function actionLabel(t) {
  if (t.id.startsWith('compress')) return tr('Compress now');
  if (t.id === 'resize-image') return tr('Resize now');
  if (t.id === 'create-zip') return tr('Create ZIP');
  if (t.id === 'merge-pdf') return tr('Merge PDFs');
  if (t.id === 'split-pdf') return tr('Split PDF');
  if (t.id === 'rotate-pdf') return tr('Rotate pages');
  if (t.id === 'watermark-pdf') return tr('Add watermark');
  if (t.id === 'page-numbers') return tr('Add page numbers');
  if (t.id === 'protect-pdf') return tr('Protect PDF');
  if (t.id === 'unlock-pdf') return tr('Unlock PDF');
  if (t.id === 'ocr') return tr('Read text');
  if (t.cat === 'recipe') return tr('Run recipe');
  if (t.id === 'remove-background') return tr('Remove background');
  if (t.id === 'passport-photo') return tr('Make photo');
  if (t.merge) return `${tr('Create')} ${t.to}`;
  return `${tr('Convert to')} ${t.to === 'JPG' && t.id === 'pdf-to-image' ? tr('images') : tr(NICE[t.to] || t.to)}`;
}
function niceError(err) {
  if (err instanceof UserError) return err.message;
  const m = (err && err.message) || String(err);
  if (/memory|allocation|out of bounds|RangeError/i.test(m)) return 'Your device ran out of memory for this file. Try a smaller file, close other tabs, or use a computer instead of a phone.';
  return 'Something went wrong: ' + m.slice(0, 200);
}
function toolNotice(t) {
  const n = {
    'word-to-pdf': window.FILEFLUX_CONFIG?.officeServer ? '' : 'Tip: fonts that are not installed on your device are replaced with similar ones. Old .doc files need server mode.',
    'ppt-to-pdf': window.FILEFLUX_CONFIG?.officeServer ? '' : 'Slides are rendered in your browser as high-resolution pages. Old .ppt files need server mode.',
    'video-to-mp4': 'Videos are processed by FFmpeg inside your browser. The engine (~30 MB) downloads once and is then cached.',
    'compress-video': 'Long 4K videos take a while in the browser – keep this tab open. A computer is much faster than a phone.',
    'video-to-gif': 'Keep GIFs short (under 10 s) – GIF is an old format and gets big quickly.',
    'image-to-svg': 'Works best for logos, icons and flat graphics. Photos produce very large SVG files.',
    'compress-image': 'If the original is already smaller than the result, we keep the original – you never get a bigger file.',
  }[t.id];
  return n ? `<p class="notice">${esc(n)}</p>` : '';
}
function optHtml(op, v) {
  const id = 'o-' + op.id;
  const help = op.help ? `<p class="help">${esc(op.help)}</p>` : '';
  switch (op.type) {
    case 'select': return `<div class="opt"><label for="${id}">${esc(op.label)}</label><select id="${id}" name="${op.id}">${op.choices.map(([val, lab]) => `<option value="${esc(val)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select>${help}</div>`;
    case 'toggle': return `<div class="opt"><label class="tgl"><input type="checkbox" name="${op.id}" ${v ? 'checked' : ''}> ${esc(op.label)}</label>${help}</div>`;
    case 'range': return `<div class="opt"><label for="${id}">${esc(op.label)}</label><div class="rng"><input type="range" id="${id}" name="${op.id}" min="${op.min}" max="${op.max}" step="${op.step || 1}" value="${esc(v)}"><span class="rv" data-rv="${op.id}">${esc(v)}${op.unit || ''}</span></div>${help}</div>`;
    case 'number': return `<div class="opt"><label for="${id}">${esc(op.label)}</label><input type="number" inputmode="decimal" id="${id}" name="${op.id}" value="${esc(v ?? '')}" ${op.min !== undefined ? `min="${op.min}"` : ''} ${op.max !== undefined ? `max="${op.max}"` : ''} step="${op.step || 'any'}">${help}</div>`;
    case 'color': return `<div class="opt"><label for="${id}">${esc(op.label)}</label><input type="color" id="${id}" name="${op.id}" value="${esc(v)}">${help}</div>`;
    case 'password': return `<div class="opt"><label for="${id}">${esc(op.label)}</label><input type="password" id="${id}" name="${op.id}" autocomplete="off" value="">${help}</div>`;
    default: return `<div class="opt"><label for="${id}">${esc(op.label)}</label><input type="text" id="${id}" name="${op.id}" value="${esc(v ?? '')}">${help}</div>`;
  }
}

render();
