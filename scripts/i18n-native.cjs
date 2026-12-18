'use strict';

// Makes the in-game menu's translation tables (native/ingame-ui/src/translations.gen.cpp and .h) from the language
// files in packages/i18n/locales: only the strings the menu uses (marked tr()/trn()/TR_MARK() in its C++). Every
// translation is checked first; a file with a placeholder or printf code that differs from the English stops the
// build, so a translation can never hand the menu a bad format string.
//
//   node scripts/i18n-native.cjs        (the menu's build scripts run it)

const fs = require('node:fs');
const path = require('node:path');
const { LANGUAGES, LOCALES_DIR, validate, pseudo } = require('../packages/i18n/src/index.cjs');
const { buildCatalogue } = require('./i18n-extract.cjs');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'native', 'ingame-ui', 'src');

// A C++ string literal with every non-ASCII byte as a three-digit octal escape (never runs into the next character).
function cString(text) {
  let out = '"';
  for (const byte of Buffer.from(text, 'utf8')) {
    if (byte === 0x22) out += '\\"';
    else if (byte === 0x5c) out += '\\\\';
    else if (byte === 0x0a) out += '\\n';
    else if (byte === 0x3f) out += '\\?';
    else if (byte >= 0x20 && byte < 0x7f) out += String.fromCharCode(byte);
    else out += `\\${byte.toString(8).padStart(3, '0')}`;
  }
  return `${out}"`;
}

function generate() {
  const { catalogue, problems } = buildCatalogue();
  if (problems.length) throw new Error(`Strings marked wrongly:\n${problems.join('\n')}`);
  const inGame = Object.fromEntries(Object.entries(catalogue.strings).filter(([, entry]) => entry.inGame));
  const FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'];
  const parts = [];
  const languages = [];
  for (const language of LANGUAGES.filter((item) => item.code !== 'en')) {
    const file = path.join(LOCALES_DIR, `${language.code}.json`);
    const strings = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')).strings || {}) : {};
    const own = Object.fromEntries(Object.entries(strings).filter(([key]) => inGame[key]));
    const bad = validate(own, inGame);
    // The menu passes many strings through printf: a % the English hasn't would be read as a format code.
    for (const [key, value] of Object.entries(own)) {
      for (const text of typeof value === 'string' ? [value] : Object.values(value)) {
        if (typeof text === 'string' && text.replace(/%%/g, '').includes('%') && !key.replace(/%%/g, '').includes('%')) bad.push(`a % the English hasn't in ${JSON.stringify(key).slice(0, 60)}`);
      }
    }
    if (bad.length) throw new Error(`${language.code}: ${bad.join('\n')}`);
    const id = language.code.replace(/[^A-Za-z0-9]/g, '_');
    const plain = Object.entries(own).filter(([key, value]) => typeof value === 'string' && !inGame[key].one);
    const plurals = Object.entries(own).filter(([key]) => inGame[key].one !== undefined);
    parts.push(`static const Text TEXT_${id}[] = {\n${plain.map(([key, value]) => `\t{ ${cString(key)}, ${cString(value)} },`).join('\n') || '\t{ nullptr, nullptr },'}\n};`);
    parts.push(`static const Plural PLURAL_${id}[] = {\n${plurals.map(([key, value]) => {
      const forms = typeof value === 'string' ? { other: value } : value;
      return `\t{ ${cString(key)}, { ${FORMS.map((form) => (typeof forms[form] === 'string' ? cString(forms[form]) : 'nullptr')).join(', ')} } },`;
    }).join('\n') || '\t{ nullptr, { nullptr, nullptr, nullptr, nullptr, nullptr, nullptr } },'}\n};`);
    languages.push(`\t{ ${cString(language.code)}, TEXT_${id}, ${plain.length}, PLURAL_${id}, ${plurals.length} },`);
  }
  // Test builds only: "qps", every string about 40% longer and accented, to find text that doesn't fit.
  {
    const keys = Object.keys(inGame);
    parts.push(`#ifdef OPTISHADE_HARNESS\nstatic const Text TEXT_qps[] = {\n${keys.filter((key) => inGame[key].one === undefined).map((key) => `\t{ ${cString(key)}, ${cString(pseudo(key))} },`).join('\n') || '\t{ nullptr, nullptr },'}\n};\nstatic const Plural PLURAL_qps[] = {\n${keys.filter((key) => inGame[key].one !== undefined).map((key) => `\t{ ${cString(key)}, { nullptr, ${cString(pseudo(inGame[key].one))}, nullptr, nullptr, nullptr, ${cString(pseudo(key))} } },`).join('\n') || '\t{ nullptr, { nullptr, nullptr, nullptr, nullptr, nullptr, nullptr } },'}\n};\n#endif`);
    const plainCount = keys.filter((key) => inGame[key].one === undefined).length;
    languages.push(`#ifdef OPTISHADE_HARNESS\n\t{ "qps", TEXT_qps, ${plainCount}, PLURAL_qps, ${keys.length - plainCount} },\n#endif`);
  }
  const header = `// Made by scripts/i18n-native.cjs from packages/i18n/locales. Do not edit.
#pragma once
#include <cstddef>

namespace optishade::i18n::gen
{
	struct Text { const char *key; const char *text; };
	// forms: zero, one, two, few, many, other (null where the language has no such form)
	struct Plural { const char *key; const char *forms[6]; };
	struct Language { const char *code; const Text *strings; std::size_t count; const Plural *plurals; std::size_t pluralCount; };
	extern const Language LANGUAGES[];
	extern const std::size_t LANGUAGE_COUNT;
}
`;
  const body = `// Made by scripts/i18n-native.cjs from packages/i18n/locales. Do not edit.
#include "translations.gen.h"

namespace optishade::i18n::gen
{
${parts.join('\n\n')}

const Language LANGUAGES[] = {
${languages.join('\n')}
};
const std::size_t LANGUAGE_COUNT = sizeof(LANGUAGES) / sizeof(LANGUAGES[0]);
}
`;
  const write = (name, text) => {
    const file = path.join(OUT, name);
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) fs.writeFileSync(file, text);
  };
  write('translations.gen.h', header);
  write('translations.gen.cpp', body);
  return { strings: Object.keys(inGame).length, languages: languages.length - 1 };
}

if (require.main === module) {
  const result = generate();
  console.log(`in-game translations: ${result.strings} strings, ${result.languages} languages`);
}
module.exports = { generate, cString };
