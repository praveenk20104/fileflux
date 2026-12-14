/* FileFlux Office server – pixel-perfect Office -> PDF with LibreOffice.
   Zero dependencies (Node 18+). Scales horizontally: run several containers behind a load balancer.
   Designed & developed by Praveen Kumar.

   ENV: PORT (8080) · ALLOWED_ORIGINS (comma list, e.g. https://fileflux.netlify.app)
        MAX_MB (100) · CONCURRENCY (CPU count) · TIMEOUT_S (120) · SOFFICE (soffice binary) */
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';

const PORT = +process.env.PORT || 8080;
const ORIGINS = (process.env.ALLOWED_ORIGINS || '*').split(',').map((s) => s.trim()).filter(Boolean);
const MAX = (+process.env.MAX_MB || 100) * 1024 * 1024;
const CONC = +process.env.CONCURRENCY || os.cpus().length;
const TIMEOUT = (+process.env.TIMEOUT_S || 120) * 1000;
const SOFFICE = process.env.SOFFICE || 'soffice';
const IN_EXT = new Set(['pdf', 'doc', 'docx', 'odt', 'rtf', 'ppt', 'pptx', 'odp', 'xls', 'xlsx', 'ods', 'txt', 'html', 'htm']);
const OUT = { pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };

let running = 0; const queue = [];
const slot = () => new Promise((res) => (running < CONC ? (running++, res()) : queue.push(res)));
const release = () => { const n = queue.shift(); if (n) n(); else running--; };

function cors(req, res) {
  const o = req.headers.origin;
  if (ORIGINS.includes('*')) res.setHeader('Access-Control-Allow-Origin', '*');
  else if (o && ORIGINS.includes(o)) { res.setHeader('Access-Control-Allow-Origin', o); res.setHeader('Vary', 'Origin'); }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-File-Name');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
}
const fail = (res, code, msg) => { if (!res.headersSent) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: msg })); } };

async function convert(buf, name, to) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ff-'));
  try {
    const ext = (name.match(/\.([A-Za-z0-9]+)$/) || [, ''])[1].toLowerCase();
    if (!IN_EXT.has(ext)) throw Object.assign(new Error('Unsupported file type: .' + ext), { code: 415 });
    const input = path.join(dir, 'input.' + ext);
    await writeFile(input, buf);
    if (ext === 'pdf') {
      // PDF -> text with Poppler: excellent Unicode / Indic text extraction
      if (to !== 'txt') throw Object.assign(new Error('PDF input supports only to=txt'), { code: 400 });
      await new Promise((resolve, reject) => {
        const p = spawn(process.env.PDFTOTEXT || 'pdftotext', ['-enc', 'UTF-8', input, path.join(dir, 'input.txt')], { stdio: 'ignore' });
        const t = setTimeout(() => { p.kill('SIGKILL'); reject(Object.assign(new Error('Conversion timed out'), { code: 504 })); }, TIMEOUT);
        p.on('error', (e) => { clearTimeout(t); reject(e); });
        p.on('exit', (c) => { clearTimeout(t); c === 0 ? resolve() : reject(new Error(c === 1 ? 'This PDF is damaged or password protected.' : 'pdftotext failed (' + c + ')')); });
      });
      return await readFile(path.join(dir, 'input.txt'));
    }
    const filter = to === 'txt' ? 'txt:Text (encoded):UTF8' : to;
    await new Promise((resolve, reject) => {
      // a separate profile per job lets many LibreOffice instances run in parallel safely
      const p = spawn(SOFFICE, ['--headless', '--norestore', '--nologo', '--nodefault', '--nolockcheck', `-env:UserInstallation=file://${dir}/profile`, '--convert-to', filter, '--outdir', dir, input], { stdio: 'ignore' });
      const t = setTimeout(() => { p.kill('SIGKILL'); reject(Object.assign(new Error('Conversion timed out'), { code: 504 })); }, TIMEOUT);
      p.on('error', (e) => { clearTimeout(t); reject(e); });
      p.on('exit', (c) => { clearTimeout(t); c === 0 ? resolve() : reject(new Error('LibreOffice exited with code ' + c)); });
    });
    const out = (await readdir(dir)).find((f) => f.startsWith('input.') && f.endsWith('.' + to));
    if (!out) throw new Error('LibreOffice could not convert this file (it may be damaged or password protected).');
    return await readFile(path.join(dir, out));
  } finally { rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

http.createServer(async (req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && url.pathname === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ ok: true, running, queued: queue.length })); }
  if (req.method !== 'POST' || url.pathname !== '/convert') return fail(res, 404, 'Not found');
  const to = url.searchParams.get('to') || 'pdf';
  if (!OUT[to]) return fail(res, 400, 'Unsupported output format');
  let name = 'file'; try { name = decodeURIComponent(req.headers['x-file-name'] || 'file'); } catch { /* keep default */ }
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > MAX) { fail(res, 413, `File is larger than ${MAX / 1048576} MB`); req.destroy(); return; } chunks.push(c); }
  await slot();
  try {
    const out = await convert(Buffer.concat(chunks), name, to);
    res.writeHead(200, { 'Content-Type': OUT[to], 'Content-Length': out.length, 'Cache-Control': 'no-store' });
    res.end(out);
  } catch (e) { fail(res, e.code && e.code >= 400 ? e.code : 500, e.message); }
  finally { release(); }
}).listen(PORT, () => console.log(`FileFlux Office server on :${PORT} · concurrency ${CONC}`));
