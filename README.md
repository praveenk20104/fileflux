# FileFlux – private, in-browser file converter

**Designed & developed by [Praveen Kumar](https://praveenjha.netlify.app/)** · Automation & custom automation sheets: **praveenk20104@gmail.com**

FileFlux converts, compresses and resizes documents, images, video, audio, archives and data. It does all of this **inside the visitor's own browser**, using WebAssembly and Web Workers. No file is ever uploaded.

## Why this architecture

| Goal | How FileFlux does it |
|---|---|
| 50,000+ users at the same time without lag | There is no processing server. Every visitor's own device does its own conversion, and the site itself is static files on a CDN. More users means more devices doing the work, not a busier server. |
| 1,000,000+ row spreadsheets in about 2 seconds | A custom byte-level streaming engine (`src/engines/fastsheet.js`) splits CSV→Excel work across **all CPU cores** using joinable compressed blocks, the technique used by parallel compressors like pigz. Excel→CSV streams the sheet XML byte-by-byte, so huge sheets never hit JavaScript string limits. |
| No quality loss | Quality is preserved wherever the format allows it: JPGs are embedded in PDFs untouched, H.264 videos are re-packaged without re-encoding, audio streams are copied when possible, images are resized with Lanczos3, and PNG/JPG→PDF never re-compresses. |
| Privacy | Files never leave the device. There is no backend, no database and no logs. |

### Measured speed (1,000,000 rows × 8 columns, 74 MB CSV)

Measured in headless Chrome on a **2-core cloud VM**. A normal 4–8 core laptop is faster.

| Conversion | Time | Output check |
|---|---|---|
| CSV → Excel (.xlsx, bold frozen header, filters) | ≈ 3.8 s | 1,000,000 rows, opens in Excel / LibreOffice |
| Excel → CSV | ≈ 3.4 s | byte-identical to the original CSV |

Files over Excel's 1,048,576-row limit are automatically split across extra sheets, with the header repeated on each.

## The 50 tools + Scan Files

**1-click recipes:** Photo for online form (any photo → JPG under your KB limit) · iPhone photos → JPG ZIP · Scans → small PDF · PDFs → one numbered, compressed PDF · Video for WhatsApp
**Documents & Office:** Word→PDF · **PDF→Excel / CSV (new)** · PDF→Word (**exact layout: looks identical to the PDF, with editable text**; OCR for scans) · PDF→JPG/PNG · JPG/PNG→PDF · PowerPoint→PDF · Excel→CSV · CSV→Excel · Word/PDF→Text · OCR – image/scan to text (English + Hindi)
**PDF tools:** **Sign PDF (new)** · Merge · Split / extract · Rotate · Watermark (any language) · Page numbers · Protect (AES-256) · Unlock · Compress PDF (incl. black & white and scan mode)
**Images:** HEIC→JPG/PNG (incl. 10-bit) · PNG→JPG · JPG→PNG · JPG/PNG→WebP · JPG/PNG→SVG · TIFF/BMP→JPG/PNG · **Remove background (AI – people, products, animals, objects)** · **Passport / visa photo maker (AI)**
**Video:** MOV/MKV/AVI/WMV→MP4 · Video→GIF · Compress video · Video→MP3/WAV – hardware-accelerated (WebCodecs) with FFmpeg fallback
**Audio:** WAV/FLAC/M4A/OGG/WMA→MP3 · WAV/FLAC→M4A · MP3/M4A→WAV
**Compress & resize:** Compress image (quality or exact KB) · Resize image · Compress PDF · Compress audio
**Archives:** Files/folder→ZIP (**ZIP64: no 4 GB or 65,535-file limit; huge jobs save straight to disk**) · RAR/7Z/TAR/GZ→ZIP
**Data & web:** JSON→CSV · JSON→Excel · CSV→JSON · Excel→JSON · HTML→PDF · Markdown→PDF

### New in this version

**PDF → Excel / CSV** (`src/engines/pdftable.js`, `tablecore.js`, `xlsxwrite.js`)
- Ruled tables: cells come from the drawn grid lines; merged cells (row and column spans) come from missing lines and are written as real Excel merged cells.
- Borderless tables: columns come from white-space channels shared by every row; wrapped text (e.g. long bank narrations) is joined back into its row.
- A table that continues on the next page becomes one table; the repeated header row is removed.
- Numbers and dates become real Excel values that look exactly like the PDF: Indian grouping (1,33,750.00), ₹/$ signs, “Cr/Dr”, (negative) brackets, percentages, dd-mm-yyyy / 15 Jan 2026 dates. Account numbers and codes with leading zeros stay text. Option: keep everything as text.
- Scanned pages and photos: automatic straightening, table lines found in the image and erased before OCR, word-level OCR, decimal-separator check per column.
- Text whose PDF font has no readable character map (common in Indian government PDFs) is re-read with OCR, and only accepted when it agrees with the readable part.
- Output: Excel (bold shaded header, borders, frozen header, filter, column widths) or CSV (one file per table, Excel-friendly UTF-8).

**Sign PDF** (`src/sign/`)
- Draw (pressure/speed-sensitive pen), type (4 handwriting fonts) or upload a photo of your signature. Also initials, date and free text.
- Photo clean-up: lighting and shadows are flattened, paper colour removed, ruled lines / dust / specks removed, ink gets one even colour (own colour, blue or black), cropped and transparent – so on the PDF only the ink shows and the page background stays exactly as it was.
- Place any number of signatures, any number of times, on any page; drag, resize, duplicate, “same spot on every page”.
- The PDF is not re-rendered: signatures are added on top as high-resolution transparent images at the exact position shown (rotated and cropped pages handled). Password-protected PDFs are supported.

**Scan Files** (`/scan-files`, `src/scan/`, `server/scan-core.mjs`)
- Upload photos or PDFs → the text is read → its language is detected → it is translated into one of 70 languages
  (Assamese, Bengali, Bodo, Dogri, Gujarati, Hindi, Kannada, Kashmiri, Konkani, Maithili, Malayalam, Manipuri, Marathi, Nepali, Odia, Punjabi, Sanskrit, Santali, Sindhi, Tamil, Telugu, Urdu, Angika, Awadhi, Bhili, Bhojpuri, Braj, Bundeli, Chakma, Chhattisgarhi, Garhwali, Gondi, Haryanvi, Ho, Khasi, Kodava, Kokborok, Kumaoni, Kurukh, Ladakhi, Lepcha, Limbu, Magahi, Marwari, Mizo, Mundari, Newari, Pahari, Rajasthani, Sikkimese, Sora, Tulu, English, Mandarin Chinese, Spanish, Arabic, Portuguese, Russian, Japanese, Turkish, Vietnamese, Korean, Indonesian, German, French, Javanese, Persian, Italian, Hausa).
- Reading: PDFs with selectable text are read exactly on the device (tables kept). Scans and photos are read by AI vision (every script, incl. Ol Chiki, Meitei Mayek, Chakma, Lepcha, Limbu) – or, if the visitor prefers, on the device (English & Hindi).
- Translation: Claude (default) with an optional second “expert review” pass that compares the translation with the original and fixes errors; optionally Google Cloud Translation for languages it supports.
- Download: Word (.docx, editable, right-to-left for Urdu/Sindhi/Kashmiri/Arabic/Persian), PDF (every script shaped correctly, Noto fonts bundled), text, a two-column “both languages” Word file, and the original text.
- Dashboard: every scan is kept in the visitor's own browser (IndexedDB) – open, compare side by side, translate into more languages, download again, delete.

#### Turning on Scan Files (the translation service)
Reading scans in every script and translating 70 languages needs large AI models, so Scan Files uses a small serverless function
that holds your API key (the key must never be in the website itself). The function is already included for each host:

| Host | File | What to do |
|---|---|---|
| Cloudflare Pages | `functions/api/scan.js` | Pages project → Settings → Environment variables → add `ANTHROPIC_API_KEY` (as a secret) → redeploy |
| Netlify | `netlify/functions/scan.mjs` (routed in `netlify.toml`) | Site configuration → Environment variables → add `ANTHROPIC_API_KEY` → redeploy |
| Vercel | `api/scan.js` | Project → Settings → Environment Variables → add `ANTHROPIC_API_KEY` → redeploy |
| Anywhere else | `server/scan-server.mjs` (+ `server/Dockerfile.scan`) | run it (Docker, Cloud Run, Render, VPS) and set `scanApi` in `public/config.js` to its URL |

Hosting note: Cloudflare Pages (recommended) and Vercel let the function run long enough for big pages. Netlify stops functions after
10 seconds (26 s if raised) – fine for short documents, but for long pages use Cloudflare/Vercel, run `server/scan-server.mjs`, or set a faster
model (`ANTHROPIC_MODEL=claude-sonnet-5-5`).

Get an API key at console.anthropic.com. Optional settings (same place):
`ANTHROPIC_MODEL` (default `claude-opus-5-5`, the most accurate; `claude-sonnet-5-5` costs less), `ANTHROPIC_REVIEW_MODEL`,
`GOOGLE_TRANSLATE_KEY` + `TRANSLATE_ENGINE=auto` (use Google where it supports both languages, Claude elsewhere),
`ALLOWED_ORIGINS` (your site's address), `SCAN_ACCESS_CODE` (visitors must enter a code – protects your budget). Set a monthly spend limit in the
Anthropic console. Locally: put `ANTHROPIC_API_KEY=...` in a `.env` file and run `npm run dev`; `SCAN_MOCK=1` runs without any key (test answers).

**Without the API key it still translates.** If the service is not set up (or is unreachable), Scan Files automatically translates
on the visitor's own device with the browser's built-in translator (Chrome / Edge on computers, Chrome on Android – free, private, no key):
Hindi, Bengali, Marathi, Tamil, Telugu, Kannada, English, Chinese, Spanish, Arabic, Portuguese, Russian, Japanese, Turkish, Vietnamese,
Korean, Indonesian, German, French and Italian (other pairs go via English). The first time, the browser downloads a language pack after
a click. The other languages, and AI reading of scanned pages, need the service – the page says so clearly instead of failing silently.
The AI service gives clearly better translations; the on-device translator is a free fallback.

Privacy: the function stores and logs nothing. PDFs with selectable text never leave the device – only their text is sent for translation.
Scanned pages are sent as images only when “AI reading” is chosen. The dashboard lives only in the visitor's browser.

**About accuracy.** No machine reading or translation is 100 % accurate for every document. FileFlux uses the most accurate approach available
(exact PDF text where it exists, a frontier AI model for scans, a second review pass) and always shows the original next to the translation, so
important documents (legal, medical, financial) can be checked. Languages with few written resources (e.g. Ho, Sora, Kurukh, Gondi, Bhili,
Lepcha, Limbu, Sikkimese) are translated less reliably than the major languages – have a native speaker check those.

### Also built in
- **Tool chaining** – after a conversion, “Continue with →” sends the result straight into the next tool (e.g. HEIC → JPG → compress to 100 KB → ZIP).
- **हिन्दी / English** switch in the header (remembers the choice; Hindi is picked automatically for Hindi browsers).
- **SEO** – every tool has its own pre-rendered page (title, description, canonical URL, structured data) and `sitemap.xml`.
- **Strict security** – Content-Security-Policy without `unsafe-eval`, cross-origin isolation, no third-party scripts.

### Measured accuracy (automated tests, real Chrome)
| Check | Result |
|---|---|
| OCR word accuracy on a skewed, slightly blurred 200-DPI scan | 98.2 % (English 98.3 %, Hindi 97.8 %) |
| Excel → CSV, 1,000,000 rows | byte-identical to the original CSV |
| HEIC decode vs reference decoder | mean pixel difference < 2 / 255 |
| PDF protect | AES-256 (V5 R6); wrong password rejected, right password opens |
| PDF → Word exact layout | Word file rendered back to PDF and compared with the original: same page count and size, every word within ≈ 0.1 pt of its original position, pixel difference 0.2–2.3 % (anti-aliasing); passes the Office Open XML schema check |
| PDF → Word tables | invoice, report and bank-statement tables rebuilt as real Word tables (empty cells, merged cells and right-aligned numbers kept), no false rows |
| PDF compression (default mode) | 16.4 MB → 7.7 MB on a mixed-image test PDF; page appearance changes by 0.38 / 255 on average; CMYK images and transparency masks untouched; text stays selectable |
| ZIP64 | 8.7 GB archive with 70,002 files streamed to disk; every CRC verified by Info-ZIP `unzip -t` and Python |
| Passport photo | head sized to ICAO proportions from 68 face landmarks; tilted heads are levelled automatically |
| Server PDF → Text (Poppler) | Hindi extracted perfectly (“यहाँ है।”) where browser extraction loses ligatures |

## Deploy on Cloudflare Pages (recommended – free, unlimited bandwidth)

Every file in this project is under 25 MB (big engine files and the AI model are stored as parts and joined in the
browser), so it fits Cloudflare Pages' file limit and GitHub's web-upload limit.

1. Put the project on GitHub – easiest with **GitHub Desktop** (it also uploads the hidden `.github` folder).
2. Cloudflare dashboard → **Workers & Pages → Create → Pages → Connect to Git** → pick the repo.
3. Build settings: Framework preset **None**, Build command `npm run build`, Build output directory `dist`.
4. Environment variables: `NODE_VERSION` = `22`, and `SITE_URL` = your final address (e.g. `https://fileflux.pages.dev`
   or `https://www.yourdomain.com`) – used for SEO links and the sitemap.
5. **Save and Deploy.** Your site is live at `https://<project>.pages.dev`.
6. Custom domain: project → **Custom domains → Set up a custom domain**. Every later `git push` redeploys automatically.

`public/_headers` (security + cross-origin isolation for fast video and AI) works on Cloudflare Pages and Netlify as is.
Single-page routing needs no file on Cloudflare; Netlify uses `netlify.toml`, Vercel uses `vercel.json`.

## Deploy on Netlify (5 minutes)

1. Put this folder in a GitHub repository.
2. In Netlify, choose **Add new site → Import from Git** and pick the repository.
   `netlify.toml` already sets the build command (`npm run build`) and the publish folder (`dist`).
3. Deploy. Every tool gets its own URL, for example `/pdf-to-word` and `/compress-image`.

`public/_headers` turns on cross-origin isolation (needed for the multi-threaded video engine), long-term caching and a Content-Security-Policy.

### Deploy without Git

```bash
npm install
npm run build
```
Then drag the `dist` folder onto **app.netlify.com/drop**.

## Deploy on Vercel

`vercel.json` (generated by `scripts/vercel-config.mjs` from `public/_headers`) gives Vercel the same security headers, caching and page routes as Netlify.

1. Push this folder to GitHub.
2. On vercel.com choose **Add New → Project**, import the repository and click **Deploy** (settings are read from `vercel.json`).

Or from a terminal in this folder: `npx vercel --prod` (uploads the source and builds on Vercel).
Do **not** upload the pre-built `dist` folder with the CLI on the Hobby plan – CLI uploads are limited to 100 MB there and `dist` is ~156 MB. Note: Vercel's free Hobby plan is for personal, non-commercial use.

### Tests

`npm test` runs the end-to-end tests below; three more test scripts cover the new features:
`node tests/sign.test.mjs` (signature position on rotated / cropped / landscape pages, measured with Poppler),
`node tests/scan.test.mjs` (Scan Files flow; the service runs in test mode unless `ANTHROPIC_API_KEY` is set),
`node tests/scan-nokey.test.mjs` (a site without the API key: on-device translation, clear messages, no endless waiting).
PDF → Excel accuracy on the test PDFs (`tests/fixtures/pdf_excel_truth.json`): 493 / 493 cells on text PDFs (ruled 2-page statement, borderless report,
merged headers), 262 / 264 cells on the scanned versions.

80+ end-to-end tests drive the real interface in Chrome with real files of every format (`tests/fixtures`) and check the outputs. They also run automatically on GitHub for every push (`.github/workflows/test.yml`).

```bash
npm run build
npm test                     # everything (~10 min, includes 1M-row spreadsheets and video)
npm test -- ocr merge-pdf    # just some tools
```
`tests/serve.mjs` serves `dist/` with the exact Netlify headers, so tests run under the production security policy.

### Settings after deploy
Edit `config.js` in the deployed site (no rebuild needed): Office server URL, optional Sentry DSN or error-report URL (never sends file names or contents), hardware video on/off.

### Run locally

```bash
npm install
npm run dev        # http://localhost:5173
npm run build && npm run preview   # production build on http://localhost:4173
```

## Optional: exact-layout Office server (LibreOffice)

Full deployment guide (Google Cloud Run, Render, any VPS): `server/README.md`.

By default, Word and PowerPoint files are rendered in the browser. Pages look right, but the PDF pages are images, and fonts that aren't installed on the visitor's device are replaced with similar ones.

For **pixel-perfect PDFs with selectable text**, and support for old `.doc` / `.ppt` files, run the included Office server:

```bash
cd server
docker build -t fileflux-office .
docker run -p 8080:8080 -e ALLOWED_ORIGINS=https://your-site.netlify.app fileflux-office
```

Then set its URL in `public/config.js`:

```js
window.FILEFLUX_CONFIG = { officeServer: 'https://convert.your-domain.com' };
```

The server has zero npm dependencies. It gives every job its own LibreOffice profile, so jobs run in parallel safely. It queues work above the CPU count and enforces a size limit and timeout. To handle more load, run more containers behind a load balancer, for example on Google Cloud Run, Render, Fly.io or Railway. Only Word/PowerPoint→PDF uses it; every other tool stays 100% in the browser.

## Honest limits

- **Browser Word / PowerPoint → PDF** pages are high-resolution images, not selectable text. Very complex layouts (text boxes, SmartArt, unusual fonts) can differ slightly. Use the Office server for exact output.
- **PDF → Word** always uses exact layout: every text line is placed in a positioned text frame at the exact spot, size, font and colour, over a picture of the page's graphics and images. It looks the same as the PDF and the text is editable, but long paragraphs don't re-flow when you add words. Text in fonts with a broken text map (some Hindi PDFs), rotated text and pattern-filled text stays inside the picture so it still looks exactly right. If a font used in the PDF isn't installed on the computer opening the .docx, Word substitutes a similar one; positions stay the same, but letter shapes can differ slightly. (The flowing-text and picture-only engines are still in `src/engines/pdf.js` as `layout: 'text' | 'image'` if you ever want to expose them again.)
- **OCR** accuracy depends on the photo: sharp, straight, well-lit pages give ~98 %; handwriting is not supported.
- **Video** uses the device's hardware encoder (WebCodecs) where the browser supports it – about 6× faster – and FFmpeg (WebAssembly) everywhere else, e.g. for AVI/WMV. H.264 sources convert to MP4 instantly without re-encoding.
- **Background removal** uses the ISNet model (Apache-2.0, `models/`) through ONNX Runtime Web – WebGPU when the browser has it, otherwise multi-threaded WebAssembly. After the AI mask, an edge-aware guided filter snaps the cut to the real edges, stray bits of background are removed, and the edge colours are cleaned (colour decontamination), so no halo of the old background is left. The engine starts in a fresh worker and falls back automatically: WebGPU → multi-threaded CPU → single-threaded CPU, so a browser or GPU-driver problem never stops the tool (the engine used is logged in the console as `FileFlux AI engine: …`). The 47 MB model (stored as 3 parts in `models/`) downloads once per visitor and is then cached. Speed: about 1–2 s per photo with a GPU, about 5–8 s on a 2-core laptop without one. Very fine hair on a busy background can still be slightly soft. To serve the model from a CDN instead of your own site, set `bgModelUrl` in `public/config.js`.
- **Stronger PDF compression with Ghostscript** was deliberately not added: Ghostscript is AGPL-licensed, which would force the whole website to be open-sourced. CMYK and special-colour images are therefore kept untouched (exact colours) instead of being converted.
- **SheetJS** (used only for old .xls/.xlsb/.ods and "as shown in Excel" values) is installed from npm at 0.18.5. SheetJS publishes newer versions only on its own site; to upgrade run `npm i https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` (same API).
- Not verifiable from the build environment: testing on real iPhone/Safari, Firefox and opening outputs in Microsoft Office itself – please do a quick manual check after deploying.
- Each browser has its own memory limit. Very large files (several GB) need a desktop computer rather than a phone.

## Project structure

```
index.html              page shell + SEO meta
src/main.js             router, home page, tool page UI
src/tools.js            registry of all 41 tools and their options
src/i18n.js             English / हिन्दी interface text
src/styles.css          design system (light + dark)
src/engines/fastsheet.js  streaming CSV / XLSX / JSON engine + ZIP writer
src/engines/data.js     worker pool, parallel CSV→XLSX
src/engines/image.js    decode (HEIC/TIFF/…), encode, Lanczos resize, SVG tracing
src/engines/pdf.js      PDF→image/text/Word, images→PDF, compress PDF
src/engines/office.js   Word/PPT/HTML/Markdown→PDF, server mode
src/engines/media.js    FFmpeg (WebAssembly) video & audio
src/engines/archive.js  ZIP creation, RAR/7Z→ZIP (libarchive)
src/engines/ocr.js      Tesseract OCR (English + Hindi)
src/engines/pdftools.js merge, split, rotate, watermark, page numbers, protect, unlock
scripts/prerender.mjs   SEO pages + sitemap
tests/                  end-to-end tests, fixtures, Netlify-like server
src/workers/            data + tracing workers
server/                 optional LibreOffice server (Dockerfile)
public/_headers         Netlify headers (COOP/COEP, CSP, caching)
```

---
Need bulk conversions, report pipelines, Excel/Google Sheets automation sheets or workflow bots? **Email praveenk20104@gmail.com** · Portfolio: https://praveenjha.netlify.app/
