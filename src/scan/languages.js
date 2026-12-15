/* FileFlux – languages for Scan Files (shared by the browser and the translation server).
   code: BCP-47 / ISO 639 code · native: name in its own script · script: ISO 15924 · google: Cloud Translation code
   (only where Google has a model; the server re-checks Google's live list before using it).
   Designed & developed by Praveen Kumar. */
const L = (code, name, native, script, group, google = null, dir = 'ltr', note = '') => ({ code, name, native, script, group, google, dir, note });

export const LANGUAGES = [
  // ---- Indian languages: the 22 scheduled languages ----
  L('as', 'Assamese', 'অসমীয়া', 'Beng', 'in', 'as'),
  L('bn', 'Bengali', 'বাংলা', 'Beng', 'in', 'bn'),
  L('brx', 'Bodo', 'बड़ो', 'Deva', 'in', 'brx'),
  L('doi', 'Dogri', 'डोगरी', 'Deva', 'in', 'doi'),
  L('gu', 'Gujarati', 'ગુજરાતી', 'Gujr', 'in', 'gu'),
  L('hi', 'Hindi', 'हिन्दी', 'Deva', 'in', 'hi'),
  L('kn', 'Kannada', 'ಕನ್ನಡ', 'Knda', 'in', 'kn'),
  L('ks', 'Kashmiri', 'کٲشُر', 'Arab', 'in', 'ks', 'rtl', 'Perso-Arabic script'),
  L('gom', 'Konkani', 'कोंकणी', 'Deva', 'in', 'gom'),
  L('mai', 'Maithili', 'मैथिली', 'Deva', 'in', 'mai'),
  L('ml', 'Malayalam', 'മലയാളം', 'Mlym', 'in', 'ml'),
  L('mni', 'Manipuri (Meitei)', 'ꯃꯩꯇꯩꯂꯣꯟ', 'Mtei', 'in', 'mni-Mtei', 'ltr', 'Meitei Mayek script'),
  L('mr', 'Marathi', 'मराठी', 'Deva', 'in', 'mr'),
  L('ne', 'Nepali', 'नेपाली', 'Deva', 'in', 'ne'),
  L('or', 'Odia', 'ଓଡ଼ିଆ', 'Orya', 'in', 'or'),
  L('pa', 'Punjabi', 'ਪੰਜਾਬੀ', 'Guru', 'in', 'pa'),
  L('sa', 'Sanskrit', 'संस्कृतम्', 'Deva', 'in', 'sa'),
  L('sat', 'Santali', 'ᱥᱟᱱᱛᱟᱲᱤ', 'Olck', 'in', 'sat', 'ltr', 'Ol Chiki script'),
  L('sd', 'Sindhi', 'سنڌي', 'Arab', 'in', 'sd', 'rtl', 'Perso-Arabic script'),
  L('ta', 'Tamil', 'தமிழ்', 'Taml', 'in', 'ta'),
  L('te', 'Telugu', 'తెలుగు', 'Telu', 'in', 'te'),
  L('ur', 'Urdu', 'اردو', 'Arab', 'in', 'ur', 'rtl'),
  // ---- other Indian languages ----
  L('anp', 'Angika', 'अंगिका', 'Deva', 'in'),
  L('awa', 'Awadhi', 'अवधी', 'Deva', 'in', 'awa'),
  L('bhb', 'Bhili', 'भीली', 'Deva', 'in'),
  L('bho', 'Bhojpuri', 'भोजपुरी', 'Deva', 'in', 'bho'),
  L('bra', 'Braj', 'ब्रजभाषा', 'Deva', 'in'),
  L('bns', 'Bundeli', 'बुंदेली', 'Deva', 'in'),
  L('ccp', 'Chakma', '𑄌𑄋𑄴𑄟𑄳𑄦', 'Cakm', 'in', null, 'ltr', 'Chakma script'),
  L('hne', 'Chhattisgarhi', 'छत्तीसगढ़ी', 'Deva', 'in', 'hne'),
  L('gbm', 'Garhwali', 'गढ़वाली', 'Deva', 'in'),
  L('gon', 'Gondi', 'गोंडी', 'Deva', 'in', null, 'ltr', 'Devanagari script'),
  L('bgc', 'Haryanvi', 'हरियाणवी', 'Deva', 'in'),
  L('hoc', 'Ho', 'हो', 'Deva', 'in', null, 'ltr', 'Devanagari script (Warang Citi is rarely supported by fonts)'),
  L('kha', 'Khasi', 'Khasi', 'Latn', 'in', 'kha'),
  L('kfa', 'Kodava', 'ಕೊಡವ', 'Knda', 'in', null, 'ltr', 'Kannada script'),
  L('trp', 'Kokborok', 'Kokborok', 'Latn', 'in', 'trp'),
  L('kfy', 'Kumaoni', 'कुमाऊँनी', 'Deva', 'in'),
  L('kru', 'Kurukh', 'कुड़ुख़', 'Deva', 'in'),
  L('lbj', 'Ladakhi', 'ལ་དྭགས་སྐད་', 'Tibt', 'in', null, 'ltr', 'Tibetan script'),
  L('lep', 'Lepcha', 'ᰛᰩᰵᰛᰧᰵᰶ', 'Lepc', 'in', null, 'ltr', 'Lepcha script'),
  L('lif', 'Limbu', 'ᤕᤠᤰᤌᤢᤱ ᤐᤠᤴ', 'Limb', 'in', null, 'ltr', 'Limbu (Sirijonga) script'),
  L('mag', 'Magahi', 'मगही', 'Deva', 'in', 'mag'),
  L('mwr', 'Marwari', 'मारवाड़ी', 'Deva', 'in', 'mwr'),
  L('lus', 'Mizo', 'Mizo ṭawng', 'Latn', 'in', 'lus'),
  L('unr', 'Mundari', 'मुंडारी', 'Deva', 'in'),
  L('new', 'Newari (Nepal Bhasa)', 'नेपाल भाषा', 'Deva', 'in', 'new'),
  L('him', 'Pahari (Himachali)', 'पहाड़ी', 'Deva', 'in'),
  L('raj', 'Rajasthani', 'राजस्थानी', 'Deva', 'in'),
  L('sip', 'Sikkimese (Bhutia)', 'འབྲས་ལྗོངས་སྐད་', 'Tibt', 'in', null, 'ltr', 'Tibetan script'),
  L('srb', 'Sora', 'Sora', 'Latn', 'in', null, 'ltr', 'Latin script (Sorang Sompeng is rarely supported by fonts)'),
  L('tcy', 'Tulu', 'ತುಳು', 'Knda', 'in', 'tcy', 'ltr', 'Kannada script'),
  L('en-IN', 'English (India)', 'English', 'Latn', 'in', 'en'),
  // ---- other countries ----
  L('zh-CN', 'Mandarin Chinese (Simplified)', '中文（简体）', 'Hans', 'world', 'zh-CN'),
  L('es', 'Spanish', 'Español', 'Latn', 'world', 'es'),
  L('en', 'English', 'English', 'Latn', 'world', 'en'),
  L('ar', 'Arabic', 'العربية', 'Arab', 'world', 'ar', 'rtl'),
  L('pt', 'Portuguese', 'Português', 'Latn', 'world', 'pt'),
  L('ru', 'Russian', 'Русский', 'Cyrl', 'world', 'ru'),
  L('ja', 'Japanese', '日本語', 'Jpan', 'world', 'ja'),
  L('tr', 'Turkish', 'Türkçe', 'Latn', 'world', 'tr'),
  L('vi', 'Vietnamese', 'Tiếng Việt', 'Latn', 'world', 'vi'),
  L('ko', 'Korean', '한국어', 'Kore', 'world', 'ko'),
  L('id', 'Indonesian', 'Bahasa Indonesia', 'Latn', 'world', 'id'),
  L('de', 'German', 'Deutsch', 'Latn', 'world', 'de'),
  L('fr', 'French', 'Français', 'Latn', 'world', 'fr'),
  L('jv', 'Javanese', 'Basa Jawa', 'Latn', 'world', 'jw'),
  L('fa', 'Persian', 'فارسی', 'Arab', 'world', 'fa', 'rtl'),
  L('it', 'Italian', 'Italiano', 'Latn', 'world', 'it'),
  L('ha', 'Hausa', 'Hausa', 'Latn', 'world', 'ha'),
];
export const langByCode = Object.fromEntries(LANGUAGES.map((l) => [l.code, l]));
/** best match for a code the AI or Google returned (e.g. "hin", "hi-IN", "zh", "mni-Mtei") */
export function findLang(code) {
  if (!code) return null;
  const c = String(code).trim();
  if (langByCode[c]) return langByCode[c];
  const lc = c.toLowerCase();
  const alias = { hin: 'hi', ben: 'bn', asm: 'as', guj: 'gu', kan: 'kn', kas: 'ks', kok: 'gom', mal: 'ml', mar: 'mr', nep: 'ne', npi: 'ne', ori: 'or', ory: 'or', pan: 'pa', san: 'sa', snd: 'sd', tam: 'ta', tel: 'te', urd: 'ur', eng: 'en', zh: 'zh-CN', 'zh-hans': 'zh-CN', zho: 'zh-CN', cmn: 'zh-CN', spa: 'es', ara: 'ar', por: 'pt', rus: 'ru', jpn: 'ja', tur: 'tr', vie: 'vi', kor: 'ko', ind: 'id', deu: 'de', ger: 'de', fra: 'fr', fre: 'fr', jav: 'jv', jw: 'jv', fas: 'fa', per: 'fa', ita: 'it', hau: 'ha', 'mni-mtei': 'mni', 'mni-beng': 'mni', 'sat-olck': 'sat', 'sat-latn': 'sat', lus: 'lus', mjz: 'lus', 'en-in': 'en-IN', 'en-us': 'en', 'en-gb': 'en' };
  if (alias[lc]) return langByCode[alias[lc]];
  const base = lc.split(/[-_]/)[0];
  return LANGUAGES.find((l) => l.code.toLowerCase() === base) || (alias[base] ? langByCode[alias[base]] : null);
}
export const RTL_SCRIPTS = new Set(['Arab', 'Hebr']);
/** Script of a text, from its letters (used to pick fonts & direction for any text) */
export function scriptOf(text) {
  const n = {}; let best = 'Latn', bc = 0;
  const R = [[0x0900, 0x097f, 'Deva'], [0x0980, 0x09ff, 'Beng'], [0x0a00, 0x0a7f, 'Guru'], [0x0a80, 0x0aff, 'Gujr'], [0x0b00, 0x0b7f, 'Orya'], [0x0b80, 0x0bff, 'Taml'], [0x0c00, 0x0c7f, 'Telu'], [0x0c80, 0x0cff, 'Knda'], [0x0d00, 0x0d7f, 'Mlym'], [0x0600, 0x06ff, 'Arab'], [0x0750, 0x077f, 'Arab'], [0xfb50, 0xfdff, 'Arab'], [0x0400, 0x04ff, 'Cyrl'], [0x1c50, 0x1c7f, 'Olck'], [0xabc0, 0xabff, 'Mtei'], [0x11100, 0x1114f, 'Cakm'], [0x1c00, 0x1c4f, 'Lepc'], [0x1900, 0x194f, 'Limb'], [0x0f00, 0x0fff, 'Tibt'], [0x3040, 0x30ff, 'Jpan'], [0xac00, 0xd7af, 'Kore'], [0x1100, 0x11ff, 'Kore'], [0x4e00, 0x9fff, 'Hans'], [0x3400, 0x4dbf, 'Hans']];
  for (const ch of String(text).slice(0, 4000)) {
    const cp = ch.codePointAt(0); if (cp < 0x41) continue;
    let s = cp < 0x250 ? 'Latn' : null;
    if (!s) for (const [a, b, sc] of R) if (cp >= a && cp <= b) { s = sc; break; }
    if (!s) continue; n[s] = (n[s] || 0) + 1; if (n[s] > bc) { bc = n[s]; best = s; }
  }
  if (best === 'Hans' && n.Jpan) best = 'Jpan';
  return best;
}
