/* FileFlux – AI background removal worker.
   ISNet (Apache-2.0) via ONNX Runtime Web (WebGPU when available, otherwise multi-threaded WebAssembly),
   then pro-grade refinement: stray-region cleanup, edge-aware guided filter and colour decontamination
   (blur-fusion foreground estimation, Forte & Pitié 2021) so no halo of the old background is left.
   Designed & developed by Praveen Kumar. */

const SIZE = 1024;
let ortMod = null, sessP = null, sessKey = '';

/** downloads the model – one URL, or several parts that are joined in order */
async function loadModel(urls) {
  urls = Array.isArray(urls) ? urls : [urls];
  const parts = []; let got = 0; let total = 0;
  for (let k = 0; k < urls.length; k++) {
    const res = await fetch(urls[k]);
    if (!res.ok) throw new Error('model download failed (HTTP ' + res.status + ')');
    const len = +res.headers.get('content-length') || 0;
    if (k === 0 && len) total = len * urls.length; // parts are the same size
    if (!res.body) { const u = new Uint8Array(await res.arrayBuffer()); parts.push(u); got += u.length; continue; }
    const rd = res.body.getReader();
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      parts.push(value); got += value.length;
      self.postMessage({ type: 'progress', stage: 'download', p: total ? Math.min(1, got / total) : (k + 0.5) / urls.length });
    }
  }
  const out = new Uint8Array(got); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

async function session(base, modelUrl) {
  const key = base + '|' + [].concat(modelUrl).join(',');
  if (sessP && sessKey === key) return sessP;
  sessKey = key;
  sessP = (async () => {
    let gpu = false;
    try { gpu = !!(self.navigator.gpu && await self.navigator.gpu.requestAdapter()); } catch { gpu = false; }
    ortMod = gpu ? await import('onnxruntime-web/webgpu') : await import('onnxruntime-web/wasm');
    const ort = ortMod.default || ortMod;
    ort.env.wasm.wasmPaths = base + 'vendor/ort/';
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, self.navigator.hardwareConcurrency || 2)) : 1;
    ort.env.logLevel = 'error';
    const model = await loadModel(modelUrl);
    self.postMessage({ type: 'progress', stage: 'start', p: 1 });
    const opts = { graphOptimizationLevel: 'all' };
    if (gpu) {
      try { const s = await ort.InferenceSession.create(model, { ...opts, executionProviders: ['webgpu'] }); return { ort, s, ep: 'webgpu' }; } catch { /* fall back to CPU below */ }
    }
    const s = await ort.InferenceSession.create(model, { ...opts, executionProviders: ['wasm'] });
    return { ort, s, ep: 'wasm' };
  })();
  sessP.catch(() => { sessP = null; sessKey = ''; });
  return sessP;
}

/* ---------- small, fast image maths on Float32Arrays ---------- */
// box blur with edge-normalised averages, radius r, separable running sums: O(N) whatever r is
function boxBlur(src, w, h, r, out = new Float32Array(w * h), tmp = new Float32Array(w * h)) {
  if (r < 1) { out.set(src); return out; }
  for (let y = 0; y < h; y++) {
    const o = y * w; let s = 0; const hi = Math.min(w - 1, r);
    for (let x = 0; x <= hi; x++) s += src[o + x];
    for (let x = 0; x < w; x++) {
      const a = x - r, b = x + r;
      tmp[o + x] = s / (Math.min(w - 1, b) - Math.max(0, a) + 1);
      if (b + 1 < w) s += src[o + b + 1];
      if (a >= 0) s -= src[o + a];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0; const hi = Math.min(h - 1, r);
    for (let y = 0; y <= hi; y++) s += tmp[y * w + x];
    for (let y = 0; y < h; y++) {
      const a = y - r, b = y + r;
      out[y * w + x] = s / (Math.min(h - 1, b) - Math.max(0, a) + 1);
      if (b + 1 < h) s += tmp[(b + 1) * w + x];
      if (a >= 0) s -= tmp[a * w + x];
    }
  }
  return out;
}
function resizeBilinear(src, sw, sh, dw, dh) {
  const out = new Float32Array(dw * dh); const fx = sw / dw, fy = sh / dh;
  for (let y = 0; y < dh; y++) {
    let sy = (y + 0.5) * fy - 0.5; if (sy < 0) sy = 0; const y0 = Math.min(sh - 1, sy | 0), y1 = Math.min(sh - 1, y0 + 1), wy = sy - y0;
    for (let x = 0; x < dw; x++) {
      let sx = (x + 0.5) * fx - 0.5; if (sx < 0) sx = 0; const x0 = Math.min(sw - 1, sx | 0), x1 = Math.min(sw - 1, x0 + 1), wx = sx - x0;
      const a = src[y0 * sw + x0] + (src[y0 * sw + x1] - src[y0 * sw + x0]) * wx;
      const b = src[y1 * sw + x0] + (src[y1 * sw + x1] - src[y1 * sw + x0]) * wx;
      out[y * dw + x] = a + (b - a) * wy;
    }
  }
  return out;
}
/** keep the main subject(s): connected regions ≥ 15 % of the largest one (plus a margin for soft edges) */
function keepMainRegions(m, w, h) {
  const lab = new Int32Array(w * h).fill(-1); const sizes = []; const stack = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (lab[i] !== -1 || m[i] < 0.5) continue;
    const id = sizes.length; let n = 0, sp = 0; stack[sp++] = i; lab[i] = id;
    while (sp) {
      const k = stack[--sp]; n++; const x = k % w;
      if (x + 1 < w && lab[k + 1] === -1 && m[k + 1] >= 0.5) { lab[k + 1] = id; stack[sp++] = k + 1; }
      if (x > 0 && lab[k - 1] === -1 && m[k - 1] >= 0.5) { lab[k - 1] = id; stack[sp++] = k - 1; }
      if (k + w < w * h && lab[k + w] === -1 && m[k + w] >= 0.5) { lab[k + w] = id; stack[sp++] = k + w; }
      if (k - w >= 0 && lab[k - w] === -1 && m[k - w] >= 0.5) { lab[k - w] = id; stack[sp++] = k - w; }
    }
    sizes.push(n);
  }
  if (!sizes.length) return 0;
  const big = Math.max(...sizes);
  const keep = new Float32Array(w * h); let kept = 0;
  for (let i = 0; i < w * h; i++) if (lab[i] >= 0 && sizes[lab[i]] >= big * 0.15) { keep[i] = 1; kept++; }
  // soft edges just outside the kept regions survive; everything far away is removed
  const near = boxBlur(keep, w, h, 8);
  for (let i = 0; i < w * h; i++) if (near[i] <= 0) m[i] = 0;
  return kept / (w * h);
}
/** edge-aware guided filter (He et al.) – snaps the mask to the real edges of the photo */
function guidedFilter(I, p, w, h, r, eps) {
  const N = w * h; const t = new Float32Array(N);
  const mI = boxBlur(I, w, h, r, new Float32Array(N), t), mp = boxBlur(p, w, h, r, new Float32Array(N), t);
  const Ip = new Float32Array(N), II = new Float32Array(N);
  for (let i = 0; i < N; i++) { Ip[i] = I[i] * p[i]; II[i] = I[i] * I[i]; }
  const mIp = boxBlur(Ip, w, h, r, Ip, t), mII = boxBlur(II, w, h, r, II, t);
  const a = new Float32Array(N), b = new Float32Array(N);
  for (let i = 0; i < N; i++) { const v = mII[i] - mI[i] * mI[i]; a[i] = (mIp[i] - mI[i] * mp[i]) / (v + eps); b[i] = mp[i] - a[i] * mI[i]; }
  const ma = boxBlur(a, w, h, r, mIp, t), mb = boxBlur(b, w, h, r, mII, t);
  for (let i = 0; i < N; i++) a[i] = ma[i] * I[i] + mb[i];
  return a;
}
/** colour decontamination: estimate the true foreground colour at soft edges (blur fusion, 2 passes) */
function estimateForeground(rgb, alpha, w, h) {
  const N = w * h; const t = new Float32Array(N);
  const F = [new Float32Array(N), new Float32Array(N), new Float32Array(N)];
  const B = [new Float32Array(N), new Float32Array(N), new Float32Array(N)];
  for (let c = 0; c < 3; c++) { F[c].set(rgb[c]); B[c].set(rgb[c]); }
  const one = new Float32Array(N); for (let i = 0; i < N; i++) one[i] = 1 - alpha[i];
  const big = Math.max(4, Math.round(Math.max(w, h) * 0.045)), small = Math.max(1, Math.round(Math.max(w, h) * 0.003));
  for (const r of [big, small]) {
    const ba = boxBlur(alpha, w, h, r, new Float32Array(N), t);
    const x = new Float32Array(N), bf = new Float32Array(N), bb = new Float32Array(N);
    for (let c = 0; c < 3; c++) {
      for (let i = 0; i < N; i++) x[i] = F[c][i] * alpha[i];
      boxBlur(x, w, h, r, bf, t);
      for (let i = 0; i < N; i++) x[i] = B[c][i] * one[i];
      boxBlur(x, w, h, r, bb, t);
      const I = rgb[c], Fc = F[c], Bc = B[c];
      for (let i = 0; i < N; i++) {
        const fb = bf[i] / (ba[i] + 1e-5), bbv = bb[i] / (1 - ba[i] + 1e-5), a = alpha[i];
        let f = fb + a * (I[i] - a * fb - (1 - a) * bbv);
        Fc[i] = f < 0 ? 0 : f > 1 ? 1 : f;
        if (r === big) Bc[i] = bbv;
      }
    }
  }
  return F;
}

self.onmessage = async (e) => {
  const { id, base, modelUrl, input, work, ww, wh, full, fw, fh } = e.data;
  try {
    const { ort, s, ep } = await session(base, modelUrl);
    // 1. AI mask at 1024 × 1024
    const t = new Float32Array(3 * SIZE * SIZE); const px = input; const mean = [0.485, 0.456, 0.406];
    for (let i = 0, n = SIZE * SIZE; i < n; i++) for (let c = 0; c < 3; c++) t[c * n + i] = px[i * 4 + c] / 255 - mean[c];
    const feeds = { [s.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, SIZE, SIZE]) };
    self.postMessage({ type: 'progress', stage: 'ai', p: 0 });
    const res = await s.run(feeds);
    const raw = await res[s.outputNames[0]].getData();
    let m = new Float32Array(SIZE * SIZE);
    // decisive mask: unsure areas (bits of background) go, the subject stays solid; fine edges come back in the guided filter
    for (let i = 0; i < m.length; i++) { const v = (raw[i] - 0.3) / 0.4; m[i] = v < 0 ? 0 : v > 1 ? 1 : v; }
    self.postMessage({ type: 'progress', stage: 'refine', p: 0 });
    // 2. remove stray bits, keep the subject
    const subj = keepMainRegions(m, SIZE, SIZE);
    if (subj < 0.002) { self.postMessage({ id, ok: true, empty: true, ep }); return; }
    // 3. working resolution: edge refinement + colour decontamination
    m = resizeBilinear(m, SIZE, SIZE, ww, wh);
    const N = ww * wh; const gray = new Float32Array(N); const rgb = [new Float32Array(N), new Float32Array(N), new Float32Array(N)];
    for (let i = 0; i < N; i++) { const r = work[i * 4] / 255, g = work[i * 4 + 1] / 255, b = work[i * 4 + 2] / 255; rgb[0][i] = r; rgb[1][i] = g; rgb[2][i] = b; gray[i] = 0.299 * r + 0.587 * g + 0.114 * b; }
    const rad = Math.max(2, Math.round(Math.max(ww, wh) / 400));
    const a = guidedFilter(gray, m, ww, wh, rad, 1e-3);
    for (let i = 0; i < N; i++) { const v = (a[i] - 0.12) / 0.76; a[i] = v <= 0 ? 0 : v >= 1 ? 1 : v; }
    self.postMessage({ type: 'progress', stage: 'refine', p: 0.5 });
    const F = estimateForeground(rgb, a, ww, wh);
    // 4. full-resolution RGBA: original pixels inside the subject, decontaminated colours on soft edges
    const out = new Uint8ClampedArray(fw * fh * 4); const fx = ww / fw, fy = wh / fh; let cover = 0;
    const same = fw === ww && fh === wh;
    for (let y = 0; y < fh; y++) {
      let sy = (y + 0.5) * fy - 0.5; if (sy < 0) sy = 0; const y0 = Math.min(wh - 1, sy | 0), y1 = Math.min(wh - 1, y0 + 1), wy = sy - y0;
      for (let x = 0; x < fw; x++) {
        const o = (y * fw + x) * 4; let al, k00, k01, k10, k11, wx = 0;
        if (same) { k00 = y * ww + x; al = a[k00]; }
        else {
          let sx = (x + 0.5) * fx - 0.5; if (sx < 0) sx = 0; const x0 = Math.min(ww - 1, sx | 0), x1 = Math.min(ww - 1, x0 + 1); wx = sx - x0;
          k00 = y0 * ww + x0; k01 = y0 * ww + x1; k10 = y1 * ww + x0; k11 = y1 * ww + x1;
          al = (a[k00] * (1 - wx) + a[k01] * wx) * (1 - wy) + (a[k10] * (1 - wx) + a[k11] * wx) * wy;
        }
        if (al <= 0.002) { out[o + 3] = 0; continue; }
        if (al > 0.5) cover++;
        if (al >= 0.985) { out[o] = full[o]; out[o + 1] = full[o + 1]; out[o + 2] = full[o + 2]; out[o + 3] = 255; continue; }
        for (let c = 0; c < 3; c++) {
          const Fc = F[c]; const v = same ? Fc[k00] : (Fc[k00] * (1 - wx) + Fc[k01] * wx) * (1 - wy) + (Fc[k10] * (1 - wx) + Fc[k11] * wx) * wy;
          out[o + c] = v * 255 + 0.5;
        }
        out[o + 3] = al * 255 + 0.5;
      }
    }
    self.postMessage({ id, ok: true, rgba: out, coverage: cover / (fw * fh), ep }, [out.buffer]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message || err) });
  }
};
