/* FileFlux Scan Files server – standalone Node 18+ (no dependencies). Use it when the website is hosted somewhere
   without serverless functions: run this anywhere (Docker, Cloud Run, Render, a VPS) and put its URL in
   public/config.js → scanApi. ENV: PORT (8080), RATE_PER_MIN (30 requests per visitor per minute) + everything
   listed in server/scan-core.mjs (ANTHROPIC_API_KEY …). Designed & developed by Praveen Kumar. */
import http from 'node:http';
import { handleScan } from './scan-core.mjs';

const PORT = +process.env.PORT || 8080;
const RATE = +process.env.RATE_PER_MIN || 30;
const hits = new Map(); // ip -> [timestamps]
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) { const f = v.filter((t) => now - t < 60000); if (f.length) hits.set(k, f); else hits.delete(k); } }, 60000).unref();

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('FileFlux scan server OK'); return; }
  if (url.pathname !== '/api/scan' && url.pathname !== '/') { res.writeHead(404); res.end(); return; }
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (req.method === 'POST') {
    const list = hits.get(ip) || []; list.push(Date.now()); hits.set(ip, list);
    if (list.filter((t) => Date.now() - t < 60000).length > RATE) { res.writeHead(429, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': req.headers.origin || '*' }); res.end('{"error":"Too many requests – please wait a minute."}'); return; }
  }
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 14 * 1048576) { res.writeHead(413); res.end('{"error":"Request too large."}'); return; } chunks.push(c); }
  const request = new Request(url, { method: req.method, headers: Object.entries(req.headers).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, v]), body: req.method === 'POST' ? Buffer.concat(chunks) : undefined });
  const r = await handleScan(request, process.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(PORT, () => console.log(`FileFlux scan server on :${PORT}`));
