// Generates vercel.json from public/_headers (same security headers as Netlify) and the tool list.
// Run again after adding tools:  node scripts/vercel-config.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { TOOLS } from '../src/tools.js';

const rules = []; let cur = null;
for (const line of readFileSync('public/_headers', 'utf8').split('\n')) {
  if (!line.trim()) continue;
  if (!/^\s/.test(line)) { cur = { source: line.trim(), headers: [] }; rules.push(cur); }
  else { const i = line.indexOf(':'); cur.headers.push({ key: line.slice(0, i).trim(), value: line.slice(i + 1).trim() }); }
}
const toVercel = (p) => (p === '/*' ? '/(.*)' : p.replace(/\/\*$/, '/(.*)'));
const config = {
  $schema: 'https://openapi.vercel.sh/vercel.json',
  framework: 'vite',
  installCommand: 'npm ci',
  buildCommand: 'npm run build',
  outputDirectory: 'dist',
  functions: { 'api/scan.js': { maxDuration: 300 } },
  headers: rules.map((r) => ({ source: toVercel(r.source), headers: r.headers })),
  rewrites: [
    // pre-rendered SEO page for every tool
    ...TOOLS.map((t) => ({ source: `/${t.id}`, destination: `/${t.id}/index.html` })),
    { source: '/scan-files', destination: '/scan-files/index.html' },
    // everything else -> the app (files that exist, like /assets and /vendor, and the /api functions are served first)
    { source: '/((?!assets/|vendor/|api/).*)', destination: '/index.html' },
  ],
};
writeFileSync('vercel.json', JSON.stringify(config, null, 2) + '\n');
console.log(`vercel.json written: ${config.headers.length} header rules, ${config.rewrites.length} rewrites`);
