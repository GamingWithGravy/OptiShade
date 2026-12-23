// Fusion Engine's control interface (its OptiShade patch, optishade_menu_host.cpp):
// allow-listed settings and status, read and written as text.
#pragma once

#include "mfg_guard.h"
#include <cstdlib>
#include <cstring>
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
		// Frames shown for each one the game makes. OptiShade's own frame generation says so itself: the count at the screen
		// needs the game's latency markers, and a game without them (X-Plane) reads 1. Fusion Engine's limit divides by the
		// same number.
		int shown_per_game_frame() const
		{
			const int made = get_bool("fg.active") ? get_int("fg.running", 0) : 0;
			const int counted = get_int("fg.shown", 1);
			return made >= 2 ? made : counted < 1 ? 1 : counted;
		}
		// The game's own frame rate and the one shown, from the menu's count.
		mfgguard::Rates rates(double counted) const
		{
			const bool ownNvidia = get("fg.route") == "dlssg";
			const float presented = ownNvidia ? get_float("fg.presented") : 0.0f;
			return mfgguard::rates(counted, presented > 0.0f ? presented : shown_per_game_frame(), ownNvidia);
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
			const std::string item = item_of(key);
			const std::string before = value_of(item);
			if (_control->set(key, value.c_str()) != 0)
				return false;
			if (!lasting(key))
				return true;
			const std::string after = value_of(item);
			const auto known = _unsaved.find(item);
			if (known == _unsaved.end())
			{
				if (after != before)
					_unsaved.emplace(item, before);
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
			if (!_control)
				return;
			// Each brightness belongs to its own way of measuring: put back while that way is on, then the way itself.
			const std::string mode = get("nr.brightnessMode");
			bool modeMoved = false;
			for (const auto &[item, value] : before)
				if (item.rfind(BRIGHTNESS, 0) == 0)
				{
					_control->set("nr.brightnessMode", item.c_str() + std::strlen(BRIGHTNESS));
					_control->set("nr.brightness", value.c_str());
					modeMoved = true;
				}
			if (modeMoved)
				_control->set("nr.brightnessMode", mode.c_str());
			// Twice: one setting can decide what another one means.
			for (int pass = 0; pass < 2; ++pass)
				for (const auto &[item, value] : before)
				{
					if (item.rfind(BRIGHTNESS, 0) == 0)
						continue;
					if (item == "nr.scale" && value == AUTOMATIC)
						_control->set("nr.scaleAuto", "1");
					else
						_control->set(item.c_str(), value.c_str());
				}
		}

	private:
		// Two keys can be one choice, and one key two: what is remembered until Save settings is the choice.
		//   The model's size: a size, or Automatic (nr.scaleAuto), which reads as a size too.
		//   Brightness: one value for each way of measuring it.
		static constexpr const char *AUTOMATIC = "automatic";
		static constexpr const char *BRIGHTNESS = "nr.brightness@";
		std::string item_of(const std::string &key) const
		{
			if (key == "nr.scaleAuto")
				return "nr.scale";
			if (key == "nr.brightness")
				return BRIGHTNESS + get("nr.brightnessMode");
			return key;
		}
		std::string value_of(const std::string &item) const
		{
			if (item == "nr.scale" && get("nr.scaleAuto") == "1")
				return AUTOMATIC;
			return get(item.rfind(BRIGHTNESS, 0) == 0 ? "nr.brightness" : item.c_str());
		}
		// The before and after view is for looking, not a setting to keep.
		// The screen limit is set again at every start from the menu's own setting, never kept in Fusion Engine's file.
		static bool lasting(const std::string &key) { return key != "nr.compare" && key != "nr.split" && key != "snap.take" && key != "fl.screen"; }
		const FusionControl *_control;
		static inline std::map<std::string, std::string> _unsaved;
	};
}
