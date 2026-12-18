#include "theme.h"
#include "i18n.h"

namespace optishade
{
	namespace
	{
		constexpr ImVec4 rgb(int hex, float alpha = 1.0f)
		{
			return ImVec4(((hex >> 16) & 0xFF) / 255.0f, ((hex >> 8) & 0xFF) / 255.0f, (hex & 0xFF) / 255.0f, alpha);
		}

		// warm: where the duotone ends. Orchid runs orchid, iris, ember like the launcher; the others end in their
		// own light shade, so no accent meets a colour that clashes with it.
		struct Accent { const char *name; int hex; int deep; int light; int warm; };
		// The six OptiShade accents, tuned for the launcher's studio background. Orchid (orchid into iris) first.
		constexpr Accent ACCENTS[ACCENT_COUNT] = {
			{ TR_MARK("Orchid"), 0xD683FF, 0x8A66FF, 0xEBC4FF, 0xFF9A6E },
			{ TR_MARK("Blue"), 0x7FB2FF, 0x4F86E8, 0xB8D3FF, 0xB8D3FF },
			{ TR_MARK("Teal"), 0x5ED6CE, 0x2FAFA8, 0xA3EBE6, 0xA3EBE6 },
			{ TR_MARK("Green"), 0x7ADBA0, 0x4CB878, 0xB3EDC9, 0xB3EDC9 },
			{ TR_MARK("Amber"), 0xF5BF6E, 0xE0962F, 0xFADBA8, 0xFADBA8 },
			{ TR_MARK("Rose"), 0xF58BBE, 0xD85C97, 0xFABCD9, 0xFABCD9 },
			// A name, never translated: wing gold into a lighter gold, on the navy base below.
			{ "AirborneGeek", 0xF2C252, 0xE0A73A, 0xFFE196, 0xFFE196 },
		};
	}

	const char *accent_name(int index)
	{
		return ACCENTS[(index >= 0 && index < ACCENT_COUNT) ? index : 0].name;
	}

	Palette palette(int accent, float opacity)
	{
		const Accent &a = ACCENTS[(accent >= 0 && accent < ACCENT_COUNT) ? accent : 0];
		Palette p;
		// The launcher's studio tokens (studio.css, plum): stage, rail, cards, lines, text.
		p.window = rgb(0x16111E, opacity);
		p.sidebar = rgb(0x0B0910, opacity);
		p.panel = rgb(0x1D1727);
		p.panelRaised = rgb(0x251D31);
		p.line = rgb(0x2D2440);
		p.lineStrong = rgb(0x40345A);
		p.text = rgb(0xF7F2FC);
		p.muted = rgb(0xB9ABC9);
		p.faint = rgb(0x85779A);
		p.button = rgb(0x2E253D);
		p.buttonHover = rgb(0x3A2F4C);
		p.accent = rgb(a.hex);
		p.accent2 = rgb(a.deep);
		p.accentLight = rgb(a.light);
		p.accentSoft = rgb(a.hex, 0.16f);
		p.warm = rgb(a.warm);
		p.ink = rgb(0x170A22);
		p.success = rgb(0x6FE0B9);
		p.warn = rgb(0xF4C36F);
		p.danger = rgb(0xFF8BA6);
		if (accent == ACCENT_AIRBORNE)
		{
			// The launcher's AirborneGeek theme (studio.css): night-sky navy, sky-blue lines, white text.
			p.window = rgb(0x0C1930, opacity);
			p.sidebar = rgb(0x050B16, opacity);
			p.panel = rgb(0x11213D);
			p.panelRaised = rgb(0x172A4B);
			p.line = rgb(0x1C3152);
			p.lineStrong = rgb(0x2C4870);
			p.text = rgb(0xF3F7FD);
			p.muted = rgb(0xA8BCD8);
			p.faint = rgb(0x7088AA);
			p.button = rgb(0x1F365C);
			p.buttonHover = rgb(0x2A4570);
			p.ink = rgb(0x0A1426);
		}
		return p;
	}

	ThemeScope::ThemeScope(const Palette &c, float u)
	{
		const auto color = [this](ImGuiCol id, const ImVec4 &value) { ImGui::PushStyleColor(id, value); ++_colors; };
		const auto var = [this](ImGuiStyleVar id, float value) { ImGui::PushStyleVar(id, value); ++_vars; };
		const auto var2 = [this](ImGuiStyleVar id, ImVec2 value) { ImGui::PushStyleVar(id, value); ++_vars; };

		color(ImGuiCol_WindowBg, c.window);
		color(ImGuiCol_ChildBg, ImVec4(0, 0, 0, 0));
		color(ImGuiCol_PopupBg, c.panelRaised);
		color(ImGuiCol_FrameBg, c.panelRaised);
		color(ImGuiCol_FrameBgHovered, c.button);
		color(ImGuiCol_FrameBgActive, c.buttonHover);
		color(ImGuiCol_Border, c.line);
		color(ImGuiCol_Text, c.text);
		color(ImGuiCol_TextDisabled, c.muted);
		color(ImGuiCol_Button, c.panelRaised);
		color(ImGuiCol_ButtonHovered, c.buttonHover);
		color(ImGuiCol_ButtonActive, c.accent2);
		color(ImGuiCol_Header, c.accentSoft);
		color(ImGuiCol_HeaderHovered, c.buttonHover);
		color(ImGuiCol_HeaderActive, c.accent2);
		color(ImGuiCol_CheckMark, c.accent);
		color(ImGuiCol_SliderGrab, c.accent);
		color(ImGuiCol_SliderGrabActive, c.accentLight);
		color(ImGuiCol_Separator, ImVec4(c.line.x, c.line.y, c.line.z, 0.7f));
		color(ImGuiCol_ScrollbarBg, ImVec4(0, 0, 0, 0));
		color(ImGuiCol_ScrollbarGrab, c.button);
		color(ImGuiCol_ScrollbarGrabHovered, c.lineStrong);
		color(ImGuiCol_ScrollbarGrabActive, c.accent);
		// A visible corner grip so people can see the menu can be resized.
		color(ImGuiCol_ResizeGrip, ImVec4(c.lineStrong.x, c.lineStrong.y, c.lineStrong.z, 0.7f));
		color(ImGuiCol_ResizeGripHovered, c.accent);
		color(ImGuiCol_ResizeGripActive, c.accent);
		color(ImGuiCol_TextSelectedBg, ImVec4(c.accent.x, c.accent.y, c.accent.z, 0.35f));
		color(ImGuiCol_NavCursor, c.accentLight);

		var(ImGuiStyleVar_WindowRounding, u * 1.1f);
		var(ImGuiStyleVar_ChildRounding, u * 1.0f);
		// Leaf corners where ImGui draws its own frames can't have two radii: the small one, as on the launcher's inputs.
		var(ImGuiStyleVar_FrameRounding, u * 0.3f);
		var(ImGuiStyleVar_PopupRounding, u * 0.6f);
		var(ImGuiStyleVar_GrabRounding, u * 0.6f);
		var(ImGuiStyleVar_ScrollbarRounding, u);
		var(ImGuiStyleVar_ScrollbarSize, u * 0.65f);
		var(ImGuiStyleVar_WindowBorderSize, 1.0f);
		var(ImGuiStyleVar_ChildBorderSize, 1.0f);
		var(ImGuiStyleVar_FrameBorderSize, 1.0f);
		var2(ImGuiStyleVar_WindowPadding, ImVec2(u * 1.2f, u * 1.0f));
		var2(ImGuiStyleVar_FramePadding, ImVec2(u * 0.7f, u * 0.45f));
		var2(ImGuiStyleVar_ItemSpacing, ImVec2(u * 0.6f, u * 0.55f));
	}

	ThemeScope::~ThemeScope()
	{
		ImGui::PopStyleVar(_vars);
		ImGui::PopStyleColor(_colors);
	}
}
