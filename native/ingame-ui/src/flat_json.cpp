#include "flat_json.h"

#include <cctype>
#include <cstdlib>

namespace optishade
{
	namespace
	{
		void skip_space(const std::string &text, size_t &at)
		{
			while (at < text.size() && std::isspace(static_cast<unsigned char>(text[at])))
				++at;
		}

		// Reads a JSON string starting at the opening quote; returns the raw text including quotes.
		bool read_string(const std::string &text, size_t &at, std::string &raw)
		{
			if (at >= text.size() || text[at] != '"')
				return false;
			const size_t start = at++;
			while (at < text.size() && text[at] != '"')
				at += text[at] == '\\' ? 2 : 1;
			if (at >= text.size())
				return false;
			raw = text.substr(start, ++at - start);
			return true;
		}

		// Reads any JSON value as raw text (strings, numbers, literals, nested objects and arrays).
		bool read_value(const std::string &text, size_t &at, std::string &raw)
		{
			skip_space(text, at);
			if (at >= text.size())
				return false;
			if (text[at] == '"')
				return read_string(text, at, raw);
			const size_t start = at;
			if (text[at] == '{' || text[at] == '[')
			{
				int depth = 0;
				do
				{
					if (text[at] == '"')
					{
						std::string ignored;
						if (!read_string(text, at, ignored))
							return false;
						continue;
					}
					if (text[at] == '{' || text[at] == '[') ++depth;
					if (text[at] == '}' || text[at] == ']') --depth;
					++at;
				} while (depth > 0 && at < text.size());
				if (depth != 0)
					return false;
			}
			else
			{
				while (at < text.size() && text[at] != ',' && text[at] != '}' && !std::isspace(static_cast<unsigned char>(text[at])))
					++at;
			}
			raw = text.substr(start, at - start);
			return !raw.empty();
		}

		std::string unquote(const std::string &raw)
		{
			if (raw.size() < 2 || raw.front() != '"' || raw.back() != '"')
				return raw;
			std::string out;
			for (size_t i = 1; i + 1 < raw.size(); ++i)
			{
				if (raw[i] == '\\' && i + 2 < raw.size())
					++i;
				out += raw[i];
			}
			return out;
		}
	}

	bool FlatJson::parse(const std::string &text)
	{
		_fields.clear();
		size_t at = 0;
		skip_space(text, at);
		if (at >= text.size() || text[at] != '{')
			return false;
		++at;
		while (true)
		{
			skip_space(text, at);
			if (at < text.size() && text[at] == '}')
				return true;
			std::string key;
			if (!read_string(text, at, key))
				return false;
			skip_space(text, at);
			if (at >= text.size() || text[at] != ':')
				return false;
			++at;
			std::string value;
			if (!read_value(text, at, value))
				return false;
			_fields.emplace_back(unquote(key), value);
			skip_space(text, at);
			if (at < text.size() && text[at] == ',')
			{
				++at;
				continue;
			}
			skip_space(text, at);
			return at < text.size() && text[at] == '}';
		}
	}

	std::string FlatJson::serialize() const
	{
		std::string out = "{\n";
		for (size_t i = 0; i < _fields.size(); ++i)
			out += "  \"" + _fields[i].first + "\": " + _fields[i].second + (i + 1 < _fields.size() ? ",\n" : "\n");
		return out + "}\n";
	}

	std::optional<std::string> FlatJson::raw(const std::string &key) const
	{
		for (const auto &field : _fields)
			if (field.first == key)
				return field.second;
		return std::nullopt;
	}

	std::optional<long long> FlatJson::integer(const std::string &key) const
	{
		const auto value = raw(key);
		if (!value || value->empty() || !(std::isdigit(static_cast<unsigned char>((*value)[0])) || (*value)[0] == '-'))
			return std::nullopt;
		return std::strtoll(value->c_str(), nullptr, 10);
	}

	std::optional<bool> FlatJson::boolean(const std::string &key) const
	{
		const auto value = raw(key);
		if (value == "true") return true;
		if (value == "false") return false;
		return std::nullopt;
	}

	std::optional<std::string> FlatJson::string(const std::string &key) const
	{
		const auto value = raw(key);
		if (!value || value->empty() || value->front() != '"')
			return std::nullopt;
		return unquote(*value);
	}

	void FlatJson::set_raw(const std::string &key, const std::string &value)
	{
		for (auto &field : _fields)
		{
			if (field.first == key)
			{
				field.second = value;
				return;
			}
		}
		_fields.emplace_back(key, value);
	}

	void FlatJson::set_string(const std::string &key, const std::string &value)
	{
		std::string escaped = "\"";
		for (const char c : value)
		{
			if (c == '"' || c == '\\') escaped += '\\';
			escaped += c;
		}
		set_raw(key, escaped + "\"");
	}
}
