/* FileFlux – table reconstruction for PDF → Excel / CSV.
   Input: text lines with positioned fragments (from the PDF text layer or from OCR) and ruled lines.
   Output: tables (rows × columns, merged cells, header rows) and loose text lines, in reading order.
   Two detectors, like professional extractors:
     • ruled ("lattice") tables – cells come from the drawn grid lines, merged cells from missing lines;
     • borderless ("stream") tables – columns come from vertical white-space channels shared by every row.
   Wrapped text inside a cell is joined back to its row. Designed & developed by Praveen Kumar. */

const median = (a) => { if (!a.length) return 0; const s = [...a].sort((p, q) => p - q); return s[s.length >> 1]; };

/* ===================== values: numbers & dates ===================== */
const CUR = /^(₹|rs\.?|inr|\$|us\$|usd|€|eur|£|gbp|¥|jpy|rmb)\s*/i;
const CUR_END = /\s*(₹|rs\.?|inr|\$|usd|€|eur|£|gbp)$/i;
/** Parses a number exactly as written in the PDF. Returns null for anything that is not clearly a number. */
export function parseNumber(raw) {
  let s = String(raw).trim().replace(/[   ]/g, ' ');
  if (!s || s.length > 40) return null;
  let neg = false, paren = false, cur = '', suffix = '', pct = false;
  const sfx = s.match(/^(.*?)\s*\b(Cr|Dr|CR|DR)\.?$/);
  if (sfx) { s = sfx[1]; suffix = sfx[2]; }
  if (/^\(.*\)$/.test(s)) { neg = true; paren = true; s = s.slice(1, -1).trim(); }
  if (/^[-−–]/.test(s)) { neg = !neg; s = s.slice(1).trim(); } else if (/^\+/.test(s)) s = s.slice(1).trim();
  let m = s.match(CUR); if (m) { cur = m[1]; s = s.slice(m[0].length); }
  if (/^[-−–]/.test(s)) { neg = !neg; s = s.slice(1).trim(); }
  m = s.match(CUR_END); if (m && !cur) { cur = m[1]; s = s.slice(0, -m[0].length); }
  if (/[-−]$/.test(s)) { neg = !neg; s = s.slice(0, -1).trim(); }
  if (/%$/.test(s)) { pct = true; s = s.slice(0, -1).trim(); }
  if (/^\(.*\)$/.test(s)) { neg = !neg; paren = true; s = s.slice(1, -1).trim(); }
  let intPart, dec = '', group = '';
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) { group = 'w'; [intPart, dec = ''] = s.split('.'); }
  else if (/^\d{1,2}(,\d{2})+,\d{3}(\.\d+)?$/.test(s)) { group = 'in'; [intPart, dec = ''] = s.split('.'); }
  else if (/^\d+(\.\d+)?$/.test(s)) { if (/^0\d/.test(s)) return null; [intPart, dec = ''] = s.split('.'); }
  else if (/^\.\d+$/.test(s)) { intPart = '0'; dec = s.slice(1); }
  else if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s)) { group = 'eu'; const [a, b] = s.split(','); intPart = a.replace(/\./g, ''); dec = b; }
  else if (/^\d{1,3}( \d{3})+([.,]\d{1,2})?$/.test(s)) { group = 'sp'; const mm = s.match(/^([\d ]+)(?:[.,](\d+))?$/); intPart = mm[1]; dec = mm[2] || ''; }
  else return null;
  const digits = intPart.replace(/[^\d]/g, '');
  if (digits.length + dec.length > 15) return null; // account / card numbers keep every digit as text
  let v = Number(digits + (dec ? '.' + dec : ''));
  if (!isFinite(v)) return null;
  if (neg) v = -v;
  if (pct) v = v / 100;
  return { v, dec: dec.length, group, cur, suffix, pct, paren };
}
const q = (s) => '"' + s.replace(/"/g, '') + '"';
function indianPattern(abs) {
  const digits = abs >= 1 ? Math.floor(Math.log10(abs)) + 1 : 1;
  if (digits <= 5) return '#,##0';
  return '##\\,'.repeat(Math.ceil((digits - 3) / 2)) + '##0';
}
/** Excel number format that shows the value exactly like the PDF did */
export function numberFormat(p) {
  let core = p.group === 'in' ? indianPattern(Math.abs(p.pct ? p.v * 100 : p.v)) : p.group ? '#,##0' : '0';
  if (p.dec) core += '.' + '0'.repeat(p.dec);
  if (p.pct) core += '%';
  let pos = (p.cur ? q(p.cur) + (p.cur.length > 1 ? ' ' : '') : '') + core + (p.suffix ? ' ' + q(p.suffix) : '');
  if (p.paren) return `${pos};(${pos})`;
  if (pos === '0' || pos === 'General') return p.dec ? pos : 'General';
  return pos;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthOf = (s) => { const i = MONTHS.indexOf(s.slice(0, 3).toLowerCase()); return i < 0 ? 0 : i + 1; };
const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const TIME = '(?:[ T,]+(\\d{1,2}):(\\d{2})(?::(\\d{2}))?\\s*(am|pm)?)?';
const RE_NUM_DATE = new RegExp(`^(\\d{1,2})([-/.])(\\d{1,2})\\2(\\d{4}|\\d{2})${TIME}$`, 'i');
const RE_ISO = new RegExp(`^(\\d{4})([-/.])(\\d{1,2})\\2(\\d{1,2})${TIME}$`, 'i');
const RE_DMONY = new RegExp(`^(\\d{1,2})([-/ .]+)${MON}([-/ .,]+)(\\d{4}|\\d{2})${TIME}$`, 'i');
const RE_MONDY = new RegExp(`^${MON}\\s+(\\d{1,2}),?\\s+(\\d{4})${TIME}$`, 'i');
const serial = (y, m, d, hh = 0, mi = 0, ss = 0) => (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000 + (hh * 3600 + mi * 60 + ss) / 86400;
const valid = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate() && y >= 1900 && y <= 2200;
const year4 = (y) => (y.length === 2 ? (+y < 50 ? 2000 + +y : 1900 + +y) : +y);
function timeFmt(m, i) {
  if (m[i] == null) return { add: 0, fmt: '' };
  let hh = +m[i]; const mi = +m[i + 1], ss = m[i + 2] != null ? +m[i + 2] : null, ap = m[i + 3];
  if (ap) { if (/pm/i.test(ap) && hh < 12) hh += 12; if (/am/i.test(ap) && hh === 12) hh = 0; }
  if (hh > 23 || mi > 59 || (ss != null && ss > 59)) return null;
  return { add: (hh * 3600 + mi * 60 + (ss || 0)) / 86400, fmt: ' ' + (ap ? 'h' : 'hh') + ':mm' + (ss != null ? ':ss' : '') + (ap ? ' AM/PM' : '') };
}
/** Parses a date as written. order: 'dmy' | 'mdy'. Returns { v: Excel serial, fmt } or null. */
export function parseDate(raw, order = 'dmy') {
  const s = String(raw).trim();
  if (s.length < 6 || s.length > 32) return null;
  let m, y, mo, d, fmt, t;
  if ((m = s.match(RE_NUM_DATE))) {
    const a = +m[1], b = +m[3]; y = year4(m[4]);
    if (order === 'mdy') { mo = a; d = b; } else { d = a; mo = b; }
    const dd = (order === 'mdy' ? m[3] : m[1]).length === 2 ? 'dd' : 'd', mm = (order === 'mdy' ? m[1] : m[3]).length === 2 ? 'mm' : 'm';
    const yy = m[4].length === 2 ? 'yy' : 'yyyy';
    fmt = order === 'mdy' ? `${mm}${m[2]}${dd}${m[2]}${yy}` : `${dd}${m[2]}${mm}${m[2]}${yy}`;
    t = timeFmt(m, 5);
  } else if ((m = s.match(RE_ISO))) {
    y = +m[1]; mo = +m[3]; d = +m[4];
    fmt = `yyyy${m[2]}${m[3].length === 2 ? 'mm' : 'm'}${m[2]}${m[4].length === 2 ? 'dd' : 'd'}`; t = timeFmt(m, 5);
  } else if ((m = s.match(RE_DMONY))) {
    d = +m[1]; mo = monthOf(m[3]); y = year4(m[5]);
    const mon = m[3].replace(/\.$/, '').length > 3 ? 'mmmm' : 'mmm';
    fmt = `${m[1].length === 2 ? 'dd' : 'd'}${m[2]}${mon}${m[4]}${m[5].length === 2 ? 'yy' : 'yyyy'}`; t = timeFmt(m, 6);
  } else if ((m = s.match(RE_MONDY))) {
    mo = monthOf(m[1]); d = +m[2]; y = +m[3];
    fmt = `${m[1].replace(/\.$/, '').length > 3 ? 'mmmm' : 'mmm'} d, yyyy`; t = timeFmt(m, 4);
  } else return null;
  if (!t || !valid(y, mo, d)) return null;
  return { v: serial(y, mo, d) + t.add, fmt: (fmt.replace(/\\/g, '') + t.fmt).replace(/[,]/g, (c) => c), y, mo, d, a: m && m[1] ? +m[1] : 0 };
}
const numericLike = (s) => !!parseNumber(s) || !!parseDate(s);

/* ===================== geometry helpers ===================== */
function clusterVals(vals, tol) { const out = []; for (const v of [...vals].sort((a, b) => a - b)) { if (out.length && v - out[out.length - 1].last <= tol) { const c = out[out.length - 1]; c.sum += v; c.n++; c.last = v; } else out.push({ sum: v, n: 1, last: v }); } return out.map((c) => c.sum / c.n); }
const fragMidY = (f) => f.y - f.size * 0.32;
const joinFrags = (fs) => { fs = [...fs].sort((a, b) => a.x0 - b.x0); let s = ''; let prev = null; for (const f of fs) { if (prev) { const gap = f.x0 - prev.x1; s += gap > Math.min(f.size, prev.size) * 0.08 || /\s$/.test(s) ? ' ' : ''; } s += f.text; prev = f; } return s.replace(/\s+/g, ' ').trim(); };

/* ===================== ruled ("lattice") tables ===================== */
function findGrids(rules) {
  const H = rules.h || [], V = rules.v || [];
  if (H.length < 2 || V.length < 2) return [];
  const touches = (a, b) => b.x >= a.x1 - 3 && b.x <= a.x2 + 3 && a.y >= b.y1 - 3 && a.y <= b.y2 + 3;
  const seenH = new Set(), seenV = new Set(); const grids = [];
  for (let i = 0; i < H.length; i++) {
    if (seenH.has(i)) continue;
    const gH = [i], gV = []; seenH.add(i); const qH = [i], qV = [];
    while (qH.length || qV.length) {
      if (qH.length) { const a = H[qH.pop()]; for (let j = 0; j < V.length; j++) if (!seenV.has(j) && touches(a, V[j])) { seenV.add(j); gV.push(j); qV.push(j); } }
      if (qV.length) { const b = V[qV.pop()]; for (let j = 0; j < H.length; j++) if (!seenH.has(j) && touches(H[j], b)) { seenH.add(j); gH.push(j); qH.push(j); } }
    }
    if (gV.length < 2 || gH.length < 2) continue;
    const hs = gH.map((k) => H[k]), vs = gV.map((k) => V[k]);
    const ys = clusterVals(hs.map((l) => l.y), 2.5), xs = clusterVals(vs.map((l) => l.x), 2.5);
    if (ys.length < 2 || xs.length < 3) continue; // one column = a box or a shaded band, not a table
    if (xs[xs.length - 1] - xs[0] < 40 || ys[ys.length - 1] - ys[0] < 8) continue;
    grids.push({ xs, ys, hs, vs, scan: !!rules.scan });
  }
  return grids;
}
// is there a drawn line along x = X between y1..y2 (or along y = Y between x1..x2)? Tolerates lines drawn in pieces.
function covered(segs, pos, a, b, key, ka, kb) {
  const parts = segs.filter((s) => Math.abs(s[key] - pos) <= 2.5 && s[kb] >= a - 2 && s[ka] <= b + 2).map((s) => [Math.max(a, s[ka]), Math.min(b, s[kb])]).sort((p, q2) => p[0] - q2[0]);
  let cov = 0, end = a;
  for (const [s, e] of parts) { if (e <= end) continue; cov += e - Math.max(s, end); end = e; }
  return cov >= (b - a) * 0.8 - 2;
}

/** column cut positions inside [x0,x1] from white-space channels shared by the given lines */
function channels(lines, x0, x1, opts = {}) {
  const frs = lines.flatMap((l) => l.frags);
  if (!frs.length) return [];
  const size = median(frs.map((f) => f.size)) || 10;
  const BIN = 0.5; const n = Math.max(1, Math.ceil((x1 - x0) / BIN));
  if (n > 20000) return [];
  const cnt = new Int16Array(n);
  for (const l of lines) {
    const seen = new Uint8Array(n);
    for (const f of l.frags) for (let b = Math.max(0, Math.floor((f.x0 - x0) / BIN)); b < Math.min(n, Math.ceil((f.x1 - x0) / BIN)); b++) seen[b] = 1;
    for (let b = 0; b < n; b++) cnt[b] += seen[b];
  }
  const nl = lines.length; const allow = opts.allow ?? (nl >= 6 ? Math.floor(nl * 0.15) : 0);
  // leftmost / rightmost text
  let first = 0; while (first < n && cnt[first] === 0) first++;
  let last = n - 1; while (last >= 0 && cnt[last] === 0) last--;
  const cuts = [];
  for (let b = first; b <= last;) {
    if (cnt[b] > allow) { b++; continue; }
    let e = b; let zero = cnt[b] === 0, hits = cnt[b];
    while (e + 1 <= last && cnt[e + 1] <= allow) { e++; if (cnt[e] === 0) zero = true; hits = Math.max(hits, cnt[e]); }
    const a = x0 + b * BIN, z = x0 + (e + 1) * BIN;
    b = e + 1;
    if (z - a < size * (opts.minGap ?? 0.3)) continue;
    // evidence: rows that really have a wide gap here (words of one sentence never do)
    let wide = 0;
    for (const l of lines) {
      let L = null, R = null;
      for (const f of l.frags) { if (f.x1 <= a + 1) { if (!L || f.x1 > L.x1) L = f; } else if (f.x0 >= z - 1) { if (!R || f.x0 < R.x0) R = f; } }
      if (L && R && R.x0 - L.x1 >= Math.min(L.size, R.size) * 0.75) wide++;
    }
    const need = hits > 0 || !zero ? Math.max(2, Math.ceil(nl * 0.3)) : 1;
    if (wide >= need) cuts.push((a + z) / 2);
  }
  return cuts;
}
const colIndex = (cuts, x) => { let i = 0; while (i < cuts.length && x > cuts[i]) i++; return i; };

function headerCount(rows, isNum) {
  // leading rows without numbers on top of a body that has numbers (max 3)
  const numRow = rows.map((r) => r.some((c) => c && c.text && isNum(c.text)));
  const bodyHasNum = numRow.filter(Boolean).length >= Math.max(1, (rows.length - 1) * 0.4);
  let k = 0;
  if (bodyHasNum) { while (k < rows.length - 1 && k < 3 && !numRow[k]) k++; }
  if (!k && rows.length > 1 && rows[0].filter((c) => c && c.text).length >= 2 && rows[0].every((c) => !c || !c.text || c.bold)) k = 1;
  return k;
}

function gridTable(g, lines, usedFr) {
  let { xs, ys } = g; const nR = ys.length - 1;
  const inside = [];
  lines.forEach((l, li) => l.frags.forEach((f) => {
    if (usedFr.has(f)) return;
    const cx = (f.x0 + f.x1) / 2, cy = fragMidY(f);
    if (cx > xs[0] - 1 && cx < xs[xs.length - 1] + 1 && cy > ys[0] - 1 && cy < ys[nR] + 1) inside.push({ f, li });
  }));
  if (!inside.length) return null;
  // columns that have no drawn separator: split them by white-space channels
  const virt = new Set();
  const newXs = [xs[0]];
  for (let c = 0; c < xs.length - 1; c++) {
    const inCol = inside.filter(({ f }) => f.x0 >= xs[c] - 1 && f.x1 <= xs[c + 1] + 1);
    if (inCol.length >= 4) {
      const byLine = new Map(); for (const { f, li } of inCol) { if (!byLine.has(li)) byLine.set(li, { frags: [] }); byLine.get(li).frags.push(f); }
      const ls = [...byLine.values()];
      if (ls.length >= 3) for (const cut of channels(ls, xs[c], xs[c + 1], { minGap: 0.6 })) { newXs.push(cut); virt.add(newXs.length - 1); }
    }
    newXs.push(xs[c + 1]);
  }
  xs = newXs; const nC = xs.length - 1;
  const vAt = (k, y1, y2) => g.scan || virt.has(k) || covered(g.vs, xs[k], y1, y2, 'x', 'y1', 'y2');
  const hAt = (r, x1, x2) => g.scan || covered(g.hs, ys[r], x1, x2, 'y', 'x1', 'x2');
  const rowOf = (y) => { for (let r = 0; r < nR; r++) if (y >= ys[r] - 1 && y <= ys[r + 1] + 1) return r; return -1; };
  const cOf = (x) => { for (let c = 0; c < nC; c++) if (x >= xs[c] - 1 && x <= xs[c + 1] + 1) return c; return x < xs[0] ? 0 : nC - 1; };
  // band -> line -> col -> frags
  const bands = Array.from({ length: nR }, () => new Map());
  for (const { f, li } of inside) {
    const r = rowOf(fragMidY(f)); if (r < 0) continue;
    const w = Math.min(f.x1 - f.x0, f.size);
    const c0 = cOf(f.x0 + w * 0.5), c1 = Math.max(c0, cOf(f.x1 - w * 0.5));
    if (!bands[r].has(li)) bands[r].set(li, []);
    bands[r].get(li).push({ f, c0, c1 });
    usedFr.add(f);
  }
  const outRows = []; const merges = []; const bandRow = []; // output row of each band (-1 when the band was split into several rows)
  const lineFill = new Array(nC).fill(0);
  bands.forEach((b) => { for (const arr of b.values()) for (const c of new Set(arr.map((e) => e.c0))) lineFill[c]++; });
  const anchorCol = lineFill.findIndex((v) => v >= Math.max(...lineFill) * 0.8);
  for (let r = 0; r < nR; r++) {
    const ls = [...bands[r].entries()].sort((a, b) => lines[a[0]].y - lines[b[0]].y);
    const recordLines = new Set(ls.filter(([, arr]) => new Set(arr.map((e) => e.c0)).size >= 2 && arr.some((e) => e.c0 === anchorCol)).map(([li]) => li));
    const split = ls.length > 1 && recordLines.size >= 2;
    const groups = [];
    if (split) { for (const e of ls) { if (recordLines.has(e[0]) || !groups.length) groups.push([e]); else groups[groups.length - 1].push(e); } }
    else groups.push(ls);
    bandRow.push(split ? -1 : outRows.length);
    for (const grp of groups) {
      const cells = Array.from({ length: nC }, () => ({ fr: [] }));
      for (const [, arr] of grp) for (const e of arr) { cells[e.c0].fr.push(e.f); if (e.c1 > e.c0) cells[e.c0].span = Math.max(cells[e.c0].span || 1, e.c1 - e.c0 + 1); }
      outRows.push(cells.map((c) => ({ text: joinLinesOf(c.fr), bold: c.fr.length > 0 && c.fr.every((f) => f.bold), span: c.span || 1 })));
    }
    // merged cells across columns: a vertical line that is missing inside this band
    if (!split) {
      const ri = outRows.length - 1, row = outRows[ri];
      let c = 0;
      while (c < nC) {
        let span = 1; while (c + span < nC && !vAt(c + span, ys[r], ys[r + 1])) span++;
        if (span > 1) {
          row[c] = { ...row[c], text: row.slice(c, c + span).map((x) => x.text).filter(Boolean).join(' '), bold: row.slice(c, c + span).some((x) => x.text) && row.slice(c, c + span).every((x) => !x.text || x.bold) };
          for (let k = c + 1; k < c + span; k++) row[k] = null;
          merges.push({ r: ri, c, rs: 1, cs: span });
        }
        c += span;
      }
    }
  }
  // merged cells across rows: a horizontal line that is missing between two bands
  const spanAt = (ri, c) => { const m = merges.find((x) => x.r === ri && x.c === c); return m ? m.cs : 1; };
  for (let c = 0; c < nC; c++) {
    let r = 0;
    while (r < nR) {
      const top = bandRow[r];
      if (top < 0 || !outRows[top][c]) { r++; continue; }
      const cs = spanAt(top, c); let e = r;
      while (e + 1 < nR && bandRow[e + 1] === bandRow[e] + 1 && outRows[bandRow[e + 1]][c] && spanAt(bandRow[e + 1], c) === cs && !hAt(e + 1, xs[c], xs[c + cs])) e++;
      if (e > r) {
        const txt = []; for (let k = r; k <= e; k++) { const cell = outRows[bandRow[k]][c]; if (cell.text) txt.push(cell.text); }
        outRows[top][c] = { ...outRows[top][c], text: txt.join(' ') };
        for (let k = r + 1; k <= e; k++) { for (let j = c; j < c + cs; j++) outRows[bandRow[k]][j] = null; const i = merges.findIndex((x) => x.r === bandRow[k] && x.c === c); if (i >= 0) merges.splice(i, 1); }
        const m = merges.find((x) => x.r === top && x.c === c);
        if (m) m.rs = e - r + 1; else merges.push({ r: top, c, rs: e - r + 1, cs: 1 });
      }
      r = e + 1;
    }
  }
  // spans from text that crosses a column line (rare)
  outRows.forEach((row, ri) => row.forEach((c, ci) => {
    if (!c || c.span <= 1 || merges.some((m) => m.r <= ri && m.r + m.rs > ri && m.c <= ci && m.c + m.cs > ci)) return;
    const span = Math.min(c.span, nC - ci);
    if (row.slice(ci + 1, ci + span).every((x) => !x || !x.text)) { for (let k = ci + 1; k < ci + span; k++) row[k] = null; merges.push({ r: ri, c: ci, rs: 1, cs: span }); }
  }));
  // drop rows that are completely empty (but never a row inside a merged cell)
  const inMerge = (ri) => merges.some((m) => ri >= m.r && ri < m.r + m.rs);
  const keep = outRows.map((row, ri) => row.some((c) => c && c.text) || inMerge(ri));
  const remap = []; let kk = 0; keep.forEach((v, i) => { remap[i] = v ? kk++ : -1; });
  const rows = outRows.filter((_, i) => keep[i]);
  const ms = merges.filter((m) => keep[m.r]).map((m) => ({ ...m, r: remap[m.r] }));
  if (!rows.length || !rows.some((r) => r.some((c) => c && c.text))) return null;
  return finishTable({ rows, merges: ms, colX: xs.slice(0, -1), top: ys[0], bottom: ys[nR], ruled: true, ocr: g.scan });
}
function joinLinesOf(frags) {
  if (!frags.length) return '';
  const byLine = []; const sorted = [...frags].sort((a, b) => a.y - b.y);
  for (const f of sorted) { const l = byLine.find((x) => Math.abs(x.y - f.y) < f.size * 0.5); if (l) l.f.push(f); else byLine.push({ y: f.y, f: [f] }); }
  return byLine.map((l) => joinFrags(l.f)).join(' ').replace(/\s+/g, ' ').replace(/(\w)- (\w)/g, (m, a, b) => (/[a-z]/.test(a) && /[a-z]/.test(b) ? a + b : m)).trim();
}

/* ===================== borderless ("stream") tables ===================== */
function isMulti(l) {
  for (let i = 1; i < l.frags.length; i++) if (l.frags[i].x0 - l.frags[i - 1].x1 >= Math.min(l.frags[i].size, l.frags[i - 1].size) * 0.8) return true;
  return false;
}
function streamTables(lines, usedFr, pageW) {
  const L = lines.map((l, li) => ({ ...l, li, frags: l.frags.filter((f) => !usedFr.has(f)) })).filter((l) => l.frags.length);
  const regions = []; let cur = null;
  const ext = (r) => ({ x0: Math.min(...r.lines.map((l) => l.frags[0].x0)), x1: Math.max(...r.lines.map((l) => l.frags[l.frags.length - 1].x1)) });
  for (const l of L) {
    const multi = isMulti(l);
    if (cur) {
      const prev = cur.lines[cur.lines.length - 1];
      const sz = Math.max(prev.size, l.size);
      const body = median(cur.lines.map((x) => x.size));
      // a single-cell line only belongs to the table when it sits tight under the previous line in the same font size
      const close = l.y > prev.y - sz && (multi ? l.y - prev.y <= sz * 3.0 : l.y - prev.y <= sz * 2.2 && l.size <= body * 1.15);
      const e = ext(cur); const w = l.frags[l.frags.length - 1].x1 - l.frags[0].x0;
      const prose = !multi && (w > Math.max(e.x1 - e.x0, pageW * 0.3) * 0.62 || joinFrags(l.frags).length > 90 || l.frags.some((f) => f.bold && !cur.lines.some((x) => x.frags.some((g) => g.bold))));
      const inside = l.frags[0].x0 >= e.x0 - sz * 2 && l.frags[l.frags.length - 1].x1 <= e.x1 + sz * 4;
      if (close && !prose && (multi || inside)) { cur.lines.push(l); continue; }
      regions.push(cur); cur = null;
    }
    if (multi) cur = { lines: [l] };
  }
  if (cur) regions.push(cur);
  const tables = [];
  for (const reg of regions) {
    let ls = reg.lines;
    if (ls.filter(isMulti).length < 2) continue;
    const isNum = (t) => numericLike(t);
    // header block = leading lines without numbers when the body has numbers
    const numLine = ls.map((l) => l.frags.some((f) => isNum(f.text)));
    const numShare = numLine.filter(Boolean).length / ls.length;
    let hb = 0;
    if (numShare >= 0.35) { while (hb < ls.length && !numLine[hb]) hb++; if (hb > 3 || hb >= ls.length - 1) hb = 0; }
    const body = ls.slice(hb);
    const x0 = Math.min(...ls.map((l) => l.frags[0].x0)) - 1, x1 = Math.max(...ls.map((l) => l.frags[l.frags.length - 1].x1)) + 1;
    let cuts = channels(body, x0, x1);
    if (!cuts.length) continue;
    // trailing lines that only touch the first column are not part of the table (footnotes, totals text)
    while (ls.length > 2 && !isMulti(ls[ls.length - 1]) && ls[ls.length - 1].frags.every((f) => colIndex(cuts, f.x0 + 1) === 0)) ls = ls.slice(0, -1);
    const nC = cuts.length + 1;
    let rows = ls.map((l) => {
      const cells = Array.from({ length: nC }, () => ({ fr: [], span: 1 }));
      for (const f of l.frags) {
        const w = Math.min(f.x1 - f.x0, f.size);
        const c0 = colIndex(cuts, f.x0 + w * 0.4), c1 = Math.max(c0, colIndex(cuts, f.x1 - w * 0.4));
        cells[c0].fr.push(f); if (c1 > c0) cells[c0].span = Math.max(cells[c0].span, c1 - c0 + 1);
      }
      return { l, cells: cells.map((c) => ({ text: joinFrags(c.fr), bold: c.fr.length > 0 && c.fr.every((f) => f.bold), span: c.span, n: c.fr.length })) };
    });
    // anchor columns: filled in most rows that are clearly rows (2+ cells)
    const recRows = rows.slice(hb).filter((r) => r.cells.filter((c) => c.text).length >= 2);
    const fill = new Array(nC).fill(0); recRows.forEach((r) => r.cells.forEach((c, i) => { if (c.text) fill[i]++; }));
    const anchors = new Set(fill.map((v, i) => (v >= recRows.length * 0.6 ? i : -1)).filter((i) => i >= 0));
    // join wrapped lines (no value in any anchor column, text only, tight spacing) to the row above
    const merged = []; const hb0 = hb;
    rows.forEach((r, i) => {
      const prev = merged[merged.length - 1];
      const filled = r.cells.map((c, k) => (c.text ? k : -1)).filter((k) => k >= 0);
      const cont = i > hb0 && prev && !filled.some((k) => anchors.has(k)) && filled.every((k) => !isNum(r.cells[k].text)) &&
        r.l.y - prev.lastY <= Math.max(r.l.size, prev.l.size) * 2.1 && anchors.size > 0;
      const headerCont = i > 0 && i < hb0 && prev && !r.cells.some((c) => c.span > 1) && !prev.cells.some((c) => c.span > 1);
      if ((cont || headerCont) && prev) {
        r.cells.forEach((c, k) => { if (c.text) prev.cells[k].text = (prev.cells[k].text ? prev.cells[k].text + ' ' : '') + c.text; });
        prev.lastY = r.l.y;
        if (headerCont) hb--; // two header lines became one header row
      } else merged.push({ ...r, lastY: r.l.y });
    });
    // empty columns out
    const usedCols = new Array(nC).fill(false); merged.forEach((r) => r.cells.forEach((c, k) => { if (c.text) for (let s = 0; s < c.span; s++) usedCols[Math.min(nC - 1, k + s)] = true; }));
    const keepC = usedCols.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
    if (keepC.length < 2) continue;
    const colX = keepC.map((k) => (k === 0 ? x0 : cuts[k - 1]));
    const outRows = []; const merges = [];
    merged.forEach((r, ri) => {
      const row = keepC.map((k) => ({ text: r.cells[k].text, bold: r.cells[k].bold }));
      keepC.forEach((k, j) => {
        const sp = r.cells[k].span; if (sp <= 1 || !r.cells[k].text) return;
        let end = j; while (end + 1 < keepC.length && keepC[end + 1] < k + sp) end++;
        if (end > j && row.slice(j + 1, end + 1).every((c) => !c.text)) { for (let t = j + 1; t <= end; t++) row[t] = null; merges.push({ r: ri, c: j, rs: 1, cs: end - j + 1 }); }
      });
      outRows.push(row);
    });
    if (outRows.filter((r) => r.filter((c) => c && c.text).length >= 2).length < 2) continue;
    for (const l of ls) for (const f of l.frags) usedFr.add(f);
    tables.push(finishTable({ rows: outRows, merges, colX, top: ls[0].y - ls[0].size, bottom: ls[ls.length - 1].y, header: hb }));
  }
  return tables;
}

function finishTable(t) {
  const isNum = (s) => numericLike(s);
  if (t.header == null) t.header = headerCount(t.rows, isNum);
  else if (t.header === 0) t.header = headerCount(t.rows, isNum);
  t.ncols = t.rows.reduce((a, r) => Math.max(a, r.length), 0);
  return t;
}

/** Page → ordered blocks: { type: 'table', table } | { type: 'text', text, bold, y } */
export function extractPage(lines, rules, pageW, ocr = false) {
  const usedFr = new Set();
  const tables = [];
  for (const g of findGrids(rules || { h: [], v: [] })) { const t = gridTable(g, lines, usedFr); if (t) tables.push(t); }
  tables.push(...streamTables(lines, usedFr, pageW));
  if (ocr) for (const t of tables) t.ocr = true;
  const blocks = tables.map((table) => ({ type: 'table', table, y: table.top }));
  for (const l of lines) {
    const fr = l.frags.filter((f) => !usedFr.has(f)); if (!fr.length) continue;
    // keep wide gaps as separate cells so text-only layouts still land in columns
    const parts = []; let cur = [fr[0]];
    for (let i = 1; i < fr.length; i++) { if (fr[i].x0 - fr[i - 1].x1 >= Math.min(fr[i].size, fr[i - 1].size) * 2.5) { parts.push(cur); cur = [fr[i]]; } else cur.push(fr[i]); }
    parts.push(cur);
    blocks.push({ type: 'text', cells: parts.map((p) => ({ text: joinFrags(p), bold: p.every((f) => f.bold), x: p[0].x0 })), y: l.y - l.size, size: l.size });
  }
  blocks.sort((a, b) => a.y - b.y);
  return blocks;
}

/* ===================== typing & sheets ===================== */
/** Decides per column whether values are numbers or dates and converts them (header rows stay text) */
export function typeTable(t, opts = {}) {
  const typed = opts.values !== 'text';
  const order0 = opts.dateOrder || 'auto';
  const out = t.rows.map((r) => r.map((c) => (c ? { v: c.text, bold: c.bold } : null)));
  if (!typed) return out;
  for (let c = 0; c < t.ncols; c++) {
    const vals = []; for (let r = t.header; r < t.rows.length; r++) { const cell = t.rows[r][c]; if (cell && cell.text) vals.push([r, cell.text]); }
    if (!vals.length) continue;
    // date order for this column: a first part above 12 means day-first, a second part above 12 means month-first
    let order = order0 === 'mdy' ? 'mdy' : 'dmy';
    if (order0 === 'auto') {
      let dmy = 0, mdy = 0;
      for (const [, s] of vals) { const m = s.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/); if (m) { if (+m[1] > 12) dmy++; if (+m[2] > 12) mdy++; } }
      order = mdy > dmy ? 'mdy' : 'dmy';
    }
    const dates = vals.map(([r, s]) => [r, parseDate(s, order)]);
    let nums = vals.map(([r, s]) => [r, parseNumber(s)]);
    if (t.ocr) {
      // OCR sometimes reads the decimal point as a comma ("18,999,99") or drops a space ("1,13,499.51Cr"):
      // when most numbers in the column have the same decimals, read the last separator as the decimal point
      const decs = nums.filter((n) => n[1] && n[1].dec).map((n) => n[1].dec);
      const d = decs.length >= Math.max(2, nums.length * 0.5) ? median(decs) : 0;
      nums = nums.map(([r, p], i) => {
        const raw = vals[i][1].replace(/(\d)(Cr|Dr)$/i, '$1 $2');
        if (p && (!d || p.dec === d)) return [r, p];
        if (d) { const m = raw.match(new RegExp(`^(.*\\d)[.,](\\d{${d}})(\\s*(?:Cr|Dr|%))?$`, 'i')); if (m) { const fixed = parseNumber(m[1].replace(/[.](?=\\d{3}(\\D|$))/g, ',') + '.' + m[2] + (m[3] || '')); if (fixed && fixed.dec === d) return [r, fixed]; } }
        return [r, p || parseNumber(raw)];
      });
    }
    const nd = dates.filter((d) => d[1]).length, nn = nums.filter((d) => d[1]).length;
    if (nd >= vals.length * 0.6 && nd >= nn) {
      for (const [r, d] of dates) if (d) out[r][c] = { ...out[r][c], v: d.v, fmt: d.fmt, display: t.rows[r][c].text };
    } else if (nn >= vals.length * 0.6) {
      for (const [r, p] of nums) if (p) out[r][c] = { ...out[r][c], v: p.v, fmt: numberFormat(p), display: t.rows[r][c].text, num: p };
    }
  }
  return out;
}

/** CSV value: clean numbers (no grouping) & ISO dates for 'typed', otherwise the text exactly as in the PDF */
export function csvValue(cell, typed) {
  if (!cell) return '';
  if (!typed || typeof cell.v !== 'number') return cell.display ?? cell.v ?? '';
  if (cell.num) { const p = cell.num; const v = p.pct ? p.v * 100 : p.v; return (p.dec ? v.toFixed(p.dec) : String(Math.round(v))) + (p.pct ? '%' : ''); }
  // date serial -> ISO
  const ms = Math.round((cell.v - 25569) * 86400000); const d = new Date(ms);
  const iso = d.toISOString(); return /hh|h:mm/.test(cell.fmt || '') ? iso.slice(0, 19).replace('T', ' ') : iso.slice(0, 10);
}
