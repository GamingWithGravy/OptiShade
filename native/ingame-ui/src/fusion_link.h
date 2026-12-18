// Fusion Engine's control interface (its OptiShade patch, optishade_menu_host.cpp):
// allow-listed settings and status, read and written as text.
#pragma once

#include <map>
#include <string>

namespace optishade
{
	struct FusionControl
	{
		unsigned int version;
		int (*get)(const char *key, char *out, int capacity);
		int (*set)(const char *key, const char *value);
		void (*save)();
	};

	class FusionLink
	{
	public:
		explicit FusionLink(const FusionControl *control) : _control(control) {}

		std::string get(const char *key) const
		{
			char buffer[256] = {};
			return _control && _control->get(key, buffer, sizeof(buffer)) >= 0 ? std::string(buffer) : std::string();
		}
		bool get_bool(const char *key) const { return get(key) == "1"; }
		float get_float(const char *key, float fallback = 0.0f) const
		{
			const std::string text = get(key);
			return text.empty() ? fallback : std::strtof(text.c_str(), nullptr);
		}
		int get_int(const char *key, int fallback = 0) const
		{
			const std::string text = get(key);
			return text.empty() ? fallback : std::atoi(text.c_str());
		}
		// Applies at once. What it was when last saved is remembered until Save settings (or Revert).
		bool set(const char *key, const std::string &value) const
		{
			if (!_control)
				return false;
			const std::string before = get(key);
			if (_control->set(key, value.c_str()) != 0)
				return false;
			if (!lasting(key))
				return true;
			const std::string after = get(key);
			const auto known = _unsaved.find(key);
			if (known == _unsaved.end())
			{
				if (after != before)
					_unsaved.emplace(key, before);
			}
			else if (after == known->second)
				_unsaved.erase(known);
			return true;
		}
		bool set(const char *key, bool value) const { return set(key, std::string(value ? "1" : "0")); }
		bool set(const char *key, int value) const { return set(key, std::to_string(value)); }
		bool set(const char *key, float value) const { return set(key, std::to_string(value)); }
		void save() const
		{
			if (_control)
				_control->save();
			_unsaved.clear();
		}
		static bool unsaved() { return !_unsaved.empty(); }
		void revert() const
		{
			const auto before = std::move(_unsaved);
			_unsaved.clear();
			// Twice: one setting can decide what another one means.
			for (int pass = 0; pass < 2 && _control; ++pass)
				for (const auto &[key, value] : before)
					_control->set(key.c_str(), value.c_str());
		}

	private:
		// The before and after view is for looking, not a setting to keep.
		// The screen limit is set again at every start from the menu's own setting, never kept in Fusion Engine's file.
		static bool lasting(const std::string &key) { return key != "nr.compare" && key != "nr.split" && key != "snap.take" && key != "fl.screen"; }
		const FusionControl *_control;
		static inline std::map<std::string, std::string> _unsaved;
	};
}
