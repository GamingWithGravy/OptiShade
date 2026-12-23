// Settings presets: every OptiShade setting for this game saved under a name ("NR with effects", "No NR"),
// and put back with one click. A preset holds the Fusion Engine settings the menu can change, the frame rate
// limit, whether image effects are on and the look in use. Loading one applies it at once, the same as changing
// each setting by hand: Save settings keeps it, Revert undoes it.
#include "menu.h"
#include "fusion_link.h"
#include "i18n.h"
#include "looks.h"
#include "toast.h"
#include "widgets.h"

#include <windows.h>

#include <algorithm>
#include <filesystem>
#include <string>
#include <system_error>
#include <vector>

namespace optishade
{
	namespace
	{
		// The Fusion Engine settings a preset carries, in the order they are put back (a mode before the value
		// it gives a meaning to).
		constexpr const char *FUSION_KEYS[] = {
			"nr.enabled", "nr.preset", "nr.style", "nr.intensity", "nr.structure", "nr.tone", "nr.skinProtection",
			"nr.passes", "nr.turns", "nr.scale", "nr.scaleAuto", "nr.halfRate", "nr.still", "nr.night", "nr.memGuard",
			"nr.coolTarget", "nr.coolFirst", "nr.coolMinFps", "nr.beforeUpscale", "nr.feedSmoothing",
			"nr.brightnessMode", "nr.brightness", "nr.colourKept", "nr.detailKept", "nr.highlightGuard",
			"nr.highlightProtection", "fg.enabled", "fg.multiplier", "mfg.count", "fl.screen", "vs.mode", "vs.interval",
		};

		std::wstring widen(const std::string &text)
		{
			if (text.empty())
				return {};
			const int size = MultiByteToWideChar(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0);
			std::wstring out(static_cast<size_t>(std::max(0, size)), L'\0');
			if (size > 0)
				MultiByteToWideChar(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), out.data(), size);
			return out;
		}

		std::string narrow(const std::wstring &text)
		{
			if (text.empty())
				return {};
			const int size = WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0, nullptr, nullptr);
			std::string out(static_cast<size_t>(std::max(0, size)), '\0');
			if (size > 0)
				WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), out.data(), size, nullptr, nullptr);
			return out;
		}

		std::filesystem::path folder_of(const Settings &s) { return s.folder / L"Settings presets"; }

		// A file name from what the player typed: letters, digits, spaces and a few marks; nothing that leaves the folder.
		std::wstring file_name(const std::string &typed)
		{
			std::wstring name;
			for (const wchar_t ch : widen(typed))
			{
				if (ch < 32 || wcschr(L"\\/:*?\"<>|", ch) != nullptr)
					continue;
				name.push_back(ch);
			}
			while (!name.empty() && (name.back() == L' ' || name.back() == L'.'))
				name.pop_back();
			while (!name.empty() && name.front() == L' ')
				name.erase(name.begin());
			if (name.size() > 60)
				name.resize(60);
			return name;
		}

		std::vector<std::wstring> list_presets(const Settings &s)
		{
			std::vector<std::wstring> names;
			std::error_code error;
			for (const auto &entry : std::filesystem::directory_iterator(folder_of(s), error))
				if (entry.is_regular_file(error) && _wcsicmp(entry.path().extension().c_str(), L".ini") == 0)
					names.push_back(entry.path().stem().wstring());
			std::sort(names.begin(), names.end(), [](const std::wstring &a, const std::wstring &b) { return _wcsicmp(a.c_str(), b.c_str()) < 0; });
			return names;
		}

		std::wstring read(const std::filesystem::path &file, const wchar_t *section, const wchar_t *key)
		{
			wchar_t buffer[1024] = {};
			GetPrivateProfileStringW(section, key, L"\x01", buffer, static_cast<DWORD>(std::size(buffer)), file.c_str());
			return buffer;
		}

		bool save_preset(Menu &menu, Host &host, const std::wstring &name)
		{
			std::error_code error;
			std::filesystem::create_directories(folder_of(menu.settings), error);
			const std::filesystem::path file = folder_of(menu.settings) / (name + L".ini");
			std::filesystem::remove(file, error);
			bool ok = WritePrivateProfileStringW(L"Preset", L"Name", name.c_str(), file.c_str()) != 0;
			if (FusionLink *link = host.fusion())
				for (const char *key : FUSION_KEYS)
				{
					const std::string value = link->get(key);
					if (!value.empty() && value != "none")
						ok = WritePrivateProfileStringW(L"Fusion", widen(key).c_str(), widen(value).c_str(), file.c_str()) != 0 && ok;
				}
			const Settings &s = menu.settings;
			WritePrivateProfileStringW(L"Menu", L"FpsLock", std::to_wstring(s.fpsLock).c_str(), file.c_str());
			WritePrivateProfileStringW(L"Menu", L"ScreenCap", s.screenCap ? L"1" : L"0", file.c_str());
			Effects &effects = host.effects();
			if (effects.available() && !s.sharedEffects)
			{
				WritePrivateProfileStringW(L"Effects", L"On", effects.effects_enabled() ? L"1" : L"0", file.c_str());
				// The look's place in the game's Looks folder (a subfolder too), or its name when it is elsewhere.
				std::filesystem::path look = effects.current_look().lexically_relative(looks_folder(menu, effects));
				if (look.empty() || look.native().starts_with(L".."))
					look = effects.current_look().filename();
				WritePrivateProfileStringW(L"Effects", L"Look", look.c_str(), file.c_str());
			}
			return ok;
		}

		// Returns how many settings were put back.
		int load_preset(Menu &menu, Host &host, const std::wstring &name)
		{
			const std::filesystem::path file = folder_of(menu.settings) / (name + L".ini");
			int applied = 0;
			if (FusionLink *link = host.fusion())
				for (const char *key : FUSION_KEYS)
				{
					const std::wstring value = read(file, L"Fusion", widen(key).c_str());
					if (value != L"\x01" && link->set(key, narrow(value)))
						++applied;
				}
			Settings &s = menu.settings;
			if (const std::wstring lock = read(file, L"Menu", L"FpsLock"); lock != L"\x01")
			{
				s.fpsLock = std::clamp(_wtoi(lock.c_str()), 0, 1000);
				++applied;
			}
			if (const std::wstring cap = read(file, L"Menu", L"ScreenCap"); cap != L"\x01")
				s.screenCap = cap == L"1";
			Effects &effects = host.effects();
			if (effects.available() && !s.sharedEffects)
			{
				const std::wstring look = read(file, L"Effects", L"Look");
				if (look != L"\x01" && !look.empty())
				{
					const std::filesystem::path target = looks_folder(menu, effects) / look;
					std::error_code error;
					if (look.find(L"..") == std::wstring::npos && std::filesystem::exists(target, error) && !same_look(target, effects.current_look()))
						switch_look(menu, effects, target);
					++applied;
				}
				if (const std::wstring on = read(file, L"Effects", L"On"); on != L"\x01")
				{
					effects.set_effects_enabled(on == L"1");
					++applied;
				}
			}
			return applied;
		}
	}

	void draw_setting_presets(Menu &menu, Host &host)
	{
		static char typed[64] = {};
		static int picked = 0;
		static std::vector<std::wstring> names;
		static std::filesystem::path listed;
		static ULONGLONG listedAt = 0;
		// The folder is looked at again every few seconds: a preset copied in by hand shows up too.
		if (listed != menu.settings.folder || GetTickCount64() - listedAt > 3000)
		{
			names = list_presets(menu.settings);
			listed = menu.settings.folder;
			listedAt = GetTickCount64();
			picked = std::clamp(picked, 0, std::max(0, static_cast<int>(names.size()) - 1));
		}

		ui::card("##presets", tr("Settings presets"), tr("Save all your settings under a name and switch between them in one click"), [&] {
			ui::setting_row(tr("Save current settings"), tr("Neural rendering, frame generation, the frame rate limit, image effects and the look in use."), [&] {
				const float button = ImGui::CalcTextSize(tr("Save")).x + ImGui::GetStyle().FramePadding.x * 4.0f;
				ImGui::SetNextItemWidth(std::max(80.0f, ImGui::GetContentRegionAvail().x - button - ImGui::GetStyle().ItemSpacing.x));
				const bool enter = ImGui::InputTextWithHint("##presetname", tr("Preset name"), typed, sizeof(typed), ImGuiInputTextFlags_EnterReturnsTrue);
				ImGui::SameLine();
				const std::wstring name = file_name(typed);
				ImGui::BeginDisabled(name.empty());
				if ((ui::button(tr("Save")) || enter) && !name.empty())
				{
					if (save_preset(menu, host, name))
					{
						toast::show(toast::Kind::success, tr("Preset saved"), narrow(name));
						typed[0] = '\0';
						listedAt = 0;
					}
					else
						toast::show(toast::Kind::warning, tr("The preset couldn't be saved. Check that the game's OptiShade folder isn't read-only."));
				}
				ImGui::EndDisabled();
			}, 0.4f);
			if (names.empty())
			{
				ImGui::Separator();
				ui::note(tr("No presets yet. Set things up the way you like, give it a name and press Save."));
				return;
			}
			ImGui::Separator();
			ui::setting_row(tr("Your presets"), tr("Load puts a preset's settings back at once. Save settings keeps them, Revert undoes them."), [&] {
				const float buttons = ImGui::CalcTextSize(tr("Load")).x + ImGui::CalcTextSize(tr("Delete")).x + ImGui::GetStyle().FramePadding.x * 8.0f + ImGui::GetStyle().ItemSpacing.x * 2.0f;
				ImGui::SetNextItemWidth(std::max(80.0f, ImGui::GetContentRegionAvail().x - buttons));
				if (ImGui::BeginCombo("##presetlist", narrow(names[picked]).c_str()))
				{
					for (int i = 0; i < static_cast<int>(names.size()); ++i)
						if (ImGui::Selectable((narrow(names[i]) + "##preset" + std::to_string(i)).c_str(), i == picked))
							picked = i;
					ImGui::EndCombo();
				}
				ImGui::SameLine();
				if (ui::button(tr("Load")))
				{
					const int applied = load_preset(menu, host, names[picked]);
					if (applied > 0)
						toast::show(toast::Kind::success, tr("Preset loaded"), narrow(names[picked]) + ". " + tr("Press Save settings to keep it."));
					else
						toast::show(toast::Kind::warning, tr("Nothing in that preset applies to this game."));
				}
				ImGui::SameLine();
				if (ui::button(tr("Delete")))
				{
					std::error_code error;
					std::filesystem::remove(folder_of(menu.settings) / (names[picked] + L".ini"), error);
					listedAt = 0;
				}
			}, 0.4f);
		});
	}
}
