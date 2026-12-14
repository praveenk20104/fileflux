/*
 * FileFlux FastSheet engine
 * High-speed, streaming CSV / XLSX / JSON engine.
 * - CSV -> XLSX works directly on bytes (no intermediate objects) and uses the
 *   browser's native deflate (CompressionStream) for near-C speed.
 * - XLSX reader streams the sheet XML so even 1M+ row sheets never hit the
 *   JS string-size limit.
 * Works in Web Workers and in Node 18+ (used for tests/benchmarks).
 * Designed & developed by Praveen Kumar.
 */

/* ------------------------------------------------------------------ */
/* CRC32 (slicing-by-8)                                                */
/* ------------------------------------------------------------------ */
const CRC_T = (() => {
  const t = new Int32Array(256 * 8);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  for (let n = 0; n < 256; n++) {
    let c = t[n];
    for (let k = 1; k < 8; k++) { c = t[c & 0xff] ^ (c >>> 8); t[k * 256 + n] = c; }
  }
  return t;
})();

export function crc32(buf, crc = 0) {
  let c = ~crc, i = 0;
  const n = buf.length, end8 = n - (n % 8);
  const T = CRC_T;
  for (; i < end8; i += 8) {
    c ^= buf[i] | (buf[i + 1] << 8) | (buf[i + 2] << 16) | (buf[i + 3] << 24);
    c = T[1792 + (c & 0xff)] ^ T[1536 + ((c >>> 8) & 0xff)] ^ T[1280 + ((c >>> 16) & 0xff)] ^ T[1024 + (c >>> 24)] ^
      T[768 + buf[i + 4]] ^ T[512 + buf[i + 5]] ^ T[256 + buf[i + 6]] ^ T[buf[i + 7]];
  }
  for (; i < n; i++) c = T[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

/* ------------------------------------------------------------------ */
/* Native deflate / inflate with fallback                              */
/* ------------------------------------------------------------------ */
let nativeDeflate = null;
function hasNative() {
  if (nativeDeflate !== null) return nativeDeflate;
  try { new CompressionStream('deflate-raw'); new DecompressionStream('deflate-raw'); nativeDeflate = true; }
  catch { nativeDeflate = false; }
  return nativeDeflate;
}
let fflateMod = null;
async function fflate() { return fflateMod || (fflateMod = await import('fflate')); }

/** Creates a streaming raw-deflate compressor. push(chunk) then finish() -> Uint8Array[] */
async function createDeflater(onData = null) {
  if (hasNative()) {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    const out = [];
    let csize = 0;
    const reader = cs.readable.getReader();
    const pump = (async () => {
      for (;;) { const { value, done } = await reader.read(); if (done) break; csize += value.length; if (onData) onData(value); else out.push(value); }
    })();
    return {
      async push(chunk) { await writer.ready; writer.write(chunk); },
      async finish() { await writer.ready; await writer.close(); await pump; return { chunks: out, csize }; },
    };
  }
  const f = await fflate();
  const out = []; let csize = 0;
  const d = new f.Deflate({ level: 3 }, (dat) => { csize += dat.length; if (onData) onData(dat); else out.push(dat); });
  return {
    async push(chunk) { d.push(chunk, false); },
    async finish() { d.push(new Uint8Array(0), true); return { chunks: out, csize }; },
  };
}

/** Streams inflate of a raw-deflate Uint8Array; calls onChunk(Uint8Array) */
async function inflateStream(data, onChunk) {
  if (hasNative()) {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();
    const pump = (async () => {
      for (;;) { const { value, done } = await reader.read(); if (done) break; await onChunk(value); }
    })();
    const STEP = 1 << 22;
    for (let i = 0; i < data.length; i += STEP) { await writer.ready; writer.write(data.subarray(i, Math.min(i + STEP, data.length))); }
    await writer.ready; await writer.close();
    await pump;
    return;
  }
  const f = await fflate();
  const pending = [];
  const inf = new f.Inflate((chunk) => pending.push(chunk));
  const STEP = 1 << 22;
  for (let i = 0; i < data.length; i += STEP) {
    inf.push(data.subarray(i, Math.min(i + STEP, data.length)), i + STEP >= data.length);
    while (pending.length) await onChunk(pending.shift());
  }
}

/* ------------------------------------------------------------------ */
/* Minimal streaming ZIP writer                                        */
/* ------------------------------------------------------------------ */
const te = new TextEncoder();
const DEF_DT = { time: 0, date: 0x21 };
const U32 = 0xffffffff;
export class ZipWriter {
  /** sink (optional): async (Uint8Array) => void – streams the ZIP to disk instead of memory */
  constructor(sink = null) { this.parts = []; this.pending = 0; this.offset = 0; this.entries = []; this.sink = sink; }
  _emit(u8) { this.parts.push(u8); this.offset += u8.length; this.pending += u8.length; }
  /** writes buffered bytes to the sink (no-op when building in memory) */
  async flush(min = 0) { if (!this.sink || this.pending < min) return; const p = this.parts; this.parts = []; this.pending = 0; for (const c of p) await this.sink(c); }
  _local(nameBytes, flags, method, crc, csize, usize, dt = DEF_DT, zip64 = false) {
    const extra = zip64 ? 20 : 0;
    const h = new Uint8Array(30 + nameBytes.length + extra); const v = new DataView(h.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, zip64 ? 45 : 20, true); v.setUint16(6, flags, true); v.setUint16(8, method, true);
    v.setUint16(10, dt.time, true); v.setUint16(12, dt.date, true);
    v.setUint32(14, crc, true); v.setUint32(18, zip64 ? U32 : csize, true); v.setUint32(22, zip64 ? U32 : usize, true);
    v.setUint16(26, nameBytes.length, true); v.setUint16(28, extra, true); h.set(nameBytes, 30);
    if (zip64) { const o = 30 + nameBytes.length; v.setUint16(o, 0x0001, true); v.setUint16(o + 2, 16, true); /* sizes follow in the data descriptor */ }
    return h;
  }
  _descriptor(crc, csize, usize, zip64) {
    const dd = new Uint8Array(zip64 ? 24 : 16); const v = new DataView(dd.buffer);
    v.setUint32(0, 0x08074b50, true); v.setUint32(4, crc, true);
    if (zip64) { v.setBigUint64(8, BigInt(csize), true); v.setBigUint64(16, BigInt(usize), true); }
    else { v.setUint32(8, csize, true); v.setUint32(12, usize, true); }
    return dd;
  }
  /** Adds a small entry fully in memory (deflated) */
  async addBytes(name, data, compress = true) {
    if (typeof data === 'string') data = te.encode(data);
    if (!compress || data.length < 64) {
      const nb = te.encode(name); const crc = crc32(data); const off = this.offset;
      this._emit(this._local(nb, 0x800, 0, crc, data.length, data.length)); this._emit(data);
      this.entries.push({ nb, crc, csize: data.length, usize: data.length, off, method: 0, flags: 0x800 });
      return;
    }
    const w = await this.openStream(name); await w.push(data); await w.close();
  }
  /** Stored (no compression) streamed entry. big=true when the entry may exceed 4 GB (ZIP64) */
  openStored(name, dt = DEF_DT, big = false) {
    const nb = te.encode(name); const off = this.offset; const flags = 0x808;
    this._emit(this._local(nb, flags, 0, 0, 0, 0, dt, big));
    let crc = 0, size = 0;
    return {
      push: (u8) => { crc = crc32(u8, crc); size += u8.length; this._emit(u8); },
      close: () => {
        if (!big && size >= U32) throw new Error('Entry larger than 4 GB needs ZIP64.');
        this._emit(this._descriptor(crc, size, size, big));
        this.entries.push({ nb, crc, csize: size, usize: size, off, method: 0, flags, dt, big });
      },
    };
  }
  /** Deflated streamed entry; returns {push(u8), close()} */
  async openStream(name, dt = DEF_DT, big = false) {
    const nb = te.encode(name); const off = this.offset; const flags = 0x808;
    this._emit(this._local(nb, flags, 8, 0, 0, 0, dt, big));
    const def = await createDeflater((c) => this._emit(c)); // compressed data streams straight out
    let crc = 0, usize = 0;
    return {
      push: async (u8) => { crc = crc32(u8, crc); usize += u8.length; await def.push(u8); },
      close: async () => {
        const { csize } = await def.finish();
        if (!big && (usize >= U32 || csize >= U32)) throw new Error('Data larger than 4 GB – too large for this file type.');
        this._emit(this._descriptor(crc, csize, usize, big));
        this.entries.push({ nb, crc, csize, usize, off, method: 8, flags, dt, big });
      },
    };
  }
  addPrecompressed(name, chunks, crc, csize, usize) {
    const nb = te.encode(name); const off = this.offset;
    this._emit(this._local(nb, 0x800, 8, crc, csize, usize));
    for (const c of chunks) this._emit(c);
    this.entries.push({ nb, crc, csize, usize, off, method: 8, flags: 0x800 });
  }
  finish(mime = 'application/zip') {
    const cdStart = this.offset; let any64 = false;
    for (const e of this.entries) {
      const needU = e.big || e.usize >= U32, needC = e.big || e.csize >= U32, needO = e.off >= U32;
      const xlen = needU || needC || needO ? 4 + (needU ? 8 : 0) + (needC ? 8 : 0) + (needO ? 8 : 0) : 0;
      if (xlen) any64 = true;
      const h = new Uint8Array(46 + e.nb.length + xlen); const v = new DataView(h.buffer);
      const ver = xlen ? 45 : 20;
      v.setUint32(0, 0x02014b50, true); v.setUint16(4, ver, true); v.setUint16(6, ver, true); v.setUint16(8, e.flags, true);
      const dt = e.dt || DEF_DT;
      v.setUint16(10, e.method, true); v.setUint16(12, dt.time, true); v.setUint16(14, dt.date, true);
      v.setUint32(16, e.crc, true); v.setUint32(20, needC ? U32 : e.csize, true); v.setUint32(24, needU ? U32 : e.usize, true);
      v.setUint16(28, e.nb.length, true); v.setUint16(30, xlen, true); v.setUint32(42, needO ? U32 : e.off, true); h.set(e.nb, 46);
      if (xlen) {
        let o = 46 + e.nb.length; v.setUint16(o, 0x0001, true); v.setUint16(o + 2, xlen - 4, true); o += 4;
        if (needU) { v.setBigUint64(o, BigInt(e.usize), true); o += 8; }
        if (needC) { v.setBigUint64(o, BigInt(e.csize), true); o += 8; }
        if (needO) { v.setBigUint64(o, BigInt(e.off), true); o += 8; }
      }
      this._emit(h);
    }
    const cdSize = this.offset - cdStart; const n = this.entries.length;
    if (any64 || n >= 0xffff || cdStart >= U32 || cdSize >= U32) {
      const rec = new Uint8Array(56 + 20); const v = new DataView(rec.buffer); const at = this.offset;
      v.setUint32(0, 0x06064b50, true); v.setBigUint64(4, 44n, true); v.setUint16(12, 45, true); v.setUint16(14, 45, true);
      v.setBigUint64(24, BigInt(n), true); v.setBigUint64(32, BigInt(n), true); v.setBigUint64(40, BigInt(cdSize), true); v.setBigUint64(48, BigInt(cdStart), true);
      v.setUint32(56, 0x07064b50, true); v.setBigUint64(64, BigInt(at), true); v.setUint32(72, 1, true);
      this._emit(rec);
    }
    const end = new Uint8Array(22); const v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true); v.setUint16(8, Math.min(n, 0xffff), true); v.setUint16(10, Math.min(n, 0xffff), true);
    v.setUint32(12, Math.min(cdSize, U32), true); v.setUint32(16, Math.min(cdStart, U32), true);
    this._emit(end);
    if (this.sink) return null;
    return new Blob(this.parts, { type: mime });
  }
}

/* ------------------------------------------------------------------ */
/* ZIP reader (central directory)                                      */
/* ------------------------------------------------------------------ */
const td = new TextDecoder();
export function readZipEntries(u8) {
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This file is not a valid XLSX (ZIP) file. It may be corrupted or password protected.');
  let count = v.getUint16(eocd + 10, true); let cd = v.getUint32(eocd + 16, true);
  const entries = new Map();
  let p = cd;
  for (let k = 0; k < count; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true); const csize = v.getUint32(p + 20, true); const usize = v.getUint32(p + 24, true);
    const nlen = v.getUint16(p + 28, true); const xlen = v.getUint16(p + 30, true); const clen = v.getUint16(p + 32, true);
    const off = v.getUint32(p + 42, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + nlen));
    entries.set(name, { method, csize, usize, off });
    p += 46 + nlen + xlen + clen;
  }
  return entries;
}
function entryData(u8, e) {
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const nlen = v.getUint16(e.off + 26, true), xlen = v.getUint16(e.off + 28, true);
  const start = e.off + 30 + nlen + xlen;
  return u8.subarray(start, start + e.csize);
}
async function entryChunks(u8, e, onChunk) {
  const data = entryData(u8, e);
  if (e.method === 0) { await onChunk(data); return; }
  if (e.method !== 8) throw new Error('Unsupported compression inside XLSX.');
  await inflateStream(data, onChunk);
}
async function entryText(u8, entries, name) {
  const e = entries.get(name) || [...entries.entries()].find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
  if (!e) return null;
  const dec = new TextDecoder(); let s = '';
  await entryChunks(u8, e, (c) => { s += dec.decode(c, { stream: true }); });
  return s + dec.decode();
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
export function colName(i) { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = (i - m - 1) / 26; } return s; }
function colIndex(ref) { let n = 0, i = 0; for (; i < ref.length; i++) { const c = ref.charCodeAt(i); if (c < 65 || c > 90) break; n = n * 26 + (c - 64); } return n - 1; }
const xmlEsc = (s) => s.replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'));
// eslint-disable-next-line no-control-regex
const BAD_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
const MAX_ROWS = 1048576, MAX_COLS = 16384;
const safeSheetName = (s, used) => {
  let n = (s || 'Sheet').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || 'Sheet';
  let b = n, k = 2; while (used.has(n.toLowerCase())) { const suf = ` (${k++})`; n = b.slice(0, 31 - suf.length) + suf; }
  used.add(n.toLowerCase()); return n;
};

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="${NS_MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF00463C"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

async function finishWorkbook(zip, sheets) {
  const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  await zip.addBytes('[Content_Types].xml', ct);
  await zip.addBytes('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`);
  await zip.addBytes('docProps/app.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>FileFlux by Praveen Kumar</Application></Properties>`);
  const dn = sheets.map((s, i) => s.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xmlEsc(s.name).replace(/'/g, "''")}'!${s.filter}</definedName>` : '').join('');
  await zip.addBytes('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_R}"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${dn ? `<definedNames>${dn}</definedNames>` : ''}</workbook>`);
  await zip.addBytes('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  await zip.addBytes('xl/styles.xml', STYLES);
  return zip.finish('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

function sheetHead(widths, freeze) {
  let s = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_R}">`;
  s += freeze ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView></sheetViews>' : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  s += '<sheetFormatPr defaultRowHeight="15"/>';
  if (widths && widths.length) s += '<cols>' + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>';
  return s + '<sheetData>';
}
function sheetTail(nCols, nRows, header) {
  let s = '</sheetData>';
  if (header && nCols > 0 && nRows > 1) s += `<autoFilter ref="A1:${colName(nCols - 1)}${nRows}"/>`;
  return s + '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>';
}

/* ------------------------------------------------------------------ */
/* Byte output buffer                                                  */
/* ------------------------------------------------------------------ */
class ByteOut {
  constructor(sink, size = 1 << 22) { this.size = size; this.buf = new Uint8Array(size); this.pos = 0; this.sink = sink; this.pending = []; }
  ensure(n) { if (this.pos + n > this.size) this.flushSync(Math.max(n, this.size)); }
  flushSync(nextSize = this.size) { if (this.pos) { this.pending.push(this.buf.subarray(0, this.pos)); } this.buf = new Uint8Array(Math.max(nextSize, this.size)); this.pos = 0; }
  async drain(force = false) { if (force || this.pos > (this.size >> 1)) this.flushSync(); if (!this.pending.length) return; const p = this.pending; this.pending = []; for (const c of p) await this.sink(c); }
  str(s) { // ASCII-only fast path
    const n = s.length; this.ensure(n); const b = this.buf; let p = this.pos;
    for (let i = 0; i < n; i++) b[p++] = s.charCodeAt(i);
    this.pos = p;
  }
  utf8(s) { this.ensure(s.length * 3); const r = te.encodeInto(s, this.buf.subarray(this.pos)); this.pos += r.written; }
}
const A = (s) => Array.from(s, (c) => c.charCodeAt(0));
const T_NUM_OPEN = A('><v>'), T_NUM_CLOSE = A('</v></c>');
const T_STR_OPEN = A(' t="inlineStr"><is><t>'), T_STR_OPEN_SP = A(' t="inlineStr"><is><t xml:space="preserve">'), T_STR_CLOSE = A('</t></is></c>');
const T_HDR = A(' s="1"');

/* ------------------------------------------------------------------ */
/* Encoding + delimiter detection                                      */
/* ------------------------------------------------------------------ */
export function normalizeTextBytes(u8) {
  // UTF-8 BOM
  if (u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) return u8.subarray(3);
  // UTF-16 BOMs
  if ((u8[0] === 0xff && u8[1] === 0xfe) || (u8[0] === 0xfe && u8[1] === 0xff)) {
    const s = new TextDecoder(u8[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(u8.subarray(2));
    return te.encode(s);
  }
  // Validate UTF-8 on a sample; fall back to Windows-1252 (common for old Excel exports)
  try {
    let end = Math.min(u8.length, 1 << 20);
    while (end < u8.length && end > 0 && (u8[end] & 0xc0) === 0x80) end--;
    new TextDecoder('utf-8', { fatal: true }).decode(u8.subarray(0, end));
    return u8;
  } catch {
    return te.encode(new TextDecoder('windows-1252').decode(u8));
  }
}

export function detectDelimiter(u8) {
  const sample = td.decode(u8.subarray(0, Math.min(u8.length, 65536)));
  const lines = []; let cur = '', q = false;
  for (let i = 0; i < sample.length && lines.length < 30; i++) {
    const c = sample[i];
    if (c === '"') q = !q;
    if (!q && (c === '\n' || c === '\r')) { if (cur) lines.push(cur); cur = ''; continue; }
    cur += q ? '' : c;
  }
  if (cur && lines.length < 30) lines.push(cur);
  let best = ',', bestScore = -1;
  for (const d of [',', ';', '\t', '|']) {
    const counts = lines.map((l) => l.split(d).length - 1);
    if (!counts.length || counts[0] === 0) continue;
    const same = counts.filter((c) => c === counts[0]).length;
    const score = same * 1000 + counts[0];
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Fast byte-level CSV scanner                                         */
/* ------------------------------------------------------------------ */
/**
 * Iterates CSV fields directly on bytes.
 * onField(start,end,quoted,hasEscapedQuote) ; onRowEnd()
 */
function scanCSV(u8, delim, onField, onRowEnd, shouldStop, start = 0) {
  const D = delim.charCodeAt(0), n = u8.length;
  let i = start, atRowStart = true;
  while (i < n) {
    let c = u8[i];
    if (atRowStart && (c === 10 || c === 13)) { i++; continue; } // skip blank lines
    atRowStart = false;
    if (c === 34) { // quoted field
      const s = i + 1; let j = s, esc = false;
      for (;;) {
        while (j < n && u8[j] !== 34) j++;
        if (j >= n) break;
        if (u8[j + 1] === 34) { esc = true; j += 2; continue; }
        break;
      }
      onField(s, j, true, esc);
      i = j + 1;
      // skip any junk until delimiter/newline (lenient, like Excel)
      while (i < n && u8[i] !== D && u8[i] !== 10 && u8[i] !== 13) i++;
    } else {
      let j = i;
      while (j < n) { const k = u8[j]; if (k === D || k === 10 || k === 13) break; j++; }
      onField(i, j, false, false);
      i = j;
    }
    c = u8[i];
    if (c === D) { i++; if (i >= n || u8[i] === 10 || u8[i] === 13) { onField(i, i, false, false); } else continue; }
    if (i < n && u8[i] === 13) i++;
    if (i < n && u8[i] === 10) i++;
    onRowEnd(); atRowStart = true;
    if (shouldStop && shouldStop(i)) return i;
  }
  return n;
}

function isNumericBytes(u8, s, e) {
  const len = e - s;
  if (len === 0 || len > 17) return false;
  let i = s, digits = 0;
  if (u8[i] === 45) { i++; if (i === e) return false; } // '-'
  const first = i;
  while (i < e && u8[i] >= 48 && u8[i] <= 57) { i++; digits++; }
  // leading zero like 007 / 0612 => keep as text (IDs, PIN codes)
  if (digits > 1 && u8[first] === 48) return false;
  // long integers (phone, Aadhaar, account numbers) stay text so Excel never shows 9.2E+14
  if (digits > 11) return false;
  if (i < e && u8[i] === 46) { i++; let fd = 0; while (i < e && u8[i] >= 48 && u8[i] <= 57) { i++; fd++; } digits += fd; if (fd === 0) return false; }
  if (digits === 0 || digits > 15) return false; // >15 digits loses precision in Excel => keep as text
  if (i < e && (u8[i] === 101 || u8[i] === 69)) { i++; if (u8[i] === 43 || u8[i] === 45) i++; let ed = 0; while (i < e && u8[i] >= 48 && u8[i] <= 57) { i++; ed++; } if (!ed) return false; }
  return i === e;
}

/** Estimate column widths from the first rows */
function sampleWidths(u8, delim, maxRows = 2000) {
  const w = []; let col = 0, rows = 0;
  scanCSV(u8, delim, (s, e) => { const l = e - s; if (col < MAX_COLS) w[col] = Math.max(w[col] || 0, l); col++; },
    () => { col = 0; rows++; }, () => rows >= maxRows);
  return w.map((x) => Math.min(60, Math.max(8, Math.round((x || 0) * 1.1) + 2)));
}

/* CSV -> XML cell writer (byte level, shared by sequential + parallel paths) */
class XmlCellWriter {
  constructor(u8, out, header) {
    this.u8 = u8; this.out = out; this.header = header;
    this.rowNum = 0; this.col = 0; this.maxCols = 0; this.rowOpen = false; this.refs = [];
    this.rowsWritten = 0; this.hdrFields = null;
  }
  ref(i) { const r = this.refs; while (r.length <= i) r.push(A(colName(r.length))); return r[i]; }
  openRow() { this.rowNum++; this.rowsWritten++; this.out.str(`<row r="${this.rowNum}">`); this.rowOpen = true; this.col = 0; this.rowStr = String(this.rowNum); }
  field(s, e, quoted, esc) {
    if (!this.rowOpen) this.openRow();
    const ci = this.col++;
    if (ci >= MAX_COLS) return;
    const isHdr = this.header && this.rowNum === 1;
    if (isHdr && this.hdrFields) this.hdrFields.push([s, e, quoted, esc]);
    if (e === s) return; // empty cell -> omitted
    if (ci + 1 > this.maxCols) this.maxCols = ci + 1;
    const u8 = this.u8, out = this.out, ref = this.ref(ci), rs = this.rowStr;
    out.ensure(ref.length + rs.length + 64 + (e - s) * 6);
    const b = out.buf; let p = out.pos;
    b[p++] = 60; b[p++] = 99; b[p++] = 32; b[p++] = 114; b[p++] = 61; b[p++] = 34; // <c r="
    for (let k = 0; k < ref.length; k++) b[p++] = ref[k];
    for (let k = 0; k < rs.length; k++) b[p++] = rs.charCodeAt(k);
    b[p++] = 34;
    if (isHdr) for (let k = 0; k < T_HDR.length; k++) b[p++] = T_HDR[k];
    if (!quoted && !isHdr && isNumericBytes(u8, s, e)) {
      for (let k = 0; k < 4; k++) b[p++] = T_NUM_OPEN[k];
      for (let k = s; k < e; k++) b[p++] = u8[k];
      for (let k = 0; k < 8; k++) b[p++] = T_NUM_CLOSE[k];
    } else {
      const f = u8[s], l = u8[e - 1];
      const sp = f === 32 || l === 32 || f === 9 || l === 9 || f === 10 || l === 10 || f === 13 || l === 13;
      const open = sp ? T_STR_OPEN_SP : T_STR_OPEN;
      for (let k = 0; k < open.length; k++) b[p++] = open[k];
      for (let k = s; k < e; k++) {
        const c = u8[k];
        if (c === 38) { b[p++] = 38; b[p++] = 97; b[p++] = 109; b[p++] = 112; b[p++] = 59; }
        else if (c === 60) { b[p++] = 38; b[p++] = 108; b[p++] = 116; b[p++] = 59; }
        else if (c === 62) { b[p++] = 38; b[p++] = 103; b[p++] = 116; b[p++] = 59; }
        else if (c === 34 && esc) { b[p++] = 34; if (u8[k + 1] === 34) k++; } // "" -> "
        else if (c === 13) { if (u8[k + 1] !== 10) b[p++] = 10; } // normalise CRLF inside cells
        else if (c < 32 && c !== 9 && c !== 10) { /* strip control chars that are invalid in XML */ }
        else b[p++] = c;
      }
      for (let k = 0; k < T_STR_CLOSE.length; k++) b[p++] = T_STR_CLOSE[k];
    }
    out.pos = p;
  }
  rowEnd() { if (!this.rowOpen) return; this.out.str('</row>'); this.rowOpen = false; }
}

/** Sequential CSV -> XLSX (also handles files above Excel's 1,048,576 row limit by adding sheets) */
export async function csvToXlsx(input, opts = {}) {
  const u8 = opts.normalized ? input : normalizeTextBytes(input);
  const delim = !opts.delimiter || opts.delimiter === 'auto' ? detectDelimiter(u8) : opts.delimiter;
  const header = opts.header !== false;
  const widths = opts.widths || sampleWidths(u8, delim);
  const zip = new ZipWriter(); const sheets = []; const used = new Set();
  const baseName = opts.sheetName || 'Data';
  let stream, out, w, hdr = null, totalRows = 0;

  const openSheet = async () => {
    sheets.push({ name: safeSheetName(sheets.length === 0 ? baseName : `${baseName} ${sheets.length + 1}`, used) });
    stream = await zip.openStream(`xl/worksheets/sheet${sheets.length}.xml`);
    out = new ByteOut((c) => stream.push(c));
    out.utf8(sheetHead(widths, header));
    w = new XmlCellWriter(u8, out, header);
    if (sheets.length === 1 && header) w.hdrFields = [];
    else if (hdr) { for (const f of hdr) w.field(f[0], f[1], f[2], f[3]); w.rowEnd(); w.rowsWritten--; }
  };
  const closeSheet = async () => {
    w.rowEnd(); totalRows += w.rowsWritten;
    out.str(sheetTail(w.maxCols, w.rowNum, header));
    if (header && w.maxCols && w.rowNum > 1) sheets[sheets.length - 1].filter = `$A$1:$${colName(w.maxCols - 1)}$${w.rowNum}`;
    await out.drain(true); await stream.close();
  };

  await openSheet();
  if (header) hdr = w.hdrFields;
  const total = u8.length; const SLICE = 1 << 22; let pos = 0, lastP = 0;
  const onField = (s, e, q, esc) => w.field(s, e, q, esc);
  const onRowEnd = () => w.rowEnd();
  while (pos < total) {
    const limit = pos + SLICE;
    pos = scanCSV(u8, delim, onField, onRowEnd, (i) => w.rowNum >= MAX_ROWS || i >= limit, pos);
    if (w.rowNum >= MAX_ROWS && pos < total) { await closeSheet(); await openSheet(); }
    await out.drain();
    if (opts.onProgress && pos - lastP > total / 50) { lastP = pos; opts.onProgress(pos / total); }
  }
  await closeSheet();
  opts.onProgress?.(1);
  const blob = await finishWorkbook(zip, sheets);
  return { blob, rows: totalRows, sheets: sheets.length, delimiter: delim };
}

/* ---------------- Parallel CSV -> XLSX (multi-core) ---------------- */

/**
 * Splits CSV into K row-aligned parts (quote aware) and counts rows.
 * Returns plan or null when the parallel path is not suitable.
 */
export function planCsvParts(input, k, opts = {}) {
  const u8 = normalizeTextBytes(input);
  const delim = !opts.delimiter || opts.delimiter === 'auto' ? detectDelimiter(u8) : opts.delimiter;
  const widths = sampleWidths(u8, delim);
  const total = u8.length; const target = Math.ceil(total / k);
  const parts = []; let pos = 0, rows = 0, startRow = 1;
  const noop = () => {};
  while (pos < total) {
    const limit = pos + target; let r = 0; const start = pos;
    pos = scanCSV(u8, delim, noop, () => { r++; }, (i) => i >= limit, pos);
    if (r === 0) continue;
    parts.push({ start, end: pos, startRow, rows: r }); startRow += r; rows += r;
  }
  return { u8, delim, widths, parts, rows };
}

/** Builds one part: XML for its rows, deflated with a sync flush so parts can be concatenated */
export async function buildCsvPart(u8, delim, startRow, header) {
  const f = await fflate();
  const chunks = []; let csize = 0, crc = 0, usize = 0;
  const d = new f.Deflate({ level: 1 }, (dat) => { chunks.push(dat); csize += dat.length; });
  const out = new ByteOut((c) => { crc = crc32(c, crc); usize += c.length; d.push(c, false); });
  const w = new XmlCellWriter(u8, out, header && startRow === 1);
  w.rowNum = startRow - 1;
  scanCSV(u8, delim, (s, e, q, esc) => w.field(s, e, q, esc), () => w.rowEnd());
  w.rowEnd();
  await out.drain(true);
  d.flush(true);
  return { chunks, csize, crc, usize, maxCols: w.maxCols, rows: w.rowsWritten };
}

/* zlib crc32_combine */
function gf2Times(mat, vec) { let sum = 0, i = 0; while (vec) { if (vec & 1) sum ^= mat[i]; vec >>>= 1; i++; } return sum >>> 0; }
function gf2Square(sq, mat) { for (let n = 0; n < 32; n++) sq[n] = gf2Times(mat, mat[n]); }
export function crc32Combine(crc1, crc2, len2) {
  if (len2 <= 0) return crc1;
  const even = new Array(32), odd = new Array(32);
  odd[0] = 0xedb88320; let row = 1;
  for (let n = 1; n < 32; n++) { odd[n] = row; row <<= 1; }
  gf2Square(even, odd); gf2Square(odd, even);
  do {
    gf2Square(even, odd); if (len2 % 2) crc1 = gf2Times(even, crc1); len2 = Math.floor(len2 / 2); if (!len2) break;
    gf2Square(odd, even); if (len2 % 2) crc1 = gf2Times(odd, crc1); len2 = Math.floor(len2 / 2);
  } while (len2);
  return (crc1 ^ crc2) >>> 0;
}

/** Assembles the XLSX from parallel parts */
export async function assembleXlsx(plan, built, opts = {}) {
  const f = await fflate();
  const header = opts.header !== false;
  const maxCols = Math.max(0, ...built.map((b) => b.maxCols));
  const rows = built.reduce((a, b) => a + b.rows, 0);
  const headBytes = te.encode(sheetHead(plan.widths, header));
  const tailBytes = te.encode(sheetTail(maxCols, rows, header));
  const deflateBytes = (bytes, final) => {
    const out = []; const d = new f.Deflate({ level: 1 }, (x) => out.push(x));
    if (final) d.push(bytes, true); else { d.push(bytes, false); d.flush(true); }
    return out;
  };
  const headC = deflateBytes(headBytes, false); const tailC = deflateBytes(tailBytes, true);
  let crc = crc32(headBytes), usize = headBytes.length;
  for (const b of built) { crc = crc32Combine(crc, b.crc, b.usize); usize += b.usize; }
  crc = crc32Combine(crc, crc32(tailBytes), tailBytes.length); usize += tailBytes.length;
  const all = [...headC, ...built.flatMap((b) => b.chunks), ...tailC];
  const csize = all.reduce((a, c) => a + c.length, 0);
  if (usize > 0xfffffffe || csize > 0xfffffffe) throw new Error('Sheet too large for a standard XLSX file (over 4 GB of XML).');
  const zip = new ZipWriter();
  zip.addPrecompressed('xl/worksheets/sheet1.xml', all, crc, csize, usize);
  const sheets = [{ name: safeSheetName(opts.sheetName || 'Data', new Set()), filter: header && maxCols && rows > 1 ? `$A$1:$${colName(maxCols - 1)}$${rows}` : null }];
  return { blob: await finishWorkbook(zip, sheets), rows, sheets: 1, delimiter: plan.delim };
}

/* ------------------------------------------------------------------ */
/* Generic rows -> XLSX (used by JSON -> Excel, etc.)                   */
/* ------------------------------------------------------------------ */
/**
 * sheetsData: [{ name, rows: Array<Array<any>>, header:true }]
 */
export async function rowsToXlsx(sheetsData, opts = {}) {
  const zip = new ZipWriter(); const sheets = []; const used = new Set();
  let done = 0; const totalRows = sheetsData.reduce((a, s) => a + s.rows.length, 0) || 1;
  for (const sd of sheetsData) {
    const header = sd.header !== false;
    const all = sd.rows;
    const chunksN = Math.max(1, Math.ceil(Math.max(all.length - (header ? 1 : 0), 1) / (MAX_ROWS - (header ? 1 : 0))));
    for (let part = 0; part < chunksN; part++) {
      const name = safeSheetName(part === 0 ? sd.name : `${sd.name} ${part + 1}`, used);
      const body = header ? all.slice(1) : all; const per = MAX_ROWS - (header ? 1 : 0);
      const rows = (header ? [all[0]] : []).concat(body.slice(part * per, (part + 1) * per));
      const widths = [];
      for (let r = 0; r < Math.min(rows.length, 2000); r++) {
        const row = rows[r]; if (!row) continue;
        for (let c = 0; c < Math.min(row.length, MAX_COLS); c++) { const v = row[c]; const l = v == null ? 0 : String(v).length; if (!widths[c] || l > widths[c]) widths[c] = l; }
      }
      const w = Array.from(widths, (x) => Math.min(60, Math.max(8, Math.round((x || 0) * 1.1) + 2)));
      const stream = await zip.openStream(`xl/worksheets/sheet${sheets.length + 1}.xml`);
      const out = new ByteOut((c) => stream.push(c));
      out.utf8(sheetHead(w, header && rows.length > 0));
      let maxCols = 0; const refs = [];
      for (let r = 0; r < rows.length; r++) {
        const row = rows[r] || []; const rn = r + 1; let s = `<row r="${rn}">`;
        const isHdr = header && r === 0;
        for (let c = 0; c < Math.min(row.length, MAX_COLS); c++) {
          let v = row[c]; if (v === null || v === undefined || v === '') continue;
          if (c + 1 > maxCols) maxCols = c + 1;
          const ref = (refs[c] || (refs[c] = colName(c))) + rn;
          const st = isHdr ? ' s="1"' : '';
          if (typeof v === 'number' && Number.isFinite(v) && !isHdr) s += `<c r="${ref}"${st}><v>${v}</v></c>`;
          else if (typeof v === 'boolean' && !isHdr) s += `<c r="${ref}"${st} t="b"><v>${v ? 1 : 0}</v></c>`;
          else {
            if (typeof v === 'object') v = JSON.stringify(v);
            v = String(v).replace(BAD_XML, '');
            if (v.length > 32767) v = v.slice(0, 32767);
            const sp = /^\s|\s$/.test(v) ? ' xml:space="preserve"' : '';
            s += `<c r="${ref}"${st} t="inlineStr"><is><t${sp}>${xmlEsc(v)}</t></is></c>`;
          }
        }
        out.utf8(s + '</row>');
        if ((r & 8191) === 8191) { await out.drain(); done += 8192; opts.onProgress?.(Math.min(0.99, done / totalRows)); }
      }
      out.str(sheetTail(maxCols, rows.length, header));
      await out.drain(true); await stream.close();
      sheets.push({ name, filter: header && maxCols && rows.length > 1 ? `$A$1:$${colName(maxCols - 1)}$${rows.length}` : null });
    }
  }
  opts.onProgress?.(1);
  return finishWorkbook(zip, sheets);
}

/* ------------------------------------------------------------------ */
/* XLSX reader (streaming)                                             */
/* ------------------------------------------------------------------ */
function decodeXmlText(s) {
  if (s.indexOf('&') >= 0) {
    s = s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, g) => {
      if (g[0] === '#') { const cp = g[1] === 'x' ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10); return String.fromCodePoint(cp); }
      return g === 'amp' ? '&' : g === 'lt' ? '<' : g === 'gt' ? '>' : g === 'quot' ? '"' : "'";
    });
  }
  if (s.indexOf('_x') >= 0) s = s.replace(/_x([0-9A-Fa-f]{4})_/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
  return s;
}
/** Concatenate all <t> text inside a fragment, ignoring phonetic <rPh> runs */
function allT(frag) {
  if (frag.indexOf('<rPh') >= 0) frag = frag.replace(/<rPh[\s\S]*?<\/rPh>/g, '');
  let out = '', i = 0;
  for (;;) {
    const a = frag.indexOf('<t', i); if (a < 0) break;
    const ch = frag.charCodeAt(a + 2);
    if (ch !== 62 && ch !== 32 && ch !== 47) { i = a + 2; continue; } // e.g. <tabColor
    const gt = frag.indexOf('>', a); if (frag.charCodeAt(gt - 1) === 47) { i = gt + 1; continue; } // <t/>
    const end = frag.indexOf('</t>', gt); if (end < 0) break;
    out += frag.slice(gt + 1, end); i = end + 4;
  }
  return decodeXmlText(out);
}
const attr = (tag, name) => {
  const key = ' ' + name + '="'; let a = tag.indexOf(key);
  if (a < 0) { const k2 = '\n' + name + '="'; a = tag.indexOf(k2); if (a < 0) return null; }
  a += key.length; const b = tag.indexOf('"', a); return tag.slice(a, b);
};

function parseDateStyles(xml) {
  if (!xml) return [];
  const fmts = new Map();
  const nf = xml.match(/<numFmts[\s\S]*?<\/numFmts>/);
  if (nf) for (const m of nf[0].matchAll(/<numFmt\b[^>]*>/g)) fmts.set(+attr(m[0], 'numFmtId'), decodeXmlText(attr(m[0], 'formatCode') || ''));
  const cx = xml.match(/<cellXfs[\s\S]*?<\/cellXfs>/);
  const out = [];
  if (cx) for (const m of cx[0].matchAll(/<xf\b[^>]*>/g)) {
    const id = +(attr(m[0], 'numFmtId') || 0);
    let isDate = (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58);
    let timeOnly = (id >= 18 && id <= 21) || (id >= 45 && id <= 47);
    if (fmts.has(id)) {
      const code = fmts.get(id).replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/\[(?!h\]|hh\]|m\]|mm\]|s\]|ss\])[^\]]*\]/gi, '');
      const c = code.split(';')[0];
      isDate = /[dmyhs]/i.test(c) && !/^general$/i.test(c.trim()) && !/^[#0.,%\s]*$/.test(c);
      timeOnly = isDate && !/[dy]/i.test(c);
    }
    out.push(isDate ? (timeOnly ? 2 : 1) : 0);
  }
  return out;
}
const pad = (n) => (n < 10 ? '0' : '') + n;
function serialToDate(v, kind, d1904) {
  let n = +v; if (!Number.isFinite(n)) return v;
  if (d1904) n += 1462;
  let ms;
  if (n < 60) ms = Math.round((n - 25568) * 86400) * 1000; // Excel's fake 1900-02-29
  else ms = Math.round((n - 25569) * 86400) * 1000;
  const d = new Date(ms);
  const hasTime = Math.abs(n - Math.floor(n)) > 1e-9;
  const t = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  if (kind === 2 || n < 1) return t;
  const ds = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return hasTime ? `${ds} ${t}` : ds;
}
function cleanNumber(v) {
  if (v.indexOf('.') < 0 && v.indexOf('E') < 0 && v.indexOf('e') < 0) return v;
  const n = Number(v); if (!Number.isFinite(n)) return v;
  return String(Number(n.toPrecision(15)));
}

/** Lists sheets in an XLSX */
export async function xlsxSheets(u8) {
  const entries = readZipEntries(u8);
  const wb = await entryText(u8, entries, 'xl/workbook.xml');
  if (!wb) throw new Error('This does not look like an Excel .xlsx file.');
  const rels = (await entryText(u8, entries, 'xl/_rels/workbook.xml.rels')) || '';
  const relMap = new Map();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) relMap.set(attr(m[0], 'Id'), attr(m[0], 'Target'));
  const sheets = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const rid = (m[0].match(/\sr:id="([^"]*)"/) || m[0].match(/\s[a-zA-Z0-9]+:id="([^"]*)"/) || [])[1];
    let target = relMap.get(rid) || ''; if (target.startsWith('/')) target = target.slice(1); else target = 'xl/' + target.replace(/^\.\//, '');
    sheets.push({ name: decodeXmlText(attr(m[0], 'name') || 'Sheet'), path: target, state: attr(m[0], 'state') || 'visible' });
  }
  const d1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(wb);
  return { entries, sheets, d1904 };
}

/**
 * Streams rows of one sheet: onRow(arrayOfValues, rowIndex) – values are strings/numbers(as strings)
 */
export async function readXlsxSheet(u8, meta, sheet, onRow, onProgress, ctx = {}, typed = false) {
  const { entries, d1904 } = meta;
  await loadShared(u8, meta, ctx);
  const ss = ctx.ss, dateXf = ctx.dateXf;
  const e = entries.get(sheet.path); if (!e) throw new Error(`Sheet "${sheet.name}" is missing from the file.`);
  const dec = new TextDecoder(); let carry = ''; let nextRow = 1; let prefix = null; let processed = 0; const total = e.usize || 1;

  const handle = (str, final) => {
    let i = 0; const L = str.length;
    for (;;) {
      const a = str.indexOf('<row', i); if (a < 0 || a >= L) { i = L; break; }
      const c5 = str.charCodeAt(a + 4); if (c5 !== 32 && c5 !== 62 && c5 !== 47) { i = a + 4; continue; }
      const gt = str.indexOf('>', a); if (gt < 0) { i = a; break; }
      const selfClose = str.charCodeAt(gt - 1) === 47;
      let end;
      if (selfClose) end = gt + 1; else { const z = str.indexOf('</row>', gt); if (z < 0) { i = a; break; } end = z + 6; }
      const rtag = str.slice(a, gt);
      const rAttr = attr(rtag, 'r'); const rIdx = rAttr ? +rAttr : nextRow;
      while (nextRow < rIdx) { onRow([], nextRow - 1); nextRow++; }
      const vals = [];
      if (!selfClose) {
        let j = gt + 1, col = 0; const rowEnd = end - 6;
        for (;;) {
          const ca = str.indexOf('<c', j); if (ca < 0 || ca >= rowEnd) break;
          const n3 = str.charCodeAt(ca + 2); if (n3 !== 32 && n3 !== 62 && n3 !== 47) { j = ca + 2; continue; }
          const cgt = str.indexOf('>', ca);
          const self = str.charCodeAt(cgt - 1) === 47; let cend, z = 0;
          if (self) cend = cgt + 1; else { z = str.indexOf('</c>', cgt); cend = z + 4; }
          const ctag = str.slice(ca, cgt);
          const ref = attr(ctag, 'r'); if (ref) col = colIndex(ref);
          if (!self) {
            const t = attr(ctag, 't'); let v = null;
            if (t === 'inlineStr') v = allT(str.slice(cgt + 1, z));
            else {
              const va = str.indexOf('<v', cgt);
              if (va >= 0 && va < z) { const vg = str.indexOf('>', va); if (str.charCodeAt(vg - 1) !== 47) v = str.slice(vg + 1, str.indexOf('</v>', vg)); }
              if (v !== null) {
                if (t === null || t === 'n') { const st = attr(ctag, 's'); const dk = st ? dateXf[+st] : 0; v = dk ? serialToDate(v, dk, d1904) : (typed ? Number(cleanNumber(v)) : cleanNumber(v)); }
                else if (t === 's') v = ss[+v] ?? '';
                else if (t === 'b') v = typed ? v === '1' : (v === '1' ? 'TRUE' : 'FALSE');
                else if (t === 'str' || t === 'e') v = decodeXmlText(v);
              }
            }
            if (v !== null && v !== '') { while (vals.length < col) vals.push(''); vals[col] = v; }
          }
          col++; j = cend;
        }
      }
      onRow(vals, rIdx - 1); nextRow = rIdx + 1;
      i = end;
    }
    return final ? '' : str.slice(i);
  };

  await entryChunks(u8, e, (chunk) => {
    processed += chunk.length;
    let s = carry + dec.decode(chunk, { stream: true });
    if (prefix === null) prefix = sheetPrefix(s.slice(0, 4096));
    if (prefix) s = s.split('<' + prefix).join('<').split('</' + prefix).join('</');
    carry = handle(s, false);
    onProgress?.(Math.min(0.99, processed / total));
  });
  let rest = carry + dec.decode(); if (prefix) rest = rest.split('<' + prefix).join('<').split('</' + prefix).join('</');
  carry = handle(rest, true);
  onProgress?.(1);
  return nextRow - 1;
}

/* ------------------------------------------------------------------ */
/* CSV writing helpers                                                 */
/* ------------------------------------------------------------------ */
export function csvCell(v, delim = ',') {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v);
  const n = s.length; if (n === 0) return s;
  const D = delim.charCodeAt(0);
  let need = s.charCodeAt(0) === 32 || s.charCodeAt(n - 1) === 32;
  if (!need) for (let i = 0; i < n; i++) { const c = s.charCodeAt(i); if (c === 34 || c === D || c === 10 || c === 13) { need = true; break; } }
  return need ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export class CsvBuilder {
  constructor(delim = ',', bom = true) { this.d = delim; this.parts = bom ? ['﻿'] : []; this.lines = []; this.rows = 0; }
  row(arr) { let s = ''; for (let i = 0; i < arr.length; i++) { if (i) s += this.d; s += csvCell(arr[i], this.d); } this.lines.push(s); this.rows++; if (this.lines.length >= 50000) { this.parts.push(this.lines.join('\r\n') + '\r\n'); this.lines = []; } }
  blob() { if (this.lines.length) this.parts.push(this.lines.join('\r\n') + '\r\n'); this.lines = []; return new Blob(this.parts, { type: 'text/csv;charset=utf-8' }); }
}

/* ------------------------------------------------------------------ */
/* Simple CSV -> rows (for CSV -> JSON)                                */
/* ------------------------------------------------------------------ */
export function parseCsvRows(input, delimiter = 'auto') {
  const u8 = normalizeTextBytes(input);
  const delim = delimiter === 'auto' ? detectDelimiter(u8) : delimiter;
  const rows = []; let row = [];
  scanCSV(u8, delim, (s, e, q, esc) => { let v = td.decode(u8.subarray(s, e)); if (esc) v = v.replace(/""/g, '"'); row.push(v); },
    () => { if (row.length === 1 && row[0] === '') { row = []; return; } rows.push(row); row = []; });
  if (row.length) rows.push(row);
  return { rows, delimiter: delim };
}

/* ------------------------------------------------------------------ */
/* JSON <-> rows                                                       */
/* ------------------------------------------------------------------ */
function flatten(obj, prefix, out) {
  for (const k of Object.keys(obj)) {
    const v = obj[k]; const key = prefix ? prefix + '.' + k : k;
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) flatten(v, key, out);
    else if (Array.isArray(v)) out[key] = v.every((x) => x === null || typeof x !== 'object') ? v.join(', ') : JSON.stringify(v);
    else out[key] = v;
  }
  return out;
}
export function jsonToRows(text) {
  let data;
  const t = text.replace(/^﻿/, '').trim();
  try { data = JSON.parse(t); }
  catch (err) {
    // JSON Lines support
    const lines = t.split(/\r?\n/).filter((l) => l.trim());
    try { data = lines.map((l) => JSON.parse(l)); } catch { throw new Error('Invalid JSON: ' + err.message); }
  }
  if (!Array.isArray(data)) {
    // object containing an array (e.g. { data: [...] }) => use the largest array
    if (data && typeof data === 'object') {
      const arrs = Object.entries(data).filter(([, v]) => Array.isArray(v)).sort((a, b) => b[1].length - a[1].length);
      data = arrs.length && arrs[0][1].length ? arrs[0][1] : [data];
    } else data = [data];
  }
  const cols = new Map(); const flat = new Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const d = data[i];
    const f = d && typeof d === 'object' && !Array.isArray(d) ? flatten(d, '', {}) : { value: Array.isArray(d) ? JSON.stringify(d) : d };
    flat[i] = f; for (const k in f) if (!cols.has(k)) cols.set(k, cols.size);
  }
  const header = [...cols.keys()]; const rows = [header];
  for (let i = 0; i < flat.length; i++) { const f = flat[i]; const r = new Array(header.length); for (let c = 0; c < header.length; c++) { const v = f[header[c]]; r[c] = v === undefined ? null : v; } rows.push(r); }
  return rows;
}
export function rowsToJson(rows, opts = {}) {
  const header = (rows[0] || []).map((h, i) => (h === '' || h == null ? `column_${i + 1}` : String(h)));
  const seen = new Map(); for (let i = 0; i < header.length; i++) { const h = header[i]; if (seen.has(h)) { const n = seen.get(h) + 1; seen.set(h, n); header[i] = `${h}_${n}`; } else seen.set(h, 1); }
  const typed = opts.typed !== false;
  const num = /^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?(?:[eE][-+]?\d+)?$/;
  const parts = ['[']; let first = true; let buf = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r]; if (!row || !row.length || row.every((x) => x === '' || x == null)) continue;
    const o = {};
    for (let c = 0; c < header.length; c++) {
      let v = row[c]; if (v === undefined || v === '') v = null;
      else if (typed && typeof v === 'string') { if (num.test(v)) v = Number(v); else if (v === 'TRUE' || v === 'true') v = true; else if (v === 'FALSE' || v === 'false') v = false; }
      o[header[c]] = v;
    }
    buf.push((first ? '\n  ' : ',\n  ') + JSON.stringify(o)); first = false;
    if (buf.length >= 20000) { parts.push(buf.join('')); buf = []; }
  }
  parts.push(buf.join('')); parts.push(first ? ']' : '\n]\n');
  return new Blob(parts, { type: 'application/json' });
}

/* ------------------------------------------------------------------ */
/* Byte-level XLSX -> CSV (fastest path)                               */
/* ------------------------------------------------------------------ */
async function loadShared(u8, meta, ctx) {
  if (ctx.ss) return;
  const ssXml = await entryText(u8, meta.entries, 'xl/sharedStrings.xml');
  const ss = [];
  if (ssXml) {
    const x = ssXml.replace(/<(\/?)[A-Za-z_][\w.-]*:(si|t|r|rPh|sst)\b/g, '<$1$2');
    let i = 0;
    for (;;) {
      const a = x.indexOf('<si', i); if (a < 0) break;
      const gt = x.indexOf('>', a);
      if (x.charCodeAt(gt - 1) === 47) { ss.push(''); i = gt + 1; continue; }
      const b = x.indexOf('</si>', gt); ss.push(allT(x.slice(gt + 1, b))); i = b + 5;
    }
  }
  ctx.ss = ss;
  ctx.dateXf = parseDateStyles(await entryText(u8, meta.entries, 'xl/styles.xml'));
}
const isEndB = (x) => x === 32 || x === 62 || x === 47 || x === 9 || x === 10 || x === 13;
function sheetPrefix(firstText) {
  const m = firstText.match(/<([A-Za-z_][\w.-]*:)?worksheet[\s>]/);
  return m && m[1] ? m[1] : '';
}
function dimensionCols(text) {
  const m = text.match(/<(?:[\w.-]+:)?dimension\s+ref="[A-Z]+\d+(?::([A-Z]+)\d+)?"/);
  return m && m[1] ? colIndex(m[1]) + 1 : 0;
}

/**
 * Converts one sheet straight to CSV bytes. opts: { delimiter, bom }
 */
export async function xlsxSheetToCsv(u8, meta, sheet, opts = {}, ctx = {}) {
  await loadShared(u8, meta, ctx);
  const delim = opts.delimiter || ','; const D = delim.charCodeAt(0);
  // pre-encode shared strings as CSV-escaped UTF-8 bytes
  if (!ctx.ssB || ctx.ssDelim !== delim) {
    const n = ctx.ss.length; const off = new Int32Array(n + 1);
    let cap = 1 << 20, buf = new Uint8Array(cap), p = 0;
    for (let i = 0; i < n; i++) {
      const s = csvCell(ctx.ss[i], delim);
      if (p + s.length * 3 > cap) { while (p + s.length * 3 > cap) cap *= 2; const nb = new Uint8Array(cap); nb.set(buf.subarray(0, p)); buf = nb; }
      off[i] = p; p += te.encodeInto(s, buf.subarray(p)).written;
    }
    off[n] = p; ctx.ssB = buf; ctx.ssOff = off; ctx.ssDelim = delim;
  }
  const ssB = ctx.ssB, ssOff = ctx.ssOff, nSS = ctx.ss.length, dateXf = ctx.dateXf, d1904 = meta.d1904;
  const e = meta.entries.get(sheet.path); if (!e) throw new Error(`Sheet "${sheet.name}" is missing from the file.`);

  const parts = []; if (opts.bom !== false) parts.push(new Uint8Array([0xef, 0xbb, 0xbf]));
  const out = new ByteOut((c) => { parts.push(c); });
  let P = null, PL = 0, padCols = 0, headerChecked = false, closeIs = null;
  let rowsOut = 0, nextRow = 1, inRow = false, colPos = 0;
  // current cell state
  let cCol = -1, cType = 0, cStyle = -1, vS = -1, vE = -1, isStr = null; // cType: 0 num,1 s,2 b,3 str/e/d text,4 inline
  let total = e.usize || 1, done = 0;

  const writeAscii = (s) => out.str(s);
  const padRow = () => { for (let k = Math.max(colPos, 0); k < padCols - 1; k++) { out.ensure(1); out.buf[out.pos++] = D; } };
  const endRow = () => { if (!inRow) return; if (padCols) padRow(); out.ensure(2); out.buf[out.pos++] = 13; out.buf[out.pos++] = 10; inRow = false; rowsOut++; };
  const blankRow = () => { for (let k = 1; k < padCols; k++) { out.ensure(1); out.buf[out.pos++] = D; } out.ensure(2); out.buf[out.pos++] = 13; out.buf[out.pos++] = 10; rowsOut++; };
  const startRow = (r) => { while (nextRow < r) { blankRow(); nextRow++; } nextRow = r + 1; inRow = true; colPos = -1; cCol = -1; };

  const finishCell = (b) => {
    const col = cCol; cCol = col; // keep for sequential counting
    const has = vS >= 0 || isStr !== null;
    if (!has) return;
    // move to column
    if (col <= colPos) { if (colPos >= 0) { out.ensure(1); out.buf[out.pos++] = D; } colPos++; }
    else { const need = colPos < 0 ? col : col - colPos; out.ensure(need); for (let k = 0; k < need; k++) out.buf[out.pos++] = D; colPos = col; }
    if (cType === 1) {
      let idx = 0; for (let k = vS; k < vE; k++) idx = idx * 10 + (b[k] - 48);
      if (idx >= 0 && idx < nSS) { const s = ssOff[idx], l = ssOff[idx + 1] - s; out.ensure(l); out.buf.set(ssB.subarray(s, s + l), out.pos); out.pos += l; }
    } else if (cType === 0) {
      const dk = cStyle >= 0 ? dateXf[cStyle] : 0;
      if (dk) { writeAscii(serialToDate(td.decode(b.subarray(vS, vE)), dk, d1904)); return; }
      let sig = 0, plain = true;
      for (let k = vS; k < vE; k++) { const c = b[k]; if (c >= 48 && c <= 57) sig++; else if (c === 69 || c === 101) { plain = false; break; } }
      if (plain && sig <= 15) { const l = vE - vS; out.ensure(l); out.buf.set(b.subarray(vS, vE), out.pos); out.pos += l; }
      else writeAscii(cleanNumber(td.decode(b.subarray(vS, vE))));
    } else if (cType === 5) {
      let need = b[vS] === 32 || b[vE - 1] === 32;
      if (!need) for (let k = vS; k < vE; k++) { const c = b[k]; if (c === 34 || c === D || c === 10 || c === 13) { need = true; break; } }
      const l = vE - vS; out.ensure(l * 2 + 2); const ob = out.buf; let p = out.pos;
      if (need) ob[p++] = 34;
      for (let k = vS; k < vE; k++) { const c = b[k]; if (c === 34 && need) ob[p++] = 34; ob[p++] = c; }
      if (need) ob[p++] = 34;
      out.pos = p;
    } else if (cType === 2) {
      writeAscii(b[vS] === 49 ? 'TRUE' : 'FALSE');
    } else {
      const s = cType === 4 ? isStr : decodeXmlText(td.decode(b.subarray(vS, vE)));
      out.utf8(csvCell(s, delim));
    }
  };

  const process = (b, end, final) => {
    if (P === null) {
      const head = td.decode(b.subarray(0, Math.min(end, 4096)));
      P = A(sheetPrefix(head)); PL = P.length;
    }
    if (!headerChecked) {
      const head = td.decode(b.subarray(0, Math.min(end, 1 << 16)));
      const di = head.indexOf('dimension');
      if (di >= 0 || head.indexOf('sheetData') >= 0) { headerChecked = true; padCols = opts.pad === false ? 0 : dimensionCols(head); if (padCols > 2000) padCols = 0; }
    }
    let i = 0;
    for (;;) {
      const lt = b.indexOf(60, i); if (lt < 0 || lt >= end) { i = end; break; }
      let j = lt + 1; let closing = false;
      if (b[j] === 47) { closing = true; j++; }
      if (PL) { let ok = true; for (let k = 0; k < PL; k++) if (b[j + k] !== P[k]) { ok = false; break; } if (!ok) { i = lt + 1; continue; } j += PL; }
      const c0 = b[j];
      if (c0 === 99 && isEndB(b[j + 1])) { // <c>
        if (closing) { finishCell(b); vS = -1; isStr = null; i = j + 2; continue; }
        const gt = b.indexOf(62, j); if (gt < 0 || gt >= end) { i = lt; break; }
        // attributes
        let col = cCol + 1; cType = 0; cStyle = -1; vS = -1; vE = -1; isStr = null;
        let k = j + 1;
        while (k < gt) {
          while (k < gt && (b[k] === 32 || b[k] === 9 || b[k] === 10 || b[k] === 13)) k++;
          const ns = k; while (k < gt && b[k] !== 61 && b[k] !== 32 && b[k] !== 47) k++;
          const nl = k - ns; if (b[k] !== 61) { k++; continue; }
          k++; const q = b[k]; k++; const vs = k; while (k < gt && b[k] !== q) k++; const ve = k; k++;
          if (nl === 1) {
            const an = b[ns];
            if (an === 114) { let c = 0, m = vs; while (m < ve && b[m] >= 65 && b[m] <= 90) { c = c * 26 + (b[m] - 64); m++; } if (c) col = c - 1; }
            else if (an === 116) { const t0 = b[vs], len = ve - vs; cType = len === 1 && t0 === 115 ? 1 : len === 1 && t0 === 98 ? 2 : len === 1 && t0 === 110 ? 0 : t0 === 105 ? 4 : 3; }
            else if (an === 115) { let n = 0; for (let m = vs; m < ve; m++) n = n * 10 + (b[m] - 48); cStyle = n; }
          }
        }
        cCol = col;
        if (b[gt - 1] === 47) { i = gt + 1; continue; } // <c/> empty
        i = gt + 1; continue;
      }
      if (c0 === 118 && isEndB(b[j + 1])) { // <v>
        if (closing) { i = j + 2; continue; }
        const gt = b.indexOf(62, j); if (gt < 0 || gt >= end) { i = lt; break; }
        if (b[gt - 1] === 47) { i = gt + 1; continue; }
        const ve = b.indexOf(60, gt + 1); if (ve < 0 || ve >= end) { i = lt; break; }
        vS = gt + 1; vE = ve; i = ve; continue;
      }
      if (c0 === 114 && b[j + 1] === 111 && b[j + 2] === 119 && isEndB(b[j + 3])) { // <row>
        if (closing) { endRow(); i = j + 4; continue; }
        const gt = b.indexOf(62, j); if (gt < 0 || gt >= end) { i = lt; break; }
        let r = nextRow;
        for (let k = j + 3; k < gt - 3; k++) {
          if ((b[k] === 32 || b[k] === 9 || b[k] === 10 || b[k] === 13) && b[k + 1] === 114 && b[k + 2] === 61 && b[k + 3] === 34) {
            let n = 0, m = k + 4; while (m < gt && b[m] >= 48 && b[m] <= 57) { n = n * 10 + (b[m] - 48); m++; } if (n) r = n; break;
          }
        }
        startRow(r);
        if (b[gt - 1] === 47) endRow();
        i = gt + 1; continue;
      }
      if (c0 === 105 && b[j + 1] === 115 && isEndB(b[j + 2]) && !closing) { // <is>
        if (!closeIs) closeIs = te.encode('</' + td.decode(new Uint8Array(P)) + 'is>');
        const close = closeIs;
        let z = j; for (;;) { z = b.indexOf(60, z + 1); if (z < 0 || z >= end) { z = -1; break; } let ok = true; for (let k = 1; k < close.length; k++) if (b[z + k] !== close[k]) { ok = false; break; } if (ok) break; }
        if (z < 0) { i = lt; break; }
        // fast path: <is><t ...>plain text</t></is> without entities or rich-text runs
        const gtT = b.indexOf(62, j + 4 + PL);
        const tS = gtT + 1; const tE = b.indexOf(60, tS);
        let simple = b[j + 3] === 60 && b[j + 4 + PL] === 116 && isEndB(b[j + 5 + PL]) && gtT < z && b[gtT - 1] !== 47 && tE > 0 && tE < z && b.indexOf(60, tE + 1) === z;
        if (simple) for (let k = tS; k < tE; k++) if (b[k] === 38) { simple = false; break; }
        if (simple) { vS = tS; vE = tE; cType = 5; isStr = null; i = z + close.length; continue; }
        let frag = td.decode(b.subarray(j + 2, z)); if (PL) frag = frag.replace(/<(\/?)[A-Za-z_][\w.-]*:/g, '<$1');
        isStr = allT(frag); vS = -1; i = z + close.length; continue;
      }
      i = j;
    }
    return i;
  };

  // stream through the sheet XML; only cut at a '</row>' boundary
  let carry = null;
  const closeRowB = (b, end) => { // find last '</...row>' end position
    for (let k = end - 1; k > 4; k--) { if (b[k] === 62 && b[k - 1] === 119 && b[k - 2] === 111 && b[k - 3] === 114) { return k + 1; } }
    return -1;
  };
  await entryChunks(u8, e, async (chunk) => {
    done += chunk.length;
    let b = chunk;
    if (carry && carry.length) { b = new Uint8Array(carry.length + chunk.length); b.set(carry); b.set(chunk, carry.length); }
    const cut = closeRowB(b, b.length);
    if (cut < 0) { carry = b.slice(); return; }
    const stop = process(b, cut, false);
    carry = b.slice(Math.min(stop, cut));
    await out.drain();
    opts.onProgress?.(Math.min(0.99, done / total));
  });
  if (carry && carry.length) process(carry, carry.length, true);
  endRow();
  await out.drain(true);
  opts.onProgress?.(1);
  return { blob: new Blob(parts, { type: 'text/csv;charset=utf-8' }), rows: rowsOut };
}
