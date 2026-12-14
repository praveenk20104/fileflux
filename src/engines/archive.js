/* FileFlux archive engine – fast ZIP creation (native deflate, smart "store" for already
   compressed files) and RAR / 7Z / TAR / GZ -> ZIP via libarchive (WebAssembly).
   Designed & developed by Praveen Kumar. */
import { crc32, ZipWriter } from './fastsheet.js';
import { baseName, extOf, UserError } from './util.js';

const STORE_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'heic', 'heif', 'mp4', 'mov', 'mkv', 'avi', 'webm', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'zip', 'rar', '7z', 'gz', 'bz2', 'xz', 'zst', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'apk', 'jar', 'woff2', 'pdf']);

function dosDateTime(ms) {
  const d = new Date(ms || Date.now());
  const y = Math.max(1980, d.getFullYear());
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}

/** Streams files into a ZIP. entries: [{path, file}] */
export async function buildZip(entries, opts = {}, progress) {
  const zip = new ZipWriter(opts.sink || null);
  const total = entries.reduce((a, e) => a + e.file.size, 0) || 1; let done = 0;
  const level = opts.level || 'smart';
  const BIG = 0xffffffff - (64 << 20); // entries near 4 GB use ZIP64
  for (const { path, file } of entries) {
    const store = level === 'store' || (level === 'smart' && STORE_EXT.has(extOf(path)));
    const dt = dosDateTime(file.lastModified);
    const big = file.size > BIG;
    const reader = file.stream().getReader();
    if (store) {
      const w = zip.openStored(path, dt, big);
      for (;;) { const { value, done: d } = await reader.read(); if (d) break; w.push(value); done += value.length; progress?.(done / total, path); await zip.flush(32 << 20); }
      w.close();
    } else {
      const w = await zip.openStream(path, dt, big);
      for (;;) { const { value, done: d } = await reader.read(); if (d) break; await w.push(value); done += value.length; progress?.(done / total, path); await zip.flush(32 << 20); }
      await w.close();
    }
    await zip.flush(32 << 20);
  }
  const blob = zip.finish();
  await zip.flush();
  return blob || { savedToDisk: true, size: zip.offset };
}

export async function filesToZip(files, opts, progress) {
  if (!files.length) throw new UserError('Add at least one file.');
  const seen = new Map();
  const entries = files.map((f) => {
    let p = (f.webkitRelativePath || f._path || f.name).replace(/^\/+/, '').replace(/\\/g, '/');
    // avoid duplicate names
    if (seen.has(p)) { const n = seen.get(p) + 1; seen.set(p, n); p = p.replace(/(\.[^./]+)?$/, ` (${n})$1`); } else seen.set(p, 1);
    return { path: p, file: f };
  });
  const blob = await buildZip(entries, { ...opts, sink: opts.__sink }, progress);
  const root = files[0].webkitRelativePath ? files[0].webkitRelativePath.split('/')[0] : null;
  const name = (opts.name && opts.name.trim()) || root || (files.length === 1 ? baseName(files[0].name) : 'files');
  const zipName = name.replace(/\.zip$/i, '') + '.zip';
  if (blob && blob.savedToDisk) { await opts.__closeSink?.(); return { saved: true, size: blob.size, name: opts.__savedName || zipName, note: `${files.length} files · saved directly to your disk` }; }
  return { blob, name: zipName, note: `${files.length} file${files.length === 1 ? '' : 's'}` };
}

let ArchiveP = null;
async function libarchive() {
  if (!ArchiveP) ArchiveP = import('libarchive.js').then((m) => {
    const A = m.Archive;
    A.init({ workerUrl: (import.meta.env.BASE_URL || '/') + 'vendor/libarchive/worker-bundle.js' });
    return A;
  });
  return ArchiveP;
}

export async function archiveToZip(file, opts, progress) {
  const Archive = await libarchive();
  progress?.(0.05, 'Opening archive');
  let arc;
  try { arc = await Archive.open(file); } catch (e) { throw new UserError('This archive could not be opened. It may be damaged or in an unsupported format. (' + (e?.message || e) + ')'); }
  try {
    if (await arc.hasEncryptedData()) {
      if (!opts.password) throw new UserError('This archive is password-protected. Enter the password in the options and try again.');
      await arc.usePassword(opts.password);
    }
  } catch (e) { if (e instanceof UserError) throw e; }
  const list = [];
  try {
    await arc.extractFiles((entry) => { list.push(entry); progress?.(0.05 + Math.min(0.6, list.length / 2000), `Extracting ${entry.path || ''}${entry.file?.name || ''}`); });
  } catch (e) {
    throw new UserError(/pass|encrypt|decrypt/i.test(String(e?.message || e)) ? 'Wrong password, or the archive uses encryption the browser engine cannot open.' : 'Extraction failed: ' + (e?.message || e));
  }
  if (!list.length) {
    // some versions only return the tree object
    const tree = await arc.getFilesObject?.();
    const walk = (o, p) => { for (const [k, v] of Object.entries(o || {})) { if (v instanceof File) list.push({ file: v, path: p }); else walk(v, p + k + '/'); } };
    walk(tree, '');
  }
  if (!list.length) throw new UserError('The archive is empty.');
  const entries = list.map((e) => ({ path: (e.path || '') + e.file.name, file: e.file }));
  const blob0 = await buildZip(entries, { level: 'smart', sink: opts.__sink }, (p, n) => progress?.(0.65 + 0.35 * p, n ? `Packing ${n}` : 'Packing'));
  const zipName = baseName(file.name.replace(/\.tar\.(gz|bz2|xz)$/i, '')) + '.zip';
  if (blob0 && blob0.savedToDisk) { await opts.__closeSink?.(); return { saved: true, size: blob0.size, name: opts.__savedName || zipName, note: `${entries.length} files repacked · saved directly to your disk` }; }
  const blob = blob0;
  return { blob, name: zipName, note: `${entries.length} file${entries.length === 1 ? '' : 's'} repacked` };
}

export { crc32 };
