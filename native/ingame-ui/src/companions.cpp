#include "companions.h"

#include <windows.h>
#include <tlhelp32.h>

#include <cwchar>
#include <cwctype>

namespace optishade::companions
{
	namespace
	{
		struct Known
		{
			Tool tool;
			const wchar_t *part; // in the program's file name, any case
			const char *name;
		};
		constexpr Known KNOWN[] = {
			{ Tool::autoFps, L"autofps", "AutoFPS" },
			{ Tool::glassOut, L"glassout", "GlassOut" },
			{ Tool::ofxr, L"ofxrbridge", "OFXR Bridge" },
			{ Tool::rtss, L"rtss.exe", "RTSS" },
			{ Tool::lossless, L"losslessscaling", "Lossless Scaling" },
		};
		bool found[sizeof(KNOWN) / sizeof(KNOWN[0])] = {};
		ULONGLONG lastLook = 0;

		void look()
		{
			const ULONGLONG now = GetTickCount64();
			if (lastLook != 0 && now - lastLook < 15000)
				return;
			lastLook = now;
			for (bool &one : found)
				one = false;
			const HANDLE list = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
			if (list == INVALID_HANDLE_VALUE)
				return;
			PROCESSENTRY32W entry { sizeof(entry) };
			for (BOOL more = Process32FirstW(list, &entry); more; more = Process32NextW(list, &entry))
			{
				wchar_t lower[MAX_PATH] = {};
				for (size_t i = 0; i + 1 < MAX_PATH && entry.szExeFile[i]; ++i)
					lower[i] = static_cast<wchar_t>(std::towlower(entry.szExeFile[i]));
				for (size_t k = 0; k < sizeof(KNOWN) / sizeof(KNOWN[0]); ++k)
					if (std::wcsstr(lower, KNOWN[k].part))
						found[k] = true;
			}
			CloseHandle(list);
		}
	}

	bool running(Tool tool)
	{
		look();
		for (size_t k = 0; k < sizeof(KNOWN) / sizeof(KNOWN[0]); ++k)
			if (KNOWN[k].tool == tool)
				return found[k];
		return false;
	}

	std::string names()
	{
		look();
		std::string out;
		for (size_t k = 0; k < sizeof(KNOWN) / sizeof(KNOWN[0]); ++k)
			if (found[k])
				out += (out.empty() ? "" : ", ") + std::string(KNOWN[k].name);
		return out;
	}
}
