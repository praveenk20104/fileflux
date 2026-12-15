// Automated end-to-end test: drives the real UI in headless Chrome.
// FileFlux end-to-end tests: drives the real UI in Chrome with real files of every format.
// Usage:  npm run build && npm test            (all tests)
//         npm test -- pdf-to-word ocr          (only some tools)
// Env:    CHROME_PATH (default /usr/bin/google-chrome)
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { start } from './serve.mjs';
const DIR = path.dirname(fileURLToPath(import.meta.url));
const T = path.join(DIR, 'fixtures') + '/';
const OUT = path.join(DIR, 'output') + '/';
const only = process.argv.slice(2);
const server = await start(4174);
const BASE = 'http://127.0.0.1:4174';
// big spreadsheet fixtures are generated on the fly (1,000,000 rows)
if (!fs.existsSync(T + 'big.csv')) {
  const cities = ['Delhi', 'Mumbai', 'Patna', 'Pune', 'Chennai', 'Kolkata']; const out = fs.openSync(T + 'big.csv', 'w');
  fs.writeSync(out, 'id,name,email,city,amount,date,status,score\n'); let buf = [];
  for (let i = 1; i <= 1000000; i++) { buf.push(`${i},User ${i},user${i}@mail.com,${cities[i % 6]},${(i * 13.37 % 10000).toFixed(2)},2026-0${1 + i % 9}-1${i % 9},${i % 3 ? 'active' : 'closed'},${i % 100}`); if (buf.length === 50000) { fs.writeSync(out, buf.join('\n') + '\n'); buf = []; } }
  fs.closeSync(out);
}

const cases = [
  ['word-to-pdf', ['report.docx'], {}],
  ['word-to-pdf', ['report.doc'], {}, 'expectError'],
  ['pdf-to-word', ['report.pdf'], {}],
  ['pdf-to-word', ['scanned.pdf'], {}],
  ['pdf-to-word', ['locked.pdf'], { password: 'secret123' }],
  ['pdf-to-image', ['report.pdf'], { format: 'png', dpi: '96', pages: '1-2' }],
  ['image-to-pdf', ['photo.jpg', 'rotated_exif6.jpg', 'logo.png', 'multipage.tiff', 'iphone.heic'], {}],
  ['ppt-to-pdf', ['deck.pptx'], {}],
  ['excel-to-csv', ['sales_lo.xlsx'], {}],
  ['excel-to-csv', ['sales.xls'], {}],
  ['excel-to-csv', ['sales_lo.xlsx'], { values: 'formatted', sheets: 'first' }],
  ['csv-to-excel', ['tricky.csv', 'semicolon.csv'], {}],
  ['to-text', ['report.docx', 'report.pdf'], {}],
  ['heic-to-jpg', ['iphone.heic', 'iphone10bit.heic'], {}],
  ['png-to-jpg', ['logo.png'], {}],
  ['jpg-to-png', ['photo.jpg'], {}],
  ['image-to-webp', ['photo.jpg', 'logo.png'], {}],
  ['image-to-svg', ['logo.png'], {}],
  ['tiff-bmp-to-jpg', ['multipage.tiff', 'scan.bmp'], {}],
  ['compress-image', ['photo.jpg', 'bigphoto.png'], {}],
  ['compress-image', ['photo.jpg'], { mode: 'target', targetKB: 30 }],
  ['resize-image', ['photo.jpg'], { width: 800 }],
  ['resize-image', ['rotated_exif6.jpg'], { by: 'preset', preset: 'ig-post' }],
  ['compress-pdf', ['heavy.pdf'], {}],
  ['compress-pdf', ['mixed_images.pdf'], {}],
  ['compress-pdf', ['mixed_images.pdf'], { grayscale: true }],
  ['compress-pdf', ['mixed_images.pdf'], { level: 'scan' }],
  ['json-to-csv', ['users.json'], {}],
  ['json-to-excel', ['users.json'], {}],
  ['csv-to-json', ['tricky.csv'], {}],
  ['excel-to-json', ['sales_lo.xlsx'], {}],
  ['html-to-pdf', ['page.html'], {}],
  ['markdown-to-pdf', ['README.md'], {}],
  ['create-zip', ['photo.jpg', 'tricky.csv', 'README.md'], {}],
  ['archive-to-zip', ['bundle.7z', 'bundle.tar.gz', 'rar3-subdirs.rar', 'rar5-solid-qo.rar'], {}],
  ['video-to-mp4', ['clip_h264.mov', 'clip_vp9.mkv', 'clip.avi', 'clip.wmv'], {}],
  ['video-to-mp4', ['clip1080.webm'], {}],
  ['compress-video', ['clip_h264.mov'], { resolution: '480' }],
  ['video-to-gif', ['clip_h264.mov'], { duration: 3 }],
  ['compress-video', ['heavy1080.mp4'], {}],
  ['compress-video', ['heavy1080.mp4'], { mode: 'target', targetMB: 1 }],
  ['video-to-audio', ['clip_h264.mov'], { to: 'mp3' }],
  ['audio-to-mp3', ['tone.wav', 'tone.flac', 'tone.ogg', 'tone.wma', 'tone.m4a'], {}],
  ['audio-to-m4a', ['tone.flac'], {}],
  ['audio-to-wav', ['tone.mp3'], {}],
  ['compress-audio', ['tone.mp3'], {}],
  ['pdf-to-word', ['invoice.pdf'], {}],
  ['pdf-to-word', ['statement.pdf'], {}],
  ['remove-background', ['portrait.jpg'], {}],
  ['remove-background', ['portrait.jpg'], { background: '#c9e1f5' }],
  ['remove-background', ['plain_wall.jpg'], {}, 'expectError'],
  ['remove-background', ['coffee.jpg', 'cat.jpg', 'user_cutout.png'], {}],
  ['passport-photo', ['portrait.jpg'], {}],
  ['passport-photo', ['portrait.jpg'], { size: '2x2', background: 'blue', output: 'sheet' }],
  ['passport-photo', ['portrait_tilted.jpg'], {}],
  ['passport-photo', ['logo.png'], {}, 'expectError'],
  ['photo-for-form', ['iphone.heic', 'bigphoto.png'], { targetKB: 50 }],
  ['iphone-photos-to-zip', ['iphone.heic', 'iphone10bit.heic', 'photo.jpg'], {}],
  ['scans-to-pdf', ['photo.jpg', 'rotated_exif6.jpg', 'scan.bmp'], {}],
  ['pdf-bundle', ['invoice.pdf', 'statement.pdf', 'report.pdf'], {}],
  ['video-for-whatsapp', ['clip_h264.mov'], { targetMB: 1 }],
  ['merge-pdf', ['invoice.pdf', 'report.pdf', 'scanned.pdf'], {}],
  ['split-pdf', ['report.pdf'], {}],
  ['split-pdf', ['report.pdf'], { mode: 'ranges', pages: '1-2, 3, 7-8' }],
  ['split-pdf', ['report.pdf'], { mode: 'extract', pages: '2,4-5' }],
  ['rotate-pdf', ['report.pdf'], { angle: '90', pages: '1' }],
  ['watermark-pdf', ['invoice.pdf'], { text: 'गोपनीय CONFIDENTIAL' }],
  ['page-numbers', ['report.pdf'], { format: 'of', position: 'bottom-right' }],
  ['protect-pdf', ['invoice.pdf'], { password: 'Test@1234', confirm: 'Test@1234' }],
  ['unlock-pdf', ['locked.pdf'], { password: 'secret123' }],
  ['unlock-pdf', ['locked.pdf'], { password: 'wrongpass' }, 'expectError'],
  ['ocr', ['text_photo.jpg', 'scanned_text.pdf'], {}],
  ['ocr', ['scanned_text.pdf'], { output: 'docx' }],
  ['pdf-to-word', ['scanned_text.pdf'], {}],
  ['to-text', ['scanned_text.pdf'], {}],
  ['pdf-to-word', ['mixed_images.pdf', 'heavy.pdf'], {}],
  ['pdf-to-word', ['rotated.pdf'], {}],
  ['pdf-to-excel', ['statement_ruled.pdf', 'report_borderless.pdf', 'merged_header.pdf', 'invoice.pdf', 'statement.pdf'], {}],
  ['pdf-to-excel', ['statement_ruled_scan.pdf', 'report_borderless_scan.pdf'], {}],
  ['pdf-to-excel', ['statement.pdf', 'report_borderless.pdf'], { format: 'csv' }],
  ['pdf-to-excel', ['report.pdf', 'invoice.pdf'], { layout: 'page' }],
  ['pdf-to-excel', ['locked.pdf'], { password: 'secret123' }],
  ['csv-to-excel', ['big.csv'], {}, 'big'],
  ['excel-to-csv', ['../output/big.xlsx'], {}, 'big'],
];

const b = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'], protocolTimeout: 900000 });
const page = await b.newPage();
await page.setViewport({ width: 1280, height: 900 });
const errs = [];
page.on('pageerror', (e) => errs.push('PAGEERROR ' + (e && e.message)));
page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
let pass = 0, fail = 0;
for (const [i, [tool, files, opts, flag]] of cases.entries()) {
  if (only.length && !only.includes(tool) && !only.includes(String(i))) continue;
  errs.length = 0;
  const t0 = Date.now();
  try {
    await page.goto(BASE + '/' + tool, { waitUntil: 'load' }); await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#fi');
    for (const [k, v] of Object.entries(opts)) {
      await page.evaluate((k, v) => {
        const el = document.querySelector(`#opts [name="${k}"]`); if (!el) throw new Error('no option ' + k);
        if (el.type === 'checkbox') el.checked = v; else el.value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }, k, v);
    }
    const input = await page.$('#fi');
    await input.uploadFile(...files.map((f) => path.resolve(T + f)));
    await page.waitForFunction(() => !document.querySelector('#run').disabled);
    await page.evaluate(() => { window.__ffResults = null; });
    await page.click('#run');
    await page.waitForFunction(() => window.__ffResults !== null && document.querySelector('#run').textContent !== 'Working…', { timeout: flag === 'big' || tool.includes('video') ? 600000 : 120000, polling: 300 });
    const r = await page.evaluate(async () => {
      const out = [];
      for (const x of window.__ffResults || []) {
        const u = new Uint8Array(await x.blob.arrayBuffer()); let s = '';
        for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
        out.push({ name: x.name, size: x.blob.size, type: x.blob.type, note: x.note || '', b64: btoa(s) });
      }
      return { out, secs: window.__ffSecs, st: [...document.querySelectorAll('li.file [data-st]')].map((e) => e.textContent + (e.className.includes('err') ? ' [ERR]' : '')) };
    });
    const dir = OUT + i + '-' + tool + '/'; fs.mkdirSync(dir, { recursive: true });
    for (const o of r.out) { fs.writeFileSync(dir + o.name, Buffer.from(o.b64, 'base64')); if (flag === 'big' && o.name === 'big.xlsx') fs.copyFileSync(dir + o.name, OUT + 'big.xlsx'); }
    const hasErr = r.st.some((s) => s.includes('[ERR]'));
    const ok = flag === 'expectError' ? hasErr : !hasErr && r.out.length > 0;
    ok ? pass++ : fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'} #${i} ${tool} [${files.join(', ')}] ${r.secs?.toFixed(2)}s (wall ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    for (const o of r.out) console.log(`     -> ${o.name} ${o.size} B ${o.type} ${o.note}`);
    for (const s of r.st) console.log(`     status: ${s}`);
    if (errs.length) console.log('     ' + errs.slice(0, 4).join('\n     '));
  } catch (e) {
    fail++; console.log(`FAIL #${i} ${tool} EXCEPTION ${e.message}`); if (errs.length) console.log('     ' + errs.slice(0, 4).join('\n     '));
  }
}
console.log(`\n${pass} passed, ${fail} failed`);
await b.close();
server.close();
process.exit(fail ? 1 : 0);
