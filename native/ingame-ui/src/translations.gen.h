// Made by scripts/i18n-native.cjs from packages/i18n/locales. Do not edit.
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
