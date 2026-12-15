// Serves dist/ exactly like Netlify: applies public/_headers (COOP/COEP/CSP) + SPA fallback
import http from 'http'; import fs from 'fs'; import path from 'path';
import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const rules = []; let cur = null;
for (const line of fs.readFileSync(root + '/_headers', 'utf8').split('\n')) {
  if (!line.trim()) continue;
  if (!/^\s/.test(line)) { cur = { pat: line.trim(), h: [] }; rules.push(cur); }
  else { const i = line.indexOf(':'); cur.h.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]); }
}
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.txt': 'text/plain', '.icc': 'application/octet-stream' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let f = path.join(root, p);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory() && fs.existsSync(path.join(f, 'index.html'))) f = path.join(f, 'index.html');
  else if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(root, 'index.html');
  for (const r of rules) { const re = new RegExp('^' + r.pat.replace(/\*/g, '.*') + '$'); if (re.test(p)) for (const [k, v] of r.h) res.setHeader(k, v); }
  res.setHeader('Content-Type', types[path.extname(f)] || 'application/octet-stream');
  fs.createReadStream(f).pipe(res);
});
export function start(port = 4174) { return new Promise((r) => server.listen(port, '127.0.0.1', () => r(server))); }
if (process.argv[1] && process.argv[1].endsWith('serve.mjs')) start(+process.env.PORT || 4174).then(() => console.log('Serving dist with production headers on http://127.0.0.1:' + (process.env.PORT || 4174)));
