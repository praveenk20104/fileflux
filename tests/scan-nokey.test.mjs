// Scan Files on a site WITHOUT the AI service (no ANTHROPIC_API_KEY): translation must fall back to the
// browser's on-device translator, and languages it cannot do must explain why and offer a retry.
// The browser translator is replaced by a stand-in (this test machine cannot download Chrome's language packs).
import puppeteer from 'puppeteer-core';
import path from 'path'; import { fileURLToPath } from 'url';
process.env.SCAN_NOKEY = '1';
const { start } = await import('./serve.mjs');
const DIR = path.dirname(fileURLToPath(import.meta.url));
const server = await start(4179);
const b = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let ok = true; const check = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) ok = false; };
const STUB = (needsClickOnce) => `(() => {
  let first = ${needsClickOnce};
  const SUP = ['hi','bn','kn','mr','ta','te','en','zh','es','ar','pt','ru','ja','tr','vi','ko','id','de','fr','it'];
  self.Translator = {
    availability: async ({ sourceLanguage: s, targetLanguage: t }) => (SUP.includes(s) && SUP.includes(t) && (s === 'en' || t === 'en')) ? 'downloadable' : 'unavailable',
    create: async ({ sourceLanguage: s, targetLanguage: t }) => { if (first && !navigator.userActivation.isActive) { first = false; const e = new Error('needs activation'); e.name = 'NotAllowedError'; throw e; } first = false;
      return { inputQuota: 4000, measureInputUsage: async (x) => x.length, translate: async (x) => '〔' + t + '〕' + x }; },
  };
})();`;
async function run(name, { stub, target, file = 'statement.pdf', clickOnce = false }) {
  const ctx = await b.createBrowserContext(); const page = await ctx.newPage(); await page.setViewport({ width: 1366, height: 900 });
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.evaluateOnNewDocument(stub ? STUB(clickOnce) : 'delete self.Translator; delete self.LanguageDetector;');
  await page.goto('http://127.0.0.1:4179/scan-files', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => !/Checking/.test(document.querySelector('#scSvc').textContent));
  const notice = await page.$eval('#scSvc', (e) => e.textContent);
  await page.select('#scTarget', target);
  await (await page.$('#scFile')).uploadFile(path.join(DIR, 'fixtures', file));
  await page.click('#scGo');
  await page.waitForFunction(() => window.__ffScanDone >= 1, { timeout: 120000 });
  const status = await page.$eval('#scFiles [data-st]', (e) => e.textContent);
  const [rec] = await page.evaluate(() => window.__ffScan.all());
  const res = { page, notice, status, rec, errs };
  console.log(`  [${name}] notice: ${notice.slice(0, 110)}…\n  [${name}] status: ${status.slice(0, 160)}`);
  return res;
}
// A: no key, browser translator → English PDF translated into Hindi on the device
let r = await run('A', { stub: true, target: 'hi' });
check(/built-in translator/.test(r.notice), 'A: page explains it translates on this device');
check(r.rec.translations.hi && /〔hi〕/.test(r.rec.translations.hi.pages[0]) && r.rec.translations.hi.engine.startsWith('on-device'), 'A: English → Hindi translated on the device');
check(/\| 〔hi〕Date \|/.test(r.rec.translations.hi.pages[0]) && /1,33,750\.00/.test(r.rec.translations.hi.pages[0]), 'A: table structure kept, amounts untouched');
check(r.rec.source.code === 'en', 'A: language detected as English without the server');
await r.page.evaluate((id) => window.__ffScan.open(id), r.rec.id); await r.page.waitForSelector('#scView[open] .sc-t .sc-md');
await r.page.click('#scView [data-mode="trans"]'); await r.page.waitForSelector('#scView [data-mode="trans"][aria-selected="true"]');
check(await r.page.$eval('#scView .sc-t .sc-md', (e) => /〔hi〕/.test(e.textContent)), 'A: “Translation” tab shows the translation (not the original)');
await r.page.screenshot({ path: '/tmp/nokey_A.png' }); check(!r.errs.length, 'A: no page errors'); await r.page.close();
// B: Bodo (not in the browser translator) → clear message + placeholder, never the original under “Translation”
r = await run('B', { stub: true, target: 'brx' });
check(!r.rec.current && /AI translation service/.test(r.rec.error), 'B: Bodo explains it needs the AI service');
await r.page.evaluate((id) => window.__ffScan.open(id), r.rec.id); await r.page.waitForSelector('#scView[open] .sc-none');
await r.page.click('#scView [data-mode="trans"]'); await r.page.waitForSelector('#scView .sc-none [data-now]');
check(await r.page.$eval('#scView .sc-body', (e) => e.classList.contains('mode-trans') && !!e.querySelector('.sc-none')), 'B: “Translation” tab shows the explanation + retry button');
await r.page.screenshot({ path: '/tmp/nokey_B.png' }); await r.page.close();
// C: browser without a translator (e.g. Firefox / Safari)
r = await run('C', { stub: false, target: 'hi' });
check(/Chrome or Microsoft Edge/.test(r.notice) && /Chrome or Microsoft Edge/.test(r.rec.error || ''), 'C: no built-in translator → tells the visitor what to use');
await r.page.close();
// E: real browser translator whose language pack cannot download (no internet here) → stops with a message, never hangs
{ const ctx = await b.createBrowserContext(); const page = await ctx.newPage();
  await page.evaluateOnNewDocument('self.__ffTranslatorStallMs = 4000;');
  await page.goto('http://127.0.0.1:4179/scan-files', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => !/Checking/.test(document.querySelector('#scSvc').textContent));
  await page.select('#scTarget', 'hi'); await (await page.$('#scFile')).uploadFile(path.join(DIR, 'fixtures', 'statement.pdf'));
  await page.click('#scGo'); await page.waitForFunction(() => window.__ffScanDone >= 1, { timeout: 60000 });
  const st = await page.$eval('#scFiles [data-st]', (e) => e.textContent); console.log('  [E] status: ' + st.slice(0, 140));
  check(/language pack|click/.test(st), 'E: a stalled language-pack download ends with a clear message (no endless waiting)'); await ctx.close(); }
// D: language pack download needs a fresh click → “Translate into Hindi” button in the viewer finishes the job
r = await run('D', { stub: true, target: 'hi', clickOnce: true });
if (r.rec.current) console.log('  [D] translated directly (click still active) – fine');
else {
  await r.page.evaluate((id) => window.__ffScan.open(id), r.rec.id); await r.page.waitForSelector('#scView .sc-none [data-now]');
  await r.page.click('#scView .sc-none [data-now]');
  await r.page.waitForFunction(() => document.querySelector('#scView .sc-t .sc-md'), { timeout: 60000 });
  const [rec] = await r.page.evaluate(() => window.__ffScan.all());
  check(rec.translations.hi && rec.current === 'hi', 'D: one more click on “Translate into Hindi” translates it');
}
await r.page.close();
await b.close(); server.close(); process.exit(ok ? 0 : 1);
