// Keybinds: every OptiShade shortcut in one place, changeable at any time
// (the same shortcuts the launcher's Keybinds page sets).
#include "menu.h"
#include "widgets.h"
#include "i18n.h"

#include <algorithm>
#include <string>

namespace optishade
{
	namespace
	{
		// A shortcut: its key, a button to set a new one (press any key) and, if allowed, Clear.
		// label and help are the English (marked with TR_MARK where written); the English label is the row's ID.
		void key_row(Menu &menu, const char *label, const char *help, MenuKey &key, bool clearable)
		{
			ImGui::PushID(label);
			ui::setting_row(tr(label), tr(help), [&] {
				const float u = ImGui::GetFontSize();
				const bool capturing = menu.capturingKey == &key;
				ui::keycap(capturing ? tr("Press a key or button") : key_label(key).c_str());
				ImGui::SameLine();
				const float clear = clearable && key.assigned() ? std::max(u * 3.6f, ui::strong_width(u, tr("Clear")) + u * 1.6f) : 0.0f;
				const float change = ImGui::GetContentRegionAvail().x - clear - (clear > 0.0f ? ImGui::GetStyle().ItemSpacing.x : 0.0f);
				const std::string changeLabel = std::string(capturing ? tr("Esc to cancel") : tr("Change")) + "###change";
				if (ui::button(changeLabel.c_str(), ImVec2(change, 0)))
					menu.capturingKey = capturing ? nullptr : &key;
				if (clear > 0.0f)
				{
					ImGui::SameLine();
					const std::string clearLabel = std::string(tr("Clear")) + "###clear";
					if (ui::button(clearLabel.c_str(), ImVec2(clear, 0)))
					{
						key = MenuKey { 0 };
					}
				}
			}, 0.5f);
			ImGui::PopID();
		}
	}

	void draw_keybinds(Menu &menu, Host &)
	{
		ui::page_title(tr("Keys"), tr("Your OptiShade shortcuts. Press Change, then the key you want, or a button on your joystick, throttle or controller. Ctrl, Shift and Alt combinations work with keys."));
		Settings &s = menu.settings;

		ui::card("##menukeys", tr("Menu"), nullptr, [&] {
			key_row(menu, TR_MARK("Open / close menu"), TR_MARK("Opens and closes this menu."), s.key, false);
			ImGui::Separator();
			key_row(menu, TR_MARK("Recovery shortcut"), TR_MARK("A backup key for the menu, in case the main one clashes with the game."), s.recoveryKey, true);
		});

		ui::card("##featurekeys", tr("Features"), nullptr, [&] {
			key_row(menu, TR_MARK("Snapshot"), TR_MARK("Takes a screenshot with your look applied."), s.snapshotKey, true);
			ImGui::Separator();
			key_row(menu, TR_MARK("Look hot-swap"), TR_MARK("Flips between Look 1 and Look 2 (set them on Image effects)."), s.swapKey, true);
			ImGui::Separator();
			if (menu.otherCard.empty())
			{
				key_row(menu, TR_MARK("Neural rendering on / off"), TR_MARK("Turns DLSS 5 neural rendering on or off."), s.neuralKey, true);
				ImGui::Separator();
			}
			key_row(menu, TR_MARK("Frame generation"), TR_MARK("Switches OptiMFG between following the game and your fixed multiplier. In some games it turns frame generation on and off instead."), s.frameGenKey, true);
		});

		ui::card("##overlaykeys", tr("On-screen readouts"), nullptr, [&] {
			key_row(menu, TR_MARK("FPS counter on / off"), TR_MARK("Shows or hides the FPS counter."), s.fpsKey, true);
			ImGui::Separator();
			key_row(menu, TR_MARK("Hardware monitor detail"), TR_MARK("Steps through off, simple, normal and advanced."), s.fpsCycleKey, true);
		});

		ui::card("##navkeys", tr("Menu navigation"), nullptr, [&] {
			key_row(menu, TR_MARK("Keyboard / controller navigation"), TR_MARK("Turns menu navigation with the arrow keys or a controller on or off."), s.navigationKey, true);
			ImGui::Separator();
			ui::setting_row(tr("Navigation"), nullptr, [&] {
				ui::switch_pill("##navon", &s.keyboardNavigation);
			}, 0.5f);
		});

		ui::card("##keyhelp", tr("Good to know"), nullptr, [&] {
			ui::note(tr("OptiShade won't let two of its shortcuts share a key, but a game or another overlay might use it too. If something else reacts, pick a different key."));
			if (ui::button((std::string(tr("Restore default shortcuts")) + "###restore-keys").c_str()))
			{
				s.key = s.installedKey;
				s.customMenuKey = false;
				s.recoveryKey = MenuKey { 0x4F, true, true, false };
				s.snapshotKey = MenuKey { 0 };
				s.swapKey = MenuKey { 0 };
				s.fpsKey = s.fpsCycleKey = s.frameGenKey = s.neuralKey = s.navigationKey = MenuKey { 0 };
				menu.capturingKey = nullptr;
			}
			if (ImGui::IsItemHovered())
				ImGui::SetTooltip("%s", tr("Menu: the key chosen at install. Recovery: Ctrl+Shift+O. Everything else: not set."));
		});
	}
}
