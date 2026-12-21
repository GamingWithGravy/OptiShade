#include "looks.h"
#include "i18n.h"
#include "menu.h"
#include "toast.h"
#include "widgets.h"

#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <algorithm>

namespace optishade
{
	namespace
	{
		std::wstring lower(std::wstring text)
		{
			std::transform(text.begin(), text.end(), text.begin(), [](wchar_t c) { return static_cast<wchar_t>(towlower(c)); });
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
	}

	std::filesystem::path current_look(Effects &effects)
	{
		return effects.current_look();
	}

	std::filesystem::path looks_folder(const Menu &menu, Effects &effects)
	{
		// The game's Looks folder, where the launcher puts every look. The look in use can be elsewhere (one from an
		// older install, or one that was deleted): then its own folder was listed instead and the looks the player
		// added never showed up.
		const std::filesystem::path looks = menu.settings.folder / L"Looks";
		std::error_code ec;
		if (std::filesystem::is_directory(looks, ec))
			return looks;
		const std::filesystem::path look = current_look(effects);
		return look.has_parent_path() ? look.parent_path() : looks;
	}

	std::vector<std::filesystem::path> list_looks(const std::filesystem::path &folder)
	{
		std::vector<std::filesystem::path> looks;
		std::error_code ec;
		constexpr auto options = std::filesystem::directory_options::skip_permission_denied;
		for (auto it = std::filesystem::recursive_directory_iterator(folder, options, ec); !ec && it != std::filesystem::recursive_directory_iterator(); it.increment(ec))
		{
			// Snapshot folders keep copies of looks; they aren't looks of their own.
			if (it->is_directory(ec) && _wcsicmp(it->path().filename().c_str(), L"Snapshots") == 0)
			{
				it.disable_recursion_pending();
				continue;
			}
			if (it->is_regular_file(ec) && _wcsicmp(it->path().extension().c_str(), L".ini") == 0)
				looks.push_back(it->path());
		}
		std::sort(looks.begin(), looks.end(), [](const auto &a, const auto &b) { return lower(a.wstring()) < lower(b.wstring()); });
		return looks;
	}

	bool valid_file_name(const char *name)
	{
		if (!name[0])
			return false;
		for (const char *c = name; *c; ++c)
			if (std::strchr("\\/:*?\"<>|", *c))
				return false;
		return true;
	}

	bool same_look(const std::filesystem::path &a, const std::filesystem::path &b)
	{
		if (a.empty() || b.empty())
			return false;
		std::error_code ec;
		if (std::filesystem::equivalent(a, b, ec))
			return true;
		return lower(a.lexically_normal().wstring()) == lower(b.lexically_normal().wstring());
	}

	std::string look_label(const std::filesystem::path &look, const std::filesystem::path &folder)
	{
		std::filesystem::path relative = look.lexically_relative(folder);
		if (relative.empty() || relative.native().starts_with(L".."))
			relative = look.filename();
		relative.replace_extension();
		std::string text = relative.u8string();
		std::replace(text.begin(), text.end(), '\\', '/');
		return text;
	}

	bool save_as_new(Menu &menu, Effects &effects, const std::filesystem::path &folder)
	{
		const std::filesystem::path target = folder / std::filesystem::u8path(std::string(menu.newLookName) + ".ini");
		std::error_code ec;
		if (std::filesystem::exists(target, ec))
		{
			toast::show(toast::Kind::problem, tr("A look with that name already exists"), tr("Pick another name. Nothing was changed."));
			return false;
		}
		if (effects.effects_loading())
		{
			toast::show(toast::Kind::problem, tr("Effects are still loading"), tr("Try again in a moment."));
			return false;
		}
		effects.save_look_as(target);
		menu.newLookName[0] = '\0';
		menu.lookChanged = false;
		return true;
	}

	void swap_looks(Menu &menu, Effects &effects)
	{
		const Settings &s = menu.settings;
		if (s.swapLook1.empty() || s.swapLook2.empty() || same_look(s.swapLook1, s.swapLook2))
		{
			toast::show(toast::Kind::problem, tr("Look swap isn't set up"), tr("Choose Look 1 and Look 2 in Image effects."));
			return;
		}
		const bool onFirst = same_look(current_look(effects), s.swapLook1);
		const std::filesystem::path &next = onFirst ? s.swapLook2 : s.swapLook1;
		switch_look(menu, effects, next, format(onFirst ? tr("Look 2: %s") : tr("Look 1: %s"), next.stem().u8string().c_str()));
	}

	namespace
	{
		void apply_switch(Menu &menu, Effects &effects, const std::filesystem::path &target, const std::string &notice)
		{
			effects.switch_look(target);
			menu.lookChanged = false;
			if (!notice.empty())
				toast::show(toast::Kind::info, notice);
		}
	}

	void switch_look(Menu &menu, Effects &effects, const std::filesystem::path &target, const std::string &notice)
	{
		if (same_look(target, current_look(effects)))
			return;
		std::error_code ec;
		if (!std::filesystem::is_regular_file(target, ec))
		{
			toast::show(toast::Kind::problem, tr("Look not found"), tr("It may have been moved or renamed. Choose it again in Image effects."));
			return;
		}
		if (!menu.lookChanged)
		{
			apply_switch(menu, effects, target, notice);
			return;
		}
		// Unsaved edits: ask in the menu. With the menu closed (a shortcut in game),
		// nothing is lost: the notice says how to continue.
		if (!menu.open)
		{
			toast::show(toast::Kind::problem, tr("Look not switched"), tr("You have unsaved changes. Open the menu to save or discard them."));
			return;
		}
		menu.pendingLook = target;
		menu.pendingNotice = notice;
	}

	void draw_look_prompt(Menu &menu, Effects &effects)
	{
		static const char *const POPUP = "Unsaved changes##lookprompt";
		if (menu.pendingLook.empty())
		{
			// Nothing waiting any more: make sure the question is closed.
			if (ImGui::IsPopupOpen(POPUP) && ImGui::BeginPopupModal(POPUP, nullptr, ImGuiWindowFlags_NoTitleBar))
			{
				ImGui::CloseCurrentPopup();
				ImGui::EndPopup();
			}
			return;
		}
		if (!ImGui::IsPopupOpen(POPUP))
			ImGui::OpenPopup(POPUP);

		const float u = ImGui::GetFontSize();
		const ImVec2 display = ImGui::GetIO().DisplaySize;
		ImGui::SetNextWindowPos(ImVec2(display.x * 0.5f, display.y * 0.5f), ImGuiCond_Always, ImVec2(0.5f, 0.5f));
		ImGui::SetNextWindowSize(ImVec2(u * 26.0f, 0.0f), ImGuiCond_Always);
		if (!ImGui::BeginPopupModal(POPUP, nullptr, ImGuiWindowFlags_NoTitleBar | ImGuiWindowFlags_NoResize | ImGuiWindowFlags_NoMove))
			return;

		const std::filesystem::path current = current_look(effects);
		const std::filesystem::path folder = looks_folder(menu, effects);
		ImGui::PushFont(nullptr, u * 1.15f);
		ImGui::TextUnformatted(tr("You have unsaved changes"));
		ImGui::PopFont();
		ImGui::Spacing();
		const std::string target = look_label(menu.pendingLook, folder);
		const std::string detail = current.empty()
			? format(tr("Your changes to this look aren't saved. Switch to %s?"), target.c_str())
			: format(tr("Your changes to %s aren't saved. Switch to %s?"), look_label(current, folder).c_str(), target.c_str());
		ImGui::PushTextWrapPos(0.0f);
		ImGui::TextUnformatted(detail.c_str());
		ImGui::PopTextWrapPos();
		ImGui::Dummy(ImVec2(1.0f, u * 0.6f));

		enum { none, save, discard, keep } choice = none;
		const float width = ImGui::GetContentRegionAvail().x;
		// The words in the menu's language, each button's id the same in every language.
		const std::string saveLabel = std::string(tr("Save and switch")) + "###saveswitch";
		const std::string discardLabel = std::string(tr("Discard and switch")) + "###discardswitch";
		const std::string keepLabel = std::string(tr("Keep editing")) + "###keepediting";
		if (ui::primary_button(saveLabel.c_str(), ImVec2(width, u * 2.0f)))
			choice = save;
		if (ui::button(discardLabel.c_str(), ImVec2(width, u * 2.0f)))
			choice = discard;
		if (ui::button(keepLabel.c_str(), ImVec2(width, u * 2.0f)) || ImGui::IsKeyPressed(ImGuiKey_Escape))
			choice = keep;

		if (choice != none)
		{
			if (choice == save)
				menu.save_look(effects);
			if (choice != keep)
				apply_switch(menu, effects, menu.pendingLook, choice == save ? format(tr("Saved. %s"), menu.pendingNotice.c_str()) : menu.pendingNotice);
			menu.pendingLook.clear();
			menu.pendingNotice.clear();
			ImGui::CloseCurrentPopup();
		}
		ImGui::EndPopup();
	}

	// OptiShade\Snapshots, beside this menu's DLL (where the effects runtime saves its snapshots too).
	static std::string snapshots_folder()
	{
		HMODULE self = nullptr;
		wchar_t path[MAX_PATH] = {};
		if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, reinterpret_cast<LPCWSTR>(&snapshots_folder), &self) ||
			GetModuleFileNameW(self, path, MAX_PATH) == 0)
			return {};
		return (std::filesystem::path(path).parent_path() / L"Snapshots").u8string();
	}

	void Snapshot::request(Effects &effects, const FusionLink *link)
	{
		if (_waiting)
			return;
		if (!effects.available())
		{
			toast::show(toast::Kind::problem, tr("Snapshots need Image Effects"), tr("Add Image Effects to this game in the launcher."), true);
			return;
		}
		_waiting = true;
		_started = std::chrono::steady_clock::now();
		const std::string folder = link && link->get_bool("snap.wanted") ? snapshots_folder() : std::string();
		_byFusion = !folder.empty();
		if (_byFusion)
		{
			_sequence = static_cast<unsigned int>(link->get_int("snap.seq"));
			link->set("snap.take", folder);
			return;
		}
		_sequence = effects.snapshot_sequence();
		effects.take_snapshot();
	}

	void Snapshot::update(Effects &effects, const FusionLink *link)
	{
		if (!_waiting)
			return;
		if (_byFusion)
		{
			if (link && static_cast<unsigned int>(link->get_int("snap.seq")) != _sequence)
			{
				_waiting = false;
				if (link->get("snap.state") == "saved")
					toast::show(toast::Kind::success, tr("Snapshot saved"), std::filesystem::u8path(link->get("snap.path")).filename().u8string(), true);
				else
					toast::show(toast::Kind::problem, tr("Snapshot not saved"), tr("Couldn't save the picture. Check that the game folder isn't read-only."), true);
				return;
			}
		}
		else if (effects.snapshot_sequence() != _sequence)
		{
			_waiting = false;
			if (effects.snapshot_state() == SnapshotState::saved)
				toast::show(toast::Kind::success, tr("Snapshot saved"), std::filesystem::u8path(effects.snapshot_path()).filename().u8string(), true);
			else
				toast::show(toast::Kind::problem, tr("Snapshot not saved"), tr("Couldn't save the picture. Check that the game folder isn't read-only."), true);
			return;
		}
		// Large or HDR pictures take a moment to write; give up after 20 seconds.
		if (std::chrono::steady_clock::now() - _started > std::chrono::seconds(20))
		{
			_waiting = false;
			toast::show(toast::Kind::problem, tr("Snapshot not saved"), tr("Couldn't save the picture. Check that the game folder isn't read-only."), true);
		}
	}
}
