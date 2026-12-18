// The in-game menu's languages. The launcher writes the language to OptiShadePrefs.ini [Appearance] Language; the
// strings are compiled into the menu (translations.gen.cpp, made from packages/i18n/locales by
// scripts/i18n-native.cjs), so a language file can't be missing or changed on disk. Anything not translated, and every
// language the host can't draw, shows in English.
#pragma once

#include <cstddef>

namespace optishade::i18n
{
	// "en", "de", ... ; anything else is English. Returns the language in use.
	const char *set_language(const char *code);
	const char *language();
	// The Windows font with this language's characters merged into the menu's fonts (Chinese, Japanese, Korean), or
	// null when Segoe UI and Bahnschrift already have them.
	const wchar_t *extra_font();
}

// The text in the menu's language (the English when it has no translation). The pointer lives as long as the DLL.
const char *tr(const char *english);
// One of a plural's forms, chosen by count with the language's rules; still a printf format where the English is.
const char *trn(const char *one, const char *other, long long count);
// Marks text that is translated later with tr(variable), so the extractor finds it.
#define TR_MARK(text) text
