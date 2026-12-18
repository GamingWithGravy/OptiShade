// Minimal editor for flat JSON objects ({"key": value, ...}). Values are kept
// as raw text so fields this menu doesn't know about survive a rewrite.
#pragma once

#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace optishade
{
	class FlatJson
	{
	public:
		bool parse(const std::string &text);
		std::string serialize() const;

		std::optional<std::string> raw(const std::string &key) const;
		std::optional<long long> integer(const std::string &key) const;
		std::optional<bool> boolean(const std::string &key) const;
		std::optional<std::string> string(const std::string &key) const;

		void set_raw(const std::string &key, const std::string &value);
		void set_integer(const std::string &key, long long value) { set_raw(key, std::to_string(value)); }
		void set_boolean(const std::string &key, bool value) { set_raw(key, value ? "true" : "false"); }
		void set_string(const std::string &key, const std::string &value);

	private:
		std::vector<std::pair<std::string, std::string>> _fields;
	};
}
