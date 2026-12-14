/* FileFlux – loads a big file that is stored as parts (name.part1, name.part2 … + name.parts.json) and joins them.
   Keeps every hosted file under 25 MB (Cloudflare Pages, GitHub web upload). Designed & developed by Praveen Kumar. */
export async function fetchParts(url, onProgress) {
  const m = await fetch(url + '.parts.json');
  if (!m.ok) throw new Error('missing ' + url + '.parts.json (HTTP ' + m.status + ')');
  const { parts, size } = await m.json();
  const bufs = []; let got = 0;
  for (let i = 1; i <= parts; i++) {
    const r = await fetch(`${url}.part${i}`);
    if (!r.ok) throw new Error(`download failed: ${url}.part${i} (HTTP ${r.status})`);
    if (r.body && onProgress) {
      const rd = r.body.getReader();
      for (;;) { const { done, value } = await rd.read(); if (done) break; bufs.push(value); got += value.length; onProgress(size ? Math.min(1, got / size) : (i - 0.5) / parts); }
    } else { const u = new Uint8Array(await r.arrayBuffer()); bufs.push(u); got += u.length; }
  }
  const out = new Uint8Array(got); let o = 0;
  for (const b of bufs) { out.set(b, o); o += b.length; }
  return out;
}
