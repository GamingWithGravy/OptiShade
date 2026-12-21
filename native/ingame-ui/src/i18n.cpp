#include "i18n.h"
#include "translations.gen.h"

#include <cstring>
#include <string>
#include <unordered_map>

namespace optishade::i18n
{
	namespace
	{
		const gen::Language *s_language = nullptr; // null: English
		std::unordered_map<std::string, const char *> s_strings;
		std::unordered_map<std::string, const gen::Plural *> s_plurals;

		// CLDR plural categories for whole numbers, for OptiShade's languages.
		enum Form { zero = 0, one, two, few, many, other };
		Form form_for(const char *code, long long n)
		{
			const long long mod10 = n % 10, mod100 = n % 100;
			// Brazilian Portuguese counts 0 like 1 (as French does); European Portuguese doesn't (the rule below).
			if (!std::strcmp(code, "fr") || !std::strcmp(code, "pt-BR"))
				return n == 0 || n == 1 ? one : other;
			if (!std::strcmp(code, "pl"))
				return n == 1 ? one : (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) ? few : many;
			if (!std::strcmp(code, "ru"))
				return (mod10 == 1 && mod100 != 11) ? one : (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) ? few : many;
			if (!std::strcmp(code, "zh-CN") || !std::strcmp(code, "ja") || !std::strcmp(code, "ko"))
				return other;
			return n == 1 ? one : other;
		}
	}

	const char *set_language(const char *code)
	{
		s_language = nullptr;
		s_strings.clear();
		s_plurals.clear();
		if (code)
			for (std::size_t i = 0; i < gen::LANGUAGE_COUNT; ++i)
				if (!std::strcmp(gen::LANGUAGES[i].code, code))
					s_language = &gen::LANGUAGES[i];
		if (!s_language)
			return "en";
		s_strings.reserve(s_language->count);
		for (std::size_t i = 0; i < s_language->count; ++i)
			s_strings.emplace(s_language->strings[i].key, s_language->strings[i].text);
		for (std::size_t i = 0; i < s_language->pluralCount; ++i)
			s_plurals.emplace(s_language->plurals[i].key, &s_language->plurals[i]);
		return s_language->code;
	}

	const char *language() { return s_language ? s_language->code : "en"; }

	const wchar_t *extra_font()
	{
		if (!s_language)
			return nullptr;
		if (!std::strcmp(s_language->code, "zh-CN")) return L"msyh.ttc";
		if (!std::strcmp(s_language->code, "ja")) return L"YuGothM.ttc";
		if (!std::strcmp(s_language->code, "ko")) return L"malgun.ttf";
		return nullptr;
	}
}

using namespace optishade::i18n;

const char *tr(const char *english)
{
	if (!english || s_strings.empty())
		return english;
	const auto found = s_strings.find(english);
	return found == s_strings.end() ? english : found->second;
}

const char *trn(const char *one, const char *other, long long count)
{
	if (s_language)
	{
		const auto found = s_plurals.find(other);
		if (found != s_plurals.end())
		{
			const char *text = found->second->forms[form_for(s_language->code, count)];
			if (!text)
				text = found->second->forms[Form::other];
			if (text)
				return text;
		}
	}
	return count == 1 ? one : other;
}
