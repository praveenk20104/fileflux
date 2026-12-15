// Sign PDF accuracy test: places solid test marks at known spots (incl. rotated, cropped, landscape pages),
// renders the signed PDF with Poppler and measures where each mark really is.
import puppeteer from 'puppeteer-core';
import fs from 'fs'; import path from 'path'; import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { start } from './serve.mjs';
const DIR = path.dirname(fileURLToPath(import.meta.url));
const server = await start(4175);
const b = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 1280, height: 900 });
const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
await page.goto('http://127.0.0.1:4175/sign-pdf', { waitUntil: 'load' });
await page.waitForSelector('#sgFile');
await (await page.$('#sgFile')).uploadFile(path.join(DIR, 'fixtures/mixed_pages.pdf'));
await page.waitForSelector('#sgWork:not([hidden])');
await page.keyboard.press('Escape'); // the "create signature" dialog opens automatically
// a pure magenta 400x100 test mark
const placements = [[0, 0.1, 0.2, 0.3], [1, 0.55, 0.7, 0.25], [2, 0.6, 0.1, 0.3], [3, 0.05, 0.8, 0.2], [4, 0.3, 0.45, 0.4]];
const pdfB64 = await page.evaluate(async (placements) => {
  const c = document.createElement('canvas'); c.width = 400; c.height = 100; const x = c.getContext('2d'); x.fillStyle = '#ff00ff'; x.fillRect(0, 0, 400, 100);
  const id = window.__ffSign.add(c.toDataURL('image/png'), 400, 100);
  for (const [p, px, py, w] of placements) window.__ffSign.place(id, p, px, py, w);
  const blob = await window.__ffSign.build();
  const u = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s);
}, placements);
const items = await page.evaluate(() => window.__ffSign.items());
const out = path.join(DIR, 'output/sign'); fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(out + '/signed.pdf', Buffer.from(pdfB64, 'base64'));
execFileSync('pdftoppm', ['-cropbox', '-r', '100', out + '/signed.pdf', out + '/pg']); // .ppm images
const got = fs.readdirSync(out).filter((f) => /^pg-\d+\.ppm$/.test(f)).sort().map((f) => {
  const buf = fs.readFileSync(path.join(out, f)); let pos = 0; const tok = () => { while (/\s/.test(String.fromCharCode(buf[pos]))) pos++; let s2 = ''; while (!/\s/.test(String.fromCharCode(buf[pos]))) s2 += String.fromCharCode(buf[pos++]); return s2; };
  tok(); const W = +tok(), H = +tok(); tok(); pos++;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = pos + (y * W + x) * 3; if (buf[i] > 200 && buf[i + 1] < 60 && buf[i + 2] > 200) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
  return x1 < 0 ? [W, H] : [W, H, x0, y0, x1 + 1, y1 + 1];
});
let worst = 0, fail = 0;
items.forEach((it, i) => {
  const [W, H, x0, y0, x1, y1] = got[it.page];
  const want = [it.x * W, it.y * H, (it.x + it.w) * W, (it.y + it.h) * H];
  const d = Math.max(Math.abs(x0 - want[0]), Math.abs(y0 - want[1]), Math.abs(x1 - want[2]), Math.abs(y1 - want[3]));
  worst = Math.max(worst, d); if (d > 1.5) fail++;
  console.log(`page ${it.page + 1}: wanted [${want.map((v) => v.toFixed(1)).join(', ')}] got [${[x0, y0, x1, y1].join(', ')}] → off by ${d.toFixed(2)} px at 100 dpi`);
});
console.log(`worst offset ${worst.toFixed(2)} px (${(worst * 0.254).toFixed(2)} mm) – ${fail ? fail + ' FAILED' : 'all within 1.5 px'}`);
if (errs.length) console.log('page errors:', errs.slice(0, 3));
await b.close(); server.close(); process.exit(fail ? 1 : 0);
