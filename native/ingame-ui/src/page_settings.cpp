// Settings: menu appearance and what OptiShade is doing in this game.
#include "menu.h"
#include "widgets.h"
#include "i18n.h"

#include <algorithm>
#include <cstdio>
#include <string>

namespace optishade
{
	namespace
	{
		// A translated label with an ID that stays the same in every language.
		std::string with_id(const char *text, const char *id) { return std::string(text) + "###" + id; }
	}

	void draw_settings(Menu &menu, Host &host)
	{
		ui::page_title(tr("Settings"), tr("How the menu looks, your shortcuts and what's running."));
		Settings &s = menu.settings;

		ui::card("##appearance", tr("Appearance"), nullptr, [&] {
			ui::setting_row(tr("Theme accent"), tr("The colour for highlights and active items."), [&] {
				if (ImGui::BeginCombo("##accent", tr(accent_name(s.accent))))
				{
					for (int i = 0; i < ACCENT_COUNT; ++i)
					{
						const std::string id = "accent-" + std::to_string(i);
						if (ImGui::Selectable(with_id(tr(accent_name(i)), id.c_str()).c_str(), i == s.accent))
							s.accent = i;
					}
					ImGui::EndCombo();
				}
			}, 0.4f);
			ImGui::Separator();
			ui::setting_row(tr("Menu opacity"), tr("How see-through the menu is in game."), [&] {
				int percent = static_cast<int>(s.opacity * 100.0f + 0.5f);
				if (ui::track_int("##opacity", &percent, 40, 100, "%d%%"))
					s.opacity = static_cast<float>(std::clamp(percent, 40, 100)) / 100.0f; // a typed number can be anything
			}, 0.47f);
			ImGui::Separator();
			ui::setting_row(tr("Menu scale"), tr("How big the menu and its text are. Auto follows the game's resolution."), [&] {
				char current[96];
				if (s.uiScale == 0)
					std::snprintf(current, sizeof(current), tr("Auto (%d%%)"), static_cast<int>(Menu::auto_scale() * 100.0f + 0.5f));
				else
					std::snprintf(current, sizeof(current), "%d%%", s.uiScale);
				if (ImGui::BeginCombo("##scale", current))
				{
					char autoLabel[112];
					std::snprintf(autoLabel, sizeof(autoLabel), tr("Auto (%d%%)"), static_cast<int>(Menu::auto_scale() * 100.0f + 0.5f));
					if (ImGui::Selectable(with_id(autoLabel, "scale-auto").c_str(), s.uiScale == 0))
						s.uiScale = 0;
					for (int percent = 50; percent <= 200; percent += 10)
					{
						char label[16];
						std::snprintf(label, sizeof(label), "%d%%", percent);
						if (ImGui::Selectable(label, s.uiScale == percent))
							s.uiScale = percent;
					}
					ImGui::EndCombo();
				}
			}, 0.4f);
			ImGui::Separator();
			ui::setting_row(tr("Menu size"), tr("Drag the bottom-right corner to resize it, or the top to move it. Both are remembered."), [&] {
				if (ui::button(with_id(tr("Reset size"), "reset-size").c_str(), ImVec2(-1.0f, 0)))
				{
					s.windowWidth = 0.0f;
					s.windowHeight = 0.0f;
					menu.resetSize = true;
				}
			}, 0.4f);
		});

		draw_setting_presets(menu, host);

		ui::card("##startup", tr("When the game starts"), nullptr, [&] {
			ui::setting_row(tr("Startup card"), tr("A small card at the top of the screen that shows OptiShade is running and how to open the menu. It fades out on its own."), [&] {
				ui::switch_pill("##startupnotice", &s.startupNotice);
			}, 0.4f);
			ImGui::Separator();
			ui::setting_row(tr("Notices while you play"), tr("Short messages OptiShade shows by itself, such as when the game runs out of graphics memory. Messages about something you just did always show."), [&] {
				ui::switch_pill("##ownnotices", &s.ownNotices);
			}, 0.4f);
			if (menu.otherCard.empty())
			{
				ImGui::Separator();
				ui::setting_row(tr("Start with neural rendering on"), tr("Neural rendering turns on by itself a few seconds after this game starts, as if you pressed its key. It needs Fusion Engine in this game and the neural rendering model."), [&] {
					ui::switch_pill("##neuralatstart", &s.neuralAtStart);
				}, 0.4f);
			}
		});

		ui::card("##shortcuts", tr("Shortcuts"), nullptr, [&] {
			ui::setting_row(tr("Keys"), tr("Menu, recovery, snapshot and look hot-swap keys."), [&] {
				if (ui::button(with_id(tr("Open Keys"), "open-keys").c_str(), ImVec2(-1.0f, 0)))
					menu.go_to(page_keybinds);
			}, 0.4f);
		});

		ui::card("##status", tr("Status"), nullptr, [&] {
			const ImVec2 display = ImGui::GetIO().DisplaySize;
			char resolution[48];
			std::snprintf(resolution, sizeof(resolution), "%.0f x %.0f", display.x, display.y);
			Effects &effects = host.effects();
			const bool effectsOn = effects.available() && effects.effects_enabled();
			const MfgStatus &mfg = menu.mfg.status();

			ui::status_row(ui::Icon::api, tr("Graphics API"), host.api_name(), ui::Tone::good);
			ui::status_row(ui::Icon::display, tr("Resolution"), resolution);
			ui::status_row(ui::Icon::effects, tr("Image effects"), s.sharedEffects ? tr("Your own effects mod") : !effects.available() ? tr("Not installed") : (effectsOn ? tr("On") : tr("Off")), !effects.available() ? ui::Tone::neutral : effectsOn ? ui::Tone::good : ui::Tone::warn);
			ui::status_row(ui::Icon::performance, "Fusion Engine", host.fusion() ? tr("Running") : fusion_state(s), host.fusion() ? ui::Tone::good : ui::Tone::neutral);
			if (mfg.compat)
				ui::status_row(ui::Icon::layers, "OptiMFG", tr("Installed (RTX 20/30 package)"), ui::Tone::good);
			else
				ui::status_row(ui::Icon::layers, "OptiMFG", !mfg.installed ? tr("Not installed") : mfg.fresh ? tr("Ready") : tr("Installed, waiting for the game"),
					!mfg.installed ? ui::Tone::neutral : mfg.fresh ? ui::Tone::good : ui::Tone::warn);
			ui::status_row(ui::Icon::info, tr("Build"), "OptiShade 1.0");
		});

		ui::card("##about", tr("Credits and licences"), nullptr, [&] {
			ui::status_row(ui::Icon::info, "OptiShade", tr("Created by Gravy"));
			ui::status_row(ui::Icon::performance, tr("Upscaling and neural rendering"), tr("Powered by Fusion Engine"));
			if (glassfix_installed(s))
				ui::status_row(ui::Icon::cockpit, tr("Glass cockpit"), tr("Glass Cockpit DLSS Fix by IFreemz"));
			{
				std::error_code ec;
				if (std::filesystem::exists(s.folder / L"NVIDIA" / L"nvngx_dlss.dll", ec))
					ui::status_row(ui::Icon::performance, "NVIDIA DLSS", tr("DLSS and Streamline by NVIDIA Corporation"));
			}
			if (atmosphere_installed(s))
				ui::status_row(ui::Icon::display, tr("Atmosphere"), tr("AtmosphereMod by tomwhoca, included with the author's permission"));
			ui::note(tr("You'll find the open-source licences for every part of OptiShade in the Licences folder, where the OptiShade app is installed."));
		});
	}
}
