'use strict';

// OptiShade's languages: one JSON file per language in ../locales, keyed by the English text. A string not in a file
// shows in English. Used by the launcher, Setup and the uninstaller (main processes, which hand a language's strings to
// their windows), by the packages whose text the launcher shows, and at build time for the in-game menu's tables.
//
// Rules every translation file is checked against (see validate()):
// - the same placeholders as the English ({name}, and printf codes like %d %s %.1f %zu for the in-game menu)
// - no <, > or & unless the English has them, so translated text is always safe inside the launcher's HTML
// - plurals: the English key is the "other" form; the value is a string or {one, few, many, other} (CLDR categories)

const fs = require('node:fs');
const path = require('node:path');

// In the order the picker lists them, each named in its own language. English is the default and the fallback.
const LANGUAGES = Object.freeze([
  { code: 'en', name: 'English', english: 'English' },
  { code: 'de', name: 'Deutsch', english: 'German' },
  { code: 'fr', name: 'Français', english: 'French' },
  { code: 'es', name: 'Español', english: 'Spanish' },
  { code: 'pt-BR', name: 'Português (Brasil)', english: 'Portuguese (Brazil)' },
  { code: 'pt-PT', name: 'Português (Portugal)', english: 'Portuguese (Portugal)' },
  { code: 'it', name: 'Italiano', english: 'Italian' },
  { code: 'pl', name: 'Polski', english: 'Polish' },
  { code: 'nl', name: 'Nederlands', english: 'Dutch' },
  { code: 'ru', name: 'Русский', english: 'Russian' },
  { code: 'tr', name: 'Türkçe', english: 'Turkish' },
  { code: 'zh-CN', name: '简体中文', english: 'Chinese (Simplified)' },
  { code: 'ja', name: '日本語', english: 'Japanese' },
  { code: 'ko', name: '한국어', english: 'Korean' },
]);
// Developer-only: every string made about 40% longer with accented letters, to find text that doesn't fit.
const PSEUDO = 'qps';
const DEFAULT_LANGUAGE = 'en';
const CODES = new Set(LANGUAGES.map((language) => language.code));
const LOCALES_DIR = path.join(__dirname, '..', 'locales');

/** A code from the fixed list (or the developer pseudo-language when allowed); anything else is English. */
function normaliseLanguage(code, { allowPseudo = false } = {}) {
  if (typeof code !== 'string') return DEFAULT_LANGUAGE;
  if (allowPseudo && code === PSEUDO) return PSEUDO;
  return CODES.has(code) ? code : DEFAULT_LANGUAGE;
}

const PLACEHOLDER = /\{[A-Za-z_][A-Za-z0-9_]*\}|%(?:[-+0#]*\d*(?:\.\d+)?(?:hh|h|ll|l|z|I64)?[diouxXeEfgGcsp%])/g;
function placeholders(text) {
  return (String(text).match(PLACEHOLDER) || []).filter((item) => item !== '%%').sort();
}

const ACCENT = { a: 'á', e: 'é', i: 'í', o: 'ö', u: 'ü', c: 'ç', n: 'ñ', A: 'Á', E: 'É', I: 'Í', O: 'Ö', U: 'Ü', C: 'Ç', N: 'Ñ', y: 'ý', Y: 'Ý' };
/** The pseudo-language: accented, bracketed and about 40% longer; placeholders and tags left as they are. */
function pseudo(text) {
  const parts = String(text).split(/(\{[A-Za-z_][A-Za-z0-9_]*\}|%[-+0#]*\d*(?:\.\d+)?(?:hh|h|ll|l|z|I64)?[diouxXeEfgGcsp%]|<[^>]*>|&[a-z]+;)/);
  const body = parts.map((part, index) => (index % 2 ? part : part.replace(/[A-Za-z]/g, (ch) => ACCENT[ch] || ch))).join('');
  const letters = String(text).replace(PLACEHOLDER, '').length;
  return `[${body}${'·'.repeat(Math.ceil(letters * 0.4))}]`;
}

function readLocale(code) {
  if (!CODES.has(code) || code === DEFAULT_LANGUAGE) return {};
  try {
    const data = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, `${code}.json`), 'utf8'));
    return data && typeof data === 'object' && data.strings && typeof data.strings === 'object' ? data.strings : {};
  } catch {
    return {};
  }
}

function fill(text, params) {
  if (!params) return text;
  return text.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, name) => (Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole));
}

/**
 * A translator for one language: t(text, params) and tn(one, other, count, params). The plural key is the English
 * "other" form; count is also available as {count}.
 */
function createTranslator(code, { dictionary = null, allowPseudo = false } = {}) {
  const language = normaliseLanguage(code, { allowPseudo });
  const strings = dictionary || (language === PSEUDO ? {} : readLocale(language));
  const rules = new Intl.PluralRules(language === PSEUDO ? 'en' : language);
  const look = (key) => {
    if (language === PSEUDO) return pseudo(key);
    const found = strings[key];
    return found === undefined ? undefined : found;
  };
  const t = (text, params) => {
    const found = look(text);
    return fill(typeof found === 'string' && found ? found : text, params);
  };
  const tn = (one, other, count, params) => {
    const values = { count, ...(params || {}) };
    const found = look(other);
    if (found && typeof found === 'object') {
      const form = found[rules.select(count)] || found.other;
      if (typeof form === 'string' && form) return fill(form, values);
    } else if (typeof found === 'string' && found) {
      return fill(found, values);
    }
    return fill(count === 1 ? one : other, values);
  };
  return { language, t, tn, strings };
}

// The process's current language, for packages whose text a window shows (planner notes, install errors).
let current = createTranslator(DEFAULT_LANGUAGE);
function setLanguage(code, options) {
  current = createTranslator(code, options);
  return current.language;
}
const t = (text, params) => current.t(text, params);
const tn = (one, other, count, params) => current.tn(one, other, count, params);
const currentLanguage = () => current.language;
const currentStrings = () => current.strings;

/**
 * Checks one language file against the English catalogue. Returns problems as strings.
 * @param {Record<string, string|object>} strings the language's strings
 * @param {Record<string, {plural?: boolean}>} catalogue the English keys (from the extractor)
 */
function validate(strings, catalogue) {
  const problems = [];
  const unsafe = /[<>&]/;
  for (const [key, value] of Object.entries(strings || {})) {
    if (!catalogue[key]) { problems.push(`not in the English: ${JSON.stringify(key).slice(0, 80)}`); continue; }
    const forms = value && typeof value === 'object' ? Object.entries(value) : [['', value]];
    for (const [form, text] of forms) {
      if (typeof text !== 'string') { problems.push(`not text: ${key}${form ? ` (${form})` : ''}`); continue; }
      if (form && !['zero', 'one', 'two', 'few', 'many', 'other'].includes(form)) problems.push(`unknown plural form ${form}: ${key}`);
      // A plural's own forms may leave {count} out (Japanese has one form; "one" may say "a").
      const want = placeholders(key).filter((item) => !(form && item === '{count}'));
      const have = placeholders(text).filter((item) => !(form && item === '{count}'));
      if (want.join('|') !== have.join('|')) problems.push(`placeholders differ in ${JSON.stringify(key).slice(0, 80)}${form ? ` (${form})` : ''}: ${have.join(' ')} vs ${want.join(' ')}`);
      if (unsafe.test(text) && !unsafe.test(key)) problems.push(`<, > or & in ${JSON.stringify(key).slice(0, 80)}`);
    }
  }
  return problems;
}

module.exports = {
  LANGUAGES, PSEUDO, DEFAULT_LANGUAGE, LOCALES_DIR,
  normaliseLanguage, createTranslator, setLanguage, currentLanguage, currentStrings, t, tn, validate, placeholders, pseudo, readLocale,
};
