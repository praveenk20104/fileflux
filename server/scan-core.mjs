/* FileFlux Scan Files – reading & translation service (platform-neutral: uses only fetch / Request / Response).
   Used by: Cloudflare Pages Function (functions/api/scan.js), Netlify (netlify/functions/scan.mjs),
            Vercel (api/scan.js), the Node server (server/scan-server.mjs) and the Vite dev server.

   Why a server: the best reading and translation models for 70 languages (incl. Ol Chiki, Meitei Mayek, Chakma,
   Lepcha, Limbu scripts) are far too large to run in a browser, and their API keys must stay secret.
   Privacy: nothing is stored or logged here – each request is answered and forgotten.

   ENV
     ANTHROPIC_API_KEY      required – Claude reads the pages (vision) and translates
     ANTHROPIC_MODEL        default claude-opus-5-5 (most accurate); e.g. claude-sonnet-5-5 for lower cost
     ANTHROPIC_REVIEW_MODEL model for the second "expert review" pass (default: ANTHROPIC_MODEL)
     GOOGLE_TRANSLATE_KEY   optional – Google Cloud Translation (Basic v2) API key
     TRANSLATE_ENGINE       claude (default) | google | auto  (auto = Google when it supports both languages, else Claude)
     ALLOWED_ORIGINS        optional comma list of sites allowed to call the service (e.g. https://fileflux.pages.dev)
     SCAN_ACCESS_CODE       optional – if set, visitors must enter this code once (protects your API budget)
     MAX_TEXT_CHARS         default 60000 per request · MAX_IMAGE_MB default 8
     SCAN_MOCK=1            test mode: no API calls, deterministic fake answers
   Designed & developed by Praveen Kumar. */
import { LANGUAGES, findLang, langByCode } from '../src/scan/languages.js';

const env0 = (env, k, d = '') => String((env && env[k]) ?? d).trim();
const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

function corsHeaders(req, env) {
  const origin = req.headers.get('origin') || '';
  const allowed = env0(env, 'ALLOWED_ORIGINS').split(',').map((s) => s.trim()).filter(Boolean);
  const h = { 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Access-Code', 'Access-Control-Max-Age': '86400', 'Cross-Origin-Resource-Policy': 'cross-origin', Vary: 'Origin' };
  if (!allowed.length || allowed.includes('*')) h['Access-Control-Allow-Origin'] = origin || '*';
  else if (allowed.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return { h, ok: !allowed.length || allowed.includes('*') || !origin || allowed.includes(origin) || sameOrigin(req, origin) };
}
function sameOrigin(req, origin) { try { return new URL(req.url).origin === origin; } catch { return false; } }

const langLabel = (code) => { const l = findLang(code); return l ? `${l.name} (${l.native}${l.note ? ', ' + l.note : ', ' + l.script + ' script'})` : code; };
const LANG_LIST = LANGUAGES.map((l) => `${l.code} = ${l.name}`).join('; ');

/* ---------------- Claude ---------------- */
async function claude(env, { system, content, tool, maxTokens = 12000, model }) {
  const key = env0(env, 'ANTHROPIC_API_KEY');
  if (!key) throw new HttpError(503, 'The reading & translation service is not configured (ANTHROPIC_API_KEY is missing).');
  const base = env0(env, 'ANTHROPIC_API_URL', 'https://api.anthropic.com').replace(/\/$/, '');
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(base + '/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: model || env0(env, 'ANTHROPIC_MODEL', 'claude-opus-5-5'), max_tokens: maxTokens, temperature: 0, system, tools: [tool], tool_choice: { type: 'tool', name: tool.name }, messages: [{ role: 'user', content }] }),
    });
    if (r.status === 429 || r.status === 529 || r.status >= 500) { lastErr = new HttpError(503, 'The AI service is busy – please try again in a minute.'); await new Promise((res) => setTimeout(res, 1500 * (attempt + 1) ** 2)); continue; }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new HttpError(r.status === 401 || r.status === 403 ? 503 : 502, 'AI service error: ' + (data?.error?.message || r.status));
    if (data.stop_reason === 'max_tokens') throw new HttpError(413, 'This page has too much text for one request – split the document into smaller parts.');
    const use = (data.content || []).find((c) => c.type === 'tool_use');
    if (!use) throw new HttpError(502, 'The AI service returned no result.');
    return use.input;
  }
  throw lastErr;
}

const READ_SYSTEM = `You are an expert document transcriber for Indian and world languages and scripts (including Devanagari, Bengali-Assamese, Gurmukhi, Gujarati, Odia, Tamil, Telugu, Kannada, Malayalam, Perso-Arabic incl. Nastaliq, Ol Chiki, Meitei Mayek, Chakma, Lepcha, Limbu, Tibetan, Latin, Cyrillic, Chinese, Japanese, Korean).
Transcribe the page image EXACTLY as written, in its original language and script – never translate, summarise, correct or complete it.
Keep the reading order and structure as Markdown: # headings, paragraphs separated by a blank line, - lists, 1. numbered lists, and tables as GitHub pipe tables (| a | b |) with every cell in its column.
Keep numbers, dates, amounts, names, codes and punctuation character-for-character. Write [illegible] for text you truly cannot read, and [signature] / [stamp] / [photo] for such marks. Ignore page decoration.
Identify the main language of the text. Use one of these codes when it fits: ${LANG_LIST}. Otherwise use an ISO 639 code.`;
const READ_TOOL = { name: 'transcription', description: 'The exact transcription of the page and its language.', input_schema: { type: 'object', properties: {
  language_code: { type: 'string', description: 'code of the main language' }, language_name: { type: 'string' }, other_languages: { type: 'array', items: { type: 'string' }, description: 'codes of other languages present' },
  script: { type: 'string', description: 'main script, e.g. Devanagari' }, confidence: { type: 'number', description: '0-1, how sure you are about the language' },
  legibility: { type: 'number', description: '0-1, share of the text read with certainty' }, markdown: { type: 'string', description: 'the full transcription as Markdown' } }, required: ['language_code', 'confidence', 'markdown'] } };

const DETECT_TOOL = { name: 'language', description: 'The language of the text.', input_schema: { type: 'object', properties: { language_code: { type: 'string' }, language_name: { type: 'string' }, confidence: { type: 'number' } }, required: ['language_code', 'confidence'] } };

function translateSystem(src, tgt) {
  const t = findLang(tgt);
  return `You are a senior professional translator and native-level writer of ${langLabel(tgt)}. Translate the user's document from ${src === 'auto' ? 'its language (detect it)' : langLabel(src)} into ${langLabel(tgt)}.
Rules:
- Translate everything, completely and faithfully: no omissions, no additions, no explanations, no notes.
- Write natural, correct, idiomatic ${t ? t.name : tgt} in the ${t ? t.script : ''} script that a native reader would use in an official document; use the standard written form${t && /Deva/.test(t.script) && t.code !== 'hi' ? ' of this language (not Hindi)' : ''}.
- Keep the Markdown structure exactly: the same headings, paragraphs, list items and table rows/columns, in the same order. Do not translate Markdown syntax.
- Keep numbers, amounts, dates, codes, IDs, email addresses and URLs exactly as they are. Proper names of people and places: write them in the target script as they are normally written there.
- Keep [illegible], [signature], [stamp], [photo] markers, translated into the target language.
- If a part is already in ${t ? t.name : tgt}, keep it unchanged.`;
}
const TRANSLATE_TOOL = { name: 'translation', description: 'The translated document.', input_schema: { type: 'object', properties: { source_language_code: { type: 'string' }, translation: { type: 'string', description: 'the full translation as Markdown' } }, required: ['translation'] } };
const REVIEW_TOOL = { name: 'final_translation', description: 'The corrected final translation.', input_schema: { type: 'object', properties: { translation: { type: 'string' }, corrections: { type: 'integer', description: 'how many corrections you made' } }, required: ['translation', 'corrections'] } };

/* ---------------- Google Cloud Translation (Basic v2) ---------------- */
let googleLangs = null;
async function googleSupported(env) {
  if (googleLangs) return googleLangs;
  const key = env0(env, 'GOOGLE_TRANSLATE_KEY'); if (!key) return new Set();
  try { const r = await fetch(`${env0(env, 'GOOGLE_API_URL', 'https://translation.googleapis.com')}/language/translate/v2/languages?key=${encodeURIComponent(key)}`); const d = await r.json(); googleLangs = new Set((d.data?.languages || []).map((x) => x.language)); }
  catch { googleLangs = new Set(); }
  return googleLangs;
}
// Translates Markdown text segment by segment so the structure (headings, lists, table cells) is kept exactly
async function googleTranslate(env, text, src, tgt) {
  const key = env0(env, 'GOOGLE_TRANSLATE_KEY');
  const segs = []; const lines = text.split('\n').map((line) => {
    const m = line.match(/^(\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)?)(.*)$/); const prefix = m[1], body = m[2];
    if (/^\s*\|/.test(line)) { const cells = line.split('|'); return { table: cells.map((c) => { if (!c.trim() || /^\s*:?-{3,}:?\s*$/.test(c)) return { raw: c }; segs.push(c.trim()); return { i: segs.length - 1, pad: c.match(/^\s*/)[0], end: c.match(/\s*$/)[0] }; }) }; }
    if (!body.trim()) return { raw: line };
    segs.push(body); return { prefix, i: segs.length - 1 };
  });
  const out = []; const detected = new Map();
  for (let i = 0; i < segs.length; i += 100) {
    const r = await fetch(`${env0(env, 'GOOGLE_API_URL', 'https://translation.googleapis.com')}/language/translate/v2?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: segs.slice(i, i + 100), target: findLang(tgt)?.google || tgt, ...(src && src !== 'auto' ? { source: findLang(src)?.google || src } : {}), format: 'text' }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new HttpError(502, 'Google Translate error: ' + (d?.error?.message || r.status));
    for (const x of d.data.translations) { out.push(x.translatedText); if (x.detectedSourceLanguage) detected.set(x.detectedSourceLanguage, (detected.get(x.detectedSourceLanguage) || 0) + 1); }
  }
  const top = [...detected].sort((a, b) => b[1] - a[1])[0];
  googleTranslate.detected = top ? (findLang(top[0])?.code || top[0]) : null;
  return lines.map((l) => (l.raw !== undefined ? l.raw : l.table ? l.table.map((c) => (c.raw !== undefined ? c.raw : c.pad + out[c.i] + c.end)).join('|') : l.prefix + out[l.i])).join('\n');
}

/* ---------------- actions ---------------- */
async function actRead(env, b) {
  if (!b.image || typeof b.image !== 'string') throw new HttpError(400, 'No page image.');
  const maxMb = +env0(env, 'MAX_IMAGE_MB', '8');
  if (b.image.length * 0.75 > maxMb * 1048576) throw new HttpError(413, 'The page image is too large.');
  const media = /^image\/(jpeg|png|webp|gif)$/.test(b.mediaType) ? b.mediaType : 'image/jpeg';
  if (env0(env, 'SCAN_MOCK') === '1') return { markdown: '# नमूना पत्र\n\nयह एक परीक्षण दस्तावेज़ है। कुल राशि ₹1,250.00 है।\n\n| नाम | शहर |\n| --- | --- |\n| प्रवीण | पटना |', language: 'hi', languageName: 'Hindi', confidence: 0.98, legibility: 1, engine: 'mock' };
  const hint = b.hint && b.hint !== 'auto' ? `The document is expected to be in ${langLabel(b.hint)}, but report the language you actually see.` : 'Detect the language yourself.';
  const r = await claude(env, { system: READ_SYSTEM, tool: READ_TOOL, maxTokens: 16000, content: [{ type: 'image', source: { type: 'base64', media_type: media, data: b.image } }, { type: 'text', text: `Transcribe this page exactly. ${hint}` }] });
  const l = findLang(r.language_code);
  return { markdown: String(r.markdown || '').trim(), language: l ? l.code : r.language_code, languageName: l ? l.name : (r.language_name || r.language_code), otherLanguages: r.other_languages || [], confidence: +r.confidence || 0, legibility: r.legibility ?? null, engine: 'claude-vision' };
}
async function actDetect(env, b) {
  const text = String(b.text || '').slice(0, 3000);
  if (!text.trim()) throw new HttpError(400, 'No text.');
  if (env0(env, 'SCAN_MOCK') === '1') return { language: /[ऀ-ॿ]/.test(text) ? 'hi' : 'en', confidence: 0.99 };
  const r = await claude(env, { system: `Identify the main language of the text. Use one of these codes when it fits: ${LANG_LIST}. Be careful to tell apart languages that share a script (e.g. Hindi, Marathi, Nepali, Maithili, Bhojpuri, Awadhi, Sanskrit, Konkani, Dogri, Bodo in Devanagari; Bengali and Assamese; Urdu, Sindhi, Kashmiri, Persian and Arabic).`, tool: DETECT_TOOL, maxTokens: 300, content: [{ type: 'text', text }] });
  const l = findLang(r.language_code);
  return { language: l ? l.code : r.language_code, languageName: l ? l.name : r.language_name, confidence: +r.confidence || 0 };
}
async function actTranslate(env, b) {
  const text = String(b.text || '');
  const maxChars = +env0(env, 'MAX_TEXT_CHARS', '60000');
  if (!text.trim()) return { translation: '', source: b.source || null, engine: 'none' };
  if (text.length > maxChars) throw new HttpError(413, `Too much text in one request (${text.length} characters, limit ${maxChars}).`);
  const tgt = findLang(b.target); if (!tgt) throw new HttpError(400, 'Unknown target language.');
  const src = b.source && b.source !== 'auto' ? b.source : 'auto';
  if (env0(env, 'SCAN_MOCK') === '1') {
    const tag = (l) => (!l.trim() || /^\s*\|?\s*:?-{3}/.test(l) ? l : /^\s*\|/.test(l) ? l.replace(/\|\s*([^|]+?)\s*(?=\|)/g, `| [${tgt.code}] $1 `) : l.replace(/^(\s*(?:#{1,6}\s+|[-*]\s+|\d+\.\s+)?)(.*)$/, `$1[${tgt.code}] $2`));
    return { translation: text.split('\n').map(tag).join('\n'), source: src === 'auto' ? (/[\u0900-\u097f]/.test(text) ? 'hi' : 'en') : src, engine: 'mock', corrections: 0 };
  }
  const mode = env0(env, 'TRANSLATE_ENGINE', 'claude');
  if (mode !== 'claude' && env0(env, 'GOOGLE_TRANSLATE_KEY')) {
    const sup = await googleSupported(env);
    const g = (c) => findLang(c)?.google;
    if (g(tgt.code) && sup.has(g(tgt.code)) && (src === 'auto' || (g(src) && sup.has(g(src))))) {
      const draft = await googleTranslate(env, text, src, tgt.code);
      const source = src === 'auto' ? googleTranslate.detected || 'auto' : src;
      if (!b.review || mode === 'google') return { translation: draft, source, engine: 'google' };
      return review(env, text, draft, source, tgt.code, 'google+claude-review');
    }
    if (mode === 'google') throw new HttpError(400, `Google Translate does not support ${tgt.name} – set TRANSLATE_ENGINE=auto or claude.`);
  }
  const r = await claude(env, { system: translateSystem(src, tgt.code), tool: TRANSLATE_TOOL, maxTokens: 24000, content: [{ type: 'text', text }] });
  const found = findLang(r.source_language_code);
  const source = src !== 'auto' ? src : found ? found.code : r.source_language_code || null;
  if (!b.review) return { translation: r.translation, source, engine: 'claude' };
  return review(env, text, r.translation, source || src, tgt.code, 'claude+review');
}
/** Second pass on its own request (keeps every request short enough for serverless time limits) */
async function actReview(env, b) {
  const original = String(b.text || ''), draft = String(b.draft || '');
  const maxChars = +env0(env, 'MAX_TEXT_CHARS', '60000');
  if (!original.trim() || !draft.trim()) return { translation: draft, corrections: 0, engine: 'none' };
  if (original.length + draft.length > maxChars * 1.6) throw new HttpError(413, 'Too much text in one request.');
  const tgt = findLang(b.target); if (!tgt) throw new HttpError(400, 'Unknown target language.');
  if (env0(env, 'SCAN_MOCK') === '1') return { translation: draft, corrections: 0, engine: 'mock-review' };
  return review(env, original, draft, b.source && b.source !== 'auto' ? b.source : 'auto', tgt.code, 'review');
}
async function review(env, original, draft, src, tgt, engine) {
  const t = findLang(tgt);
  const r = await claude(env, {
    model: env0(env, 'ANTHROPIC_REVIEW_MODEL') || undefined, tool: REVIEW_TOOL, maxTokens: 24000,
    system: `You are the senior reviewer of a professional translation agency, a native speaker of ${langLabel(tgt)} with full command of ${src === 'auto' ? 'the source language' : langLabel(src)}.
Compare the draft translation with the original line by line and return the corrected final translation:
fix every mistranslation, omission, addition, wrong number/date/name, wrong script or dialect, grammar or spelling error and unnatural wording; make it read like it was written by a native ${t ? t.name : tgt} writer.
Keep the Markdown structure identical to the original. If the draft is already perfect, return it unchanged with corrections = 0.`,
    content: [{ type: 'text', text: `ORIGINAL:\n<<<\n${original}\n>>>\n\nDRAFT TRANSLATION:\n<<<\n${draft}\n>>>` }],
  });
  return { translation: r.translation, source: src, engine, corrections: r.corrections ?? null };
}

/** Main entry: handles POST /api/scan */
export async function handleScan(req, env = {}) {
  const { h, ok } = corsHeaders(req, env);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405, h);
  if (!ok) return json({ error: 'This site is not allowed to use the service.' }, 403, h);
  try {
    const len = +(req.headers.get('content-length') || 0);
    if (len > 14 * 1048576) throw new HttpError(413, 'Request too large.');
    const b = await req.json().catch(() => { throw new HttpError(400, 'Invalid request.'); });
    const code = env0(env, 'SCAN_ACCESS_CODE');
    const mock = env0(env, 'SCAN_MOCK') === '1';
    if (b.action === 'config') return json({ ok: true, ready: mock || !!env0(env, 'ANTHROPIC_API_KEY'), needsCode: !!code, engine: mock ? 'mock' : env0(env, 'TRANSLATE_ENGINE', 'claude'), google: !!env0(env, 'GOOGLE_TRANSLATE_KEY'), languages: LANGUAGES.length }, 200, h);
    if (code && req.headers.get('x-access-code') !== code) throw new HttpError(401, 'Access code required.');
    let out;
    if (b.action === 'read') out = await actRead(env, b);
    else if (b.action === 'detect') out = await actDetect(env, b);
    else if (b.action === 'translate') out = await actTranslate(env, b);
    else if (b.action === 'review') out = await actReview(env, b);
    else throw new HttpError(400, 'Unknown action.');
    return json(out, 200, h);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    return json({ error: e instanceof HttpError ? e.message : 'Server error: ' + (e?.message || e) }, status, h);
  }
}
export { langByCode };
