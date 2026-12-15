import { defineConfig, defaultClientConditions } from 'vite';

// Cross-origin isolation enables the multi-threaded video engine (SharedArrayBuffer).
const isolation = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

export default defineConfig({
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/core', '@ffmpeg/core-mt', 'libarchive.js', '@jsquash/webp', 'onnxruntime-web'] },
  // ONNX Runtime Web: use the builds that load their .wasm/.mjs from /vendor/ort (no duplicate copies in /assets)
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions] },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 5000, assetsInlineLimit: 0, sourcemap: false },
  server: { headers: isolation },
  preview: { headers: isolation },
});
