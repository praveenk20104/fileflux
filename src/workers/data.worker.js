/* FileFlux data worker – runs heavy spreadsheet / JSON work off the main thread.
   Designed & developed by Praveen Kumar. */
import * as FS from '../engines/fastsheet.js';

let XLSXmod = null;
const sheetjs = async () => XLSXmod || (XLSXmod = await import('xlsx'));

const one = (chunks) => {
  const n = chunks.reduce((a, c) => a + c.length, 0); const out = new Uint8Array(n); let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; } return out;
};
const LEGACY = /\.(xls|xlsb|ods|fods|numbers|xlsm?x?)$/i;
const isZipXlsx = (u8) => u8[0] === 0x50 && u8[1] === 0x4b;

async function readWorkbookRows(buf, name, opts, progress, typed) {
  // returns [{name, rows}] using the fast reader for .xlsx and SheetJS for others
  const u8 = new Uint8Array(buf);
  if (isZipXlsx(u8) && !/\.(ods|numbers)$/i.test(name)) {
    const meta = await FS.xlsxSheets(u8); const ctx = {};
    let list = meta.sheets.filter((s) => s.state === 'visible'); if (!list.length) list = meta.sheets;
    if (opts.sheets === 'first') list = list.slice(0, 1);
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const rows = [];
      await FS.readXlsxSheet(u8, meta, list[i], (r) => rows.push(r), (p) => progress((i + p) / list.length), ctx, typed);
      out.push({ name: list[i].name, rows });
    }
    return out;
  }
  const X = await sheetjs();
  const wb = X.read(u8, { type: 'array', dense: true, cellDates: false });
  let names = wb.SheetNames.filter((n) => !(wb.Workbook?.Sheets?.find((s) => s.name === n)?.Hidden));
  if (!names.length) names = wb.SheetNames;
  if (opts.sheets === 'first') names = names.slice(0, 1);
  return names.map((n) => ({ name: n, rows: X.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: typed, defval: '', blankrows: true, rawNumbers: typed }) }));
}

const handlers = {
  async plan({ buf, k, delimiter }) {
    const plan = FS.planCsvParts(new Uint8Array(buf), k, { delimiter });
    const u8 = plan.u8;
    return [{ buf: u8.buffer, off: u8.byteOffset, len: u8.byteLength, delim: plan.delim, widths: plan.widths, parts: plan.parts, rows: plan.rows }, [u8.buffer]];
  },
  async part({ buf, delim, startRow, header }) {
    const r = await FS.buildCsvPart(new Uint8Array(buf), delim, startRow, header);
    const data = one(r.chunks);
    return [{ data, crc: r.crc, usize: r.usize, csize: data.length, maxCols: r.maxCols, rows: r.rows }, [data.buffer]];
  },
  async csvToXlsx({ buf, off, len, opts }, progress) {
    const u8 = off !== undefined ? new Uint8Array(buf, off, len) : new Uint8Array(buf);
    const r = await FS.csvToXlsx(u8, { ...opts, onProgress: progress });
    return [r];
  },
  async xlsxToCsv({ buf, name, opts }, progress) {
    const u8 = new Uint8Array(buf);
    const delim = opts.delimiter || ',';
    const bom = opts.bom !== false;
    const files = [];
    if (opts.values === 'formatted' || !isZipXlsx(u8) || LEGACY.test(name) && !/\.xlsx$|\.xlsm$/i.test(name)) {
      const X = await sheetjs();
      const wb = X.read(u8, { type: 'array', dense: true });
      let names = wb.SheetNames.filter((n) => !(wb.Workbook?.Sheets?.find((s) => s.name === n)?.Hidden));
      if (!names.length) names = wb.SheetNames;
      if (opts.sheets === 'first') names = names.slice(0, 1);
      for (const n of names) {
        const csv = X.utils.sheet_to_csv(wb.Sheets[n], { FS: delim, RS: '\r\n', blankrows: true });
        files.push({ sheet: n, blob: new Blob([bom ? '﻿' : '', csv], { type: 'text/csv;charset=utf-8' }) });
      }
      progress(1);
    } else {
      const meta = await FS.xlsxSheets(u8); const ctx = {};
      let list = meta.sheets.filter((s) => s.state === 'visible'); if (!list.length) list = meta.sheets;
      if (opts.sheets === 'first') list = list.slice(0, 1);
      for (let i = 0; i < list.length; i++) {
        const r = await FS.xlsxSheetToCsv(u8, meta, list[i], { delimiter: delim, bom, onProgress: (p) => progress((i + p) / list.length) }, ctx);
        files.push({ sheet: list[i].name, blob: r.blob, rows: r.rows });
      }
    }
    return [{ files }];
  },
  async xlsxToJson({ buf, name, opts }, progress) {
    const sheets = await readWorkbookRows(buf, name, opts, progress, true);
    return [{ files: sheets.map((s) => ({ sheet: s.name, blob: FS.rowsToJson(s.rows, { typed: false }), rows: Math.max(0, s.rows.length - 1) })) }];
  },
  async csvToJson({ buf, opts }, progress) {
    const { rows } = FS.parseCsvRows(new Uint8Array(buf), opts.delimiter || 'auto');
    progress(0.6);
    return [{ blob: FS.rowsToJson(rows, { typed: opts.typed !== false }), rows: Math.max(0, rows.length - 1) }];
  },
  async jsonToCsv({ buf, opts }, progress) {
    const rows = FS.jsonToRows(new TextDecoder().decode(buf));
    progress(0.5);
    const b = new FS.CsvBuilder(opts.delimiter || ',', opts.bom !== false);
    for (let i = 0; i < rows.length; i++) b.row(rows[i]);
    return [{ blob: b.blob(), rows: rows.length - 1 }];
  },
  async jsonToXlsx({ buf }, progress) {
    const rows = FS.jsonToRows(new TextDecoder().decode(buf));
    progress(0.3);
    const blob = await FS.rowsToXlsx([{ name: 'Data', rows, header: true }], { onProgress: (p) => progress(0.3 + p * 0.7) });
    return [{ blob, rows: rows.length - 1 }];
  },
};

self.onmessage = async (e) => {
  const { id, op, payload } = e.data;
  try {
    const progress = (p) => self.postMessage({ id, progress: p });
    const [result, transfer] = await handlers[op](payload, progress);
    self.postMessage({ id, result }, transfer || []);
  } catch (err) {
    self.postMessage({ id, error: (err && err.message) || String(err) });
  }
};
