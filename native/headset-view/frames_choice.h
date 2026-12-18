// Frames in the headset, and how many: one rule for the headset part (layer.cpp) and the menu (its Performance page).
//
// [Headset] Frames and Multiplier in View.ini when they're saved (the menu's VR tiles save them). Otherwise as OptiMFG
// has it for the flat screen: on wherever OptiMFG is in the game, 4x where its multiplier is fixed at 4x or more, 2x
// otherwise (2x and 3x, following the game, dynamic). The headset's frames are made a half or a quarter at a time, so
// 3x isn't one of them.
#pragma once

#include <cstdlib>
#include <cwchar>
#include <string>

namespace OptiShadeView
{
	struct FramesChoice
	{
		bool on = false;
		int times = 2;
		bool followsOptiMfg = false; // nothing saved: OptiMFG's flat screen choice decides
	};

	// `flat`: 0 where OptiMFG isn't in the game, else the multiplier it has for the flat screen (see optimfg_times).
	inline FramesChoice frames_choice(const wchar_t *savedOn, const wchar_t *savedTimes, int flat)
	{
		const auto unsaved = [](const wchar_t *v) { return !v || !*v || _wcsicmp(v, L"auto") == 0; };
		FramesChoice c;
		c.followsOptiMfg = unsaved(savedOn);
		c.on = c.followsOptiMfg ? flat > 0 : std::wcstol(savedOn, nullptr, 10) == 1;
		c.times = unsaved(savedTimes) ? (flat >= 4 ? 4 : 2) : (std::wcstol(savedTimes, nullptr, 10) == 4 ? 4 : 2);
		return c;
	}

	// OptiMFG's flat screen multiplier from its control file (JSON): the multiplier where the mode is fixed, else 2.
	inline int optimfg_times(const std::string &json)
	{
		const auto value = [&json](const char *key) -> std::string {
			const size_t at = json.find(std::string("\"") + key + "\"");
			if (at == std::string::npos)
				return {};
			size_t from = json.find(':', at);
			if (from == std::string::npos)
				return {};
			++from;
			while (from < json.size() && (json[from] == ' ' || json[from] == '\t' || json[from] == '"'))
				++from;
			size_t to = from;
			while (to < json.size() && json[to] != ',' && json[to] != '"' && json[to] != '}' && json[to] != '\r' && json[to] != '\n')
				++to;
			return json.substr(from, to - from);
		};
		std::string mode = value("mode");
		if (mode.empty())
			mode = value("followGame") == "false" ? "fixed" : "follow";
		const int multiplier = std::atoi(value("multiplier").c_str());
		return mode == "fixed" && multiplier >= 2 ? multiplier : 2;
	}
}
