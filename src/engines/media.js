/* FileFlux media engine – FFmpeg compiled to WebAssembly, running 100% in the browser.
   - Input files are mounted (WORKERFS), never copied into memory.
   - Stream copy (no re-encode = zero quality loss) is used whenever the codecs allow it.
   - Multi-threaded core is used automatically when the page is cross-origin isolated.
   Designed & developed by Praveen Kumar. */
import { baseName, UserError } from './util.js';
import { fetchParts } from './parts.js';
import coreURL from '@ffmpeg/core?url';
import coreMtURL from '@ffmpeg/core-mt?url';
import workerMtURL from '@ffmpeg/core-mt/worker?url';
// the ~31 MB engine .wasm files are hosted as parts under /vendor/ffmpeg (every hosted file stays < 25 MB)
const VF = (import.meta.env.BASE_URL || '/') + 'vendor/ffmpeg/';
const wasmBlob = async (dir, progress) => URL.createObjectURL(new Blob([await fetchParts(abs(VF + dir + '/ffmpeg-core.wasm'), (p) => progress?.(0.01 + 0.08 * p, `Loading video engine (one-time, ~30 MB) ${Math.round(p * 100)}%`))], { type: 'application/wasm' }));

let ff = null, loading = null, logs = [], busy = Promise.resolve(), forceST = false;
const MT_AVAILABLE = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated && (navigator.hardwareConcurrency || 1) > 1 && (window.FILEFLUX_CONFIG || {}).videoThreads !== false && !/[?&]st=1/.test(location.search);

const useMT = () => MT_AVAILABLE && !forceST;
// x264's automatic thread count can exceed the wasm thread pool, so cap it explicitly
const X264T = () => (useMT() ? ['-threads', String(Math.min(4, navigator.hardwareConcurrency || 2))] : []);

export async function loadFFmpeg(progress) {
  if (ff) return ff;
  if (!loading) loading = (async () => {
    progress?.(0.01, 'Loading video engine (one-time, ~30 MB)');
    const { FFmpeg } = await import('@ffmpeg/ffmpeg');
    const f = new FFmpeg();
    f.on('log', ({ message }) => { logs.push(message); if (logs.length > 4000) logs.splice(0, 2000); });
    try {
      if (useMT()) await f.load({ coreURL: abs(coreMtURL), wasmURL: await wasmBlob('mt', progress), workerURL: abs(workerMtURL) });
      else await f.load({ coreURL: abs(coreURL), wasmURL: await wasmBlob('st', progress) });
    } catch (e) {
      // Fallback: same pinned engine from the jsDelivr CDN (in case the host could not serve the 32 MB file)
      console.warn('Local video engine failed, using CDN copy', e);
      const cdn = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/';
      const blobURL = async (u, type) => URL.createObjectURL(new Blob([await (await fetch(u)).arrayBuffer()], { type }));
      forceST = true;
      await f.load({ coreURL: await blobURL(cdn + 'ffmpeg-core.js', 'text/javascript'), wasmURL: await blobURL(cdn + 'ffmpeg-core.wasm', 'application/wasm') });
    }
    ff = f; return f;
  })().catch((e) => { loading = null; throw new UserError('The video engine could not start in this browser. Please use the latest Chrome, Edge, Firefox or Safari. (' + (e?.message || e) + ')'); });
  return loading;
}
const abs = (u) => new URL(u, location.href).href;

function parseInfo(text) {
  const info = { duration: 0, vcodec: null, acodec: null, width: 0, height: 0, fps: 0, abitrate: 0, hasVideo: false, hasAudio: false, attachedPic: false };
  const d = text.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (d) info.duration = +d[1] * 3600 + +d[2] * 60 + +d[3];
  for (const line of text.split('\n')) {
    const v = line.match(/Stream #\d+:\d+.*?: Video: (\w+)/);
    if (v && !/attached pic/.test(line) && !info.hasVideo) {
      info.hasVideo = true; info.vcodec = v[1];
      const wh = line.match(/, (\d{2,5})x(\d{2,5})/); if (wh) { info.width = +wh[1]; info.height = +wh[2]; }
      const fps = line.match(/([\d.]+) fps/); if (fps) info.fps = +fps[1];
    } else if (v) info.attachedPic = true;
    const a = line.match(/Stream #\d+:\d+.*?: Audio: (\w+)/);
    if (a && !info.hasAudio) { info.hasAudio = true; info.acodec = a[1]; const br = line.match(/(\d+) kb\/s/); if (br) info.abitrate = +br[1]; }
  }
  return info;
}

/** Runs one ffmpeg job on a mounted input file. build(inPath, info) => {args, out, mime} */
async function job(file, build, progress, label = 'Processing') {
  const run = async () => {
    const f = await loadFFmpeg(progress);
    const dir = '/in' + Math.random().toString(36).slice(2, 8);
    await f.createDir(dir);
    // WORKERFS needs a safe name
    const ext = (file.name.match(/\.[A-Za-z0-9]{1,6}$/) || [''])[0].toLowerCase();
    const safeName = 'input' + ext;
    const mountFile = new File([file], safeName, { type: file.type });
    await f.mount('WORKERFS', { files: [mountFile] }, dir);
    const inPath = `${dir}/${safeName}`;
    let outPath = null;
    try {
      logs = [];
      await f.exec(['-hide_banner', '-i', inPath]); // probe (returns error code, that's expected)
      const info = parseInfo(logs.join('\n'));
      if (!info.hasVideo && !info.hasAudio) throw new UserError('No audio or video stream found – the file may be damaged or not a media file.');
      const plan = build(inPath, info);
      if (plan.error) throw new UserError(plan.error);
      const tries = plan.tries || [plan];
      let ok = false, last = '';
      for (const t of tries) {
        outPath = '/' + t.out;
        logs = [];
        const onProg = ({ progress: p, time }) => {
          let frac = p; if (info.duration && time) frac = time / 1e6 / info.duration;
          if (frac >= 0 && frac <= 1) progress?.(0.05 + 0.93 * frac, t.label || label);
        };
        f.on('progress', onProg);
        progress?.(0.05, t.label || label);
        const code = await f.exec(['-hide_banner', '-y', ...t.args.map((a) => (a === '$IN' ? inPath : a)), outPath]);
        f.off('progress', onProg);
        if (code === 0) {
          const data = await f.readFile(outPath);
          if (data && data.length > 0) { plan.used = t; ok = true; break; }
        }
        last = logs.slice(-6).join(' ');
        try { await f.deleteFile(outPath); } catch { /* ignore */ }
      }
      if (!ok) throw new UserError('Conversion failed. ' + (/Invalid data|could not find codec|Unsupported/i.test(last) ? 'This file uses a codec the browser engine cannot decode.' : 'The file may be damaged.') + ' Details: ' + last.slice(0, 220));
      const data = await f.readFile(outPath);
      await f.deleteFile(outPath).catch(() => {});
      return { data, info, used: plan.used };
    } finally {
      try { await f.unmount(dir); } catch { /* ignore */ }
      try { await f.deleteDir(dir); } catch { /* ignore */ }
    }
  };
  // if the multi-threaded engine crashes, reload the single-threaded engine and retry once
  const safeRun = async () => {
    try { return await run(); }
    catch (e) {
      if (e instanceof UserError || !useMT()) throw e;
      console.warn('Multi-threaded engine failed, retrying single-threaded', e);
      forceST = true; try { ff?.terminate(); } catch { /* ignore */ } ff = null; loading = null;
      progress?.(0.02, 'Retrying with safe mode');
      return run();
    }
  };
  // ffmpeg instance is single-job: queue jobs
  const p = busy.then(safeRun, safeRun);
  busy = p.catch(() => {});
  return p;
}
/* ---------------- WebCodecs fast path (uses the GPU / hardware encoder when available) ---------------- */
let aacReady = null;
async function webcodecsMp4(file, { quality, bitrate, maxHeight }, progress) {
  try {
    if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') return null;
    if (!/\.(mp4|m4v|mov|webm|mkv)$/i.test(file.name)) return null;
    const M = await import('mediabunny');
    if (!aacReady) aacReady = (async () => { if (!(await M.canEncodeAudio('aac'))) { const { registerAacEncoder } = await import('@mediabunny/aac-encoder'); registerAacEncoder(); } })();
    await aacReady;
    if (!(await M.canEncodeVideo('avc'))) return null;
    const input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
    const vt = await input.getPrimaryVideoTrack();
    if (!vt || !(await vt.canDecode())) return null;
    const output = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new M.BufferTarget() });
    const video = { codec: 'avc', forceTranscode: true, quality: bitrate ? new M.Quality({ bitrate }) : new M.Quality(quality || 'high') };
    if (maxHeight && vt.displayHeight > maxHeight) video.height = maxHeight - (maxHeight % 2);
    const conv = await M.Conversion.init({ input, output, tracks: 'primary', video, audio: { codec: 'aac' }, showWarnings: false });
    if (!conv.isValid) return null;
    conv.onProgress = (p) => progress?.(0.02 + 0.96 * p, 'Encoding with hardware acceleration');
    await conv.execute();
    const buf = output.target.buffer;
    if (!buf || buf.byteLength < 1000) return null;
    return { blob: new Blob([buf], { type: 'video/mp4' }), width: video.height ? Math.round(vt.displayWidth * video.height / vt.displayHeight / 2) * 2 : vt.displayWidth, height: video.height || vt.displayHeight };
  } catch (e) {
    console.warn('WebCodecs path failed – using FFmpeg', e);
    return null;
  }
}
const fastAllowed = (opts) => opts.engine !== 'ffmpeg' && (window.FILEFLUX_CONFIG || {}).webcodecs !== false;

const blobOf = (data, mime) => new Blob([data.buffer ? data : new Uint8Array(data)], { type: mime });

/* ---------------- video -> MP4 ---------------- */
export async function videoToMp4(file, opts, progress) {
  const crf = String(opts.crf || 20);
  if (fastAllowed(opts) && /\.(webm|mkv)$/i.test(file.name) && opts.mode !== 'copy') {
    const q = { 18: 'very-high', 20: 'very-high', 23: 'high' }[crf] || 'very-high';
    const fast = await webcodecsMp4(file, { quality: q }, progress);
    if (fast) return { blob: fast.blob, name: baseName(file.name) + '.mp4', note: `H.264 / AAC · ${fast.width}×${fast.height} · hardware accelerated` };
  }
  const r = await job(file, (IN, info) => {
    if (!info.hasVideo) return { error: 'This file has no video track.' };
    const aCopy = info.acodec && /^(aac|mp3)$/.test(info.acodec);
    const audio = info.hasAudio ? (aCopy ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k']) : ['-an'];
    const encode = { args: ['-i', '$IN', '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', ...X264T(), '-preset', 'veryfast', '-crf', crf, '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', ...(info.hasAudio ? ['-c:a', 'aac', '-b:a', '192k'] : ['-an']), '-movflags', '+faststart'], out: 'out.mp4', label: 'Re-encoding video to H.264' };
    if (info.vcodec === 'h264' && opts.mode !== 'reencode') {
      return { tries: [{ args: ['-i', '$IN', '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'copy', ...audio, '-movflags', '+faststart'], out: 'out.mp4', label: 'Repackaging (no quality loss)', lossless: true }, encode] };
    }
    return { tries: [encode] };
  }, progress, 'Converting');
  return { blob: blobOf(r.data, 'video/mp4'), name: baseName(file.name) + '.mp4', note: r.used.lossless ? 'Repackaged without re-encoding – 100% original quality' : `H.264 / AAC · ${r.info.width}×${r.info.height}` };
}

/* ---------------- video -> GIF ---------------- */
export async function videoToGif(file, opts, progress) {
  const fps = String(opts.fps || 12); const width = String(opts.width || 480);
  const start = Math.max(0, +opts.start || 0); const dur = Math.max(0.5, Math.min(60, +opts.duration || 8));
  const r = await job(file, (IN, info) => {
    if (!info.hasVideo) return { error: 'This file has no video track.' };
    const scale = width === 'original' ? 'scale=trunc(iw/2)*2:-2:flags=lanczos' : `scale='min(${width},iw)':-2:flags=lanczos`;
    const vf = `fps=${fps},${scale},split[s0][s1];[s0]palettegen=max_colors=256:stats_mode=diff[p];[s1][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle`;
    return { args: ['-ss', String(start), '-t', String(dur), '-i', '$IN', '-filter_complex', vf, '-loop', '0'], out: 'out.gif', label: 'Creating GIF (2-pass palette)' };
  }, progress);
  return { blob: blobOf(r.data, 'image/gif'), name: baseName(file.name) + '.gif', note: `${dur}s · ${fps} fps · ${width === 'original' ? 'original width' : width + 'px wide'}` };
}

/* ---------------- compress video ---------------- */
export async function compressVideo(file, opts, progress) {
  if (fastAllowed(opts)) {
    let fast = null;
    if (opts.mode === 'target') {
      const M = await import('mediabunny').catch(() => null);
      let dur = 0;
      try { if (M) { const inp = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS }); dur = await inp.computeDuration(); } } catch { dur = 0; }
      if (dur > 0) {
        const mb = Math.max(1, +opts.targetMB || 16);
        const totalBps = (mb * 8 * 1024 * 1024 * 0.94) / dur;
        const vb = Math.max(80000, Math.floor(totalBps - 128000));
        fast = await webcodecsMp4(file, { bitrate: vb, maxHeight: +opts.resolution || 0 }, progress);
        if (fast && fast.blob.size > mb * 1024 * 1024) fast = null; // missed the target – let FFmpeg do a strict 2nd attempt
      }
    } else {
      const q = { high: 'high', balanced: 'medium', small: 'low' }[opts.quality || 'balanced'] || 'medium';
      fast = await webcodecsMp4(file, { quality: q, maxHeight: +opts.resolution || 0 }, progress);
    }
    if (fast && (fast.blob.size < file.size || opts.mode === 'target')) {
      return { blob: fast.blob, name: baseName(file.name) + '-compressed.mp4', note: `${fast.width}×${fast.height} · hardware accelerated` };
    }
  }
  const r = await job(file, (IN, info) => {
    if (!info.hasVideo) return { error: 'This file has no video track.' };
    const h = +opts.resolution || 0;
    const vf = h && info.height > h ? `scale=-2:${h}:flags=lanczos` : 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
    let v;
    if (opts.mode === 'target') {
      const mb = Math.max(1, +opts.targetMB || 16);
      if (!info.duration) return { error: 'Could not read the video length – use quality mode instead.' };
      const totalKbps = (mb * 8 * 1024 * 0.96) / info.duration; // 4% container overhead
      const aK = info.hasAudio ? Math.min(128, Math.max(48, Math.round(totalKbps * 0.12))) : 0;
      const vK = Math.max(60, Math.floor(totalKbps - aK));
      v = ['-c:v', 'libx264', ...X264T(), '-preset', 'veryfast', '-b:v', vK + 'k', '-maxrate', Math.round(vK * 1.25) + 'k', '-bufsize', vK * 2 + 'k'];
      return { args: ['-i', '$IN', '-map', '0:v:0', '-map', '0:a:0?', ...v, '-vf', vf, '-pix_fmt', 'yuv420p', ...(info.hasAudio ? ['-c:a', 'aac', '-b:a', aK + 'k'] : ['-an']), '-movflags', '+faststart'], out: 'out.mp4', label: `Compressing to ~${mb} MB` };
    }
    const crf = { high: 23, balanced: 27, small: 31 }[opts.quality || 'balanced'] || 27;
    return { args: ['-i', '$IN', '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', ...X264T(), '-preset', 'veryfast', '-crf', String(crf), '-vf', vf, '-pix_fmt', 'yuv420p', ...(info.hasAudio ? ['-c:a', 'aac', '-b:a', '128k'] : ['-an']), '-movflags', '+faststart'], out: 'out.mp4', label: 'Compressing video' };
  }, progress);
  const blob = blobOf(r.data, 'video/mp4');
  if (blob.size >= file.size && opts.mode !== 'target') return { blob: file, name: file.name, note: 'This video is already well compressed – the original is smaller, so it was kept. Try "Small file" or a lower resolution.' };
  return { blob, name: baseName(file.name) + '-compressed.mp4', note: `${r.info.width}×${r.info.height} source` };
}

/* ---------------- extract / convert audio ---------------- */
function audioArgs(to, info, opts) {
  const br = String(opts.bitrate || (to === 'mp3' ? 320 : 256));
  if (to === 'mp3') {
    if (info.acodec === 'mp3' && !opts.bitrate) return { args: ['-i', '$IN', '-vn', '-map', '0:a:0', '-c:a', 'copy'], lossless: true };
    return { args: ['-i', '$IN', '-vn', '-map', '0:a:0', '-c:a', 'libmp3lame', '-b:a', br + 'k', '-id3v2_version', '3', '-map_metadata', '0'] };
  }
  if (to === 'm4a') {
    if (info.acodec === 'aac' && !opts.bitrate) return { args: ['-i', '$IN', '-vn', '-map', '0:a:0', '-c:a', 'copy', '-movflags', '+faststart'], lossless: true };
    return { args: ['-i', '$IN', '-vn', '-map', '0:a:0', '-c:a', 'aac', '-b:a', br + 'k', '-map_metadata', '0', '-movflags', '+faststart'] };
  }
  if (to === 'wav') {
    const deep = /^(flac|pcm_s24le|pcm_s24be|pcm_s32le|alac)$/.test(info.acodec || '');
    return { args: ['-i', '$IN', '-vn', '-map', '0:a:0', '-c:a', deep ? 'pcm_s24le' : 'pcm_s16le'] };
  }
  throw new Error('bad format');
}
const AMIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav' };
export async function toAudio(file, to, opts, progress) {
  const r = await job(file, (IN, info) => {
    if (!info.hasAudio) return { error: 'This file has no audio track.' };
    const a = audioArgs(to, info, opts);
    const tries = [{ ...a, out: 'out.' + to, label: a.lossless ? 'Extracting audio (no quality loss)' : 'Converting audio' }];
    if (a.lossless) tries.push({ ...audioArgs(to, { ...info, acodec: 'x' }, opts), out: 'out.' + to, label: 'Converting audio' });
    return { tries };
  }, progress);
  return { blob: blobOf(r.data, AMIME[to]), name: baseName(file.name) + '.' + to, note: r.used.lossless ? 'Original audio stream copied – 100% quality' : (to === 'wav' ? 'Uncompressed PCM WAV' : `${opts.bitrate || (to === 'mp3' ? 320 : 256)} kbps`) };
}

/* ---------------- compress audio ---------------- */
export async function compressAudio(file, opts, progress) {
  const br = String(opts.bitrate || 128);
  const to = opts.format || 'mp3';
  const r = await job(file, (IN, info) => {
    if (!info.hasAudio) return { error: 'This file has no audio track.' };
    const ch = opts.mono ? ['-ac', '1'] : [];
    const codec = to === 'm4a' ? ['-c:a', 'aac', '-b:a', br + 'k', '-movflags', '+faststart'] : ['-c:a', 'libmp3lame', '-b:a', br + 'k', '-id3v2_version', '3'];
    return { args: ['-i', '$IN', '-vn', '-map', '0:a:0', ...ch, ...codec, '-map_metadata', '0'], out: 'out.' + to, label: `Compressing to ${br} kbps` };
  }, progress);
  const blob = blobOf(r.data, AMIME[to]);
  if (blob.size >= file.size) return { blob: file, name: file.name, note: 'Already smaller than the selected bitrate – the original was kept.' };
  return { blob, name: baseName(file.name) + '-compressed.' + to, note: `${br} kbps${opts.mono ? ' · mono' : ''}` };
}

export const isMultiThreaded = () => useMT();
