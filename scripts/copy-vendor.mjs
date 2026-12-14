// Copies runtime assets that are loaded by URL (not bundled) into public/vendor.
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
// Files over 25 MB can't be hosted on Cloudflare Pages or uploaded through the GitHub website,
// so big engine files are stored as parts (< 20 MiB each) + a manifest; the browser joins them (src/engines/parts.js).
const PART = 20 * 1024 * 1024;
function splitCopy(src, dst) {
  const buf = readFileSync(src); const n = Math.max(1, Math.ceil(buf.length / PART));
  for (let i = 0; i < n; i++) writeFileSync(`${dst}.part${i + 1}`, buf.subarray(i * PART, (i + 1) * PART));
  writeFileSync(`${dst}.parts.json`, JSON.stringify({ parts: n, size: buf.length }));
}
const out = 'public/vendor';
rmSync(out, { recursive: true, force: true });
mkdirSync(out + '/pdfjs', { recursive: true });
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(`node_modules/pdfjs-dist/${d}`, `${out}/pdfjs/${d}`, { recursive: true });
mkdirSync(out + '/libarchive', { recursive: true });
cpSync('node_modules/libarchive.js/dist/worker-bundle.js', `${out}/libarchive/worker-bundle.js`);
cpSync('node_modules/libarchive.js/dist/libarchive.wasm', `${out}/libarchive/libarchive.wasm`);
// OCR (Tesseract) – worker, all core builds (the right one is picked per browser) and best-accuracy language data
import { readdirSync } from 'node:fs';
mkdirSync(out + '/tesseract/core', { recursive: true }); mkdirSync(out + '/tesseract/lang', { recursive: true });
cpSync('node_modules/tesseract.js/dist/worker.min.js', `${out}/tesseract/worker.min.js`);
for (const f of readdirSync('node_modules/tesseract.js-core')) if (/\.wasm\.js$/.test(f)) cpSync(`node_modules/tesseract.js-core/${f}`, `${out}/tesseract/core/${f}`);
for (const l of ['eng', 'hin']) cpSync(`node_modules/@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`, `${out}/tesseract/lang/${l}.traineddata.gz`);
// qpdf (PDF protect / unlock)
mkdirSync(out + '/qpdf', { recursive: true });
cpSync('node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.wasm', `${out}/qpdf/qpdf.wasm`);
// MediaPipe (person segmentation + face detection) for background removal & passport photos
for (const [pkg, dir] of [['selfie_segmentation', 'selfie'], ['face_detection', 'face']]) {
  mkdirSync(`${out}/mediapipe/${dir}`, { recursive: true });
  for (const f of readdirSync(`node_modules/@mediapipe/${pkg}`)) if (/\.(js|wasm|tflite|binarypb|data)$/.test(f)) cpSync(`node_modules/@mediapipe/${pkg}/${f}`, `${out}/mediapipe/${dir}/${f}`);
}
mkdirSync(`${out}/mediapipe/tasks`, { recursive: true });
for (const f of readdirSync('node_modules/@mediapipe/tasks-vision/wasm')) if (/^vision_wasm_internal\./.test(f)) cpSync(`node_modules/@mediapipe/tasks-vision/wasm/${f}`, `${out}/mediapipe/tasks/${f}`);
// face landmarks (face-api, MIT) – SSD MobileNet detector + 68-point landmarks for passport framing
mkdirSync(`${out}/faceapi`, { recursive: true });
for (const f of readdirSync('node_modules/@vladmandic/face-api/model')) if (/^(ssd_mobilenetv1|face_landmark_68_model)/.test(f)) cpSync(`node_modules/@vladmandic/face-api/model/${f}`, `${out}/faceapi/${f}`);
// AI background removal: ONNX Runtime Web (MIT) – WebGPU build + plain WebAssembly build – and the ISNet model (Apache-2.0)
mkdirSync(`${out}/ort`, { recursive: true });
for (const f of ['ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) cpSync(`node_modules/onnxruntime-web/dist/${f}`, `${out}/ort/${f}`);
splitCopy('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm', `${out}/ort/ort-wasm-simd-threaded.jsep.wasm`); // 28 MB
// FFmpeg video engine (single- and multi-threaded) – the .wasm files are ~31 MB each
mkdirSync(`${out}/ffmpeg/st`, { recursive: true }); mkdirSync(`${out}/ffmpeg/mt`, { recursive: true });
splitCopy('node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.wasm', `${out}/ffmpeg/st/ffmpeg-core.wasm`);
splitCopy('node_modules/@ffmpeg/core-mt/dist/esm/ffmpeg-core.wasm', `${out}/ffmpeg/mt/ffmpeg-core.wasm`);
mkdirSync(`${out}/bg`, { recursive: true });
// the model is stored in 3 parts (< 25 MB each, so it can be uploaded through the GitHub website); the browser joins them
for (const f of readdirSync('models')) if (/^isnet-general-use-w8\.onnx\.part\d+$/.test(f)) cpSync(`models/${f}`, `${out}/bg/${f}`);
writeFileSync(`${out}/bg/isnet-general-use-w8.onnx.parts.json`, JSON.stringify({ parts: readdirSync('models').filter((f) => /^isnet-general-use-w8\.onnx\.part\d+$/.test(f)).length }));
console.log('vendor assets copied');
