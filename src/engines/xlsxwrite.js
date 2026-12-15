/* FileFlux – small, dependency-free styled XLSX writer (bold headers, borders, merged cells,
   number & date formats, column widths, frozen header, filters) + RFC 4180 CSV.
   Designed & developed by Praveen Kumar. */
import { zipSync, strToU8 } from 'fflate';

// characters that are not allowed in XML 1.0
// eslint-disable-next-line no-control-regex
const BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
const x = (s) => String(s).replace(BAD, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export function colName(i) { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = (i - m - 1) / 26; } return s; }
const ref = (r, c) => colName(c) + (r + 1);

/** Unique, Excel-safe sheet names (max 31 chars, no []:*?/\) */
export function sheetNames(names) {
  const used = new Set();
  return names.map((n) => {
    let base = String(n || 'Sheet').replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Sheet';
    let name = base, k = 2;
    while (used.has(name.toLowerCase())) { const suf = ` (${k++})`; name = base.slice(0, 31 - suf.length) + suf; }
    used.add(name.toLowerCase()); return name;
  });
}

/** Rough display width of a cell, in Excel "characters" */
function cellWidth(c) {
  if (!c || c.v === '' || c.v == null) return 0;
  let s = c.display != null ? c.display : String(c.v);
  if (c.wrap) s = s.split('\n').reduce((a, b) => (b.length > a.length ? b : a), '');
  let w = 0;
  for (const ch of s) { const cp = ch.codePointAt(0); w += cp > 0x2e80 ? 2 : cp >= 0x900 && cp < 0x1000 ? 0.9 : 1; }
  return w * (c.bold ? 1.1 : 1);
}

/**
 * sheets: [{ name, rows: [[cell|null]], merges: [{r,c,rs,cs}], freeze: n header rows, filter: {r0,c0,r1,c1}, widths?: [] }]
 * cell:   { v: string|number, fmt?: string, bold?, head?: true (bold + shaded), border?, wrap?, align?: 'left'|'center'|'right' }
 */
export function buildXlsx(sheets, meta = {}) {
  const names = sheetNames(sheets.map((s) => s.name));
  // ---- shared strings & styles ----
  const sst = new Map(); const sstList = []; let sstCount = 0;
  const si = (s) => { sstCount++; let i = sst.get(s); if (i === undefined) { i = sstList.length; sst.set(s, i); sstList.push(s); } return i; };
  const fmts = new Map(); // code -> id
  const fmtId = (code) => { if (!code || code === 'General') return 0; if (code === '0') return 1; if (code === '0.00') return 2; if (code === '#,##0') return 3; if (code === '#,##0.00') return 4; if (code === '0%') return 9; if (code === '0.00%') return 10; if (!fmts.has(code)) fmts.set(code, 164 + fmts.size); return fmts.get(code); };
  const xfs = ['0|0|0|0|0||']; const xfMap = new Map([[xfs[0], 0]]);
  const xfOf = (c) => {
    const key = [fmtId(c.fmt), c.bold || c.head ? 1 : 0, c.head ? 2 : 0, c.border ? 1 : 0, c.wrap ? 1 : 0, c.align || '', c.valign || ''].join('|');
    let i = xfMap.get(key); if (i === undefined) { i = xfs.length; xfs.push(key); xfMap.set(key, i); } return i;
  };

  const sheetXml = sheets.map((sh) => {
    const rows = sh.rows || [];
    const nCols = rows.reduce((a, r) => Math.max(a, r ? r.length : 0), 0);
    // column widths
    const widths = sh.widths ? [...sh.widths] : Array.from({ length: nCols }, () => 0);
    if (!sh.widths) {
      const spanned = new Set(); for (const m of sh.merges || []) if (m.cs > 1) for (let r = m.r; r < m.r + m.rs; r++) spanned.add(r + ',' + m.c);
      rows.forEach((r, ri) => (r || []).forEach((c, ci) => { if (c && !spanned.has(ri + ',' + ci)) widths[ci] = Math.max(widths[ci], cellWidth(c)); }));
    }
    const colsXml = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(6, Math.min(70, Math.round((w * 1.12 + 2.5) * 10) / 10))}" customWidth="1"/>`).join('')}</cols>` : '';
    const rowXml = [];
    rows.forEach((r, ri) => {
      if (!r || !r.some((c) => c && (c.v !== '' && c.v != null || c.border || c.head))) { rowXml.push(''); return; }
      const cells = [];
      r.forEach((c, ci) => {
        if (!c) return;
        const s = xfOf(c); const st = s ? ` s="${s}"` : '';
        if (typeof c.v === 'number' && isFinite(c.v)) cells.push(`<c r="${ref(ri, ci)}"${st}><v>${c.v}</v></c>`);
        else if (c.v === '' || c.v == null) { if (s) cells.push(`<c r="${ref(ri, ci)}"${st}/>`); }
        else cells.push(`<c r="${ref(ri, ci)}"${st} t="s"><v>${si(String(c.v).replace(BAD, ''))}</v></c>`);
      });
      rowXml.push(`<row r="${ri + 1}">${cells.join('')}</row>`);
    });
    const dim = nCols && rows.length ? `A1:${ref(rows.length - 1, nCols - 1)}` : 'A1';
    const freeze = sh.freeze ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${sh.freeze}" topLeftCell="A${sh.freeze + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${sh.freeze + 1}" sqref="A${sh.freeze + 1}"/></sheetView></sheetViews>` : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
    const merges = (sh.merges || []).filter((m) => m.rs > 1 || m.cs > 1);
    const mergeXml = merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${ref(m.r, m.c)}:${ref(m.r + m.rs - 1, m.c + m.cs - 1)}"/>`).join('')}</mergeCells>` : '';
    const f = sh.filter; const filterXml = f ? `<autoFilter ref="${ref(f.r0, f.c0)}:${ref(f.r1, f.c1)}"/>` : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="${dim}"/>${freeze}<sheetFormatPr defaultRowHeight="15"/>${colsXml}<sheetData>${rowXml.join('')}</sheetData>${filterXml}${mergeXml}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="${nCols > 6 ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  });

  const fmtXml = fmts.size ? `<numFmts count="${fmts.size}">${[...fmts].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${x(code)}"/>`).join('')}</numFmts>` : '';
  const xfXml = xfs.map((k) => {
    const [nf, font, fill, border, wrap, align, valign] = k.split('|');
    const al = (+wrap || align || valign) ? `<alignment${align ? ` horizontal="${align}"` : ''}${valign ? ` vertical="${valign}"` : ' vertical="top"'}${+wrap ? ' wrapText="1"' : ''}/>` : '';
    return `<xf numFmtId="${nf}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${+nf ? ' applyNumberFormat="1"' : ''}${+font ? ' applyFont="1"' : ''}${+fill ? ' applyFill="1"' : ''}${+border ? ' applyBorder="1"' : ''}${al ? ' applyAlignment="1">' + al + '</xf>' : '/>'}`;
  }).join('');
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${fmtXml}<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF7"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFB4BCC8"/></left><right style="thin"><color rgb="FFB4BCC8"/></right><top style="thin"><color rgb="FFB4BCC8"/></top><bottom style="thin"><color rgb="FFB4BCC8"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfXml}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const sstXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sstCount}" uniqueCount="${sstList.length}">${sstList.map((s) => `<si><t xml:space="preserve">${x(s)}</t></si>`).join('')}</sst>`;
  const wb = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${names.map((n, i) => `<sheet name="${x(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${sheets.some((s) => s.filter) ? `<definedNames>${sheets.map((s, i) => s.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${x(names[i].replace(/'/g, "''"))}'!$${colName(s.filter.c0)}$${s.filter.r0 + 1}:$${colName(s.filter.c1)}$${s.filter.r1 + 1}</definedName>` : '').join('')}</definedNames>` : ''}</workbook>`;
  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${names.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;
  const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(meta.title || '')}</dc:title><dc:creator>FileFlux by Praveen Kumar</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
  const app = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>FileFlux</Application></Properties>`;
  const files = {
    '[Content_Types].xml': strToU8(ct), '_rels/.rels': strToU8(rels), 'docProps/core.xml': strToU8(core), 'docProps/app.xml': strToU8(app),
    'xl/workbook.xml': strToU8(wb), 'xl/_rels/workbook.xml.rels': strToU8(wbRels), 'xl/styles.xml': strToU8(styles), 'xl/sharedStrings.xml': strToU8(sstXml),
  };
  sheetXml.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(s); });
  return new Blob([zipSync(files, { level: 6 })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** RFC 4180 CSV. cells: [[string]] (already formatted for display) */
export function csvText(rows, delim = ',') {
  const q = (s) => { s = s == null ? '' : String(s); return /["\r\n]/.test(s) || s.includes(delim) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return rows.map((r) => (r || []).map(q).join(delim)).join('\r\n') + '\r\n';
}
