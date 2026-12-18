// OptiShade's translator for its windows (launcher, splash, Setup, uninstaller). Loaded before every other script.
// The strings come from the main process through the preload (window.optishadeI18n); a string not translated shows
// in English. Translated text is checked to have no <, > or & the English hasn't, so it is safe inside the pages' HTML.
// The same file is in each window's folder (tests keep the copies identical to packages/i18n/renderer/i18n.js).
(() => {
  'use strict';
  const given = (window.optishadeI18n && window.optishadeI18n.strings) || {};
  const language = (window.optishadeI18n && window.optishadeI18n.language) || 'en';
  const languages = (window.optishadeI18n && window.optishadeI18n.languages) || [{ code: 'en', name: 'English', english: 'English' }];
  const rules = new Intl.PluralRules(language === 'qps' ? 'en' : language);

  const ACCENT = { a: 'á', e: 'é', i: 'í', o: 'ö', u: 'ü', c: 'ç', n: 'ñ', A: 'Á', E: 'É', I: 'Í', O: 'Ö', U: 'Ü', C: 'Ç', N: 'Ñ', y: 'ý', Y: 'Ý' };
  const TOKEN = /(\{[A-Za-z_][A-Za-z0-9_]*\}|%[-+0#]*\d*(?:\.\d+)?(?:hh|h|ll|l|z|I64)?[diouxXeEfgGcsp%]|<[^>]*>|&[a-z]+;)/;
  // Developer-only: about 40% longer and accented, to find text that doesn't fit.
  function pseudo(text) {
    const parts = String(text).split(TOKEN);
    const body = parts.map((part, index) => (index % 2 ? part : part.replace(/[A-Za-z]/g, (ch) => ACCENT[ch] || ch))).join('');
    const letters = String(text).replace(new RegExp(TOKEN.source, 'g'), '').length;
    return `[${body}${'·'.repeat(Math.ceil(letters * 0.4))}]`;
  }
  function fill(text, params) {
    if (!params) return text;
    return text.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, name) => (Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole));
  }
  function look(key) {
    if (language === 'qps') return pseudo(key);
    return Object.prototype.hasOwnProperty.call(given, key) ? given[key] : undefined;
  }
  /** The text in the window's language. */
  function t(text, params) {
    const found = look(text);
    return fill(typeof found === 'string' && found ? found : text, params);
  }
  /** One of a plural's forms: the English key is the "other" form; count is also {count}. */
  function tn(one, other, count, params) {
    const values = Object.assign({ count }, params || {});
    const found = look(other);
    if (found && typeof found === 'object') {
      const form = found[rules.select(count)] || found.other;
      if (typeof form === 'string' && form) return fill(form, values);
    } else if (typeof found === 'string' && found) {
      return fill(found, values);
    }
    return fill(count === 1 ? one : other, values);
  }
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  /**
   * For HTML: the text translated and escaped, then each {name} filled with markup the code made (already safe, such as
   * '<kbd>Insert</kbd>' or an escaped game name). Use t() for plain text, th() where the result goes into innerHTML.
   */
  function th(text, html) {
    const found = look(text);
    const escaped = escapeHtml(typeof found === 'string' && found ? found : text);
    return html ? escaped.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, name) => (Object.prototype.hasOwnProperty.call(html, name) ? String(html[name]) : whole)) : escaped;
  }
  /** th() for a plural: the chosen form escaped, then {count} and the markup filled in. */
  function thn(one, other, count, html) {
    return th(tn(one, other, count, Object.fromEntries(Object.keys(html || {}).map((name) => [name, `{${name}}`]))), Object.assign({ count }, html || {}));
  }
  // Fixed text written in a page's HTML: <x data-i18n>English</x> is translated, and data-i18n-attrs="title aria-label"
  // translates those attributes.
  function translateStatic() {
    for (const el of document.querySelectorAll('[data-i18n]')) if (el.childElementCount === 0) el.textContent = t(el.textContent.trim());
    for (const el of document.querySelectorAll('[data-i18n-attrs]')) {
      for (const name of el.getAttribute('data-i18n-attrs').split(/\s+/).filter(Boolean)) if (el.hasAttribute(name)) el.setAttribute(name, t(el.getAttribute(name)));
    }
    if (document.title) document.title = t(document.title);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', translateStatic, { once: true });
  else translateStatic();
  document.documentElement.lang = language === 'qps' ? 'en' : language;
  window.t = t;
  window.tn = tn;
  window.th = th;
  window.thn = thn;
  window.OptiShadeLanguage = Object.freeze({ code: language, languages: Object.freeze(languages.slice()) });
})();
