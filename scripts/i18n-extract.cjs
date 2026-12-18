'use strict';

// Finds every string marked for translation and writes the English list (packages/i18n/locales/catalogue.json);
// then checks each language's file against it.
//
//   node scripts/i18n-extract.cjs            writes the list, reports what each language is missing
//   node scripts/i18n-extract.cjs --check    the list must be current and every language file valid (tests run this)
//
// Marked strings:
//   JavaScript  t('text', {..})   tn('one', 'other', count, {..})   N_('text')  (N_ only marks: the text is t()'d where shown)
//   C++         tr("text")        trn("one", "other", count)        TR_MARK("text")
// The text must be one literal (no ${}, no "a" "b" joins), so the list matches what the code looks up.

const fs = require('node:fs');
const path = require('node:path');
const { LANGUAGES, LOCALES_DIR, validate } = require('../packages/i18n/src/index.cjs');

const ROOT = path.resolve(__dirname, '..');
const SOURCES = [
  { dir: 'apps', ext: /\.(c?js|html)$/, skip: /[\\/](tests|node_modules)[\\/]|[\\/]i18n\.js$/ },
  { dir: 'packages', ext: /\.c?js$/, skip: /[\\/](tests|node_modules|fixtures|local-demo-systems|local-test-systems)[\\/]|packages[\\/]i18n[\\/]/ },
  { dir: 'native/ingame-ui/src', ext: /\.(cpp|h)$/, skip: /translations\.gen\.cpp$/, cpp: true },
];

function filesIn(dir, ext, skip) {
  const out = [];
  const walk = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (skip.test(full + (entry.isDirectory() ? path.sep : ''))) continue;
      if (entry.isDirectory()) walk(full);
      else if (ext.test(entry.name)) out.push(full);
    }
  };
  walk(path.join(ROOT, dir));
  return out;
}

// Reads one string literal at text[i] (quote included); returns [value, end] or null.
function literal(text, i, cpp) {
  const quote = text[i];
  if (!(quote === '"' || (!cpp && (quote === "'" || quote === '`')))) return null;
  let value = '';
  for (let j = i + 1; j < text.length; j += 1) {
    const ch = text[j];
    if (ch === quote) return [value, j + 1];
    if (quote === '`' && ch === '$' && text[j + 1] === '{') return null;
    if (ch === '\n' && quote !== '`') return null;
    if (ch === '\\') {
      const next = text[j + 1];
      const map = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', '`': '`', 0: '\0' };
      if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(j + 2, j + 6))) { value += String.fromCharCode(Number.parseInt(text.slice(j + 2, j + 6), 16)); j += 5; continue; }
      if (next === 'x' && /^[0-9a-fA-F]{2}$/.test(text.slice(j + 2, j + 4))) { value += String.fromCharCode(Number.parseInt(text.slice(j + 2, j + 4), 16)); j += 3; continue; }
      if (next === '\n') { j += 1; continue; }
      value += map[next] ?? next;
      j += 1;
      continue;
    }
    value += ch;
  }
  return null;
}

const skipSpace = (text, i) => { while (i < text.length && /\s/.test(text[i])) i += 1; return i; };

function extractFrom(file, cpp) {
  const text = fs.readFileSync(file, 'utf8');
  const found = [];
  const problems = [];
  // Fixed text in HTML pages: <x data-i18n>English</x>, attributes named in data-i18n-attrs, and the page title.
  if (/\.html$/.test(file)) {
    const where = path.relative(ROOT, file).replace(/\\/g, '/');
    for (const m of text.matchAll(/<(\w+)\b[^>]*\bdata-i18n\b(?!-)[^>]*>([^<]+)</g)) found.push({ key: m[2].trim(), where });
    for (const m of text.matchAll(/<\w+\b([^>]*\bdata-i18n-attrs="([^"]+)"[^>]*)>/g)) {
      for (const name of m[2].split(/\s+/).filter(Boolean)) {
        const value = new RegExp(`\\b${name}="([^"]*)"`).exec(m[1]);
        if (value && value[1].trim()) found.push({ key: value[1].trim(), where });
      }
    }
    const title = /<title>([^<]+)<\/title>/.exec(text);
    if (title) found.push({ key: title[1].trim(), where });
    return { found, problems };
  }
  const call = cpp ? /\b(tr|trn|TR_MARK)\(/g : /(?<![.\w$])(t|tn|th|thn|N_)\(/g;
  for (let match; (match = call.exec(text));) {
    const name = match[1];
    const lineStart = text.lastIndexOf('\n', match.index) + 1;
    if (cpp && /^\s*#\s*define\b/.test(text.slice(lineStart, match.index))) continue;
    let i = skipSpace(text, match.index + match[0].length);
    const first = literal(text, i, cpp);
    const line = text.slice(0, match.index).split('\n').length;
    const where = `${path.relative(ROOT, file).replace(/\\/g, '/')}:${line}`;
    if (!first) {
      // t(variable) is fine where the text was marked with N_() where it's written; tr(variable) likewise.
      if (name === 'N_' || name === 'TR_MARK') problems.push(`${where}: ${name}() needs one literal`);
      continue;
    }
    if (name === 'tn' || name === 'trn' || name === 'thn') {
      i = skipSpace(text, first[1]);
      if (text[i] !== ',') { problems.push(`${where}: ${name}() needs two literals`); continue; }
      const second = literal(text, skipSpace(text, i + 1), cpp);
      if (!second) { problems.push(`${where}: ${name}()'s plural needs one literal`); continue; }
      found.push({ key: second[0], one: first[0], where, cpp });
    } else {
      const after = skipSpace(text, first[1]);
      if (cpp && text[after] === '"') { problems.push(`${where}: ${name}() text is split into several literals`); continue; }
      found.push({ key: first[0], where, cpp });
    }
  }
  return { found, problems };
}

function buildCatalogue() {
  const strings = {};
  const problems = [];
  for (const source of SOURCES) {
    for (const file of filesIn(source.dir, source.ext, source.skip)) {
      const result = extractFrom(file, Boolean(source.cpp));
      problems.push(...result.problems);
      for (const item of result.found) {
        if (!item.key.trim()) continue;
        const entry = strings[item.key] || (strings[item.key] = { where: [] });
        if (item.one !== undefined) entry.one = item.one;
        if (item.cpp) entry.inGame = true;
        else entry.app = true;
        if (entry.where.length < 4) entry.where.push(item.where);
      }
    }
  }
  const sorted = Object.fromEntries(Object.keys(strings).sort().map((key) => [key, strings[key]]));
  return { catalogue: { note: 'Generated by scripts/i18n-extract.cjs: every string OptiShade shows, in English. Do not edit; translate in <language>.json.', strings: sorted }, problems };
}

function main() {
  const check = process.argv.includes('--check');
  const { catalogue, problems } = buildCatalogue();
  const file = path.join(LOCALES_DIR, 'catalogue.json');
  const text = `${JSON.stringify(catalogue, null, 2)}\n`;
  let failed = problems.length > 0;
  for (const problem of problems) console.error(`  ${problem}`);
  if (check) {
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (current.replace(/\r\n/g, '\n') !== text) { console.error('catalogue.json is out of date: run node scripts/i18n-extract.cjs'); failed = true; }
  } else {
    fs.writeFileSync(file, text);
  }
  const keys = Object.keys(catalogue.strings);
  console.log(`${keys.length} strings (${keys.filter((key) => catalogue.strings[key].inGame).length} in game)`);
  for (const language of LANGUAGES.filter((item) => item.code !== 'en')) {
    const localeFile = path.join(LOCALES_DIR, `${language.code}.json`);
    const data = fs.existsSync(localeFile) ? JSON.parse(fs.readFileSync(localeFile, 'utf8')) : { strings: {} };
    const bad = validate(data.strings, catalogue.strings);
    const missing = keys.filter((key) => !(key in (data.strings || {})));
    console.log(`  ${language.code.padEnd(6)} ${String(keys.length - missing.length).padStart(5)} translated, ${missing.length} missing${bad.length ? `, ${bad.length} PROBLEMS` : ''}`);
    for (const problem of bad.slice(0, 20)) console.error(`     ${problem}`);
    if (bad.length) failed = true;
  }
  if (failed) process.exitCode = 1;
}

if (require.main === module) main();
module.exports = { buildCatalogue, extractFrom, literal };
