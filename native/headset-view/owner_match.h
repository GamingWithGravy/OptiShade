#pragma once

// Other OpenXR layers that make the headset's frames themselves, by the module's full path in lower case (match data
// for other mods). OFXR Bridge's own file names don't say "ofxr": its folder does ("OFXR Bridge", "ofxr-bridge"), and
// its layer file is XR_APILAYER_XRFrameBridge*.dll; the manifest its tray registers is XR_APILAYER_OFXRBridge_*.json.
// Only whole folder names count, never a user's or game's folder that happens to have the letters in it.
// Shared by the headset view (native/headset-view) and the in-game menu (native/ingame-ui).

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <Windows.h>
#endif
#include <array>
#include <iterator>
#include <string>
#include <string_view>

namespace OptiShadeView
{
inline bool is_other_frame_maker(std::wstring_view lowerPath)
{
	static constexpr std::array<std::wstring_view, 5> folders = { L"ofxr", L"ofxr bridge", L"ofxr-bridge", L"ofxr_bridge", L"ofxrbridge" };
	const size_t slash = lowerPath.find_last_of(L"\\/");
	const std::wstring_view file = slash == std::wstring_view::npos ? lowerPath : lowerPath.substr(slash + 1);
	if (file.starts_with(L"xr_apilayer_xrframebridge") || file.starts_with(L"xr_apilayer_ofxrbridge") || file.starts_with(L"ofxr"))
		return true;
	for (size_t from = 0; slash != std::wstring_view::npos && from < slash;)
	{
		const size_t end = lowerPath.find_first_of(L"\\/", from);
		const std::wstring_view part = lowerPath.substr(from, end - from);
		for (const auto folder : folders)
			if (part == folder)
				return true;
		from = end + 1;
	}
	return false;
}

inline std::wstring lower_path(std::wstring text)
{
	for (wchar_t &c : text)
		if (c >= L'A' && c <= L'Z')
			c = static_cast<wchar_t>(c - L'A' + L'a');
	return text;
}

#ifdef _WIN32
// Whether a layer that makes the headset's frames is switched on for every game on this PC (read only). OFXR's tray
// registers its manifest as a value under ...\OpenXR\1\ApiLayers\Implicit: the manifest's path as the name, DWORD 0
// while it is on. The layer itself is only in a game's process once the game starts VR; this says so beforehand.
inline bool other_frame_maker_switched_on()
{
	for (const HKEY hive : { HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE })
	{
		HKEY key = nullptr;
		if (RegOpenKeyExW(hive, L"SOFTWARE\\Khronos\\OpenXR\\1\\ApiLayers\\Implicit", 0, KEY_READ | KEY_WOW64_64KEY, &key) != ERROR_SUCCESS)
			continue;
		bool on = false;
		for (DWORD i = 0; !on && i < 4096; ++i)
		{
			wchar_t name[2048] = {};
			DWORD nameLength = static_cast<DWORD>(std::size(name)), type = 0, value = 1, size = sizeof(value);
			const LONG r = RegEnumValueW(key, i, name, &nameLength, nullptr, &type, reinterpret_cast<BYTE *>(&value), &size);
			if (r == ERROR_NO_MORE_ITEMS)
				break;
			if (r == ERROR_SUCCESS && type == REG_DWORD && value == 0 && is_other_frame_maker(lower_path(name)))
				on = true;
		}
		RegCloseKey(key);
		if (on)
			return true;
	}
	return false;
}
#endif
}
