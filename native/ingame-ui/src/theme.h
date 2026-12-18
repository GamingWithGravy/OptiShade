// OptiShade in-game look, matched to the launcher's studio style (near-black rail, deep plum
// stage, orchid and iris), with the user's accent colour.
#pragma once

#include "imgui_api.h"

namespace optishade
{
	struct Palette
	{
		ImVec4 window, sidebar, panel, panelRaised, line, lineStrong, text, muted, faint;
		ImVec4 button, buttonHover;
		// warm: the duotone's last colour; ink: dark text on the duotone.
		ImVec4 accent, accent2, accentLight, accentSoft, warm, ink;
		ImVec4 success, warn, danger;
	};

	// The six accents on the plum base, then AirborneGeek (gold on night-sky navy, his own base).
	constexpr int ACCENT_COUNT = 7;
	constexpr int ACCENT_AIRBORNE = 6;
	const char *accent_name(int index);

	Palette palette(int accent, float opacity);

	// Pushes the OptiShade style for one window; pops it on destruction.
	class ThemeScope
	{
	public:
		ThemeScope(const Palette &colors, float unit);
		~ThemeScope();
		ThemeScope(const ThemeScope &) = delete;
		ThemeScope &operator=(const ThemeScope &) = delete;

	private:
		int _colors = 0;
		int _vars = 0;
	};
}
