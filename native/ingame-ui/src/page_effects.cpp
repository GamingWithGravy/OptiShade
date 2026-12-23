// Image Effects: saved looks, look hot-swap, snapshots, the effects list and shader tools.
#include "menu.h"
#include "effects_blocked.h"
#include "i18n.h"
#include "toast.h"
#include "widgets.h"

#include <algorithm>
#include <cctype>
#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <string>
#include <vector>

namespace optishade
{
	namespace
	{
		std::string lower(std::string text)
		{
			std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
			return text;
		}

		// printf into a string, for translated text with parts filled in.
		std::string format(const char *pattern, ...)
		{
			va_list args;
			va_start(args, pattern);
			va_list again;
			va_copy(again, args);
			const int length = std::vsnprintf(nullptr, 0, pattern, args);
			va_end(args);
			std::string text(length > 0 ? static_cast<size_t>(length) : 0, '\0');
			if (length > 0)
				std::vsnprintf(text.data(), text.size() + 1, pattern, again);
			va_end(again);
			return text;
		}

		// Effects that are on first, then by name.
		std::vector<Technique> list_effects(Effects &effects)
		{
			std::vector<Technique> rows = effects.techniques();
			std::sort(rows.begin(), rows.end(), [](const Technique &a, const Technique &b) {
				if (a.enabled != b.enabled) return a.enabled;
				return lower(a.label) < lower(b.label);
			});
			return rows;
		}

	}

	void look_picker(Menu &menu, Effects &effects)
	{
		const std::filesystem::path look = current_look(effects);
		const std::filesystem::path folder = looks_folder(menu, effects);
		const std::string current = look.empty() ? std::string() : look_label(look, folder);
		const std::string failedHere = menu.failures.in_look(look);
		if (!failedHere.empty())
			push_failed_color();
		const bool opened = ImGui::BeginCombo("##look", current.empty() ? tr("No look selected") : current.c_str());
		if (!failedHere.empty())
			pop_failed_color();
		if (!opened && !failedHere.empty() && ImGui::IsItemHovered())
			ImGui::SetTooltip(tr("Failed to compile: %s"), failedHere.c_str());
		if (opened)
		{
			// The game's Looks folder, subfolders too; the look in use is listed as well when it's somewhere else.
			std::vector<std::filesystem::path> looks = list_looks(folder);
			if (!look.empty() && std::none_of(looks.begin(), looks.end(), [&](const auto &path) { return same_look(path, look); }))
				looks.insert(looks.begin(), look);
			for (const auto &path : looks)
			{
				const std::string name = look_label(path, folder) + "##" + path.u8string();
				const std::string failed = menu.failures.in_look(path);
				if (!failed.empty())
					push_failed_color();
				const bool chosen = ImGui::Selectable(name.c_str(), same_look(path, look));
				if (!failed.empty())
					pop_failed_color();
				if (!failed.empty() && ImGui::IsItemHovered())
					ImGui::SetTooltip(tr("Failed to compile: %s"), failed.c_str());
				if (chosen)
					switch_look(menu, effects, path, format(tr("Look: %s"), look_label(path, folder).c_str()));
			}
			ImGui::EndCombo();
		}
	}

	namespace
	{
		// Pick one of the hot-swap looks.
		void swap_slot(const char *id, std::filesystem::path &slot, const std::filesystem::path &other, const std::filesystem::path &folder)
		{
			const std::string shown = slot.empty() ? std::string(tr("Choose a look")) : look_label(slot, folder);
			if (ImGui::BeginCombo(id, shown.c_str()))
			{
				for (const auto &path : list_looks(folder))
				{
					if (same_look(path, other))
						continue;
					const std::string name = look_label(path, folder) + "##" + path.u8string();
					if (ImGui::Selectable(name.c_str(), same_look(path, slot)))
					{
						slot = path;
					}
				}
				ImGui::EndCombo();
			}
		}

		void draw_hot_swap(Menu &menu, Effects &effects)
		{
			Settings &s = menu.settings;
			const std::filesystem::path folder = looks_folder(menu, effects);
			ui::card("##swap", tr("Look hot-swap"), tr("Flip between two looks with one key, handy for before and after"), [&] {
				ui::setting_row(tr("Look 1"), nullptr, [&] { swap_slot("##swap1", s.swapLook1, s.swapLook2, folder); }, 0.55f);
				ImGui::Separator();
				ui::setting_row(tr("Look 2"), nullptr, [&] { swap_slot("##swap2", s.swapLook2, s.swapLook1, folder); }, 0.55f);
				ImGui::Separator();
				ui::setting_row(tr("Swap key"), s.swapKey.assigned() ? nullptr : tr("Set it in Keys."), [&] {
					ui::keycap(key_label(s.swapKey).c_str());
					ImGui::SameLine();
					const bool ready = !s.swapLook1.empty() && !s.swapLook2.empty();
					const std::string swapLabel = std::string(tr("Swap now")) + "###swapnow";
					if (ui::primary_button(swapLabel.c_str(), ImVec2(-1.0f, 0), ready))
						swap_looks(menu, effects);
				}, 0.55f);
				if (menu.lookChanged)
					ui::note(tr("You have unsaved changes. Swapping will ask if you want to save them first."));
			});
		}

		void draw_snapshots(Menu &menu, Effects &effects, const FusionLink *link)
		{
			Settings &s = menu.settings;
			ui::card("##snapshots", tr("Snapshots"), tr("Screenshots with your look, without the menu"), [&] {
				ui::setting_row(tr("Take a snapshot"), s.snapshotKey.assigned() ? nullptr : tr("Set a snapshot key in Keys."), [&] {
					ui::keycap(key_label(s.snapshotKey).c_str());
					ImGui::SameLine();
					const std::string snapLabel = std::string(menu.snapshot.busy() ? tr("Saving...") : tr("Take snapshot")) + "###takesnapshot";
					if (ui::primary_button(snapLabel.c_str(), ImVec2(-1.0f, 0), !menu.snapshot.busy()))
						menu.snapshot.request(effects, link);
				}, 0.55f);
				ImGui::Separator();
				const std::string where = format(tr("Saved in %s. You can browse them in the launcher."), (s.folder / L"Snapshots").u8string().c_str());
				ui::note(where.c_str());
			});
		}

		void draw_shader_tools(Menu &menu, Effects &effects)
		{
			ui::card("##tools", tr("Shader tools"), tr("For when effects need a refresh"), [&] {
				bool performance = effects.performance_mode();
				const std::string performanceLabel = std::string(tr("Performance mode")) + "###performancemode";
				if (ui::toggle(performanceLabel.c_str(), &performance, tr("Makes effects run faster, but you can't edit your look while it's on.")))
				{
					effects.set_performance_mode(performance);
					toast::show(toast::Kind::info, performance ? tr("Performance mode on") : tr("Performance mode off"), tr("Effects are reloading."));
				}
				ImGui::Separator();
				ui::setting_row(tr("Reload and rescan"), tr("Reloads every effect and picks up new or changed ones."), [&] {
					const std::string reloadLabel = std::string(tr("Reload effects")) + "###reloadeffects";
					if (ui::button(reloadLabel.c_str(), ImVec2(-1.0f, 0)))
					{
						if (menu.lookChanged)
							menu.save_look(effects);
						menu.lookChanged = false;
						effects.reload();
						toast::show(toast::Kind::info, tr("Reloading effects"));
					}
				}, 0.4f);
			});
		}
	}

	// Image Effects is in this game's OptiShade folder (it didn't start), or isn't: two different answers for the player.
	bool effects_in_folder(const Menu &menu)
	{
		std::error_code error;
		return std::filesystem::exists(menu.settings.folder / L"OptiShadeEffects64.dll", error) ||
			std::filesystem::exists(menu.settings.folder / L"OptiShadeEffects32.dll", error);
	}

	void no_effects_card(const Menu &menu)
	{
		const bool there = effects_in_folder(menu);
		// Read once: it's about this start of the game.
		static const std::string blockedBy = there ? effects_blocked_in(menu.settings.folder) : std::string();
		if (there && !blockedBy.empty())
		{
			ui::card("##noeffects", tr("Image Effects"), nullptr, [&] {
				char text[1024];
				snprintf(text, sizeof(text), tr("Another effects mod (%s) started before Image Effects, and only one can run, so your looks are off. Close the game, open it in the launcher's Library and press Set aside."), blockedBy.c_str());
				ui::note(text);
			});
			return;
		}
		ui::card("##noeffects", tr("Image Effects"), nullptr, [&] {
			ui::note(there
				? tr("Image Effects is installed in this game but didn't start this time, so your looks can't show yet. Restart the game. If it stays like this, send logs from the launcher's Help page.")
				: tr("Image Effects isn't installed in this game. To add it, open the launcher, go to Library, tick Image Effects and press Update."));
		});
	}

	void draw_effects(Menu &menu, Host &host)
	{
		ui::page_title(tr("Image effects"), tr("Choose a saved look or switch effects on and off. Open the Look editor to fine-tune."));

		Effects &effects = host.effects();
		if (!effects.available())
		{
			no_effects_card(menu);
			return;
		}
		const std::filesystem::path looksFolder = looks_folder(menu, effects);

		draw_failures(menu, effects);

		// The game's own frame generation without NVIDIA's (FSR frame generation on AMD and Intel): the frames it makes
		// don't carry the look, so the picture flickers between the look and the game's own picture.
		if (const FusionLink *link = host.fusion(); link && effects.effects_enabled() && GetModuleHandleW(L"nvapi64.dll") == nullptr &&
			link->get_int("fg.shown", 1) >= 2 && !link->get_bool("fg.active"))
			ui::card("##fgflicker", tr("Looks and the game's frame generation"), nullptr, [&] {
				ImGui::PushStyleColor(ImGuiCol_Text, ui::colors().warn);
				ImGui::TextWrapped("%s", tr("The game's own frame generation is on. The frames it makes don't carry your look, so the picture can flicker between your look and the game's own. Turn frame generation off in the game's graphics settings to keep your look steady."));
				ImGui::PopStyleColor();
			});

		ui::card("##looks", tr("Looks"), tr("Your saved looks for this game"), [&] {
			ui::setting_row(tr("Active look"), nullptr, [&] { look_picker(menu, effects); }, 0.55f);
			// The big Look editor button, under the look it edits.
			const float u = ImGui::GetFontSize();
			const std::string editorLabel = std::string(tr("Open Look editor")) + "###openeditor";
			if (ui::primary_button(editorLabel.c_str(), ImVec2(ImGui::GetContentRegionAvail().x, u * 2.2f)))
				menu.go_to(page_editor);
			ImGui::Spacing();
			ImGui::Separator();
			ui::setting_row(tr("Save as a new look"), tr("Your current look stays as it is."), [&] {
				// As wide as its word needs (longer in some languages).
				const float button = std::max(ImGui::GetFontSize() * 4.5f, ui::strong_width(ImGui::GetFontSize(), tr("Save")) + ImGui::GetFontSize() * 1.6f);
				ImGui::SetNextItemWidth(ImGui::GetContentRegionAvail().x - button - ImGui::GetStyle().ItemSpacing.x);
				ImGui::InputTextWithHint("##newlook", tr("Name"), menu.newLookName, sizeof(menu.newLookName));
				ImGui::SameLine();
				ImGui::BeginDisabled(!valid_file_name(menu.newLookName));
				const std::string saveLabel = std::string(tr("Save")) + "###savenewlook";
				if (ui::primary_button(saveLabel.c_str(), ImVec2(button, 0)))
				{
					save_as_new(menu, effects, looksFolder);
				}
				ImGui::EndDisabled();
			}, 0.55f);
		});

		draw_hot_swap(menu, effects);
		draw_snapshots(menu, effects, host.fusion());

		ui::card("##effects", tr("Effects"), tr("Switch effects on or off for this look"), [&] {
			bool effectsOn = effects.effects_enabled();
			const std::string enabledLabel = std::string(tr("Image effects enabled")) + "###effectsenabled";
			if (ui::toggle(enabledLabel.c_str(), &effectsOn))
				effects.set_effects_enabled(effectsOn);
			ImGui::Separator();

			ImGui::SetNextItemWidth(-1.0f);
			ImGui::InputTextWithHint("##search", tr("Search effects"), menu.effectSearch, sizeof(menu.effectSearch));
			const std::string query = lower(menu.effectSearch);

			const std::vector<Technique> rows = list_effects(effects);
			int shown = 0;
			// Those that failed to compile come first: they can't be switched on.
			for (const Failures::Item &item : menu.failures.items())
			{
				if (!query.empty() && lower(item.effect).find(query) == std::string::npos)
					continue;
				++shown;
				push_failed_color();
				ImGui::AlignTextToFramePadding();
				ImGui::TextUnformatted(format(tr("%s  failed to compile"), item.effect.c_str()).c_str());
				pop_failed_color();
				if (ImGui::IsItemHovered())
					ImGui::SetTooltip("%s%s%s", menu.failures.used_by(item, current_look(effects), looksFolder).c_str(), item.reason.empty() ? "" : "\n", item.reason.c_str());
			}
			if (rows.empty() && shown == 0)
			{
				ui::note(tr("No effects installed yet. Add effect packs in the launcher."));
				return;
			}
			for (const Technique &row : rows)
			{
				if (!query.empty() && lower(row.label).find(query) == std::string::npos && lower(row.effect).find(query) == std::string::npos)
					continue;
				++shown;
				ImGui::PushID(row.label.c_str());
				ImGui::PushID(row.effect.c_str());
				const float u = ImGui::GetFontSize();
				const float start = ImGui::GetCursorPosX();
				const float width = ImGui::GetContentRegionAvail().x;
				ImGui::AlignTextToFramePadding();
				ImGui::TextUnformatted(row.label.c_str());
				// The Edit button is as wide as its word needs (longer in some languages), beside the switch.
				const float editWidth = std::max(u * 4.0f, ui::strong_width(u, tr("Edit")) + u * 1.6f);
				ImGui::SameLine(start + width - u * 3.8f - editWidth);
				const std::string editLabel = std::string(tr("Edit")) + "###edit";
				if (ui::button(editLabel.c_str(), ImVec2(editWidth, 0)))
				{
					menu.editorEffect = row.effect;
					menu.go_to(page_editor);
				}
				ImGui::SameLine();
				bool enabled = row.enabled;
				if (ui::switch_pill("##on", &enabled))
				{
					effects.set_technique(row, enabled);
					menu.lookChanged = true;
				}
				ImGui::PopID();
				ImGui::PopID();
			}
			if (shown == 0)
				ui::note(tr("No effects match your search."));
		});

		draw_shader_tools(menu, effects);
	}
}
