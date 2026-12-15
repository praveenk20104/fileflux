/* FileFlux Scan Files – translation & language detection ON THE VISITOR'S DEVICE, with no server and no API key.
   Uses the browser's built-in translator (Chrome / Edge on-device AI: Translator + LanguageDetector APIs).
   Used automatically when the site's AI translation service is not set up (or is unreachable).
   Designed & developed by Praveen Kumar. */
import { findLang, scriptOf } from './languages.js';

// our language code → the browser's code (only languages the built-in translator supports)
const BROWSER = { hi: 'hi', bn: 'bn', kn: 'kn', mr: 'mr', ta: 'ta', te: 'te', en: 'en', 'en-IN': 'en', 'zh-CN': 'zh', es: 'es', ar: 'ar', pt: 'pt', ru: 'ru', ja: 'ja', tr: 'tr', vi: 'vi', ko: 'ko', id: 'id', de: 'de', fr: 'fr', it: 'it' };
export const hasBrowserTranslator = () => typeof self !== 'undefined' && 'Translator' in self;
export const browserCode = (code) => BROWSER[findLang(code)?.code] || null;
export const browserLanguages = () => Object.keys(BROWSER);

/* ---------- language detection without a server ---------- */
const STOP = {
  en: 'the and of to in is for with that on as are this by be from your you have at an or we our will',
  es: 'el la de que y en los las del se por con para una un es su al lo como más',
  pt: 'de que e o a do da em um uma para com não os as dos das se por mais',
  fr: 'le la les de des et en un une est pour que dans qui sur pas au du avec vous',
  de: 'der die das und ist nicht ein eine zu den von mit sich des auf für im dem auch',
  it: 'il la di che e un una per non è sono del della in con si le gli dei',
  id: 'dan yang di ini itu dengan untuk dari tidak ada akan pada juga dalam kami saya',
  tr: 've bir bu da de için ile ne çok olarak gibi daha ama değil en sonra',
  vi: 'và của là có không những được cho các một người này với trong đã',
  jv: 'lan ing kang iku ora karo saka sing dadi kanggo uga wis aku kowe',
  ha: 'da na a ta ya ba su wannan cikin kuma ga shi ne za mai',
};
const SCRIPT_DEFAULT = { Deva: 'hi', Beng: 'bn', Guru: 'pa', Gujr: 'gu', Orya: 'or', Taml: 'ta', Telu: 'te', Knda: 'kn', Mlym: 'ml', Cyrl: 'ru', Hans: 'zh-CN', Jpan: 'ja', Kore: 'ko', Olck: 'sat', Mtei: 'mni', Cakm: 'ccp', Lepc: 'lep', Limb: 'lif', Tibt: 'lbj' };
function heuristicDetect(text) {
  const t = String(text).slice(0, 6000);
  const sc = scriptOf(t);
  if (sc === 'Arab') {
    if (/[ےڈٹںھڑ]/.test(t)) return { code: 'ur', conf: 0.8 };
    if (/[ڻڀٻڄڃ]/.test(t)) return { code: 'sd', conf: 0.75 };
    if (/[پچژگ]/.test(t)) return { code: 'fa', conf: 0.7 };
    return { code: 'ar', conf: 0.75 };
  }
  if (sc === 'Deva') {
    // Marathi and Nepali have tell-tale words; otherwise Hindi
    const mr = (t.match(/(आहे|आहेत|आणि|च्या|मध्ये|नाही)/g) || []).length, ne = (t.match(/(छ|छन्|हुन्छ|गर्न|लागि|भएको)/g) || []).length, hi = (t.match(/(है|हैं|और|के|में|नहीं|की)/g) || []).length;
    if (mr > hi && mr >= ne) return { code: 'mr', conf: 0.7 };
    if (ne > hi && ne > mr) return { code: 'ne', conf: 0.65 };
    return { code: 'hi', conf: hi ? 0.75 : 0.5 };
  }
  if (sc === 'Beng') return { code: /[ৰৱ]/.test(t) ? 'as' : 'bn', conf: 0.75 };
  if (SCRIPT_DEFAULT[sc]) return { code: SCRIPT_DEFAULT[sc], conf: 0.8 };
  const words = t.toLowerCase().match(/\p{L}+/gu) || [];
  let best = 'en', bs = 0;
  for (const [code, list] of Object.entries(STOP)) {
    const set = new Set(list.split(' ')); let n = 0; for (const w of words) if (set.has(w)) n++;
    if (n > bs) { bs = n; best = code; }
  }
  return { code: best, conf: words.length ? Math.min(0.9, 0.4 + bs / words.length) : 0.3 };
}
export async function localDetect(text) {
  if (typeof self !== 'undefined' && 'LanguageDetector' in self) {
    try {
      if ((await self.LanguageDetector.availability()) === 'available') {
        const d = await self.LanguageDetector.create();
        const [top] = await d.detect(String(text).slice(0, 4000)); d.destroy?.();
        const l = top && findLang(top.detectedLanguage);
        if (l && top.confidence >= 0.5) return { code: l.code, conf: top.confidence, how: 'device' };
      }
    } catch { /* fall back to the built-in rules */ }
  }
  return { ...heuristicDetect(text), how: 'device' };
}

/* ---------- the browser's on-device translator ---------- */
const cache = new Map();
export class NeedsClick extends Error {}
/** 'direct' | 'pivot' (via English) | 'no' */
export async function localRoute(src, tgt) {
  if (!hasBrowserTranslator()) return 'no';
  const s = browserCode(src), t = browserCode(tgt);
  if (!s || !t) return 'no';
  if (s === t) return 'direct';
  try { if ((await self.Translator.availability({ sourceLanguage: s, targetLanguage: t })) !== 'unavailable') return 'direct'; } catch { /* check the pivot */ }
  if (s !== 'en' && t !== 'en') {
    try {
      const a = await self.Translator.availability({ sourceLanguage: s, targetLanguage: 'en' }), b = await self.Translator.availability({ sourceLanguage: 'en', targetLanguage: t });
      if (a !== 'unavailable' && b !== 'unavailable') return 'pivot';
    } catch { /* not available */ }
  }
  return 'no';
}
/** Call at the very start of a click handler: the browser only downloads language packs right after a click. */
export function warmUp(src, tgt, onP) {
  if (!hasBrowserTranslator()) return;
  const s = browserCode(src), t = browserCode(tgt); if (!s || !t || s === t) return;
  for (const [a, b] of s !== 'en' && t !== 'en' ? [[s, t], [s, 'en'], ['en', t]] : [[s, t]]) get(a, b, onP).catch(() => {});
}
// a language-pack download that stops making progress must not freeze the page
const STALL = () => (typeof self !== 'undefined' && self.__ffTranslatorStallMs) || 45000;
function watchdog(promise, msg, onTick) {
  return new Promise((res, rej) => {
    let timer; const arm = () => { clearTimeout(timer); timer = setTimeout(() => rej(new Error(msg)), STALL()); };
    onTick(arm); arm();
    promise.then((v) => { clearTimeout(timer); res(v); }, (e) => { clearTimeout(timer); rej(e); });
  });
}
function get(s, t, onP) {
  const key = s + '>' + t;
  if (!cache.has(key)) {
    let tick = () => {};
    const created = self.Translator.create({ sourceLanguage: s, targetLanguage: t, monitor(m) { m.addEventListener('downloadprogress', (e) => { tick(); onP?.(`Downloading the ${findLang(t)?.name || t} language pack ${Math.round((e.loaded || 0) * 100)}%`); }); } });
    cache.set(key, watchdog(created, 'The browser could not download its translation language pack. Check the internet connection and try again.', (arm) => { tick = arm; })
      .catch((e) => { cache.delete(key); throw e.name === 'NotAllowedError' ? new NeedsClick('Press “Translate” once more – the browser downloads its language pack only right after a click.') : e; }));
  }
  return cache.get(key);
}
async function translateText(tr, text) {
  if (!text.trim()) return text;
  // keep within the translator's input limit: split long text at sentence ends
  const quota = tr.inputQuota || Infinity;
  const fits = async (s) => { try { return !tr.measureInputUsage || (await tr.measureInputUsage(s)) <= quota; } catch { return s.length < 3000; } };
  const one = (x) => watchdog(tr.translate(x), 'The browser translator stopped responding. Try again.', () => {});
  if (await fits(text)) return one(text);
  const parts = text.split(/(?<=[.!?।॥。！？])\s+/); const out = []; let cur = '';
  for (const p of parts) { if (cur && !(await fits(cur + ' ' + p))) { out.push(await one(cur)); cur = p; } else cur = cur ? cur + ' ' + p : p; }
  if (cur) out.push(await one(cur));
  return out.join(' ');
}
/** Translates Markdown piece by piece so headings, lists and table cells keep their structure */
export async function localTranslateMd(md, src, tgt, onP) {
  const s = browserCode(src), t = browserCode(tgt);
  if (!s || !t) throw new Error('not supported');
  if (s === t) return md;
  const route = await localRoute(src, tgt);
  if (route === 'no') throw new Error('not supported');
  const chain = route === 'pivot' ? [await get(s, 'en', onP), await get('en', t, onP)] : [await get(s, t, onP)];
  const run = async (txt) => { let x = txt; for (const tr of chain) x = await translateText(tr, x); return x; };
  const lines = String(md).split('\n'); const out = [];
  for (const line of lines) {
    if (!line.trim() || /^\s*\|?\s*:?-{3,}/.test(line)) { out.push(line); continue; }
    if (/^\s*\|/.test(line)) { // table row: translate each cell
      const cells = line.split('|');
      out.push((await Promise.all(cells.map(async (c, i) => (i === 0 || i === cells.length - 1 || !c.trim() || /^[\s\d.,%₹$()+\-/:]+$/.test(c) ? c : ' ' + (await run(c.trim())).replace(/\|/g, '\\|') + ' ')))).join('|'));
      continue;
    }
    const m = line.match(/^(\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)?)(.*)$/);
    out.push(m[1] + (await run(m[2])));
  }
  return out.join('\n');
}
