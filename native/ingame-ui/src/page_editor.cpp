// Look Editor. Three parts, all live through the effects bridge:
//   look bar   previous / next look, a browser with search, favourites and recent looks
//   effects    every effect in the look's run order: on/off, favourite, search, filters,
//              drag to reorder
//   settings   the chosen effect's settings by category, with search and resets
// The effects list and the settings sit side by side with a divider you drag (stacked
// top and bottom when the menu is narrow); its position is remembered.
#include "menu.h"
#include "i18n.h"
#include "widgets.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <set>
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

		bool matches(const std::string &text, const char *query)
		{
			return !query[0] || lower(text).find(lower(query)) != std::string::npos;
		}

		std::string effect_key(const Technique &t) { return t.effect + "/" + t.name; }
		std::string shown_name(const Technique &t) { return t.label.empty() ? t.name : t.label; }

		// Text cut to fit a width, ending in "..." when it doesn't.
		std::string fit(const std::string &text, float width)
		{
			if (ImGui::CalcTextSize(text.c_str()).x <= width)
				return text;
			std::string cut = text;
			while (!cut.empty() && ImGui::CalcTextSize((cut + "...").c_str()).x > width)
				cut.pop_back();
			return cut + "...";
		}

		bool contains(const std::vector<std::string> &list, const std::string &item)
		{
			return std::find(list.begin(), list.end(), item) != list.end();
		}

		template <typename List, typename Item>
		void toggle_in(List &list, const Item &item)
		{
			const auto it = std::find(list.begin(), list.end(), item);
			if (it == list.end())
				list.push_back(item);
			else
				list.erase(it);
		}

		bool is_favourite_look(const Menu &menu, const std::filesystem::path &look)
		{
			return std::any_of(menu.settings.favouriteLooks.begin(), menu.settings.favouriteLooks.end(),
				[&](const std::wstring &item) { return same_look(item, look); });
		}

		void toggle_favourite_look(Menu &menu, const std::filesystem::path &look)
		{
			auto &list = menu.settings.favouriteLooks;
			const auto it = std::find_if(list.begin(), list.end(), [&](const std::wstring &item) { return same_look(item, look); });
			if (it == list.end())
				list.push_back(look.wstring());
			else
				list.erase(it);
			menu.settings.remember();
		}

		// ---- Look bar and look browser ---------------------------------------

		// One look row in the browser: star, then the name. Returns true when picked.
		bool look_row(Menu &menu, const std::filesystem::path &look, const std::filesystem::path &folder, const std::filesystem::path &current, const char *section)
		{
			const float u = ImGui::GetFontSize();
			ImGui::PushID(section);
			ImGui::PushID(look.u8string().c_str());
			const bool favourite = is_favourite_look(menu, look);
			if (ui::star_button("##star", favourite, ImGui::GetFrameHeight()))
				toggle_favourite_look(menu, look);
			ImGui::SameLine(0, u * 0.3f);
			const std::string label = look_label(look, folder);
			const std::string failed = menu.failures.in_look(look);
			if (!failed.empty())
				push_failed_color();
			const bool picked = ImGui::Selectable(label.c_str(), same_look(look, current), ImGuiSelectableFlags_None, ImVec2(0, ImGui::GetFrameHeight()));
			if (!failed.empty())
				pop_failed_color();
			if (!failed.empty() && ImGui::IsItemHovered())
				ImGui::SetTooltip(tr("Failed to compile: %s"), failed.c_str());
			ImGui::PopID();
			ImGui::PopID();
			return picked;
		}

		void look_browser(Menu &menu, Effects &effects, const std::vector<std::filesystem::path> &looks, const std::filesystem::path &folder, const std::filesystem::path &current)
		{
			const float u = ImGui::GetFontSize();
			ImGui::SetNextWindowSize(ImVec2(u * 26.0f, u * 26.0f), ImGuiCond_Always);
			if (!ImGui::BeginPopup("##lookbrowser"))
				return;
			if (ImGui::IsWindowAppearing())
				ImGui::SetKeyboardFocusHere();
			ImGui::SetNextItemWidth(-1.0f);
			const bool enter = ImGui::InputTextWithHint("##lookfind", tr("Find a look"), menu.lookSearch, sizeof(menu.lookSearch), ImGuiInputTextFlags_EnterReturnsTrue);
			ImGui::BeginChild("##lookrows", ImVec2(0, -(ImGui::GetFrameHeightWithSpacing() + u * 0.4f)));
			const std::filesystem::path *first = nullptr;
			const std::filesystem::path *picked = nullptr;
			// id: the rows' id, the same in every language; title: the words shown.
			auto section = [&](const char *id, const char *title, const std::vector<std::filesystem::path> &items) {
				std::vector<const std::filesystem::path *> shown;
				for (const auto &look : items)
					if (matches(look_label(look, folder), menu.lookSearch))
						shown.push_back(&look);
				if (shown.empty())
					return;
				ui::eyebrow_label(title, ui::colors().muted);
				for (const auto *look : shown)
				{
					if (!first)
						first = look;
					if (look_row(menu, *look, folder, current, id))
						picked = look;
				}
				ImGui::Dummy(ImVec2(1.0f, u * 0.3f));
			};
			// Favourites, then recently used, then every look (sub-folders show as "Folder/Name").
			std::vector<std::filesystem::path> favourites, recent;
			for (const auto &look : looks)
				if (is_favourite_look(menu, look))
					favourites.push_back(look);
			for (const auto &item : menu.settings.recentLooks)
				for (const auto &look : looks)
					if (same_look(item, look) && !same_look(look, current) && recent.size() < 6)
						recent.push_back(look);
			section("Favourites", tr("Favourites"), favourites);
			if (!menu.lookSearch[0])
				section("Recent", tr("Recent"), recent);
			section("All looks", tr("All looks"), looks);
			if (!first)
				ui::note(looks.empty() ? tr("No looks yet. Save one from the Look editor.") : tr("No looks match that."));
			ImGui::EndChild();
			// Save the current settings as a new look.
			ImGui::Separator();
			// As wide as its words need (longer in some languages).
			const float button = std::max(u * 6.5f, ui::strong_width(u, tr("Save as new")) + u * 1.6f);
			ImGui::SetNextItemWidth(ImGui::GetContentRegionAvail().x - button - ImGui::GetStyle().ItemSpacing.x);
			ImGui::InputTextWithHint("##newlookname", tr("New look name"), menu.newLookName, sizeof(menu.newLookName));
			ImGui::SameLine();
			ImGui::BeginDisabled(!valid_file_name(menu.newLookName));
			const std::string saveLabel = std::string(tr("Save as new")) + "###saveasnew";
			if (ui::primary_button(saveLabel.c_str(), ImVec2(button, 0)))
			{
				if (save_as_new(menu, effects, folder))
					ImGui::CloseCurrentPopup();
			}
			ImGui::EndDisabled();
			if (enter && first && !picked)
				picked = first;
			if (picked)
			{
				switch_look(menu, effects, *picked, format(tr("Look: %s"), look_label(*picked, folder).c_str()));
				menu.lookSearch[0] = '\0';
				ImGui::CloseCurrentPopup();
			}
			ImGui::EndPopup();
		}

		void look_bar(Menu &menu, Effects &effects)
		{
			const float u = ImGui::GetFontSize();
			const float h = ImGui::GetFrameHeight() * 1.15f;
			const std::filesystem::path current = current_look(effects);
			const std::filesystem::path folder = looks_folder(menu, effects);
			// The list is read from disk at most once a second.
			static std::vector<std::filesystem::path> looks;
			static std::filesystem::path listedFolder;
			static ULONGLONG listedAt = 0;
			const ULONGLONG now = GetTickCount64();
			if (folder != listedFolder || listedAt == 0 || now - listedAt > 1000)
			{
				looks = list_looks(folder);
				listedFolder = folder;
				listedAt = now;
			}
			const auto index = std::find_if(looks.begin(), looks.end(), [&](const auto &look) { return same_look(look, current); });

			ImGui::BeginGroup();
			if (ui::arrow_button("##prev", true, h) && !looks.empty())
			{
				const size_t i = index == looks.end() ? 0 : (static_cast<size_t>(index - looks.begin()) + looks.size() - 1) % looks.size();
				switch_look(menu, effects, looks[i], format(tr("Look: %s"), look_label(looks[i], folder).c_str()));
			}
			if (ImGui::IsItemHovered())
				ImGui::SetTooltip("%s", tr("Previous look"));
			ImGui::SameLine(0, u * 0.35f);
			const float starSpace = h + u * 0.35f;
			const float nameWidth = ImGui::GetContentRegionAvail().x - h - starSpace - u * 0.35f;
			const std::string name = current.empty() ? std::string(tr("No look selected")) : look_label(current, folder);
			ImGui::PushStyleVar(ImGuiStyleVar_ButtonTextAlign, ImVec2(0.0f, 0.5f));
			const std::string failedHere = menu.failures.in_look(current);
			if (!failedHere.empty())
				push_failed_color();
			if (ui::button((name + "###lookname").c_str(), ImVec2(nameWidth, h)))
				ImGui::OpenPopup("##lookbrowser");
			if (!failedHere.empty())
				pop_failed_color();
			ImGui::PopStyleVar();
			{
				const ImVec2 max = ImGui::GetItemRectMax();
				const ImVec2 c(max.x - u * 1.0f, (ImGui::GetItemRectMin().y + max.y) * 0.5f);
				const float d = u * 0.28f;
				ImGui::GetWindowDrawList()->AddTriangleFilled(ImVec2(c.x - d, c.y - d * 0.5f), ImVec2(c.x + d, c.y - d * 0.5f), ImVec2(c.x, c.y + d * 0.6f), ImGui::GetColorU32(ui::colors().muted));
			}
			if (ImGui::IsItemHovered())
			{
				if (failedHere.empty())
					ImGui::SetTooltip("%s", tr("Browse your looks: search, favourites and recent"));
				else
					ImGui::SetTooltip("%s\n%s", format(tr("Failed to compile: %s"), failedHere.c_str()).c_str(), tr("Browse your looks: search, favourites and recent"));
			}
			ImGui::SameLine(0, u * 0.35f);
			if (ui::arrow_button("##next", false, h) && !looks.empty())
			{
				const size_t i = index == looks.end() ? 0 : (static_cast<size_t>(index - looks.begin()) + 1) % looks.size();
				switch_look(menu, effects, looks[i], format(tr("Look: %s"), look_label(looks[i], folder).c_str()));
			}
			if (ImGui::IsItemHovered())
				ImGui::SetTooltip("%s", tr("Next look"));
			ImGui::SameLine(0, u * 0.35f);
			ImGui::BeginDisabled(current.empty());
			if (ui::star_button("##lookstar", !current.empty() && is_favourite_look(menu, current), h))
				toggle_favourite_look(menu, current);
			ImGui::EndDisabled();
			ImGui::EndGroup();
			look_browser(menu, effects, looks, folder, current);
		}

		// ---- Effects list ----------------------------------------------------

		void filter_chip(Menu &menu, const char *label, int value)
		{
			const bool on = menu.editorFilter == value;
			if (on)
				ImGui::PushStyleColor(ImGuiCol_Button, ui::colors().accentSoft);
			// The words in the menu's language, the id the same in every language.
			char button[160];
			std::snprintf(button, sizeof(button), "%s###filter%d", tr(label), value);
			if (ImGui::SmallButton(button))
				menu.editorFilter = value;
			if (on)
				ImGui::PopStyleColor();
		}

		void effects_list(Menu &menu, Effects &effects)
		{
			const float u = ImGui::GetFontSize();
			const std::vector<Technique> &all = effects.techniques();
			ImGui::SetNextItemWidth(-1.0f);
			ImGui::InputTextWithHint("##fxfind", tr("Find an effect"), menu.editorFxSearch, sizeof(menu.editorFxSearch));
			const char *chips[3] = { TR_MARK("All"), TR_MARK("On"), TR_MARK("Favourites") };
			for (int i = 0; i < 3; ++i)
			{
				if (i > 0)
				{
					const float next = ImGui::CalcTextSize(tr(chips[i])).x + ImGui::GetStyle().FramePadding.x * 2.0f;
					if (ImGui::GetContentRegionAvail().x - ImGui::GetItemRectSize().x - ImGui::GetStyle().ItemSpacing.x > next)
						ImGui::SameLine();
				}
				filter_chip(menu, chips[i], i);
				if (ImGui::IsItemHovered())
					ImGui::SetTooltip("%s", i == 0 ? tr("Every effect, in the order they run") : i == 1 ? tr("Only the effects this look turns on") : tr("Only your favourite effects"));
			}
			const size_t onCount = static_cast<size_t>(std::count_if(all.begin(), all.end(), [](const Technique &t) { return t.enabled; }));
			// The English says "effects" for one too, as it always has; other languages get their plural forms.
			ImGui::TextColored(ui::colors().muted, trn("%zu effects, %zu on", "%zu effects, %zu on", static_cast<long long>(all.size())), all.size(), onCount);
			const bool canReorder = menu.editorFilter == 0 && !menu.editorFxSearch[0];

			ImGui::BeginChild("##fxrows", ImVec2(0, 0));
			// Failed to compile: at the top, and there is nothing to switch or set.
			for (const Failures::Item &item : menu.failures.items())
			{
				if ((menu.editorFilter == 1 && menu.failures.in_look(current_look(effects)).find(item.effect) == std::string::npos) || menu.editorFilter == 2 || !matches(item.effect, menu.editorFxSearch))
					continue;
				push_failed_color();
				ImGui::AlignTextToFramePadding();
				ImGui::TextUnformatted(fit(format(tr("%s  failed"), item.effect.c_str()), ImGui::GetContentRegionAvail().x).c_str());
				pop_failed_color();
				if (ImGui::IsItemHovered())
					ImGui::SetTooltip("%s %s%s%s", format(tr("%s failed to compile."), item.effect.c_str()).c_str(), menu.failures.used_by(item, current_look(effects), looks_folder(menu, effects)).c_str(), item.reason.empty() ? "" : "\n", item.reason.c_str());
			}
			int moveFrom = -1, moveTo = -1;
			for (int i = 0; i < static_cast<int>(all.size()); ++i)
			{
				const Technique &t = all[static_cast<size_t>(i)];
				const bool favourite = contains(menu.settings.favouriteEffects, effect_key(t));
				if ((menu.editorFilter == 1 && !t.enabled) || (menu.editorFilter == 2 && !favourite))
					continue;
				if (!matches(shown_name(t) + " " + t.effect, menu.editorFxSearch))
					continue;
				ImGui::PushID(i);
				bool on = t.enabled;
				if (ui::switch_pill("##on", &on))
				{
					effects.set_technique(t, on);
					menu.lookChanged = true;
				}
				ImGui::SameLine(0, u * 0.45f);
				const bool selected = t.effect == menu.editorEffect && (menu.editorTechnique.empty() || t.name == menu.editorTechnique);
				const float starSize = ImGui::GetFrameHeight() * 0.75f;
				const float labelWidth = std::max(u * 3.0f, ImGui::GetContentRegionAvail().x - starSize - u * 0.4f);
				ImGui::PushStyleVar(ImGuiStyleVar_SelectableTextAlign, ImVec2(0.0f, 0.5f));
				const std::string rowLabel = fit(shown_name(t), labelWidth - ImGui::GetStyle().FramePadding.x) + "##row";
				const bool clicked = ImGui::Selectable(rowLabel.c_str(), selected, ImGuiSelectableFlags_None, ImVec2(labelWidth, ImGui::GetFrameHeight()));
				ImGui::PopStyleVar();
				if (clicked)
				{
					menu.editorEffect = t.effect;
					menu.editorTechnique = t.name;
				}
				if (ImGui::IsItemHovered() && !ImGui::IsMouseDragging(ImGuiMouseButton_Left))
					ImGui::SetTooltip("%s\n%s\n%s", shown_name(t).c_str(), t.effect.c_str(), canReorder ? tr("Drag to change the order effects run in. Right-click for more.") : tr("Right-click for more."));
				// Drag a row onto another to move it there (the order effects run in).
				// Right-click: the quick actions for this effect.
				if (ImGui::BeginPopupContextItem("##fxmenu"))
				{
					ImGui::TextColored(ui::colors().muted, "%s", shown_name(t).c_str());
					ImGui::Separator();
					// The words in the menu's language, each item's id the same in every language.
					const std::string turn = std::string(t.enabled ? tr("Turn off") : tr("Turn on")) + "###turn";
					if (ImGui::MenuItem(turn.c_str()))
					{
						effects.set_technique(t, !t.enabled);
						menu.lookChanged = true;
					}
					const std::string top = std::string(tr("Move to top")) + "###top";
					if (ImGui::MenuItem(top.c_str(), nullptr, false, i > 0))
					{
						moveFrom = i;
						moveTo = 0;
					}
					const std::string bottom = std::string(tr("Move to bottom")) + "###bottom";
					if (ImGui::MenuItem(bottom.c_str(), nullptr, false, i + 1 < static_cast<int>(all.size())))
					{
						moveFrom = i;
						moveTo = static_cast<int>(all.size()) - 1;
					}
					const std::string favouriteLabel = std::string(favourite ? tr("Remove from favourites") : tr("Add to favourites")) + "###favourite";
					if (ImGui::MenuItem(favouriteLabel.c_str()))
					{
						toggle_in(menu.settings.favouriteEffects, effect_key(t));
						menu.settings.remember();
					}
					const std::string reset = std::string(tr("Reset its settings")) + "###reset";
					if (ImGui::MenuItem(reset.c_str()))
					{
						for (const EffectSetting &s : effects.settings_of(t.effect))
							effects.reset_setting(t.effect, s.name);
						menu.lookChanged = true;
					}
					ImGui::EndPopup();
				}
				if (canReorder && ImGui::BeginDragDropSource())
				{
					ImGui::SetDragDropPayload("OPTISHADE_FX", &i, sizeof(i));
					ImGui::TextUnformatted(shown_name(t).c_str());
					ImGui::EndDragDropSource();
				}
				if (canReorder && ImGui::BeginDragDropTarget())
				{
					if (const ImGuiPayload *payload = ImGui::AcceptDragDropPayload("OPTISHADE_FX"))
					{
						moveFrom = *static_cast<const int *>(payload->Data);
						moveTo = i;
					}
					ImGui::EndDragDropTarget();
				}
				ImGui::SameLine(0, u * 0.2f);
				ImGui::SetCursorPosY(ImGui::GetCursorPosY() + (ImGui::GetFrameHeight() - starSize) * 0.5f);
				if (ui::star_button("##fav", favourite, starSize))
				{
					toggle_in(menu.settings.favouriteEffects, effect_key(t));
					menu.settings.remember();
				}
				ImGui::PopID();
			}
			if (all.empty())
				ui::note(tr("No effects installed yet. Add effect packs in the launcher."));
			ImGui::EndChild();
			if (moveFrom >= 0 && moveTo >= 0 && moveFrom != moveTo)
			{
				std::vector<Technique> order = all;
				const Technique moved = order[static_cast<size_t>(moveFrom)];
				order.erase(order.begin() + moveFrom);
				order.insert(order.begin() + moveTo, moved);
				effects.reorder(order);
				menu.lookChanged = true;
			}
		}

		// ---- Settings ----------------------------------------------------------

		// One setting row. Returns true when the value changed.
		bool draw_setting(Effects &effects, const std::string &effect, const EffectSetting &original)
		{
			EffectSetting setting = original;
			const std::string id = "##" + setting.name;
			bool changed = false;

			const float u = ImGui::GetFontSize();
			const float start = ImGui::GetCursorPosX();
			const float width = ImGui::GetContentRegionAvail().x;
			// As wide as its word needs (longer in some languages).
			const float resetWidth = std::max(u * 4.2f, ui::strong_width(u, tr("Reset")) + u * 1.6f);
			const bool narrow = width < u * 22.0f;
			const float controlStart = narrow ? start : start + width * 0.42f;

			ImGui::PushID(setting.name.c_str());
			ImGui::AlignTextToFramePadding();
			ImGui::TextUnformatted(setting.label.c_str());
			if (!setting.tooltip.empty() && ImGui::IsItemHovered())
				ImGui::SetTooltip("%s", setting.tooltip.c_str());
			if (!narrow)
				ImGui::SameLine(controlStart);
			ImGui::SetNextItemWidth(start + width - controlStart - resetWidth - ImGui::GetStyle().ItemSpacing.x);

			const int components = setting.components;
			if (setting.kind == EffectSetting::Kind::flag)
			{
				bool value = setting.whole[0] != 0;
				if (ui::switch_pill(id.c_str(), &value))
				{
					setting.whole[0] = value ? 1 : 0;
					changed = true;
				}
			}
			else if (setting.kind == EffectSetting::Kind::real)
			{
				float *values = setting.real;
				if (setting.uiType == "color" && components >= 3)
					changed = components == 4 ? ImGui::ColorEdit4(id.c_str(), values) : ImGui::ColorEdit3(id.c_str(), values);
				else if (components == 1)
					changed = ui::track(id.c_str(), &values[0], setting.realMin, setting.realMax, "%.2f");
				else
					changed = ImGui::SliderScalarN(id.c_str(), ImGuiDataType_Float, values, components, &setting.realMin, &setting.realMax, "%.2f");
			}
			else
			{
				int *values = setting.whole;
				const auto &items = setting.items;
				if ((setting.uiType == "combo" || setting.uiType == "radio" || setting.uiType == "list") && !items.empty() && components == 1)
				{
					const int current = std::clamp(values[0], 0, static_cast<int>(items.size()) - 1);
					if (ImGui::BeginCombo(id.c_str(), items[static_cast<size_t>(current)].c_str()))
					{
						for (int i = 0; i < static_cast<int>(items.size()); ++i)
							if (ImGui::Selectable(items[static_cast<size_t>(i)].c_str(), i == current)) { values[0] = i; changed = true; }
						ImGui::EndCombo();
					}
				}
				else if (components == 1)
					changed = ui::track_int(id.c_str(), &values[0], setting.wholeMin, setting.wholeMax);
				else
					changed = ImGui::SliderScalarN(id.c_str(), ImGuiDataType_S32, values, components, &setting.wholeMin, &setting.wholeMax);
			}
			if (changed)
				effects.set_setting(effect, setting);

			ImGui::SameLine(start + width - resetWidth);
			const std::string resetLabel = std::string(tr("Reset")) + "###reset";
			if (ui::button(resetLabel.c_str(), ImVec2(resetWidth, 0)))
			{
				effects.reset_setting(effect, setting.name);
				changed = true;
			}
			if (ImGui::IsItemHovered())
				ImGui::SetTooltip("%s", tr("Back to the effect's default"));
			ImGui::PopID();
			return changed;
		}

		void settings_pane(Menu &menu, Effects &effects)
		{
			const float u = ImGui::GetFontSize();
			if (menu.editorEffect.empty())
			{
				ui::note(tr("Pick an effect in the list to see its settings."));
				return;
			}
			const Technique *technique = nullptr;
			for (const Technique &t : effects.techniques())
				if (t.effect == menu.editorEffect && (menu.editorTechnique.empty() || t.name == menu.editorTechnique))
					technique = &t;
			const std::string title = technique ? shown_name(*technique) : menu.editorEffect;
			ui::strong_text(ImGui::GetWindowDrawList(), u * 1.15f, ImGui::GetCursorScreenPos(), ImGui::GetColorU32(ui::colors().text), title.c_str());
			ImGui::Dummy(ImVec2(1.0f, u * 1.25f));
			ImGui::TextColored(ui::colors().muted, "%s", menu.editorEffect.c_str());

			std::vector<EffectSetting> settings = effects.settings_of(menu.editorEffect);
			// The button beside the search box keeps room for its words (longer in some languages).
			const float resetRoom = std::max(u * 7.6f, ui::strong_width(u, tr("Reset effect")) + u * 1.6f + ImGui::GetStyle().ItemSpacing.x);
			ImGui::SetNextItemWidth(std::max(u * 8.0f, ImGui::GetContentRegionAvail().x - resetRoom));
			ImGui::InputTextWithHint("##setfind", tr("Find a setting"), menu.editorSetSearch, sizeof(menu.editorSetSearch));
			ImGui::SameLine();
			ImGui::BeginDisabled(settings.empty());
			const std::string resetLabel = std::string(tr("Reset effect")) + "###reseteffect";
			if (ui::button(resetLabel.c_str(), ImVec2(-1.0f, 0)))
			{
				for (const EffectSetting &s : settings)
					effects.reset_setting(menu.editorEffect, s.name);
				menu.lookChanged = true;
			}
			ImGui::EndDisabled();
			if (ImGui::IsItemHovered())
				ImGui::SetTooltip("%s", tr("Puts every setting in this effect back to default"));

			ImGui::BeginChild("##setrows", ImVec2(0, 0));
			if (settings.empty())
				ui::note(tr("This effect has no adjustable settings, or they're still loading."));
			// Settings grouped by the category the effect declares, each one folding.
			std::stable_sort(settings.begin(), settings.end(), [](const EffectSetting &a, const EffectSetting &b) { return a.category < b.category; });
			size_t index = 0;
			bool any = false;
			while (index < settings.size())
			{
				const std::string group = settings[index].category;
				size_t end = index;
				while (end < settings.size() && settings[end].category == group)
					++end;
				std::vector<size_t> shown;
				for (size_t i = index; i < end; ++i)
					if (matches(settings[i].label + " " + settings[i].name, menu.editorSetSearch))
						shown.push_back(i);
				if (!shown.empty())
				{
					any = true;
					// The id is the category's own name, the same in every language.
					const std::string header = (group.empty() ? std::string(tr("Settings")) : group) + "###cat" + group;
					ImGui::SetNextItemOpen(true, menu.editorSetSearch[0] ? ImGuiCond_Always : ImGuiCond_Once);
					if (ImGui::CollapsingHeader(header.c_str()))
					{
						for (size_t n = 0; n < shown.size(); ++n)
						{
							if (n > 0)
								ImGui::Separator();
							if (draw_setting(effects, menu.editorEffect, settings[shown[n]]))
								menu.lookChanged = true;
						}
						ImGui::Dummy(ImVec2(1.0f, u * 0.3f));
					}
				}
				index = end;
			}
			if (!settings.empty() && !any)
				ui::note(tr("No settings match that."));
			ImGui::EndChild();
		}

		// A pane with the menu's panel look.
		bool begin_pane(const char *id, ImVec2 size)
		{
			const float u = ImGui::GetFontSize();
			ImGui::PushStyleColor(ImGuiCol_ChildBg, ui::colors().panel);
			ImGui::PushStyleVar(ImGuiStyleVar_ChildRounding, u * 0.8f);
			ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, ImVec2(u * 0.8f, u * 0.7f));
			const bool open = ImGui::BeginChild(id, size, ImGuiChildFlags_Borders | ImGuiChildFlags_AlwaysUseWindowPadding);
			ImGui::PopStyleVar(2);
			ImGui::PopStyleColor();
			return open;
		}

		// The divider between the two panes; dragging it moves the split.
		void divider(Menu &menu, bool vertical, float length, float total)
		{
			const float u = ImGui::GetFontSize();
			const float thickness = u * 0.7f;
			const ImVec2 at = ImGui::GetCursorScreenPos();
			ImGui::InvisibleButton("##divider", vertical ? ImVec2(thickness, length) : ImVec2(length, thickness));
			const bool active = ImGui::IsItemActive();
			const bool hover = ImGui::IsItemHovered();
			if (hover || active)
				ImGui::SetMouseCursor(vertical ? ImGuiMouseCursor_ResizeEW : ImGuiMouseCursor_ResizeNS);
			if (active)
			{
				const float delta = vertical ? ImGui::GetIO().MouseDelta.x : ImGui::GetIO().MouseDelta.y;
				menu.settings.editorSplit = std::clamp(menu.settings.editorSplit + delta / std::max(1.0f, total), 0.18f, 0.7f);
			}
			if (ImGui::IsItemDeactivated())
				menu.settings.remember();
			const ImVec4 grip = active ? ui::colors().accent : hover ? ui::colors().lineStrong : ui::colors().line;
			ImDrawList *draw = ImGui::GetWindowDrawList();
			if (vertical)
				draw->AddRectFilled(ImVec2(at.x + thickness * 0.5f - 1.5f, at.y + length * 0.5f - u * 1.4f), ImVec2(at.x + thickness * 0.5f + 1.5f, at.y + length * 0.5f + u * 1.4f), ImGui::GetColorU32(grip), 2.0f);
			else
				draw->AddRectFilled(ImVec2(at.x + length * 0.5f - u * 1.4f, at.y + thickness * 0.5f - 1.5f), ImVec2(at.x + length * 0.5f + u * 1.4f, at.y + thickness * 0.5f + 1.5f), ImGui::GetColorU32(grip), 2.0f);
		}
	}

	void draw_editor(Menu &menu, Host &host)
	{
		const float u = ImGui::GetFontSize();
		Effects &effects = host.effects();
		// The back arrow, then the page's name in the menu's language; the id is the same in every language.
		const std::string back = std::string("< ") + tr("Image effects") + "###back";
		if (ui::button(back.c_str()))
			menu.go_to(page_effects);
		// The title centred on the back button beside it.
		const float buttonTop = ImGui::GetItemRectMin().y, buttonHeight = ImGui::GetItemRectSize().y;
		ImGui::SameLine(0, u * 0.7f);
		const float titleSize = u * 1.3f;
		ui::strong_text(ImGui::GetWindowDrawList(), titleSize, ImVec2(ImGui::GetCursorScreenPos().x, buttonTop + (buttonHeight - titleSize) * 0.5f), ImGui::GetColorU32(ui::colors().text), tr("Look editor"));
		ImGui::Dummy(ImVec2(ui::strong_width(titleSize, tr("Look editor")), buttonHeight));
		if (!effects.available())
		{
			ui::card("##noeffects", tr("Image Effects"), nullptr, [] { ui::note(tr("Image Effects isn't installed in this game. Add it in the launcher.")); });
			return;
		}
		ImGui::Dummy(ImVec2(1.0f, u * 0.2f));
		look_bar(menu, effects);
		ImGui::Dummy(ImVec2(1.0f, u * 0.2f));

		// Pick the first effect that's on (or any) when nothing is chosen yet.
		const auto &all = effects.techniques();
		if (!all.empty() && std::none_of(all.begin(), all.end(), [&](const Technique &t) { return t.effect == menu.editorEffect; }))
		{
			const auto on = std::find_if(all.begin(), all.end(), [](const Technique &t) { return t.enabled; });
			const Technique &first = on != all.end() ? *on : all.front();
			menu.editorEffect = first.effect;
			menu.editorTechnique = first.name;
		}

		// The two panes fill the rest of the page.
		const ImVec2 avail = ImGui::GetContentRegionAvail();
		const float height = std::max(u * 18.0f, avail.y - u * 0.2f);
		const bool sideBySide = avail.x >= u * 34.0f;
		const float gap = u * 0.7f;
		if (sideBySide)
		{
			const float total = avail.x - gap;
			const float left = std::floor(total * menu.settings.editorSplit);
			if (begin_pane("##fxpane", ImVec2(left, height)))
				effects_list(menu, effects);
			ImGui::EndChild();
			ImGui::SameLine(0, 0);
			divider(menu, true, height, total);
			ImGui::SameLine(0, 0);
			if (begin_pane("##setpane", ImVec2(total - left, height)))
				settings_pane(menu, effects);
			ImGui::EndChild();
		}
		else
		{
			const float total = std::max(u * 24.0f, avail.y * 1.6f) - gap;
			const float top = std::floor(total * menu.settings.editorSplit);
			if (begin_pane("##fxpane", ImVec2(0, top)))
				effects_list(menu, effects);
			ImGui::EndChild();
			divider(menu, false, avail.x, total);
			if (begin_pane("##setpane", ImVec2(0, total - top)))
				settings_pane(menu, effects);
			ImGui::EndChild();
		}
	}
}
