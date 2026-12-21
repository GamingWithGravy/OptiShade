#include "joystick.h"
#include "i18n.h"

#include <windows.h>
#include <mmsystem.h>

#include <array>
#include <cstdint>
#include <cstdio>

namespace optishade::joystick
{
	namespace
	{
		using GetPos = MMRESULT(WINAPI *)(UINT, LPJOYINFOEX);
		using GetCaps = MMRESULT(WINAPI *)(UINT_PTR, LPJOYCAPSW, UINT);

		GetPos getPos = nullptr;
		GetCaps getCaps = nullptr;
		bool loaded = false;
		std::array<uint32_t, 16> now {}, before {};
		std::array<bool, 16> present {};
		ULONGLONG lastLook = 0;

		// Windows' own copy from System32: a game folder can hold a loader of the same name.
		bool load()
		{
			if (loaded)
				return getPos != nullptr;
			loaded = true;
			if (HMODULE winmm = LoadLibraryExW(L"winmm.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32))
			{
				getPos = reinterpret_cast<GetPos>(GetProcAddress(winmm, "joyGetPosEx"));
				getCaps = reinterpret_cast<GetCaps>(GetProcAddress(winmm, "joyGetDevCapsW"));
			}
			return getPos != nullptr && getCaps != nullptr;
		}
	}

	void poll(bool wanted)
	{
		before = now;
		if (!wanted || !load())
		{
			now.fill(0);
			return;
		}
		// Which devices are there: asked again every few seconds (a stick plugged in while playing). Asking an empty
		// slot for its buttons can take a while, so only the ones there are asked each frame.
		const ULONGLONG tick = GetTickCount64();
		if (tick - lastLook > 3000)
		{
			lastLook = tick;
			for (UINT id = 0; id < 16; ++id)
			{
				JOYCAPSW caps {};
				present[id] = getCaps(id, &caps, sizeof(caps)) == JOYERR_NOERROR;
			}
		}
		for (UINT id = 0; id < 16; ++id)
		{
			now[id] = 0;
			if (!present[id])
				continue;
			JOYINFOEX info { sizeof(info), JOY_RETURNBUTTONS };
			if (getPos(id, &info) == JOYERR_NOERROR)
				now[id] = info.dwButtons;
			else
				present[id] = false;
		}
	}

	bool down(unsigned int code)
	{
		if (!is_button(code))
			return false;
		const unsigned int n = code - FIRST;
		return (now[n / 32] >> (n % 32)) & 1u;
	}

	bool pressed(unsigned int code)
	{
		if (!is_button(code))
			return false;
		const unsigned int n = code - FIRST;
		return ((now[n / 32] & ~before[n / 32]) >> (n % 32)) & 1u;
	}

	unsigned int first_pressed()
	{
		for (unsigned int id = 0; id < 16; ++id)
			if (const uint32_t went = now[id] & ~before[id])
				for (unsigned int b = 0; b < 32; ++b)
					if ((went >> b) & 1u)
						return FIRST + id * 32 + b;
		return 0;
	}

	std::string label(unsigned int code)
	{
		const unsigned int n = code - FIRST;
		char text[128];
		std::snprintf(text, sizeof(text), tr("Joystick %u, button %u"), n / 32 + 1, n % 32 + 1);
		return text;
	}
}
