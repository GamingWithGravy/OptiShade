#include "headset_panels.h"

#include <imgui_internal.h>

#include <Windows.h>

#include <algorithm>

namespace
{
struct Box
{
	float x0 = 0, y0 = 0, x1 = 0, y1 = 0;
	bool any = false;
	void add(ImVec2 at, ImVec2 size)
	{
		if (size.x <= 0.0f || size.y <= 0.0f)
			return;
		if (!any)
		{
			x0 = at.x;
			y0 = at.y;
			x1 = at.x + size.x;
			y1 = at.y + size.y;
			any = true;
			return;
		}
		x0 = std::min(x0, at.x);
		y0 = std::min(y0, at.y);
		x1 = std::max(x1, at.x + size.x);
		y1 = std::max(y1, at.y + size.y);
	}
};
Box menuBox, counterBox;
}

void panels::begin_frame()
{
	menuBox = {};
	counterBox = {};
}

void panels::menu(ImVec2 at, ImVec2 size) { menuBox.add(at, size); }

void panels::end_menu(ImGuiContext *context)
{
	if (!menuBox.any || context == nullptr)
		return;
	// A list or tooltip can reach past the menu's edge: the panel takes it in too.
	for (const ImGuiPopupData &popup : context->OpenPopupStack)
		if (popup.Window != nullptr && (popup.Window->Active || popup.Window->WasActive))
			menuBox.add(popup.Window->Pos, popup.Window->Size);
}

void panels::counter(ImVec2 at, ImVec2 size) { counterBox.add(at, size); }

bool panels::rates(double &headset, double &game)
{
	using Rates = int(__cdecl *)(double *, double *);
	static Rates read = nullptr;
	static ULONGLONG lookedAt = 0;
	if (read == nullptr && GetTickCount64() - lookedAt > 2000)
	{
		lookedAt = GetTickCount64();
		if (const HMODULE view = GetModuleHandleW(L"OptiShadeView.asi"))
			read = reinterpret_cast<Rates>(GetProcAddress(view, "OptiShadeViewRates"));
	}
	return read != nullptr && read(&headset, &game) != 0;
}

// Fusion Engine asks after the frame is drawn: the menu's box, then the readout's, as left, top, right, bottom in the
// screen picture's pixels; an empty one is all zero. Bit 1: the menu is there; bit 2: the readout.
extern "C" __declspec(dllexport) int __cdecl OptiShadeMenu_Panels(float *out, int capacity)
{
	if (out == nullptr || capacity < 8)
		return 0;
	const Box *boxes[2] = { &menuBox, &counterBox };
	for (int i = 0; i < 2; ++i)
	{
		const Box &b = *boxes[i];
		out[i * 4 + 0] = b.any ? b.x0 : 0.0f;
		out[i * 4 + 1] = b.any ? b.y0 : 0.0f;
		out[i * 4 + 2] = b.any ? b.x1 : 0.0f;
		out[i * 4 + 3] = b.any ? b.y1 : 0.0f;
	}
	return (menuBox.any ? 1 : 0) | (counterBox.any ? 2 : 0);
}
