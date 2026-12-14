/* Main-thread facade for spreadsheet / data conversions.
   Uses a pool of Web Workers so large files never freeze the page and
   CSV -> Excel is compressed on all CPU cores in parallel. */
import { assembleXlsx, ZipWriter } from './fastsheet.js';

const CORES = Math.max(1, Math.min((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4, 8));
const workers = [];
let seq = 0;
const pending = new Map();

function worker(i) {
  if (!workers[i]) {
    const w = new Worker(new URL('../workers/data.worker.js', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      const { id, progress, result, error } = e.data; const p = pending.get(id); if (!p) return;
      if (progress !== undefined) { p.onProgress?.(progress); return; }
      pending.delete(id);
      if (error) p.reject(new Error(error)); else p.resolve(result);
    };
    w.onerror = (e) => { for (const [id, p] of pending) if (p.w === i) { pending.delete(id); p.reject(new Error(e.message || 'Worker crashed (the file may be too large for this device memory).')); } };
    workers[i] = w;
  }
  return workers[i];
}
function call(i, op, payload, transfer = [], onProgress) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress, w: i });
    worker(i).postMessage({ id, op, payload }, transfer);
  });
}

const base = (n) => n.replace(/\.[^.]+$/, '');
const safe = (n) => n.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'sheet';

/** CSV/TSV/TXT -> XLSX. Files over 6 MB use all CPU cores. */
export async function csvToXlsx(file, opts, progress) {
  const buf = await file.arrayBuffer();
  const header = opts.header !== false;
  const k = CORES;
  if (buf.byteLength < 6 * 1024 * 1024 || k < 2) {
    const r = await call(0, 'csvToXlsx', { buf, opts: { header, delimiter: opts.delimiter, sheetName: base(file.name).slice(0, 31) } }, [buf], progress);
    return { blob: r.blob, name: base(file.name) + '.xlsx', note: `${(r.rows - (header ? 1 : 0)).toLocaleString()} rows${r.sheets > 1 ? ` split across ${r.sheets} sheets (Excel allows 1,048,576 rows per sheet)` : ''}` };
  }
  progress(0.02, 'Analysing file');
  const plan = await call(0, 'plan', { buf, k, delimiter: opts.delimiter }, [buf]);
  if (plan.rows > 1048576) {
    const r = await call(0, 'csvToXlsx', { buf: plan.buf, off: plan.off, len: plan.len, opts: { header, delimiter: plan.delim, normalized: true, widths: plan.widths, sheetName: base(file.name).slice(0, 31) } }, [plan.buf], (p) => progress(0.05 + p * 0.95));
    return { blob: r.blob, name: base(file.name) + '.xlsx', note: `${(r.rows - (header ? 1 : 0)).toLocaleString()} rows split across ${r.sheets} sheets (Excel allows 1,048,576 rows per sheet)` };
  }
  const u8 = new Uint8Array(plan.buf, plan.off, plan.len);
  let done = 0;
  progress(0.08, `Converting on ${k} CPU cores`);
  const built = await Promise.all(plan.parts.map((p, i) => {
    const slice = u8.slice(p.start, p.end);
    return call(i % k, 'part', { buf: slice.buffer, delim: plan.delim, startRow: p.startRow, header }, [slice.buffer]).then((r) => { done++; progress(0.08 + 0.85 * (done / plan.parts.length)); return r; });
  }));
  progress(0.95, 'Packing workbook');
  const r = await assembleXlsx({ widths: plan.widths, delim: plan.delim }, built.map((b) => ({ chunks: [b.data], crc: b.crc, usize: b.usize, csize: b.csize, maxCols: b.maxCols, rows: b.rows })), { header, sheetName: base(file.name).slice(0, 31) });
  return { blob: r.blob, name: base(file.name) + '.xlsx', note: `${(r.rows - (header ? 1 : 0)).toLocaleString()} rows` };
}

async function multi(files, file, ext, mime) {
  if (files.length === 1) return { blob: files[0].blob, name: base(file.name) + ext, note: files[0].rows !== undefined ? `${files[0].rows.toLocaleString()} rows` : '' };
  const zip = new ZipWriter();
  for (const f of files) await zip.addBytes(`${safe(base(file.name))} - ${safe(f.sheet)}${ext}`, new Uint8Array(await f.blob.arrayBuffer()));
  void mime;
  return { blob: zip.finish(), name: `${base(file.name)}-all-sheets.zip`, note: `${files.length} sheets, one ${ext.slice(1).toUpperCase()} file each` };
}

export async function excelToCsv(file, opts, progress) {
  const buf = await file.arrayBuffer();
  const r = await call(0, 'xlsxToCsv', { buf, name: file.name, opts }, [buf], progress);
  return multi(r.files, file, '.csv', 'text/csv');
}
export async function excelToJson(file, opts, progress) {
  const buf = await file.arrayBuffer();
  const r = await call(0, 'xlsxToJson', { buf, name: file.name, opts }, [buf], progress);
  return multi(r.files, file, '.json', 'application/json');
}
export async function csvToJson(file, opts, progress) {
  const buf = await file.arrayBuffer();
  const r = await call(0, 'csvToJson', { buf, opts }, [buf], progress);
  return { blob: r.blob, name: base(file.name) + '.json', note: `${r.rows.toLocaleString()} records` };
}
export async function jsonToCsv(file, opts, progress) {
  const buf = await file.arrayBuffer();
  const r = await call(0, 'jsonToCsv', { buf, opts }, [buf], progress);
  return { blob: r.blob, name: base(file.name) + '.csv', note: `${r.rows.toLocaleString()} rows` };
}
export async function jsonToXlsx(file, opts, progress) {
  const buf = await file.arrayBuffer();
  const r = await call(0, 'jsonToXlsx', { buf, opts }, [buf], progress);
  return { blob: r.blob, name: base(file.name) + '.xlsx', note: `${r.rows.toLocaleString()} rows` };
}
