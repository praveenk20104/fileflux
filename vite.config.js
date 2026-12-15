import { defineConfig, defaultClientConditions, loadEnv } from 'vite';

// Dev server: /api/scan runs the Scan Files service locally (put ANTHROPIC_API_KEY in a .env file, or SCAN_MOCK=1)
const scanApi = () => ({
  name: 'fileflux-scan-api',
  configureServer(server) {
    const env = { ...loadEnv('development', process.cwd(), ''), ...process.env };
    server.middlewares.use('/api/scan', async (req, res) => {
      const { handleScan } = await server.ssrLoadModule('/server/scan-core.mjs');
      const chunks = []; for await (const c of req) chunks.push(c);
      const r = await handleScan(new Request('http://localhost/api/scan', { method: req.method, headers: Object.entries(req.headers).filter(([, v]) => typeof v === 'string'), body: req.method === 'POST' ? Buffer.concat(chunks) : undefined }), env);
      res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
    });
  },
});

// Cross-origin isolation enables the multi-threaded video engine (SharedArrayBuffer).
const isolation = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

export default defineConfig({
  plugins: [scanApi()],
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/core', '@ffmpeg/core-mt', 'libarchive.js', '@jsquash/webp', 'onnxruntime-web'] },
  // ONNX Runtime Web: use the builds that load their .wasm/.mjs from /vendor/ort (no duplicate copies in /assets)
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions] },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 5000, assetsInlineLimit: 0, sourcemap: false },
  server: { headers: isolation },
  preview: { headers: isolation },
});
