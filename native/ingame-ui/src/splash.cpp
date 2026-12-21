#include "splash.h"
#include "widgets.h"

#include <algorithm>
#include <chrono>
#include <cmath>

namespace optishade::splash
{
	namespace
	{
		constexpr float SECONDS = 7.0f; // time on screen
		constexpr float FADE = 0.6f;    // fade in and out

		bool s_showing = false;
		std::chrono::steady_clock::time_point s_shown;
		std::string s_heading;
		std::vector<Line> s_lines;
		std::string s_hint;
		float s_bottom = 0.0f; // where the card ended when last drawn

		ImU32 with_alpha(ImVec4 color, float alpha)
		{
			color.w *= alpha;
			return ImGui::ColorConvertFloat4ToU32(color);
		}
	}

	void show(std::string heading, std::vector<Line> lines, std::string hint)
	{
		s_heading = std::move(heading);
		s_lines = std::move(lines);
		s_hint = std::move(hint);
		s_shown = std::chrono::steady_clock::now();
		s_showing = true;
	}

	float bottom() { return active() ? s_bottom : 0.0f; }

	bool active()
	{
		if (s_showing && std::chrono::duration<float>(std::chrono::steady_clock::now() - s_shown).count() > SECONDS)
			s_showing = false;
		return s_showing;
	}

	void draw()
	{
		if (!active())
			return;
		const float age = std::chrono::duration<float>(std::chrono::steady_clock::now() - s_shown).count();
		const float alpha = std::clamp(std::min(age, SECONDS - age) / FADE, 0.0f, 1.0f);
		const float ease = 1.0f - std::pow(1.0f - alpha, 3.0f);

		const Palette &c = ui::colors();
		const ImVec2 display = ImGui::GetIO().DisplaySize;
		const float u = ImGui::GetFontSize();
		ImDrawList *draw = ImGui::GetForegroundDrawList();

		// Size from the content: wordmark, heading, one row per line, the hint.
		const float big = u * 1.6f;
		const float pad = u * 1.1f;
		float width = std::max(ImGui::CalcTextSize(s_heading.c_str()).x * 1.15f, ImGui::CalcTextSize(s_hint.c_str()).x);
		for (const Line &line : s_lines)
			width = std::max(width, ImGui::CalcTextSize(line.label.c_str()).x + ImGui::CalcTextSize(line.value.c_str()).x + u * 3.0f);
		width = std::clamp(width + pad * 2.0f, u * 20.0f, display.x * 0.6f);
		const float rowHeight = u * 1.45f;
		const float height = pad + big + u * 0.35f + u * 1.3f + u * 0.6f + rowHeight * s_lines.size() + u * 0.5f + u + pad;

		// Top centre, sliding down a little as it fades in.
		const ImVec2 min(std::floor((display.x - width) * 0.5f), std::floor(u * 2.0f - (1.0f - ease) * u));
		const ImVec2 max(min.x + width, min.y + height);
		s_bottom = max.y;
		ImVec4 panel = c.panelRaised;
		panel.w = 0.97f * alpha;
		ui::glass(draw, min, max, panel, u * 0.9f, true);
		// The duotone line along the top, like the launcher's cards.
		ui::duo(draw, ImVec2(min.x + u * 0.9f, min.y), ImVec2(max.x - u * 0.9f, min.y + u * 0.16f), u * 0.08f, alpha);

		// Wordmark: "Opti" in the text colour, "Shade" in the accent, then the version.
		float y = min.y + pad;
		const float opti = ui::strong_width(big, "Opti");
		const float shade = ui::strong_width(big, "Shade");
		ui::strong_text(draw, big, ImVec2(min.x + pad, y), with_alpha(c.text, alpha), "Opti");
		ui::strong_text(draw, big, ImVec2(min.x + pad + opti, y), with_alpha(c.accent, alpha), "Shade");
		draw->AddText(ImVec2(min.x + pad + opti + shade + u * 0.45f, y + big - u * 1.1f), with_alpha(c.faint, alpha), "1.0");
		y += big + u * 0.35f;

		// Heading with a status dot.
		const float dot = u * 0.28f;
		draw->AddCircleFilled(ImVec2(min.x + pad + dot, y + u * 0.62f), dot, with_alpha(c.success, alpha));
		ui::strong_text(draw, u * 1.08f, ImVec2(min.x + pad + dot * 2.0f + u * 0.45f, y), with_alpha(c.text, alpha), s_heading.c_str());
		y += u * 1.3f + u * 0.6f;

		// What's running, one row each.
		for (const Line &line : s_lines)
		{
			draw->AddLine(ImVec2(min.x + pad, y - u * 0.2f), ImVec2(max.x - pad, y - u * 0.2f), with_alpha(c.line, alpha));
			draw->AddText(ImVec2(min.x + pad, y), with_alpha(c.muted, alpha), line.label.c_str());
			const float valueWidth = ImGui::CalcTextSize(line.value.c_str()).x;
			draw->AddText(ImVec2(max.x - pad - valueWidth, y), with_alpha(line.good ? c.text : c.muted, alpha), line.value.c_str());
			y += rowHeight;
		}
		y += u * 0.5f;
		draw->AddText(ImVec2(min.x + pad, y), with_alpha(c.accent, alpha), s_hint.c_str());

		// Time left, as a thin bar along the bottom.
		const float left = std::clamp(1.0f - age / SECONDS, 0.0f, 1.0f);
		if (left > 0.01f)
			ui::duo(draw, ImVec2(min.x + u * 0.9f, max.y - u * 0.14f), ImVec2(min.x + u * 0.9f + (width - u * 1.8f) * left, max.y - u * 0.04f), u * 0.05f, alpha * 0.55f);
	}
}
