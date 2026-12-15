// Writes an SEO-ready HTML page for every tool (title, description, canonical, structured data,
// crawlable content) plus sitemap.xml. Netlify sets process.env.URL automatically.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { TOOLS, CATEGORIES } from '../src/tools.js';

// Netlify sets URL, Vercel sets VERCEL_PROJECT_PRODUCTION_URL (without https://); SITE_URL overrides both
const SITE = (process.env.SITE_URL || process.env.URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : '') || 'https://fileflux.netlify.app').replace(/\/$/, '');
const base = readFileSync('dist/index.html', 'utf8');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const AUTHOR = { '@type': 'Person', name: 'Praveen Kumar', url: 'https://praveenjha.netlify.app/', email: 'praveenk20104@gmail.com' };

function page({ path, title, desc, body, ld }) {
  let h = base
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${esc(desc)}" />`)
    .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${esc(title)}" />`)
    .replace(/<meta property="og:description" content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${esc(desc)}" />`)
    .replace('<meta property="og:image" content="/og-image.png" />', `<meta property="og:image" content="${SITE}/og-image.png" />`)
    .replace('</head>', `  <link rel="canonical" href="${SITE}${path}" />\n  <meta property="og:url" content="${SITE}${path}" />\n  <script type="application/ld+json">${JSON.stringify(ld)}</script>\n</head>`)
    .replace(/<div id="app">[\s\S]*?<\/div><\/main>/, `<div id="app"><div class="boot">${body}</div></div></main>`);
  return h;
}

const list = (tools) => `<ul>${tools.map((t) => `<li><a href="/${t.id}">${esc(t.title)}</a> – ${esc(t.desc)}</li>`).join('')}</ul>`;

// home
writeFileSync('dist/index.html', page({
  path: '/', title: 'FileFlux – Free file converter, compressor & resizer (100% private)',
  desc: `Convert, compress and resize PDF, Word, Excel, images, video, audio and archives in your browser. ${TOOLS.length} free tools, no upload. Designed & developed by Praveen Kumar.`,
  body: `<h1>FileFlux – convert any file in your browser</h1><p>Loading…</p>${CATEGORIES.filter((c) => c.id !== 'all').map((c) => `<h2>${esc(c.label)}</h2>${list(TOOLS.filter((t) => t.cat === c.id))}`).join('')}`,
  ld: { '@context': 'https://schema.org', '@type': 'WebApplication', name: 'FileFlux', url: SITE + '/', applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any (web browser)', offers: { '@type': 'Offer', price: '0', priceCurrency: 'INR' }, author: AUTHOR },
}));

for (const t of TOOLS) {
  const title = `${t.title} – free, private & fast | FileFlux`;
  const desc = `${t.title}: ${t.desc} Runs in your browser – files are never uploaded. Free, no sign-up, no watermark.`;
  mkdirSync(`dist/${t.id}`, { recursive: true });
  writeFileSync(`dist/${t.id}/index.html`, page({
    path: '/' + t.id, title, desc,
    body: `<h1>${esc(t.title)}</h1><p>${esc(t.desc)}</p><p>Accepted files: ${esc(t.accept === '*' ? 'any' : t.accept.replace(/\./g, '').toUpperCase())}</p><p>Loading tool…</p>`,
    ld: { '@context': 'https://schema.org', '@type': 'WebApplication', name: `${t.title} – FileFlux`, url: `${SITE}/${t.id}`, description: t.desc, applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any (web browser)', offers: { '@type': 'Offer', price: '0', priceCurrency: 'INR' }, author: AUTHOR },
  }));
}

// Scan Files (its own section, not a tool card)
mkdirSync('dist/scan-files', { recursive: true });
writeFileSync('dist/scan-files/index.html', page({
  path: '/scan-files', title: 'Scan Files – read & translate any document into 70 languages | FileFlux',
  desc: 'Upload a photo or PDF: FileFlux reads it, detects the language and translates it into Hindi, English, Bengali, Tamil, Telugu, Marathi, Urdu, Santali and 60+ more languages. Download as Word, PDF or text.',
  body: '<h1>Scan Files – read &amp; translate any document</h1><p>Upload a photo or PDF in any language. FileFlux reads it, detects the language and translates it into the language you choose.</p><p>Loading…</p>',
  ld: { '@context': 'https://schema.org', '@type': 'WebApplication', name: 'Scan Files – FileFlux', url: `${SITE}/scan-files`, applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any (web browser)', offers: { '@type': 'Offer', price: '0', priceCurrency: 'INR' }, author: AUTHOR },
}));

const today = new Date().toISOString().slice(0, 10);
writeFileSync('dist/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['', 'scan-files', ...TOOLS.map((t) => t.id)].map((p) => `  <url><loc>${SITE}/${p}</loc><lastmod>${today}</lastmod><priority>${p ? '0.8' : '1.0'}</priority></url>`).join('\n')}\n</urlset>\n`);
writeFileSync('dist/robots.txt', `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`);
console.log(`prerendered ${TOOLS.length} tool pages + sitemap for ${SITE}`);
