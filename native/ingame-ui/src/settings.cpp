#include "settings.h"
#include "i18n.h"
#include "theme.h"
#include "joystick.h"

#include <Windows.h>
#include <algorithm>
#include <cstdio>
#include <cwchar>
#include <cwctype>

namespace optishade
{
	namespace
	{
		std::filesystem::path module_path(void *module)
		{
			wchar_t buffer[MAX_PATH * 4] = {};
			const DWORD length = GetModuleFileNameW(static_cast<HMODULE>(module), buffer, static_cast<DWORD>(std::size(buffer)));
			return std::filesystem::path(std::wstring(buffer, length));
		}

		std::wstring read_string(const std::filesystem::path &ini, const wchar_t *section, const wchar_t *name, const wchar_t *fallback)
		{
			wchar_t buffer[1024] = {};
			GetPrivateProfileStringW(section, name, fallback, buffer, static_cast<DWORD>(std::size(buffer)), ini.c_str());
			return buffer;
		}

		// Lists in the preferences file: items separated by '|' (never part of a path or name).
		std::vector<std::wstring> split_list(const std::wstring &text)
		{
			std::vector<std::wstring> items;
			size_t start = 0;
			while (start <= text.size())
			{
				const size_t end = text.find(L'|', start);
				std::wstring item = text.substr(start, end == std::wstring::npos ? std::wstring::npos : end - start);
				if (!item.empty())
					items.push_back(item);
				if (end == std::wstring::npos)
					break;
				start = end + 1;
			}
			return items;
		}

		std::wstring join_list(const std::vector<std::wstring> &items)
		{
			std::wstring text;
			for (const auto &item : items)
				text += (text.empty() ? L"" : L"|") + item;
			return text;
		}

		MenuKey parse_key(const std::wstring &text, MenuKey key = {})
		{
			unsigned int vk = 0, ctrl = 0, shift = 0, alt = 0;
			if (swscanf_s(text.c_str(), L"%u,%u,%u,%u", &vk, &ctrl, &shift, &alt) >= 1 && vk > 0 && (vk < 256 || joystick::is_button(vk)))
			{
				key.vk = vk;
				key.ctrl = ctrl != 0;
				key.shift = shift != 0;
				key.alt = alt != 0;
			}
			return key;
		}
	}

	void Settings::load(void *module)
	{
		// The add-on sits in the OptiShade folder (OptiShade's own effects
		// runtime) or beside the game EXE (the user's own effects mod kept).
		const std::filesystem::path dir = module_path(module).parent_path();
		if (_wcsicmp(dir.filename().c_str(), L"OptiShade") == 0)
		{
			folder = dir;
			exeDir = dir.parent_path();
		}
		else
		{
			folder = dir / L"OptiShade";
			exeDir = dir;
		}
		ini = folder / L"OptiShade.ini";
		prefs = folder / L"OptiShadePrefs.ini";

		// A menu key the user picked wins over the installer's default.
		const MenuKey installed = parse_key(read_string(ini, L"Menu", L"Key", L"45,0,0,0"));
		const MenuKey chosen = parse_key(read_string(prefs, L"Keys", L"Menu", L""), MenuKey { 0 });
		customMenuKey = chosen.assigned();
		installedKey = installed;
		key = customMenuKey ? chosen : installed;
		sharedEffects = GetPrivateProfileIntW(L"Menu", L"SharedEffects", 0, ini.c_str()) != 0;
		{
			const std::wstring maker = read_string(ini, L"Install", L"Card", L"");
			card.clear();
			for (const wchar_t c : maker)
				card += static_cast<char>(c);
		}
		neuralUnavailable = GetPrivateProfileIntW(L"Install", L"Neural", 1, ini.c_str()) == 0;
		accent = std::clamp(static_cast<int>(GetPrivateProfileIntW(L"Appearance", L"Accent", 0, prefs.c_str())), 0, ACCENT_COUNT - 1);
		// The language the launcher chose (it writes this key; the menu never does).
		{
			const std::wstring code = read_string(prefs, L"Appearance", L"Language", L"en");
			std::string narrow;
			for (const wchar_t ch : code)
				if (ch < 128 && (iswalnum(ch) || ch == L'-'))
					narrow.push_back(static_cast<char>(ch));
#ifdef OPTISHADE_HARNESS
			// Test builds: the screenshot tours pick a language without touching the prefs.
			char test[16] = {};
			if (GetEnvironmentVariableA("OPTISHADE_TEST_LANGUAGE", test, sizeof(test)))
				narrow = test;
#endif
			i18n::set_language(narrow.c_str());
		}
		opacity = std::clamp(static_cast<float>(GetPrivateProfileIntW(L"Appearance", L"Opacity", 97, prefs.c_str())) / 100.0f, 0.4f, 1.0f);
		lastPage = std::clamp(static_cast<int>(GetPrivateProfileIntW(L"Menu", L"LastPage", 0, prefs.c_str())), 0, 8);
		windowWidth = static_cast<float>(GetPrivateProfileIntW(L"Window", L"Width", 0, prefs.c_str())) / 10.0f;
		windowHeight = static_cast<float>(GetPrivateProfileIntW(L"Window", L"Height", 0, prefs.c_str())) / 10.0f;
		recoveryKey = parse_key(read_string(prefs, L"Keys", L"Recovery", L"79,1,1,0"), MenuKey { 0 });
		snapshotKey = parse_key(read_string(prefs, L"Keys", L"Snapshot", L""), MenuKey { 0 });
		swapKey = parse_key(read_string(prefs, L"Keys", L"LookSwap", L""), MenuKey { 0 });
		fpsKey = parse_key(read_string(prefs, L"Keys", L"Fps", L""), MenuKey { 0 });
		fpsCycleKey = parse_key(read_string(prefs, L"Keys", L"FpsCycle", L""), MenuKey { 0 });
		frameGenKey = parse_key(read_string(prefs, L"Keys", L"FrameGen", L""), MenuKey { 0 });
		neuralKey = parse_key(read_string(prefs, L"Keys", L"Neural", L""), MenuKey { 0 });
		navigationKey = parse_key(read_string(prefs, L"Keys", L"Navigation", L""), MenuKey { 0 });
		keyboardNavigation = GetPrivateProfileIntW(L"Menu", L"KeyboardNavigation", 0, prefs.c_str()) != 0;
		startupNotice = GetPrivateProfileIntW(L"Menu", L"StartupNotice", 1, prefs.c_str()) != 0;
		ownNotices = GetPrivateProfileIntW(L"Menu", L"Notices", 1, prefs.c_str()) != 0;
		neuralAtStart = GetPrivateProfileIntW(L"Neural", L"StartOn", 0, prefs.c_str()) != 0;
		screenCap = GetPrivateProfileIntW(L"Performance", L"ScreenCap", 0, prefs.c_str()) != 0;
		mfgAdjust = GetPrivateProfileIntW(L"Performance", L"MfgAdjust", 0, prefs.c_str()) != 0;
		fpsLock = std::clamp(static_cast<int>(GetPrivateProfileIntW(L"Performance", L"FpsLock", 0, prefs.c_str())), 0, 500);
		if (fpsLock != 0 && fpsLock < 20)
			fpsLock = 20;
		swapLook1 = read_string(prefs, L"LookSwap", L"Look1", L"");
		swapLook2 = read_string(prefs, L"LookSwap", L"Look2", L"");
		uiScale = static_cast<int>(GetPrivateProfileIntW(L"Appearance", L"Scale", 0, prefs.c_str()));
		if (uiScale != 0)
			uiScale = std::clamp(uiScale, 50, 200);
		editorSplit = std::clamp(static_cast<float>(GetPrivateProfileIntW(L"Editor", L"Split", 42, prefs.c_str())) / 100.0f, 0.18f, 0.7f);
		favouriteLooks = split_list(read_string(prefs, L"Editor", L"FavouriteLooks", L""));
		recentLooks = split_list(read_string(prefs, L"Editor", L"RecentLooks", L""));
		for (const auto &item : split_list(read_string(prefs, L"Editor", L"FavouriteEffects", L"")))
			favouriteEffects.push_back(std::filesystem::path(item).u8string());
		fpsCounter = GetPrivateProfileIntW(L"Monitor", L"Fps", 0, prefs.c_str()) != 0;
		fpsOnly = GetPrivateProfileIntW(L"Monitor", L"FpsOnly", 0, prefs.c_str()) != 0;
		fpsNumber = GetPrivateProfileIntW(L"Monitor", L"FpsNumber", 0, prefs.c_str()) != 0;
		overlayBackground = std::clamp(static_cast<int>(GetPrivateProfileIntW(L"Monitor", L"Background", 0, prefs.c_str())), 0, 2);
		hardwareMonitor = std::clamp(static_cast<int>(GetPrivateProfileIntW(L"Monitor", L"Hardware", 0, prefs.c_str())), 0, 3);
		overlayCorner = std::clamp(static_cast<int>(GetPrivateProfileIntW(L"Monitor", L"Corner", 0, prefs.c_str())), 0, 4);
		overlayX = std::clamp(static_cast<float>(GetPrivateProfileIntW(L"Monitor", L"X", 20, prefs.c_str())) / 1000.0f, 0.0f, 0.98f);
		overlayY = std::clamp(static_cast<float>(GetPrivateProfileIntW(L"Monitor", L"Y", 20, prefs.c_str())) / 1000.0f, 0.0f, 0.98f);
		overlayScale = std::clamp(static_cast<int>(GetPrivateProfileIntW(L"Monitor", L"Scale", 100, prefs.c_str())), 60, 250);
	}

	bool Settings::save(std::wstring &why) const
	{
		// Every entry is checked: a file that can't be written is said, never shown as saved.
		DWORD failed = 0;
		const auto WritePrivateProfileStringW = [&](const wchar_t *section, const wchar_t *key, const wchar_t *value, const wchar_t *file) {
			if (!::WritePrivateProfileStringW(section, key, value, file) && !failed)
				failed = GetLastError() ? GetLastError() : ERROR_WRITE_FAULT;
		};
		// Only the user's own choices; OptiShade.ini belongs to the installer.
		const std::wstring accentText = std::to_wstring(accent);
		const std::wstring opacityText = std::to_wstring(static_cast<int>(opacity * 100.0f + 0.5f));
		remember();
		WritePrivateProfileStringW(L"Appearance", L"Accent", accentText.c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Appearance", L"Opacity", opacityText.c_str(), prefs.c_str());
		// Back to the install's key: the user's own entry is removed.
		WritePrivateProfileStringW(L"Keys", L"Menu", customMenuKey ? key_value(key).c_str() : nullptr, prefs.c_str());
		WritePrivateProfileStringW(L"Keys", L"Recovery", key_value(recoveryKey).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Keys", L"Snapshot", key_value(snapshotKey).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Keys", L"LookSwap", key_value(swapKey).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Keys", L"Fps", key_value(fpsKey).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Keys", L"FpsCycle", key_value(fpsCycleKey).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Keys", L"FrameGen", key_value(frameGenKey).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Keys", L"Neural", key_value(neuralKey).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Keys", L"Navigation", key_value(navigationKey).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Menu", L"KeyboardNavigation", keyboardNavigation ? L"1" : L"0", prefs.c_str());
		WritePrivateProfileStringW(L"Menu", L"StartupNotice", startupNotice ? L"1" : L"0", prefs.c_str());
		WritePrivateProfileStringW(L"Menu", L"Notices", ownNotices ? L"1" : L"0", prefs.c_str());
		WritePrivateProfileStringW(L"Neural", L"StartOn", neuralAtStart ? L"1" : L"0", prefs.c_str());
		WritePrivateProfileStringW(L"Performance", L"ScreenCap", screenCap ? L"1" : L"0", prefs.c_str());
		WritePrivateProfileStringW(L"Performance", L"MfgAdjust", mfgAdjust ? L"1" : L"0", prefs.c_str());
		WritePrivateProfileStringW(L"Performance", L"FpsLock", std::to_wstring(fpsLock).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"LookSwap", L"Look1", swapLook1.c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"LookSwap", L"Look2", swapLook2.c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Appearance", L"Scale", std::to_wstring(uiScale).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Monitor", L"Fps", fpsCounter ? L"1" : L"0", prefs.c_str());
		WritePrivateProfileStringW(L"Monitor", L"FpsOnly", fpsOnly ? L"1" : L"0", prefs.c_str());
		WritePrivateProfileStringW(L"Monitor", L"FpsNumber", fpsNumber ? L"1" : L"0", prefs.c_str());
		WritePrivateProfileStringW(L"Monitor", L"Background", std::to_wstring(overlayBackground).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Monitor", L"Hardware", std::to_wstring(hardwareMonitor).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Monitor", L"Corner", std::to_wstring(overlayCorner).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Monitor", L"X", std::to_wstring(static_cast<int>(overlayX * 1000.0f + 0.5f)).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Monitor", L"Y", std::to_wstring(static_cast<int>(overlayY * 1000.0f + 0.5f)).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Monitor", L"Scale", std::to_wstring(overlayScale).c_str(), prefs.c_str());
		// Back to the default size: the entry goes.
		if (windowWidth <= 0.0f || windowHeight <= 0.0f)
		{
			WritePrivateProfileStringW(L"Window", L"Width", nullptr, prefs.c_str());
			WritePrivateProfileStringW(L"Window", L"Height", nullptr, prefs.c_str());
		}
		else
		{
			const std::wstring width = std::to_wstring(static_cast<int>(windowWidth * 10.0f));
			const std::wstring height = std::to_wstring(static_cast<int>(windowHeight * 10.0f));
			WritePrivateProfileStringW(L"Window", L"Width", width.c_str(), prefs.c_str());
			WritePrivateProfileStringW(L"Window", L"Height", height.c_str(), prefs.c_str());
		}
		// What was written is read back: a folder that quietly keeps another copy (or none) is caught here.
		wchar_t back[32] = {};
		::GetPrivateProfileStringW(L"Appearance", L"Accent", L"", back, 32, prefs.c_str());
		if (!failed && accentText != back)
			failed = ERROR_WRITE_FAULT;
		if (failed)
		{
			wchar_t text[256] = {};
			FormatMessageW(FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS, nullptr, failed, 0, text, 256, nullptr);
			why = text;
			while (!why.empty() && (why.back() == L' ' || why.back() == L'.' || why.back() == 13 || why.back() == 10))
				why.pop_back();
			return false;
		}
		return true;
	}

	void Settings::remember() const
	{
		WritePrivateProfileStringW(L"Menu", L"LastPage", std::to_wstring(lastPage).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Editor", L"Split", std::to_wstring(static_cast<int>(editorSplit * 100.0f + 0.5f)).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Editor", L"FavouriteLooks", join_list(favouriteLooks).c_str(), prefs.c_str());
		WritePrivateProfileStringW(L"Editor", L"RecentLooks", join_list(recentLooks).c_str(), prefs.c_str());
		std::vector<std::wstring> effects;
		for (const auto &item : favouriteEffects)
			effects.push_back(std::filesystem::u8path(item).wstring());
		WritePrivateProfileStringW(L"Editor", L"FavouriteEffects", join_list(effects).c_str(), prefs.c_str());
	}

	bool Settings::same_choices(const Settings &o) const
	{
		const auto key_same = [](const MenuKey &a, const MenuKey &b) { return (!a.assigned() && !b.assigned()) || a == b; };
		// Smaller than what the file keeps isn't a change.
		const auto near_to = [](float a, float b, float step) { return a - b < step && b - a < step; };
		return key_same(key, o.key) && customMenuKey == o.customMenuKey && key_same(recoveryKey, o.recoveryKey) && key_same(snapshotKey, o.snapshotKey) && key_same(swapKey, o.swapKey)
			&& key_same(fpsKey, o.fpsKey) && key_same(fpsCycleKey, o.fpsCycleKey) && key_same(frameGenKey, o.frameGenKey) && key_same(neuralKey, o.neuralKey) && key_same(navigationKey, o.navigationKey)
			&& keyboardNavigation == o.keyboardNavigation && startupNotice == o.startupNotice && ownNotices == o.ownNotices && neuralAtStart == o.neuralAtStart && screenCap == o.screenCap && mfgAdjust == o.mfgAdjust && fpsLock == o.fpsLock && swapLook1 == o.swapLook1 && swapLook2 == o.swapLook2
			&& accent == o.accent && near_to(opacity, o.opacity, 0.005f) && uiScale == o.uiScale && near_to(windowWidth, o.windowWidth, 0.1f) && near_to(windowHeight, o.windowHeight, 0.1f)
			&& fpsCounter == o.fpsCounter && fpsOnly == o.fpsOnly && fpsNumber == o.fpsNumber && overlayBackground == o.overlayBackground && hardwareMonitor == o.hardwareMonitor && overlayCorner == o.overlayCorner && near_to(overlayX, o.overlayX, 0.001f) && near_to(overlayY, o.overlayY, 0.001f) && overlayScale == o.overlayScale;
	}

	void Settings::take_choices(const Settings &other)
	{
		Settings next = other;
		next.lastPage = lastPage;
		next.editorSplit = editorSplit;
		next.favouriteLooks = favouriteLooks;
		next.recentLooks = recentLooks;
		next.favouriteEffects = favouriteEffects;
		*this = next;
	}

	std::wstring key_value(const MenuKey &key)
	{
		if (!key.assigned())
			return L"0,0,0,0";
		return std::to_wstring(key.vk) + L"," + (key.ctrl ? L"1" : L"0") + L"," + (key.shift ? L"1" : L"0") + L"," + (key.alt ? L"1" : L"0");
	}

	std::string key_label(const MenuKey &key)
	{
		if (!key.assigned())
			return tr("Not set");
		if (joystick::is_button(key.vk))
			return joystick::label(key.vk);
		std::string name;
		switch (key.vk)
		{
		case 0x2D: name = "Insert"; break;
		case 0x24: name = "Home"; break;
		case 0x23: name = "End"; break;
		case 0x2E: name = "Delete"; break;
		case 0x21: name = "Page Up"; break;
		case 0x22: name = "Page Down"; break;
		case 0x13: name = "Pause"; break;
		case 0x91: name = "Scroll Lock"; break;
		default:
			if (key.vk >= 0x70 && key.vk <= 0x87) name = "F" + std::to_string(key.vk - 0x6F);
			else if ((key.vk >= '0' && key.vk <= '9') || (key.vk >= 'A' && key.vk <= 'Z')) name = std::string(1, static_cast<char>(key.vk));
			else
			{
				// Windows' own name for the key, in the user's keyboard layout.
				LONG scan = static_cast<LONG>(MapVirtualKeyW(key.vk, MAPVK_VK_TO_VSC)) << 16;
				if ((key.vk >= 0x21 && key.vk <= 0x2E) || key.vk == 0x6F || key.vk == 0x90)
					scan |= 1 << 24; // extended key
				char text[64] = {};
				char fallback[96] = {};
				std::snprintf(fallback, sizeof(fallback), tr("Key %u"), static_cast<unsigned int>(key.vk));
				name = scan && GetKeyNameTextA(scan, text, static_cast<int>(std::size(text))) > 0 ? text : fallback;
			}
		}
		std::string label;
		if (key.ctrl) label += "Ctrl+";
		if (key.shift) label += "Shift+";
		if (key.alt) label += "Alt+";
		return label + name;
	}
}
