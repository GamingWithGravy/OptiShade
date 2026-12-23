// Home: what's running and the things people change most, one click each.
// Neural rendering leads in Fusion Engine installs; the look leads when Image
// Effects is the only thing in the game.
#include "menu.h"
#include "i18n.h"
#include "widgets.h"

#include <algorithm>
#include <cstdio>
#include <string>

namespace optishade
{
	namespace
	{
		// A wide banner with a heading, a large title, a line under it, and either one
		// button or (toggle set) an on/off switch with an optional link button under it
		// (link: its label; linkPressed: set when it's pressed). Returns true when the
		// button or switch was pressed.
		bool hero(const char *id, const char *heading, const char *title, const char *line, const char *button, bool enabled,
			const bool *toggle = nullptr, const char *link = nullptr, bool *linkPressed = nullptr)
		{
			const Palette &c = ui::colors();
			const float u = ImGui::GetFontSize();
			ImDrawList *draw = ImGui::GetWindowDrawList();
			const ImVec2 at = ImGui::GetCursorScreenPos();
			const float width = ImGui::GetContentRegionAvail().x;
			const float height = u * 6.6f;
			// Like the launcher's large art tiles: leaf corners, a deep accent wash, a small kicker and a big title.
			ui::leaf_gradient(draw, at, ImVec2(at.x + width, at.y + height),
				ImVec4(c.accent2.x * 0.55f, c.accent2.y * 0.45f, c.accent2.z * 0.6f, 1.0f), c.panel, u * 1.4f);
			ui::leaf_line(draw, at, ImVec2(at.x + width, at.y + height), ImGui::GetColorU32(c.line), u * 1.4f);
			// The words keep to the left of the switch, link or button: a long title gets smaller, and anything
			// still too long is cut at that edge rather than running under the controls.
			// The button is as wide as its words need (they are longer in some languages).
			const float buttonWidth = button ? std::max(u * 9.4f, ui::strong_width(u, button) + u * 1.6f) : u * 9.4f;
			const float controls = toggle ? std::max(u * 4.6f, (link ? ui::strong_width(u, link) + u * 1.6f : 0.0f) + u * 1.4f) : buttonWidth + u * 1.2f;
			const float textRight = at.x + width - controls - u * 0.8f;
			const float room = std::max(u * 4.0f, textRight - (at.x + u * 1.4f));
			const float titleSize = std::max(u * 1.3f, std::min(u * 2.0f, u * 2.0f * room / std::max(1.0f, ui::strong_width(u * 2.0f, title))));
			draw->PushClipRect(at, ImVec2(std::max(at.x + u * 5.4f, textRight), at.y + height), true);
			ui::strong_text(draw, u * 0.85f, ImVec2(at.x + u * 1.4f, at.y + u * 1.1f), ImGui::GetColorU32(c.accentLight), heading);
			ui::strong_text(draw, titleSize, ImVec2(at.x + u * 1.4f, at.y + u * 2.3f + (u * 2.0f - titleSize) * 0.5f), ImGui::GetColorU32(c.text), title);
			draw->AddText(ImVec2(at.x + u * 1.4f, at.y + u * 4.7f), ImGui::GetColorU32(c.muted), line);
			draw->PopClipRect();
			// A line cut at the edge is shown whole when the pointer is over it.
			if (ImGui::CalcTextSize(line).x > room && ImGui::IsWindowHovered() && ImGui::IsMouseHoveringRect(ImVec2(at.x, at.y + u * 4.4f), ImVec2(textRight, at.y + height)))
				ImGui::SetTooltip("%s", line);

			ImGui::PushID(id);
			bool pressed = false;
			if (toggle)
			{
				// The switch on top, the link under it, both on the right.
				const float switchY = link ? at.y + u * 1.2f : at.y + height * 0.5f - ImGui::GetFrameHeight() * 0.5f;
				ImGui::SetCursorScreenPos(ImVec2(at.x + width - u * 4.6f, switchY));
				bool value = *toggle;
				ImGui::BeginDisabled(!enabled);
				pressed = ui::switch_pill("##herotoggle", &value);
				ImGui::EndDisabled();
				if (link)
				{
					const float linkWidth = ui::strong_width(u, link) + u * 1.6f;
					ImGui::SetCursorScreenPos(ImVec2(at.x + width - linkWidth - u * 1.4f, at.y + height - u * 2.9f));
					// The same id in every language.
					const std::string linkLabel = std::string(link) + "###herolink";
					const bool clicked = ui::button(linkLabel.c_str(), ImVec2(linkWidth, u * 1.9f));
					if (linkPressed)
						*linkPressed = clicked;
				}
			}
			else
			{
				ImGui::SetCursorScreenPos(ImVec2(at.x + width - buttonWidth - u * 1.2f, at.y + height * 0.5f - u * 1.15f));
				const std::string buttonLabel = std::string(button) + "###herobutton";
				pressed = ui::primary_button(buttonLabel.c_str(), ImVec2(buttonWidth, u * 2.3f), enabled);
			}
			ImGui::PopID();
			ImGui::SetCursorScreenPos(ImVec2(at.x, at.y + height));
			ImGui::Dummy(ImVec2(width, u * 0.6f));
			return pressed;
		}
	}

	void draw_home(Menu &menu, Host &host)
	{
		const float u = ImGui::GetFontSize();
		Effects &effects = host.effects();
		const FusionLink *fusion = host.fusion();

		if (!menu.updateFound.latest.empty())
		{
			char title[160] = {};
			std::snprintf(title, sizeof(title), tr("OptiShade %s is available"), menu.updateFound.latest.c_str());
			ui::card("##updatefound", title, nullptr, [&] { ui::note(tr("Open OptiShade after you play to update.")); });
		}
		else if (menu.updateFound.behind)
			ui::card("##updatefound", tr("This game still has older OptiShade files"), nullptr, [&] { ui::note(tr("After you play, press Update for this game in OptiShade's Library.")); });

		const bool neural = menu.otherCard.empty();
		// Neural rendering: start or stop it right here.
		if (fusion && neural)
		{
			bool openSettings = false;
			const bool on = fusion->get_bool("nr.enabled");
			const bool file = fusion->get_bool("nr.fileFound");
			const std::string summary = neural_summary(*fusion);
			if (hero("##nrhero", tr("Neural rendering"), summary.c_str(),
				on ? tr("DLSS 5 is running. Pick a look below or fine-tune it.") : file ? tr("DLSS 5 is ready. Switch it on to see the difference.") : Settings::neuralUnavailable ? tr("Neural rendering doesn't work in this game yet.") : tr("Add the neural rendering model in the launcher, under Components."),
				nullptr, on || file, &on, tr("Open NR settings"), &openSettings))
			{
				fusion->set("nr.enabled", !on);
			}
			// Cinematic and the other looks, strength, detail and the rest are on the Neural rendering page.
			if (openSettings)
				menu.go_to(page_neural);
		}
		// Image Effects: the look that is showing right now.
		else if (effects.available())
		{
			const std::string look = effects.current_look().stem().u8string();
			if (hero("##lookhero", tr("Your look"), look.empty() ? tr("No look yet") : look.c_str(),
				menu.lookChanged ? tr("You have unsaved changes.") : tr("Saved. Switch looks or fine-tune it below."), tr("Open Look editor"), true))
				menu.go_to(page_editor);
		}

		// Quick controls: only the ones this game has.
		const bool mfg = menu.mfg.status().installed;
		if ((fusion && neural) || effects.available() || mfg)
		{
			ui::card("##quick", tr("Quick controls"), nullptr, [&] {
				bool first = true;
				auto separate = [&] { if (!first) ImGui::Separator(); first = false; };
				if (fusion && neural)
				{
					separate();
					ui::setting_row(tr("Neural look"), nullptr, [&] { neural_look_picker(*fusion); }, 0.55f);
				}
				if (effects.available())
				{
					separate();
					ui::setting_row(tr("Image look"), nullptr, [&] { look_picker(menu, effects); }, 0.55f);
					ImGui::Separator();
					bool effectsOn = effects.effects_enabled();
					const std::string effectsLabel = std::string(tr("Image effects")) + "###effectson";
					if (ui::toggle(effectsLabel.c_str(), &effectsOn))
						effects.set_effects_enabled(effectsOn);
				}
				if (mfg)
				{
					separate();
					mfg_mode_control(menu, fusion);
				}
			});
		}

		// Shortcuts to the other pages.
		const float gap = ImGui::GetStyle().ItemSpacing.x;
		const float tile = neural ? (ImGui::GetContentRegionAvail().x - gap * 2.0f) / 3.0f : (ImGui::GetContentRegionAvail().x - gap) / 2.0f;
		// Tall enough for the longest description once wrapped (it runs to three lines in some languages).
		float lines = 0.0f;
		for (const char *text : { tr("Turn on DLSS 5, pick a look, fine-tune."), tr("Looks, effects and the Look editor."), tr("OptiMFG frame generation and upscaling.") })
			lines = std::max(lines, ImGui::CalcTextSize(text, nullptr, false, tile - u * 2.2f).y);
		const ImVec2 size(tile, std::max(u * 8.2f, u * 5.3f + lines + u * 0.9f));
		if (neural)
		{
			if (ui::action_tile("##nr", ui::Icon::neural, tr("Neural rendering"), tr("Turn on DLSS 5, pick a look, fine-tune."), size))
				menu.go_to(page_neural);
			ImGui::SameLine();
		}
		if (ui::action_tile("##fx", ui::Icon::effects, tr("Image effects"), tr("Looks, effects and the Look editor."), size))
			menu.go_to(page_effects);
		ImGui::SameLine();
		if (ui::action_tile("##perf", ui::Icon::performance, tr("Performance"), tr("OptiMFG frame generation and upscaling."), size))
			menu.go_to(page_performance);
		ImGui::Dummy(ImVec2(1.0f, u * 0.6f));

		// At a glance.
		ui::chip(host.api_name(), ui::Tone::accent);
		ImGui::SameLine();
		if (fusion && neural)
		{
			const bool on = fusion->get_bool("nr.enabled");
			ui::chip(on ? tr("Neural rendering on") : tr("Neural rendering off"), on ? ui::Tone::good : ui::Tone::neutral);
			ImGui::SameLine();
		}
		ui::chip(!effects.available() ? tr("No image effects") : effects.effects_enabled() ? tr("Effects on") : tr("Effects off"), !effects.available() ? ui::Tone::neutral : effects.effects_enabled() ? ui::Tone::good : ui::Tone::warn);
		ImGui::SameLine();
		int tone = 0;
		// In VR the game's own frame generation doesn't run: the headset's frames instead.
		const char *mfgText = headset_summary(menu, tone);
		if (!mfgText)
			mfgText = mfg_summary(menu.mfg.status(), fusion, tone);
		ui::chip(mfgText, static_cast<ui::Tone>(tone));
	}
}
